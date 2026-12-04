#!/bin/sh
# Two private CAs. etcd members get a server+client certificate from the first;
# Patroni gets a client-only certificate from the second, which etcd accepts from
# clients and never from peers. Safe to re-run: existing certificates are kept.
# Run once on an admin machine:
#   DATA1_IP=.. DATA2_IP=.. WITNESS_IP=.. sh gen-certs.sh
# Output: out/<node>/{ca.crt,client-ca.crt,node.crt,node.key} and, on data nodes,
# patroni.{crt,key}. Copy each folder to its VM (CERT_DIR), keep out/*.key offline. out/ is gitignored.
set -eu
# Windows Git Bash would turn "/CN=..." into a file path.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
: "${DATA1_IP:?}" "${DATA2_IP:?}" "${WITNESS_IP:?}"
cd "$(dirname "$0")"
mkdir -p out && cd out
[ -f ca.key ] || {
  openssl genrsa -out ca.key 4096
  openssl req -x509 -new -key ca.key -sha256 -days 1825 -subj "/CN=enzo-ha-ca" -out ca.crt
}
[ -f patroni-ca.key ] || {
  openssl genrsa -out patroni-ca.key 4096
  openssl req -x509 -new -key patroni-ca.key -sha256 -days 1825 -subj "/CN=enzo-ha-patroni-ca" -out patroni-ca.crt
}
issue() { # issue DIR FILE SUBJECT CA EXTENSIONS
  [ -f "$1/$2.crt" ] && return 0
  openssl genrsa -out "$1/$2.key" 2048
  openssl req -new -key "$1/$2.key" -subj "$3" -out "$1/$2.csr"
  printf '%b' "$5" > "$1/$2.ext"
  openssl x509 -req -in "$1/$2.csr" -CA "$4.crt" -CAkey "$4.key" -CAcreateserial \
    -days 825 -sha256 -extfile "$1/$2.ext" -out "$1/$2.crt"
  rm "$1/$2.csr" "$1/$2.ext"
}
for pair in "ha-data-1:$DATA1_IP" "ha-data-2:$DATA2_IP" "ha-witness:$WITNESS_IP"; do
  name=${pair%%:*}; ip=${pair#*:}
  mkdir -p "$name"
  issue "$name" node "/CN=$name" ca "subjectAltName=IP:$ip,IP:127.0.0.1,DNS:$name\nextendedKeyUsage=serverAuth,clientAuth\n"
  # No CN: with auth on, etcd's HTTP gateway (which Patroni uses) refuses a
  # client certificate that has one. Patroni signs in with a password instead.
  [ "$name" = ha-witness ] || issue "$name" patroni /O=enzo-ha-patroni patroni-ca 'extendedKeyUsage=clientAuth\n'
  cp ca.crt "$name/ca.crt"
  cat ca.crt patroni-ca.crt > "$name/client-ca.crt"
done
echo "Done. On each VM, for every .key in <CERT_DIR>: sudo chown root:999 and sudo chmod 640 (999 = the postgres user in the Patroni image)."
