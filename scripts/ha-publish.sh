#!/bin/sh
# Publishes a release from this laptop, using no GitHub Actions minutes: tests, builds the five
# images, pushes them and moves the "release" tag the HA nodes watch (infra/ha/app/deploy.sh).
# Needs Docker running and `docker login ghcr.io` with a write:packages token.
#   sh scripts/ha-publish.sh             publish the pushed head of the release branch
#   DRY_RUN=1 sh scripts/ha-publish.sh   test and build only, publish nothing
set -eu
cd "$(dirname "$0")/.."
BRANCH=${BRANCH:-ha-prod}
REGISTRY=${REGISTRY:-ghcr.io/npatelgroup-ltd}
# Baked into the web, admin and portal bundles. At cutover, change these and BRANCH.
API_URL=${API_URL:-https://enzo-ha-api.enzointeriors.co.uk}
WEB_URL=${WEB_URL:-https://enzo-ha-web.enzointeriors.co.uk}
MEDIA_URL=${MEDIA_URL:-https://enzo-ha-media.enzointeriors.co.uk/enzo-public}
DRY_RUN=${DRY_RUN:-}
PG=ha-publish-pg
MINIO=ha-publish-minio
say() { echo; echo "== $1"; }
die() { echo "NOT PUBLISHED: $1" >&2; exit 1; }

# Only what is committed and on GitHub may reach the nodes: the images carry that commit's id.
published_state() {
  [ "$(git rev-parse --abbrev-ref HEAD)" = "$BRANCH" ] || die "not on $BRANCH"
  [ -z "$(git status --porcelain)" ] || die "uncommitted changes (git status)"
  git fetch -q origin "$BRANCH" || die "cannot reach GitHub"
  [ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$BRANCH")" ] || die "this commit differs from origin/$BRANCH (push or pull first)"
}
[ -n "$DRY_RUN" ] || published_state
sha=$(git rev-parse HEAD)
docker info >/dev/null 2>&1 || die "Docker is not running"

cleanup() { docker rm -f -v $PG $MINIO >/dev/null 2>&1 || true; }
trap cleanup EXIT
trap 'exit 1' INT TERM

# The same checks as .github/workflows/ci.yml; the image builds below are its build step.
say "Install"
pnpm install --frozen-lockfile --filter . || die "root install failed"
for app in api admin web portal; do
  say "Check $app"
  (
    cd "apps/$app"
    npm ci --no-audit --no-fund &&
      { [ "$app" != api ] || npx prisma generate; } &&
      npm run --if-present typecheck &&
      npm run --if-present lint &&
      npm run --if-present test
  ) || die "checks failed in apps/$app"
done

say "Database tests (throwaway PostgreSQL and MinIO)"
cleanup
docker run -d --name $PG -e POSTGRES_USER=enzo -e POSTGRES_PASSWORD=enzo -e POSTGRES_DB=enzo_test \
  -p 127.0.0.1:55432:5432 --health-cmd "pg_isready -h 127.0.0.1 -U enzo" --health-interval 2s postgres:18 >/dev/null
docker run -d --name $MINIO -e MINIO_ROOT_USER=ci-minio -e MINIO_ROOT_PASSWORD=ci-minio-secret \
  -e MINIO_DEFAULT_BUCKETS=enzo-public,enzo-private -p 127.0.0.1:59000:9000 \
  --health-cmd "curl -fsS http://localhost:9000/minio/health/ready" --health-interval 2s bitnamilegacy/minio:2025.4.22 >/dev/null
for c in $PG $MINIO; do
  n=0
  until [ "$(docker inspect -f '{{.State.Health.Status}}' $c)" = healthy ]; do
    n=$((n + 1))
    [ "$n" -lt 60 ] || die "$c did not start"
    sleep 2
  done
done
(
  cd apps/api
  DATABASE_URL='postgresql://enzo:enzo@127.0.0.1:55432/enzo_test?schema=public' \
    S3_ENDPOINT=http://127.0.0.1:59000 S3_ACCESS_KEY_ID=ci-minio S3_SECRET_ACCESS_KEY=ci-minio-secret \
    S3_PUBLIC_BUCKET=enzo-public S3_PRIVATE_BUCKET=enzo-private S3_PUBLIC_BASE_URL=http://127.0.0.1:59000/enzo-public \
    JWT_SECRET=ci-only-jwt-secret-not-for-anything-real APP_ENCRYPTION_KEY=MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY= \
    npm run test:db
) || die "database tests failed"
cleanup

source_url=$(git remote get-url origin | sed 's/\.git$//')
build() { # name context [args...]
  name=$1
  context=$2
  shift 2
  say "Build $name"
  docker build "$context" --platform linux/amd64 -t "$REGISTRY/enzo-ha-$name:$sha" \
    --label "org.opencontainers.image.revision=$sha" \
    --label "org.opencontainers.image.source=$source_url" "$@" || die "build of $name failed"
}
build api apps/api
build seed apps/api --target seed --build-context webdata=apps/web/src/data --build-context seedmedia=apps/api/seed-media
build web apps/web \
  --build-arg NEXT_PUBLIC_API_BASE_URL=http://api:4000 \
  --build-arg NEXT_PUBLIC_API_PUBLIC_URL="$API_URL" \
  --build-arg NEXT_PUBLIC_MEDIA_BASE_URL="$MEDIA_URL" \
  --build-arg SITE_URL="$WEB_URL"
build admin apps/admin --build-arg VITE_API_BASE_URL="$API_URL" --build-arg VITE_WEB_URL="$WEB_URL"
build portal apps/portal --build-arg VITE_API_BASE_URL="$API_URL"

if [ -n "$DRY_RUN" ]; then
  say "DRY RUN OK: tests and builds passed, nothing published"
  exit 0
fi

# Tests and builds take minutes: refuse if the files changed under them.
published_state
[ "$(git rev-parse HEAD)" = "$sha" ] || die "the branch moved during the build; run again"

say "Publish"
for name in api seed web admin portal; do
  docker push "$REGISTRY/enzo-ha-$name:$sha" || die "push of $name failed (docker login ghcr.io?)"
done
# Moved last: this one tag is what the nodes watch, so they never see half a release.
docker tag "$REGISTRY/enzo-ha-api:$sha" "$REGISTRY/enzo-ha-api:release"
docker push "$REGISTRY/enzo-ha-api:release" || die "the release tag was not moved"
say "PUBLISHED $sha: the nodes pick it up within a few minutes"
