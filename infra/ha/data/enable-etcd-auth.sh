#!/bin/sh
# Turns on etcd access control. Run once, on one data node, in the folder with
# docker-compose.yml and .env, after every Patroni has its etcd password.
# Safe to re-run until "auth enable" has succeeded.
# Undo: docker compose --profile data exec etcd etcdctl <tls flags> --user root auth disable
set -eu
get() { sed -n "s/^$1=//p" .env | tr -d '\r' | head -n1; }
ROOT=$(get ETCD_ROOT_PASSWORD); PATRONI=$(get ETCD_PATRONI_PASSWORD)
[ -n "$ROOT" ] && [ -n "$PATRONI" ] || { echo "ETCD_ROOT_PASSWORD / ETCD_PATRONI_PASSWORD missing from .env" >&2; exit 1; }
IP=$(get NODE_IP)
ctl() {
  ${COMPOSE:-sudo docker compose} --profile data exec -T etcd etcdctl --endpoints="https://$IP:2379" \
    --cacert=/certs/ca.crt --cert=/certs/node.crt --key=/certs/node.key "$@"
}
ctl user get root >/dev/null 2>&1 || echo "$ROOT" | ctl user add root --interactive=false
ctl user grant-role root root
ctl role get patroni >/dev/null 2>&1 || ctl role add patroni
ctl role grant-permission patroni --prefix=true readwrite /enzo/
ctl user get patroni >/dev/null 2>&1 || echo "$PATRONI" | ctl user add patroni --interactive=false
ctl user grant-role patroni patroni
ctl auth enable
