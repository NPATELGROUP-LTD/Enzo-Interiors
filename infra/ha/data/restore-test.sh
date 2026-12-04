#!/bin/sh
# Proves the off-site backup can be restored. Restores the database into a
# throwaway volume, starts it with no network listener, counts rows and removes
# it; then compares the uploaded files. The running cluster is never touched.
#   sudo sh restore-test.sh
set -eu
cd "$(dirname "$0")"
IMAGE=${IMAGE:-enzo-ha-patroni:latest}
. ./files-remote.sh

PGPASSWORD=$(need PG_SUPERUSER_PASSWORD .env); export PGPASSWORD
DB=$(value APP_DB_NAME .env); DB=${DB:-enzo}
trap 'docker volume rm -f enzo-restore-test >/dev/null' EXIT
docker volume rm -f enzo-restore-test >/dev/null
docker run --rm -i --env-file backup.env -e PGPASSWORD -e DB="$DB" -v enzo-restore-test:/var/lib/postgresql \
  --user postgres --entrypoint bash ${DOCKER_RUN_ARGS:-} "$IMAGE" -s <<'INNER'
set -eu
data=$PGBACKREST_PG1_PATH
mkdir -p "$data" && chmod 700 "$data"
pgbackrest --log-level-console=warn restore
pg_ctl -D "$data" -l /tmp/pg.log -w -t 600 -o "-c archive_mode=off -c listen_addresses='' -c port=5499 -c unix_socket_directories=/tmp -c synchronous_standby_names=''" start || { cat /tmp/pg.log; exit 1; }
q() { psql -h /tmp -p 5499 -U postgres -d "$DB" -v ON_ERROR_STOP=1 -Atc "$1"; }
until [ "$(q 'select pg_is_in_recovery()')" = f ]; do sleep 2; done
echo "--- restored row counts ---"
tables=$(q "select tablename from pg_tables where schemaname='public' and tablename in ('staff_users','clients','projects','invoices','documents','appointments','cms_entries') order by 1")
for t in $tables; do echo "$t $(q "select count(*) from \"$t\"")"; done
pg_ctl -D "$data" -m fast -w stop >/dev/null
INNER
echo "DATABASE RESTORE OK"

echo "--- files: live against backup ---"
for b in $BUCKETS; do rc cryptcheck "src:$b" "files:current/$b" --one-way; done
echo "FILES CHECK OK"
