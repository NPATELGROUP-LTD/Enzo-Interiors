#!/bin/sh
# Real recovery from the off-site backup (docs/ha-recovery.md). Run on a data node, in this folder.
#   sudo sh recover.sh db ["2026-11-30 14:00:00+00"]  restore the database HERE (latest, or to that moment).
#                                                     Stop Patroni on BOTH data nodes first.
#   sudo sh recover.sh rejoin                         then, on the OTHER data node: copy it from this leader
#   sudo sh recover.sh files [2026-11-30]             put backed-up files back (with a date: that day's deleted ones)
# The old database is moved aside (pgdata.before-recover), never deleted.
set -eu
cd "$(dirname "$0")"
COMPOSE=${COMPOSE:-docker compose --profile data}
die() { echo "STOPPED: $1" >&2; exit 1; }
confirm() {
  [ "${CONFIRM:-}" = RECOVER ] && return 0
  printf '%s\nType RECOVER to go on: ' "$1"
  read -r answer
  [ "$answer" = RECOVER ] || die "nothing changed"
}
# A one-off container with the Patroni service's volume, network and settings; no server runs in it.
box() { $COMPOSE run --rm --no-deps -T -e TARGET="${TARGET:-}" --entrypoint bash patroni -c "$1" </dev/null; }
MOVE_ASIDE='old=$PATRONI_POSTGRESQL_DATA_DIR.before-recover
[ ! -e "$old" ] || { echo "$old exists: check it and remove it first" >&2; exit 1; }
[ ! -e "$PATRONI_POSTGRESQL_DATA_DIR" ] || mv "$PATRONI_POSTGRESQL_DATA_DIR" "$old"'
wait_for() { # wait_for PATH: this node's Patroni answers 200 on it
  i=0
  until [ "$($COMPOSE exec -T patroni sh -c 'curl -s -o /dev/null -w "%{http_code}" "http://$PATRONI_RESTAPI_LISTEN/'"$1"'"' </dev/null)" = 200 ]; do
    i=$((i + 1)); [ "$i" -lt 60 ] || die "Patroni did not become $1: $COMPOSE logs patroni"
    sleep 5
  done
}

case "${1:-}" in
files)
  . ./files-remote.sh
  from=current
  if [ -n "${2:-}" ]; then from="deleted/$2"; fi
  confirm "Copy files:$from back over this node's storage (nothing is deleted)."
  for b in $BUCKETS; do rc copy "files:$from/$b" "src:$b" --stats-one-line --stats-log-level NOTICE; done
  echo "FILES RECOVERED from $from"
  ;;

db)
  TARGET=${2:-}
  [ -f backup.env ] || die "no backup.env"
  # Another running Patroni would still be writing the database being replaced.
  box 'for node in $(echo "$PATRONI_ETCD3_HOSTS" | tr , " "); do
         ! curl -s -m 3 -o /dev/null "http://${node%:*}:8008/" || { echo "Patroni still runs on ${node%:*}" >&2; exit 1; }
       done' || die "stop Patroni on both data nodes first"
  box 'pgbackrest info | tee /tmp/info; grep -q "backup:" /tmp/info' || die "no backup can be read; nothing changed"
  confirm "Replace the database with the backup${TARGET:+ as it was at $TARGET}. This node becomes the leader."
  box "set -e; $MOVE_ASIDE"'
    data=$PATRONI_POSTGRESQL_DATA_DIR
    mkdir -p "$data" && chmod 700 "$data"
    if [ -n "$TARGET" ]; then
      pgbackrest --log-level-console=warn restore --type=time --target="$TARGET" --target-action=promote
    else
      pgbackrest --log-level-console=warn restore
    fi
    # Replay and promote with no network listener. Archiving stays on so the new timeline is recorded.
    pg_ctl -D "$data" -l /tmp/pg.log -w -t 3600 -o "-c listen_addresses= -c port=5499 -c unix_socket_directories=/tmp -c synchronous_standby_names= -c archive_mode=on -c \"archive_command=pgbackrest archive-push %p\"" start || { cat /tmp/pg.log; exit 1; }
    export PGPASSWORD=$PATRONI_SUPERUSER_PASSWORD
    until [ "$(psql -h /tmp -p 5499 -U postgres -Atc "select pg_is_in_recovery()")" = f ]; do
      pg_ctl -D "$data" status >/dev/null || { cat /tmp/pg.log; exit 1; }
      sleep 2
    done
    pg_ctl -D "$data" -m fast -w stop >/dev/null
    # Left in place, a recovery target would stop the other node from following.
    sed -i "/^recovery_target/d; /^restore_command/d" "$data/postgresql.auto.conf"
  ' || die "restore failed. The old database is in pgdata.before-recover (docs/ha-recovery.md, Undo)"
  # etcd still describes the old database; forget it so this one can lead.
  box 'sed "s|__PRIVATE_CIDR__|$PRIVATE_CIDR|g" /etc/patroni/patroni.yml.tpl > /tmp/patroni.yml
       printf "enzo\nYes I am aware\n" | patronictl -c /tmp/patroni.yml remove enzo' || die "could not clear the cluster record in etcd"
  $COMPOSE up -d --no-build patroni
  wait_for primary
  # The cluster settings were just rebuilt with archiving off.
  $COMPOSE exec -T patroni patronictl -c /tmp/patroni.yml edit-config --force --pg archive_mode=on \
    --pg 'archive_command=pgbackrest archive-push %p' --pg archive_timeout=900 </dev/null
  sleep 15
  $COMPOSE exec -T patroni patronictl -c /tmp/patroni.yml restart enzo --force </dev/null
  wait_for primary
  $COMPOSE exec -T patroni sh -c 'PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" pgbackrest --log-level-console=warn check' </dev/null ||
    die "database is up but archiving fails: fix it before using the system"
  echo "DATABASE RECOVERED. Next: 'sudo sh recover.sh rejoin' on the other data node, then 'sudo sh backup.sh full' here."
  ;;

rejoin)
  code=$(box 'for node in $(echo "$PATRONI_ETCD3_HOSTS" | tr , " "); do
                ip=${node%:*}
                [ "$ip:8008" = "$PATRONI_RESTAPI_LISTEN" ] || [ "$(curl -s -m 3 -o /dev/null -w "%{http_code}" "http://$ip:8008/primary")" != 200 ] || echo leader
              done')
  case "$code" in *leader*) ;; *) die "no leader on the other node; nothing changed" ;; esac
  confirm "Move this node's database aside and copy it fresh from the leader."
  $COMPOSE stop patroni
  box "set -e; $MOVE_ASIDE" || die "could not move the old database"
  $COMPOSE up -d --no-build patroni
  wait_for replica
  echo "REJOINED"
  ;;

*) die "usage: recover.sh db [time] | rejoin | files [date]" ;;
esac
