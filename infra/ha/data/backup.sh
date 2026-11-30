#!/bin/sh
# Off-site backup: database (pgBackRest) and uploaded files (rclone), both encrypted.
# Runs daily on both data nodes; only the current Postgres leader does the work.
#   sudo sh backup.sh [full|diff]     (default: full on Sunday, else diff)
# shortcut: a failed run shows only in `systemctl status enzo-backup`; add an alert before cutover.
set -eu
cd "$(dirname "$0")"
[ -f backup.env ] || { echo "no backup.env (see backup.env.example)" >&2; exit 1; }
COMPOSE=${COMPOSE:-docker compose --profile data}

code=$($COMPOSE exec -T patroni sh -c 'curl -s -o /dev/null -w "%{http_code}" "http://$PATRONI_RESTAPI_LISTEN/primary"')
case "$code" in
  200) ;;
  503) echo "standby: the leader takes the backup"; exit 0 ;;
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
