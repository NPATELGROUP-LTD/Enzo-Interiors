# HA app stack on node1 and node2

Test data only. Real data waits for backups and the security fixes.
Uses `docker-compose.ha.yml` from the `ha-preprod` branch, unchanged.

node1 = `10.20.0.62` (tunnel `10.99.0.21`), node2 = `10.20.0.63` (tunnel `10.99.0.22`).
Replace `YOURDOMAIN` everywhere.

## 1. Let the apps reach the data on their own node

The apps run in Docker and so arrive from `172.x`, which neither the firewall
nor Postgres allows yet. Do **node2 first, then node1** (check `patronictl list`
shows one Leader and one Sync Standby in between).

```bash
sudo sed -i 's|ip saddr 172.16.0.0/12 .*dport 9000 accept|iifname != "ens18" ip saddr 172.16.0.0/12 tcp dport { 5432, 6379, 8008, 9000 } accept|' /etc/nftables.conf
grep 172.16 /etc/nftables.conf
sudo nft -c -f /etc/nftables.conf && sudo systemctl restart nftables && sudo systemctl restart docker
```

`grep` must show the new line (twice on node1 is fine). If it shows nothing, add
the line by hand under the `wg0` accept line, then run the third command.

```bash
cd ~/ha/data
sed -i 's|^\( *\)- host all all __PRIVATE_CIDR__ scram-sha-256|&\n\1- host all all 172.16.0.0/12 scram-sha-256|' patroni.yml.tpl
grep -c '172.16.0.0/12' patroni.yml.tpl    # 2
sudo docker compose --profile data up -d --build patroni
```

Run the `sed` once only. Postgres still listens on the tunnel address alone.

## 2. Cloudflare (dashboard)

Reuse the existing `enzo-ha` tunnel from the old pre-prod and copy its token
(`YOURDOMAIN` = `enzointeriors.co.uk`). Make sure no old pre-prod VM still runs
it, or traffic is split between old and new. Check these public hostnames, the
Access app and the IP rule (`docs/ha-guidebook.md` part 7):

| Hostname | Service |
|---|---|
| `enzo-ha-web.YOURDOMAIN` | `http://web:3000` |
| `enzo-ha-admin.YOURDOMAIN` | `http://admin:80` |
| `enzo-ha-portal.YOURDOMAIN` | `http://portal:80` |
| `enzo-ha-api.YOURDOMAIN` | `http://api:4000` |
| `enzo-ha-auth.YOURDOMAIN` | `http://api:4000` |
| `enzo-ha-media.YOURDOMAIN` | `http://haproxy:9000` |

## 3. Env files and images (laptop, Git Bash, Docker Desktop running)

```bash
cd "/d/NPATEL GROUP LTD/Projects/Enzo/Codebase"
DOMAIN=YOURDOMAIN TUNNEL_TOKEN=PASTE ADMIN_EMAIL=YOU@YOURDOMAIN sh scripts/ha-app-env.sh
```

Save `~/enzo-ha-new/infra/ha/app-secrets.env` in your password manager. It holds
the first admin's password. The token also lands in your shell history.

```bash
cd "/d/NPATEL GROUP LTD/Projects/Enzo/Codebase-haprep"
docker compose -f docker-compose.ha.yml --env-file ~/enzo-ha-new/infra/ha/env/app-node1.env --profile seed build
docker save enzo-ha-api enzo-ha-seed enzo-ha-web enzo-ha-admin enzo-ha-portal | gzip > ~/enzo-ha-new/enzo-ha-images.tar.gz
```

The web addresses are built into the images, so a changed domain means a rebuild.

## 4. Copy and start (node1 first)

From the laptop, still in `Codebase-haprep`. For node1 (for node2 use `.63` and
`app-node2.env`):

```bash
H=neel@10.20.0.62
ssh $H 'mkdir -p ~/app/infra/ha'
scp docker-compose.ha.yml $H:app/
scp infra/ha/haproxy.cfg $H:app/infra/ha/
scp ~/enzo-ha-new/infra/ha/env/app-node1.env $H:app/.env
scp ~/enzo-ha-new/enzo-ha-images.tar.gz $H:app/
```

On that VM:

```bash
cd ~/app && chmod 600 .env
sudo docker load -i enzo-ha-images.tar.gz
sudo docker compose -f docker-compose.ha.yml up -d --no-build
sudo docker compose -f docker-compose.ha.yml ps
```

Wait until api, web, admin and portal are `healthy` on node1, and check the
content import before starting node2:

```bash
sudo docker compose -f docker-compose.ha.yml logs seed | tail
```

## 5. Check, then make an Infra manager

1. `https://enzo-ha-api.YOURDOMAIN/health` answers, and the website and admin open.
2. Mail is caught, not sent. From the laptop:
   `ssh -L 8025:127.0.0.1:8025 neel@10.20.0.62` and, for node2,
   `ssh -L 8026:127.0.0.1:8025 neel@10.20.0.63`. A mail is on whichever node
   sent it: check http://localhost:8025 and http://localhost:8026.
3. Sign in to the admin as your `ADMIN_EMAIL` (the sign-in code is in Mailpit).
4. Settings › Users: invite a second email as any role, accept it from Mailpit.
5. On node1:

```bash
cd ~/app
sudo docker compose -f docker-compose.ha.yml --profile seed run --rm seed npm run auth:make-infra -- SECOND@EMAIL
```

6. Sign in as that second account: the Dashboard's Cluster card should show both app
   copies, a Leader and a standby, Redis and both MinIOs up.

## If something fails

`sudo docker compose -f docker-compose.ha.yml logs --tail 40 api` (or
`haproxy`, `cloudflared`). Remove secrets before pasting.

| Symptom | Likely cause |
|---|---|
| api: `no pg_hba.conf entry` | step 1's Patroni rebuild missing on the leader |
| api: cannot reach database, haproxy says servers DOWN | step 1's firewall line missing |
| Site loads, images do not | the `enzo-ha-media` hostname, or the content import failed |
