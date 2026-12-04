# HA migration rehearsal: copy of prod onto the new cluster

Replaces `infra/ha/migrate/` (commit 21668b3), which assumed psql and mc on the
host, prod ports open to the HA VMs, and prod's encryption key on HA.

**Not yet run on the VMs.** Prod is only read: one `pg_dump` and one read-only
MinIO user. The HA test data (including its test accounts) is replaced.

## Rules

- Real email stays off (no `SMTP_*` in `extra.env`); everything goes to Mailpit.
- HA keeps its **own** `APP_ENCRYPTION_KEY`. Copied Google links and authenticator
  secrets cannot be opened, so the copy cannot touch the real calendar or mail.
- The Cloudflare access restriction on `enzo-ha-*` stays on.
- The dump holds client data. Delete every copy of it afterwards.

## 0. Look first (read-only, on the prod VM that runs the database)

```bash
sudo docker ps --format '{{.Names}}  {{.Image}}' | grep -Ei 'postgres|minio'
sudo docker exec y0h1rmzg7biycsfkmhentllt sh -c 'psql -U "$POSTGRES_USER" -d postgres -Atc "select datname, pg_size_pretty(pg_database_size(datname)) from pg_database where not datistemplate"'
```

Prod (enzo-webserver01): database container `y0h1rmzg7biycsfkmhentllt`, database `enzo`,
buckets `enzo-public` and `enzo-private`. Not `coolify-db` or any `pp-*` container.

## 1. Stop the HA apps (node1 and node2)

```bash
cd ~/app && sudo docker compose -f docker-compose.ha.yml stop api web admin portal
```

## 2. Dump prod (prod VM), note the start time

```bash
umask 077; sudo docker exec y0h1rmzg7biycsfkmhentllt sh -c 'pg_dump -Fc --no-owner -U "$POSTGRES_USER" -d enzo' > ~/enzo.dump && ls -lh ~/enzo.dump
cat > ~/counts.sql <<'EOF'
SELECT table_name, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I', table_name), false, true, '')))[1]::text
FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'push_subscriptions' ORDER BY 1;
EOF
sudo docker exec -i y0h1rmzg7biycsfkmhentllt sh -c 'psql -U "$POSTGRES_USER" -d enzo -At' < ~/counts.sql > ~/prod.counts
```

Copy to node1 through the laptop (Git Bash), without saving it there:

```bash
scp -3 administrator@<PROD_IP>:enzo.dump administrator@<PROD_IP>:prod.counts administrator@<PROD_IP>:counts.sql neel@10.20.0.62:
```

## 3. Restore (node1)

`<LEADER>` is the tunnel address of the current leader (`patronictl list`).

```bash
sudo docker exec -i data-patroni-1 sh -c 'PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" pg_restore -h <LEADER> -U postgres -d enzo --no-owner --role=enzo --clean --if-exists --exit-on-error' < ~/enzo.dump && echo RESTORED
sudo docker exec -i data-patroni-1 sh -c 'PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" psql -h <LEADER> -U postgres -d enzo -At' < ~/counts.sql > ~/ha.counts
diff ~/prod.counts ~/ha.counts && echo COUNTS MATCH
```

Rows prod gained between the dump and the count are the only acceptable difference.
Then make the copy reach nobody and show nothing live:

```bash
sudo docker exec data-patroni-1 sh -c 'PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" psql -h <LEADER> -U postgres -d enzo -v ON_ERROR_STOP=1 -c "DELETE FROM push_subscriptions" -c "UPDATE site_settings SET status='\''coming_soon'\'', launch_at=NULL"'
```

## 4. Files (node1)

On the prod VM, make a temporary copy user. The built-in `readonly` policy cannot
list files, so `mc mirror` needs its own policy:

```bash
sudo docker exec -it enzo-interiors-minio-1 bash
export HOME=/tmp PATH=$PATH:/opt/bitnami/minio-client/bin
mc alias set p http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"
echo '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:ListAllMyBuckets","s3:ListBucket","s3:GetBucketLocation","s3:GetObject"],"Resource":["arn:aws:s3:::*"]}]}' > /tmp/copy.json
read -rsp 'new password for ha-copy: ' P; echo
mc admin user add p ha-copy "$P" && mc admin policy create p ha-copy /tmp/copy.json && mc admin policy attach p ha-copy --user ha-copy
mc alias rm p; rm /tmp/copy.json; unset P; exit
```

Then open a shell in HA's MinIO (node1):

```bash
cd ~/ha/data && sudo docker compose --profile data exec minio bash
export HOME=/tmp PATH=$PATH:/opt/bitnami/minio-client/bin
read -rp 'prod user: ' U; read -rsp 'prod password: ' P; echo
mc alias set prod https://media.enzointeriors.co.uk "$U" "$P"
mc alias set ha1 http://10.99.0.21:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"
mc ls prod
mc mirror --preserve --overwrite prod/enzo-public ha1/enzo-public
mc mirror --preserve --overwrite prod/enzo-private ha1/enzo-private
mc diff prod/enzo-public ha1/enzo-public; mc diff prod/enzo-private ha1/enzo-private
mc alias rm prod; exit
```

Both diffs should print nothing. `mc mirror` does not delete HA's old test files.

## 5. Start and check

node1, then node2:

```bash
cd ~/app && sudo docker compose -f docker-compose.ha.yml up -d --no-build && sleep 60 && sudo docker compose -f docker-compose.ha.yml ps -a
```

Sign in with a **prod** admin account (the code arrives in Mailpit). An
authenticator-app account must be reset first:

```bash
sudo docker compose -f docker-compose.ha.yml --profile seed run --rm seed npm run auth:reset-2fa -- <email>
```

The Cluster page needs an Infra manager: use prod's, or `auth:make-infra` on a
spare account. Check by hand and write each down: staff sign-in, portal sign-in,
a document, an invoice PDF, a website image, a test booking, a chat between two
users, the Dashboard's Cluster card, and that Mailpit holds only expected mail.

## 6. Clean up

```bash
rm -f ~/enzo.dump ~/prod.counts ~/ha.counts ~/counts.sql   # node1
rm -f ~/enzo.dump ~/prod.counts ~/counts.sql               # prod VM
```

Delete the copy user on prod (same shell and `mc alias set p` as in step 4):
`mc admin user remove p ha-copy && mc admin policy remove p ha-copy`. Note the minutes from step 2 to a
working sign-in: that plus a margin is the cutover window.
