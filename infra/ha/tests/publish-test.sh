#!/bin/sh
# Self-check for scripts/ha-publish.sh: a throwaway repository and fake docker, npm, npx, pnpm.
set -eu
src="$(cd "$(dirname "$0")/../../.." && pwd)/scripts/ha-publish.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/repo/scripts" "$tmp/repo/apps/api" "$tmp/repo/apps/admin" "$tmp/repo/apps/web" "$tmp/repo/apps/portal"
cat >"$tmp/bin/docker" <<'FAKE'
#!/bin/sh
echo "docker $*" >>"$LOG"
[ "$1" != inspect ] || echo healthy
FAKE
cat >"$tmp/bin/npm" <<'FAKE'
#!/bin/sh
echo "npm $*" >>"$LOG"
case "$*" in *"${FAIL:-nothing-fails}") exit 1 ;; esac
FAKE
printf '#!/bin/sh\n' >"$tmp/bin/npx"
printf '#!/bin/sh\n' >"$tmp/bin/pnpm"
chmod +x "$tmp"/bin/*
export PATH="$tmp/bin:$PATH" LOG="$tmp/log"

cp "$src" "$tmp/repo/scripts/"
for a in api admin web portal; do : >"$tmp/repo/apps/$a/keep"; done
git init -q --bare "$tmp/origin.git"
cd "$tmp/repo"
git init -q
git checkout -q -b ha-prod
git config user.email t@example.test
git config user.name t
git config core.autocrlf false
git add -A
git commit -qm one
git remote add origin "$tmp/origin.git"
git push -q origin ha-prod

failed=0
run() { : >"$LOG"; status=0; env "$@" sh scripts/ha-publish.sh >"$tmp/out" 2>&1 || status=$?; }
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; cat "$tmp/out"; failed=1; fi; }
pushed() { grep -c '^docker push' "$LOG" || true; }

run X=1
check "publishes a clean, pushed commit" '[ $status = 0 ] && [ "$(pushed)" = 6 ]'
check "release tag moves last" 'grep "^docker push" "$LOG" | tail -n1 | grep -q "enzo-ha-api:release$"'
run FAIL="run --if-present test"
check "a failing test publishes nothing" '[ $status != 0 ] && [ "$(pushed)" = 0 ]'
run FAIL="run test:db"
check "a failing database test publishes nothing" '[ $status != 0 ] && [ "$(pushed)" = 0 ]'
run DRY_RUN=1
check "dry run builds but never pushes" '[ $status = 0 ] && grep -q "^docker build" "$LOG" && [ "$(pushed)" = 0 ]'
echo x >dirty
run X=1
check "refuses uncommitted work" '[ $status != 0 ] && [ "$(pushed)" = 0 ]'
git add -A
git commit -qm two
run X=1
check "refuses an unpushed commit" '[ $status != 0 ] && [ "$(pushed)" = 0 ]'
exit $failed
