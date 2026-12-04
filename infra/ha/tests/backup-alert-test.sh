#!/bin/sh
# Self-check for backup.sh alerting, with a fake docker: sh backup-alert-test.sh
set -eu
src=$(cd "$(dirname "$0")/../data" && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"; : > "$tmp/backup.env"
tr -d '\r' < "$src/backup.sh" > "$tmp/backup.sh"
echo 'BUCKETS=""; rc() { :; }' > "$tmp/files-remote.sh"
cat > "$tmp/bin/docker" <<'FAKE'
#!/bin/sh
case "$*" in
  *" api node "*) for a in "$@"; do m=$a; done; echo "$m" >> "$ALERTS" ;;
  *http_code*) printf %s "$ROLE" ;;
  *"info --output=json"*) printf '[{"backup":[{"lsn":{"stop":"0/9"},"timestamp":{"start":1,"stop":%s}}]}]' "$LAST" ;;
  *--type=*) exit "$BACKUP_EXIT" ;;
esac
FAKE
chmod +x "$tmp/bin/docker"
export PATH="$tmp/bin:$PATH" ALERTS="$tmp/alerts"
fail=0
run() { # name ROLE LAST BACKUP_EXIT expected-alert-text("" = none) [arg]
  : > "$ALERTS"
  ROLE=$2 LAST=$3 BACKUP_EXIT=$4 sh "$tmp/backup.sh" ${6:-} </dev/null >/dev/null 2>&1 || true
  got=$(cat "$ALERTS")
  count=$(grep -c . "$ALERTS" || true)
  if [ -z "$5" ] && [ "$count" = 0 ]; then echo "ok   $1"
  elif [ -n "$5" ] && [ "$count" = 1 ] && [ "${got#*"$5"}" != "$got" ]; then echo "ok   $1"
  else echo "FAIL $1: $got"; fail=1; fi
}
now=$(date +%s)
run "leader, backup works"      200 "$now" 0 ""
run "leader, backup fails"      200 "$now" 1 "Backup failed"
run "standby, fresh backup"     503 "$now" 0 ""
run "standby, stale backup"     503 $((now - 200000)) 0 "No database backup"
run "standby, no backup at all" 503 '"x"' 0 "No database backup"
run "Patroni not answering"     000 "$now" 0 "Backup failed"
run "test-alert"                200 "$now" 0 "Test:" test-alert
rm "$tmp/backup.env"
run "settings file missing"     200 "$now" 0 "Backup failed"
exit $fail
