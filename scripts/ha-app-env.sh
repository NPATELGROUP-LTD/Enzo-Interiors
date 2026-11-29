#!/bin/sh
# Writes app-node1.env and app-node2.env for the HA app stack from the data-layer
# secrets. Run in Git Bash on the laptop:
#   DOMAIN=example.co.uk TUNNEL_TOKEN=... ADMIN_EMAIL=you@example.co.uk sh scripts/ha-app-env.sh
# The output holds secrets: it stays in HA_DIR, never in the repo.
set -eu
: "${DOMAIN:?your Cloudflare domain}" "${TUNNEL_TOKEN:?token of the enzo-ha tunnel}" "${ADMIN_EMAIL:?first admin login}"
HA_DIR=${HA_DIR:-$HOME/enzo-ha-new/infra/ha}
DATA1_IP=10.99.0.21
DATA2_IP=10.99.0.22
umask 077

get() { # get KEY FILE
  v=$(sed -n "s/^$1=//p" "$2" | tr -d '\r' | head -n1)
  [ -n "$v" ] || { echo "missing $1 in $2" >&2; exit 1; }
  printf '%s' "$v"
}

# New app secrets are made once and reused, so a re-run cannot sign people out
# or lock out two-step sign-in.
APP_SECRETS="$HA_DIR/app-secrets.env"
if [ ! -f "$APP_SECRETS" ]; then
  for k in JWT_SECRET REVALIDATE_SECRET ALERT_SHARED_SECRET ADMIN_PASSWORD; do
    echo "$k=$(openssl rand -hex 32)"
  done > "$APP_SECRETS"
  # The API wants exactly 32 bytes in base64, not hex.
  echo "APP_ENCRYPTION_KEY=$(openssl rand -base64 32)" >> "$APP_SECRETS"
fi

REDIS_PASSWORD=$(get REDIS_PASSWORD "$HA_DIR/secrets.env")
APP_DB_PASSWORD=$(get APP_DB_PASSWORD "$HA_DIR/secrets.env")
S3_KEY=$(get APP_S3_KEY "$HA_DIR/env/minio.env")
S3_SECRET=$(get APP_S3_SECRET "$HA_DIR/env/minio.env")

write() { # write NODE_NUMBER LOCAL_IP REMOTE_IP PROFILES
  {
    cat <<EOF
COMPOSE_PROFILES=$4
INSTANCE_NAME=ha-app-$1
LOCAL_DATA_IP=$2
REMOTE_DATA_IP=$3
DATA1_IP=$DATA1_IP
DATA2_IP=$DATA2_IP
REDIS_PASSWORD=$REDIS_PASSWORD
APP_DB_USER=enzo
APP_DB_PASSWORD=$APP_DB_PASSWORD
APP_DB_NAME=enzo
S3_ACCESS_KEY_ID=$S3_KEY
S3_SECRET_ACCESS_KEY=$S3_SECRET
TUNNEL_TOKEN=$TUNNEL_TOKEN
WEB_PUBLIC_URL=https://enzo-ha-web.$DOMAIN
ADMIN_URL=https://enzo-ha-admin.$DOMAIN
PORTAL_URL=https://enzo-ha-portal.$DOMAIN
API_PUBLIC_URL=https://enzo-ha-api.$DOMAIN
MEDIA_BASE_URL=https://enzo-ha-media.$DOMAIN/enzo-public
ADMIN_EMAIL=$ADMIN_EMAIL
ADMIN_NAME=Admin
EOF
    cat "$APP_SECRETS"
    # Optional real settings (SMTP_*, GOOGLE_*, VAPID_*, ALERT_*). Last line wins.
    if [ -f "$HA_DIR/extra.env" ]; then echo; tr -d '\r' < "$HA_DIR/extra.env"; fi
  } > "$HA_DIR/env/app-node$1.env"
  echo "wrote $HA_DIR/env/app-node$1.env"
}

write 1 "$DATA1_IP" "$DATA2_IP" seed
write 2 "$DATA2_IP" "$DATA1_IP" ""
