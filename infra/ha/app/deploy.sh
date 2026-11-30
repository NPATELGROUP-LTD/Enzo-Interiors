#!/bin/sh
# Pulls the newest published release (scripts/ha-publish.sh) onto this app node. Run by enzo-deploy.timer, as root.
# One node at a time (a lock in the shared Redis); the node leaves the tunnel while it
# restarts; a release that does not come up healthy is rolled back and not tried again.
# Only images are deployed: docker-compose.ha.yml and haproxy.cfg are copied by hand,
# so a registry login can never change what a container may mount.
set -eu
cd "$(dirname "$0")"
REGISTRY=${REGISTRY:-ghcr.io/npatelgroup-ltd}
COMPOSE=${COMPOSE:-docker compose -f docker-compose.ha.yml}
WAIT_TRIES=${WAIT_TRIES:-60}
WAIT_SECONDS=${WAIT_SECONDS:-5}
APPS="api web admin portal"

setting() { sed -n "s/^$1=//p" .env | tail -n1 | tr -d '\r'; }
NODE=$(setting INSTANCE_NAME)
[ -n "$NODE" ] || { echo "no INSTANCE_NAME in .env" >&2; exit 1; }
IMAGES=$APPS
case ",$(setting COMPOSE_PROFILES)," in *,seed,*) IMAGES="$APPS seed" ;; esac

redis() {
  REDISCLI_AUTH=$(setting REDIS_PASSWORD) docker run --rm --network enzo-ha_default -e REDISCLI_AUTH \
    redis:7-alpine redis-cli -h haproxy "$@" </dev/null
}

# POST /alerts/web from inside the API container, which already holds the secret.
SEND='fetch("http://127.0.0.1:4000/alerts/web",{method:"POST",headers:{"content-type":"application/json","x-alert-secret":process.env.ALERT_SHARED_SECRET||""},body:JSON.stringify({message:process.argv[1],route:"deploy"})}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))'
alert() {
  echo "ALERT: $1" >&2
  $COMPOSE exec -T api node -e "$SEND" "$1" </dev/null || echo "alert NOT sent: the API on this node is down" >&2
}

healthy() {
  tries=0
  while [ "$tries" -lt "$WAIT_TRIES" ]; do
    up=$($COMPOSE ps --format '{{.Health}}' $APPS | grep -cx healthy || true)
    [ "$up" = 4 ] && return 0
    tries=$((tries + 1))
    sleep "$WAIT_SECONDS"
  done
  return 1
}
start_apps() { $COMPOSE up -d --no-build haproxy mailpit $APPS && healthy; }

if ! docker pull -q "$REGISTRY/enzo-ha-api:release" >/dev/null; then
  # An expired registry token would otherwise stop releases without a word. Once a day.
  [ -n "$(find .pull-alerted -mtime -1 2>/dev/null)" ] ||
    { alert "$NODE cannot pull releases: check its registry login" && : >.pull-alerted; }
  exit 1
fi
rm -f .pull-alerted
sha=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$REGISTRY/enzo-ha-api:release")
expr "$sha" : '[0-9a-f]\{40\}$' >/dev/null || { echo "release has no commit label" >&2; exit 1; }
[ "$sha" != "$(cat .release 2>/dev/null || true)" ] || exit 0
[ "$sha" != "$(cat .release-bad 2>/dev/null || true)" ] || exit 0
# The other node may already have found it broken.
[ "$(redis exists "enzo:release-bad:$sha")" != 1 ] || exit 0

# Our own name in the lock means an earlier run here was cut off.
if [ "$(redis set enzo:deploy-lock "$NODE" NX EX 1800)" != OK ] && [ "$(redis get enzo:deploy-lock)" != "$NODE" ]; then
  echo "waiting: the other node is deploying, or Redis is not answering"
  exit 0
fi
trap '[ "$(redis get enzo:deploy-lock)" != "$NODE" ] || redis del enzo:deploy-lock >/dev/null' EXIT

echo "deploying $sha"
for name in $IMAGES; do docker pull -q "$REGISTRY/enzo-ha-$name:$sha" >/dev/null; done

# .deploying survives a cut-off run, so :previous is never overwritten with the new release.
if [ ! -f .deploying ]; then
  for name in $IMAGES; do docker tag "enzo-ha-$name:latest" "enzo-ha-$name:previous" 2>/dev/null || true; done
fi
echo "$sha" > .deploying
for name in $IMAGES; do docker tag "$REGISTRY/enzo-ha-$name:$sha" "enzo-ha-$name:latest"; done

$COMPOSE stop cloudflared # visitors go to the other node
if start_apps; then
  # Shipped images and copy (node 1). The seed gives up quietly by design.
  case " $IMAGES " in *" seed "*) $COMPOSE --profile seed run --rm seed || echo "seed failed" >&2 ;; esac
  $COMPOSE up -d --no-build cloudflared
  echo "$sha" > .release
  rm -f .deploying .release-bad
  for name in $IMAGES; do docker rmi "$REGISTRY/enzo-ha-$name:$sha" >/dev/null || true; done
  docker image prune -f >/dev/null || true
  echo "DEPLOY OK $sha"
  exit 0
fi

short=$(printf %.7s "$sha")
echo "$sha" > .release-bad
redis set "enzo:release-bad:$sha" "$NODE" EX 2592000 >/dev/null || true
for name in $IMAGES; do docker tag "enzo-ha-$name:previous" "enzo-ha-$name:latest" 2>/dev/null || true; done
rm -f .deploying
if start_apps; then
  $COMPOSE up -d --no-build cloudflared
  alert "Release $short failed on $NODE and was rolled back"
else
  alert "Release $short failed on $NODE and the rollback failed: node left out of the tunnel"
fi
exit 1
