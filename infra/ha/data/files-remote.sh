# Sourced by backup.sh and restore-test.sh: rclone remotes from .env and backup.env.
# `src` is this node's MinIO, `files` is an encrypted folder in the backup bucket.
RCLONE_IMAGE=rclone/rclone:1.71
BUCKETS="enzo-public enzo-private"
value() { sed -n "s/^$1=//p" "$2" | tr -d '\r' | head -n1; }
need() { v=$(value "$1" "$2"); [ -n "$v" ] || { echo "$1 is empty in $2" >&2; exit 1; }; printf %s "$v"; }

RCLONE_CONFIG_SRC_TYPE=s3
RCLONE_CONFIG_SRC_PROVIDER=Minio
node_ip=$(need NODE_IP .env)
RCLONE_CONFIG_SRC_ENDPOINT="http://$node_ip:9000"
RCLONE_CONFIG_SRC_ACCESS_KEY_ID=$(need MINIO_ROOT_USER .env)
RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY=$(need MINIO_ROOT_PASSWORD .env)
RCLONE_CONFIG_R2_TYPE=s3
RCLONE_CONFIG_R2_PROVIDER=Cloudflare
endpoint=$(need PGBACKREST_REPO1_S3_ENDPOINT backup.env)
RCLONE_CONFIG_R2_ENDPOINT="https://$endpoint"
RCLONE_CONFIG_R2_ACCESS_KEY_ID=$(need PGBACKREST_REPO1_S3_KEY backup.env)
RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$(need PGBACKREST_REPO1_S3_KEY_SECRET backup.env)
# The token is limited to one bucket, so rclone must not try to create it.
RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
RCLONE_CONFIG_FILES_TYPE=crypt
bucket=$(need PGBACKREST_REPO1_S3_BUCKET backup.env)
RCLONE_CONFIG_FILES_REMOTE="r2:$bucket/files"
password=$(need BACKUP_FILES_PASSWORD backup.env)
RCLONE_CONFIG_FILES_PASSWORD=$(printf %s "$password" | docker run --rm -i "$RCLONE_IMAGE" obscure -)
unset password

# Values travel by environment, never on the command line.
rc() {
  (
    names=""
    for n in $(set | sed -n 's/^\(RCLONE_CONFIG_[A-Z0-9_]*\)=.*/\1/p'); do export "$n"; names="$names -e $n"; done
    [ -z "$(value RCLONE_NO_CHECK_CERTIFICATE backup.env)" ] || names="$names -e RCLONE_NO_CHECK_CERTIFICATE=true"
    docker run --rm --network host $names "$RCLONE_IMAGE" "$@"
  )
}
