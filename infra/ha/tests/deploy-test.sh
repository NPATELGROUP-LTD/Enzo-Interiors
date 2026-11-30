#!/bin/sh
# Self-check for app/deploy.sh with a fake docker: sh deploy-test.sh
set -eu
src=$(cd "$(dirname "$0")/../app" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
tr -d '\r' < "$src/deploy.sh" > "$tmp/deploy.sh"
printf 'INSTANCE_NAME=ha-app-1\nCOMPOSE_PROFILES=seed\nREDIS_PASSWORD=x\n' > "$tmp/.env"
cat > "$tmp/bin/docker" <<'FAKE'
#!/bin/sh
echo "$*" >> "$LOG"
case "$*" in
  *"pull -q"*:release) [ "$PULL" = 0 ] || exit 1 ;;
  *"image inspect"*) echo "$SHA" ;;
  *"redis-cli -h haproxy exists"*) echo "$BAD" ;;
  *"redis-cli -h haproxy set enzo:deploy-lock"*) echo "$LOCK" ;;
  *"redis-cli -h haproxy get"*) echo "$HOLDER" ;;
  *"ps --format"*)
    # BROKEN=1: unhealthy until rolled back. BROKEN=2: unhealthy either way.
    if { [ "$BROKEN" = 1 ] && [ ! -f rolled-back ]; } || [ "$BROKEN" = 2 ]; then echo starting
    else printf 'healthy\nhealthy\nhealthy\nhealthy\n'; fi ;;
  "tag enzo-ha-api:previous enzo-ha-api:latest") : > rolled-back ;;
esac
FAKE
chmod +x "$tmp/bin/docker"
export PATH="$tmp/bin:$PATH" LOG="$tmp/log" WAIT_TRIES=1 WAIT_SECONDS=0
new=1111111111111111111111111111111111111111
export SHA BAD LOCK HOLDER BROKEN PULL
fail=0
reset() {
  rm -f "$tmp/.release" "$tmp/.release-bad" "$tmp/.deploying" "$tmp/rolled-back" "$tmp/.pull-alerted"
  : > "$LOG"
  SHA=$new BAD=0 LOCK=OK HOLDER=ha-app-1 BROKEN=0 PULL=0
}
deploy() { status=0; sh "$tmp/deploy.sh" >/dev/null 2>&1 || status=$?; }
did() { grep -q -- "$1" "$LOG"; }
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi; }

reset; deploy
check "new release deploys" '[ $status = 0 ] && [ "$(cat "$tmp/.release")" = $new ]'
check "leaves and rejoins the tunnel" 'did "stop cloudflared" && did "up -d --no-build cloudflared"'
check "node 1 runs the seed" 'did "run --rm seed"'
check "lock is released" 'did "del enzo:deploy-lock"'

: > "$LOG"; deploy
check "same release does nothing" '[ $status = 0 ] && ! did "stop cloudflared"'

reset; LOCK="" HOLDER=ha-app-2; deploy
check "waits while the other node deploys" '! did "stop cloudflared" && ! did "del enzo:deploy-lock"'

reset; LOCK="" HOLDER=""; deploy
check "does nothing if Redis is silent" '! did "stop cloudflared"'

reset; BAD=1; deploy
check "skips a release the other node rejected" '! did "stop cloudflared"'

reset; BROKEN=1; deploy
check "broken release rolls back" '[ $status = 1 ] && did "tag enzo-ha-api:previous enzo-ha-api:latest" && did "up -d --no-build cloudflared" && [ ! -f "$tmp/.release" ]'
check "and is marked and reported" 'did "set enzo:release-bad:$new" && did "was rolled back"'
: > "$LOG"; deploy
check "and is not tried again" '! did "stop cloudflared"'

reset; BROKEN=2; deploy
check "failed rollback stays out of the tunnel" '[ $status = 1 ] && ! did "up -d --no-build cloudflared"'

reset; echo "$new" > "$tmp/.deploying"; deploy
check "cut-off run keeps :previous" '! did "tag enzo-ha-api:latest enzo-ha-api:previous"'

reset; SHA="<no value>"; deploy
check "unlabelled image is refused" '[ $status = 1 ] && ! did "stop cloudflared"'

reset; PULL=1; deploy; deploy
check "failed pull is reported once" '[ $status = 1 ] && [ "$(grep -c "cannot pull releases" "$LOG")" = 1 ] && ! did "stop cloudflared"'
exit $fail
