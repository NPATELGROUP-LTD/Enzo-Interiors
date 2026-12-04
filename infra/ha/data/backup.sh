#!/bin/sh
# Off-site backup: database (pgBackRest) and uploaded files (rclone), both encrypted.
# Runs daily on both data nodes; only the current Postgres leader does the work.
#   sudo sh backup.sh [full|diff]     (default: full on Sunday, else diff)
#   sudo sh backup.sh test-alert      sends one alert, to prove the path works
# A failed run emails the alert recipients. The standby also alerts when the newest
# backup is older than MAX_AGE_HOURS, which catches a leader that stopped running at all.
# shortcut: the alert goes through this node's API; with that down it only reaches the
# journal and the other node's age check. Use an outside heartbeat if that is not enough.
set -eu
cd "$(dirname "$0")"
COMPOSE=${COMPOSE:-docker compose --profile data}
APP_COMPOSE=${APP_COMPOSE:-docker compose -f ../../app/docker-compose.ha.yml}
MAX_AGE_HOURS=${MAX_AGE_HOURS:-36}

# POST /alerts/web from inside the API container, which already holds the secret.
SEND='fetch("http://127.0.0.1:4000/alerts/web",{method:"POST",headers:{"content-type":"application/json","x-alert-secret":process.env.ALERT_SHARED_SECRET||""},body:JSON.stringify({message:process.argv[1],route:"backup"})}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))'
alert() {
  echo "ALERT: $1" >&2
  $APP_COMPOSE exec -T api node -e "$SEND" "$1" </dev/null ||
    { echo "alert NOT sent: is the API up on this node?" >&2; return 1; }
}

if [ "${1:-}" = test-alert ]; then
  alert "Test: backup alerts from $(hostname) work"
  echo "alert accepted by the API"
  exit 0
fi

trap 'status=$?; [ "$status" = 0 ] || alert "Backup failed on $(hostname). Check: journalctl -u enzo-backup" || true' EXIT

[ -f backup.env ] || { echo "no backup.env (see backup.env.example)" >&2; exit 1; }

code=$($COMPOSE exec -T patroni sh -c 'curl -s -o /dev/null -w "%{http_code}" "http://$PATRONI_RESTAPI_LISTEN/primary"')
case "$code" in
  200) ;;
  503)
    echo "standby: the leader takes the backup"
    # Only the timestamps have a bare number after "stop" (the LSN one is quoted).
    info=$($COMPOSE exec -T patroni pgbackrest info --output=json)
    last=$(printf %s "$info" | grep -o '"stop":[0-9][0-9]*' | cut -d: -f2 | sort -n | tail -n1)
    if [ -z "$last" ] || [ $(($(date +%s) - last)) -gt $((MAX_AGE_HOURS * 3600)) ]; then
      alert "No database backup in the last $MAX_AGE_HOURS hours (seen from $(hostname))"
    fi
    exit 0 ;;
  *) echo "Patroni did not answer (HTTP $code)" >&2; exit 1 ;;
esac

type=${1:-$([ "$(date +%u)" = 7 ] && echo full || echo diff)}
$COMPOSE exec -T patroni sh -c 'PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" pgbackrest --log-level-console=info backup --type="$1"' sh "$type"

. ./files-remote.sh
today=$(date +%F)
for b in $BUCKETS; do
  # What was deleted or replaced since the last run is kept under deleted/<date>/.
  rc sync "src:$b" "files:current/$b" --backup-dir "files:deleted/$today/$b" --stats-one-line --stats-log-level NOTICE
done
oldest=$(date -d '30 days ago' +%F)
for day in $(rc lsf files:deleted --dirs-only 2>/dev/null | tr -d /); do
  if expr "$day" \< "$oldest" >/dev/null; then rc purge "files:deleted/$day"; fi
done
echo "BACKUP OK"
