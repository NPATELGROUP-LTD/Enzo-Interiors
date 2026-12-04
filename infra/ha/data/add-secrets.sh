#!/bin/sh
# Adds the etcd and Sentinel passwords to existing env files: the same values in
# every file given, and nothing already set is changed. Run on the admin machine:
#   sh add-secrets.sh ../env/ha-data-1.env ../env/ha-data-2.env ../env/ha-witness.env
set -eu
[ $# -gt 0 ] || { echo "usage: add-secrets.sh <env file>..." >&2; exit 2; }
for file in "$@"; do [ -f "$file" ] || { echo "no such file: $file" >&2; exit 1; }; done
for key in SENTINEL_PASSWORD ETCD_ROOT_PASSWORD ETCD_PATRONI_PASSWORD; do
  value=$(cat "$@" | sed -n "s/^$key=//p" | tr -d '\r' | grep . | head -n1 || true)
  [ -n "$value" ] || value=$(openssl rand -hex 24)
  for file in "$@"; do
    grep -q "^$key=." "$file" && continue
    [ -z "$(tail -c1 "$file")" ] || echo >> "$file"
    echo "$key=$value" >> "$file"
  done
done
echo "Done: $# file(s). Save the three new values in your password manager."
