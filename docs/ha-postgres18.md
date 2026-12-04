# HA cluster: PostgreSQL 16 to 18

Prod runs 18.6, so the new cluster must too. This starts an **empty** 18 database
(the 16 test data is not carried over). The 16 volume is left untouched for rollback.
etcd, MinIO and Redis keep their data. Do this before `ha-migration-rehearsal.md`.

Rehearsed on three fake nodes: upgrade, replication, switchover, killing the
leader, restart, and rollback to 16 with its data. Not yet run on the VMs.

Stop at the first check that does not match, and paste the output without passwords.

## 0. Snapshot

Snapshot all three VMs as `before-pg18` (shut down, one at a time, as before).

## 1. Keep the 16 setup (node1 and node2)

```bash
cd ~/ha/data && cp docker-compose.yml docker-compose.yml.pg16 && cp Dockerfile.patroni Dockerfile.pg16 && sudo docker tag enzo-ha-patroni:latest enzo-ha-patroni:pg16 && echo KEPT
```

Run this **once**. A second run after step 2 would overwrite the 16 copies with 18.

## 2. Copy the two new files (laptop, Git Bash)

```bash
cd "/d/NPATEL GROUP LTD/Projects/Enzo/Codebase-haprod/infra/ha/data" && for h in 10.20.0.62 10.20.0.63; do scp docker-compose.yml Dockerfile.patroni neel@$h:ha/data/; done
```

## 3. Build the 18 image (node1 and node2)

16 keeps running meanwhile.

```bash
cd ~/ha/data && sudo docker compose --profile data build patroni && sudo docker run --rm --entrypoint postgres enzo-ha-patroni:latest --version
```

Both must print `18.x`.

## 4. Stop the apps, then the database

node1 and node2:

```bash
cd ~/app && sudo docker compose -f docker-compose.ha.yml stop api web admin portal
```

Then find the leader (`patronictl list`) and stop Patroni on the **Sync Standby
first**, then on the leader:

```bash
cd ~/ha/data && sudo docker compose --profile data stop patroni
```

## 5. Clear the old cluster record (node1, once)

etcd still holds the 16 cluster's identity; 18 refuses to join under it.

```bash
cd ~/ha/data && sudo docker compose --profile data exec -e ETCDCTL_USER="root:$(sed -n 's/^ETCD_ROOT_PASSWORD=//p' .env)" etcd etcdctl --endpoints=https://10.99.0.21:2379 --cacert=/certs/ca.crt --cert=/certs/node.crt --key=/certs/node.key del --prefix /enzo/
```

It prints a number above 0.

## 6. Start 18

node1 first:

```bash
cd ~/ha/data && sudo docker compose --profile data up -d patroni && sleep 40 && sudo docker compose --profile data exec patroni patronictl -c /tmp/patroni.yml list
```

Only when node1 shows `Leader`, run the same command on node2. Expect one
`Leader` and one `Sync Standby`, timeline 1, lag 0. Then on node1:

```bash
sudo docker exec data-patroni-1 sh -c 'PGPASSWORD="$PATRONI_SUPERUSER_PASSWORD" psql -h 10.99.0.21 -U postgres -Atc "show server_version"'
```

## 7. Create the tables and start the apps

node1 only (creates the tables and imports the site content):

```bash
cd ~/app && sudo docker compose -f docker-compose.ha.yml --profile seed run --rm seed
```

Then node1, then node2:

```bash
cd ~/app && sudo docker compose -f docker-compose.ha.yml up -d --no-build && sleep 60 && sudo docker compose -f docker-compose.ha.yml ps -a
```

The site loads and Settings sign-in works with the first admin
(`app-secrets.env`). No need to remake `+admin` or Infra accounts: the rehearsal
replaces them with prod's. Then snapshot as `pg18`.

## Rollback to 16

Stop the apps and Patroni on both nodes (step 4), repeat step 5, then on both:

```bash
cd ~/ha/data && cp docker-compose.yml.pg16 docker-compose.yml && cp Dockerfile.pg16 Dockerfile.patroni && sudo docker tag enzo-ha-patroni:pg16 enzo-ha-patroni:latest
```

Start node1 then node2 as in step 6, then start the apps.
