#!/bin/sh
# Self-check for recover.sh's refusals, with a fake docker: nothing may be changed. sh infra/ha/tests/recover-test.sh
set -eu
src=$(cd "$(dirname "$0")/../data" && pwd)
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
tr -d '\r' < "$src/recover.sh" > "$t/recover.sh"
: > "$t/backup.env"
# Fake compose: logs each call; $FAIL names the check that fails.
cat > "$t/compose" <<'F'
#!/bin/sh
echo "$*" >> "$LOG"
case "$*" in
  *"Patroni still runs"*) [ "$FAIL" != running ] ;;
  *"pgbackrest info"*) [ "$FAIL" != nobackup ] ;;
  *) true ;;
esac
F
chmod +x "$t/compose"
export COMPOSE="$t/compose" LOG="$t/log"
check() { # check NAME FAIL ANSWER ARGS...
  name=$1; FAIL=$2; answer=$3; shift 3; export FAIL; : > "$LOG"
  if echo "$answer" | sh "$t/recover.sh" "$@" >/dev/null 2>&1; then echo "FAIL $name: did not stop"; exit 1; fi
  if grep -qE 'before-recover|restore|up -d| stop ' "$LOG"; then echo "FAIL $name: changed something"; exit 1; fi
  echo "ok   $name"
}
check "another Patroni is running" running RECOVER db
check "no readable backup" nobackup RECOVER db
check "not confirmed" none no db
check "rejoin with no leader" none RECOVER rejoin
check "unknown command" none RECOVER wipe
