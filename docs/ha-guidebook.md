# Enzo HA guidebook

One book, in build order. Each part ends with a **Done when** check. Values marked **verify** were not confirmed on the live system.

Status today: parts 1 to 6 are built and running on the HA pre-prod (mock data). Parts 7 (prod data), 8 (dashboard) and 9 onward are still to do.

---

## 0. Scope and the "prod as it is today" rule

- Production is `main` (v3.7.x). Its code has **no inventory and no 2D quote maker** (no `modules/inventory`, `modules/quote-maker`, no inventory in the admin) and **none of the HA code** (no Socket.IO Redis adapter, no `DatabaseService.once()` lock).
- Its database schema **does** hold every migration up to `40_newsletter_blocks`, including the inventory and quote-maker tables, unused. So `develop` and `main` share one schema and a prod dump restores cleanly into either.
- `ha-preprod` today is cut from `develop`, so it still contains the inventory and quote-maker code. To test "prod as it is" with HA:
  1. New branch from `main`: `git checkout -b ha-preprod-prod origin/main`.
  2. Bring in the HA files only: `git checkout origin/ha-preprod -- infra/ha docker-compose.ha.yml .env.ha.example`.
  3. Cherry-pick the Phase 1 code (PR 171: Redis adapter, `once()` lock, websocket-only sockets).
  4. Build the images from that branch. Retire the old `ha-preprod` branch name only with your approval, since that is a non-fast-forward change.
- Nothing in this book adds inventory or the quote maker.

---

## 1. Machines and addresses

| Machine | Where | LAN IP | WireGuard IP | Size |
|---|---|---|---|---|
| Proxmox `npg` (node 1, **production host**) | cluster `npg-cluster` | 10.20.0.10 | n/a | n/a |
| Proxmox `npg-ha` (node 2) | cluster `npg-cluster` | 10.20.0.11 | n/a | 12 GB, 4 cores |
| VM 201 `ha-app-1` | node 1 | 10.20.0.41 | 10.99.0.11 | 2 vCPU, 4 GB, 40 GB |
| VM 202 `ha-data-1` | node 1 | 10.20.0.42 | 10.99.0.21 | 2 vCPU, 4 GB, 60 GB |
| VM 203 `ha-witness` | node 1 | 10.20.0.45 | 10.99.0.31 | 1 vCPU, 1 GB, 10 GB |
| VM 204 `ha-app-2` | node 2 | 10.20.0.43 | 10.99.0.12 | 2 vCPU, 4 GB, 40 GB |
| VM 205 `ha-data-2` | node 2 | 10.20.0.44 | 10.99.0.22 | 2 vCPU, 4 GB, 60 GB |

Never touch VMs 100 to 107 and 200 (production and others). Size `ha-data-*` disks from the real prod DB and file sizes before the real copy (`qm resize <id> scsi0 +NG`, then grow the filesystem).

### 1.1 Proxmox cluster (done)
```bash
pvecm create npg-cluster --link0 10.20.0.10      # node 1
pvecm add 10.20.0.10 --link0 10.20.0.11          # node 2
pvecm status                                     # Nodes: 2, Quorate: Yes
```
`/etc/hosts` on each node must map its short hostname to its 10.20.0.x address before this. With 2 votes, either node failing loses cluster quorum for all VMs. Emergency override: `pvecm expected 1`. The QDevice fix is in part 9.

### 1.2 Cloud-init template and clones (done; repeat per node)
```bash
cd /var/lib/vz/template/iso
wget https://cloud.debian.org/images/cloud/bookworm/latest/debian-12-genericcloud-amd64.qcow2 \
     https://cloud.debian.org/images/cloud/bookworm/latest/SHA512SUMS
grep debian-12-genericcloud-amd64.qcow2 SHA512SUMS | sha512sum -c -        # must say OK
qm create 9000 --name debian12-template --memory 2048 --cores 2 --net0 virtio,bridge=vmbr0 \
  --scsihw virtio-scsi-pci --ostype l26 --agent enabled=1 --serial0 socket --vga serial0
qm importdisk 9000 /var/lib/vz/template/iso/debian-12-genericcloud-amd64.qcow2 local-lvm
qm set 9000 --scsi0 local-lvm:vm-9000-disk-0,discard=on,ssd=1 --ide2 local-lvm:cloudinit \
  --boot order=scsi0 --ciuser debian
qm template 9000
qm clone 9000 201 --name ha-app-1 --full --storage local-lvm
qm set 201 --cores 2 --memory 4096 --ipconfig0 ip=10.20.0.41/24,gw=10.20.0.1 \
  --nameserver 10.20.0.1 --sshkeys /root/ha_key.pub --onboot 1
qm resize 201 scsi0 40G
```
Template ID `9000` on node 1, `9001` on node 2 (no shared storage). Node 2 clones are 204 and 205. Cloud-init applies the SSH key on **first boot only**, so set it before `qm start`. A key with a passphrase is refused.

**Done when** `ssh -i %USERPROFILE%\.ssh\enzo_ha debian@10.20.0.41` (and .42 to .45) logs in.

---

## 2. Base setup on every VM (all five)

```bash
sudo apt-get update && sudo apt-get install -y qemu-guest-agent chrony ufw wireguard ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker debian
sudo systemctl enable --now qemu-guest-agent chrony
chronyc tracking            # "Leap status: Normal" and a small offset (verify; not checked yet)
```
Optional on the 4 GB app VMs: a 4 GB swap file (`sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo /sbin/swapon /swapfile`; add it to `/etc/fstab`). `swapon` is not on `debian`'s PATH, hence the full path.

---

## 3. Encrypted private network (WireGuard, 10.99.0.0/24)

Your LAN is `10.20.0.0/24`, so the mesh uses a different range. Per VM:
```bash
wg genkey | sudo tee /etc/wireguard/priv | wg pubkey | sudo tee /etc/wireguard/pub
sudo chmod 600 /etc/wireguard/priv
```
`/etc/wireguard/wg0.conf` (example for `ha-data-1`; repeat the `[Peer]` block for the other four, each with that VM's public key, its own `10.99.0.x/32` and its LAN `Endpoint`):
```ini
[Interface]
Address = 10.99.0.21/24
ListenPort = 51820
PrivateKey = <contents of /etc/wireguard/priv on this VM>

[Peer]                       # ha-data-2
PublicKey = <its /etc/wireguard/pub>
AllowedIPs = 10.99.0.22/32
Endpoint = 10.20.0.44:51820
PersistentKeepalive = 25
```
```bash
sudo systemctl enable --now wg-quick@wg0
sudo wg show                                  # 4 peers, recent handshakes
for ip in 11 12 21 22 31; do ping -c 2 10.99.0.$ip; done
```
Private keys never leave their VM. Only read the `pub` halves.

---

## 4. Firewall (ufw) on every VM

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from 10.20.0.0/24 to any port 22 proto tcp       # SSH from the LAN
sudo ufw allow from 10.20.0.0/24 to any port 51820 proto udp    # WireGuard
sudo ufw allow in on wg0                                        # everything on the mesh
sudo ufw enable
```
On **both data VMs** also allow each MinIO to reach its own published address from Docker's bridge (needed for site replication; without it `mc admin replicate add` times out):
```bash
sudo ufw allow from 172.16.0.0/12 to <this VM's 10.99.0.x> port 9000 proto tcp
```
Docker publishes ports around ufw. So every published data port in the compose must bind to the `10.99.0.x` address, never `0.0.0.0`.
**Never** open any port on your router. cloudflared dials out. The only inbound rules are LAN-side.

---

## 5. Data stack (ha-data-1, ha-data-2, ha-witness)

Files: `infra/ha/data/` and `infra/ha/certs/`. Deploy to `/home/debian/ha/data` on each data VM.

### 5.1 Certificates (once, on your PC, offline)
```bash
sh infra/ha/certs/gen-certs.sh        # makes ca + per-node certs in infra/ha/certs/out/
```
Keep `ca.key` off every server and back it up. Node certs last 825 days (calendar a rotation). Copy only each node's own cert files plus `ca.crt` to that VM.

### 5.2 `.env` per data VM (mode 600; copy `infra/ha/data/.env.example`)
| Variable | ha-data-1 | ha-data-2 | ha-witness |
|---|---|---|---|
| `NODE_NAME` | data-1 | data-2 | witness |
| `NODE_IP` | 10.99.0.21 | 10.99.0.22 | 10.99.0.31 |
| `REDIS_ROLE` | master | replica | n/a |
| `WITNESS_IP` | 10.99.0.31 | 10.99.0.31 | 10.99.0.31 |
| `PRIVATE_CIDR` | 10.99.0.0/24 | same | same |
| `CERT_DIR` | path to that node's certs | same | same |

Secrets, **identical on both data VMs**: `PG_SUPERUSER_PASSWORD`, `PG_REPLICATION_PASSWORD`, `PG_REWIND_PASSWORD`, `PATRONI_REST_PASSWORD`, `REDIS_PASSWORD`, `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `APP_DB_USER`, `APP_DB_PASSWORD`, `APP_DB_NAME`. Generate each with `openssl rand -hex 24`. Store them in `C:\Users\mrnee\enzo-ha-work\` outside git. Never paste them into chat or commits.

### 5.3 Start order
```bash
cd /home/debian/ha/data
sudo docker compose up -d etcd                 # all three VMs first; wait for quorum
sudo docker compose up -d patroni              # data-1 first, then data-2
sudo docker compose up -d redis sentinel       # data VMs; witness runs sentinel only
sudo docker compose up -d minio                # data VMs
```
(Service names: check `infra/ha/data/docker-compose.yml` and README.) After MinIO is up on both, run the site-replication setup once, using the `mc` binary inside the MinIO image, since `minio/mc` images did not pull:
```bash
sudo docker run --rm --network host --env-file /tmp/minio.env \
  -v /tmp/setup-minio.sh:/s.sh:ro --entrypoint sh bitnamilegacy/minio:2025.4.22 \
  -c 'export PATH=$PATH:/opt/bitnami/minio-client/bin; sh /s.sh'
```

### 5.4 Checks (all must pass)
```bash
sudo docker exec $(sudo docker ps -qf name=patroni) patronictl list      # Leader + Sync Standby, lag 0
curl -s -o /dev/null -w "%{http_code}\n" http://10.99.0.21:8008/primary  # 200 on primary
curl -s -o /dev/null -w "%{http_code}\n" http://10.99.0.22:8008/primary  # 503 on standby
redis-cli -h 10.99.0.21 -a "$REDIS_PASSWORD" info replication            # role:master, 1 replica
sudo docker exec <sentinel container> redis-cli -p 26379 sentinel masters  # master = 10.99.0.21
```
MinIO: upload a file to node 1, see it on node 2, delete it, see it vanish.

---

## 6. App stack (ha-app-1, ha-app-2)

Files: `docker-compose.ha.yml`, `infra/ha/haproxy.cfg`, `.env.ha.example`. Copy the repo (branch from part 0) to `~/ha` on both VMs.

### 6.1 What runs on each app VM
`haproxy` (finds the Patroni primary, Redis master and local MinIO), `api`, `web`, `admin`, `portal`, `cloudflared`, `mailpit` (catches all mail). On **app-1 only**, a one-shot `seed` (content import, `prisma migrate deploy`) behind the `seed` profile.

### 6.2 `.env` (`~/ha/.env`, mode 600)
| Variable | Value | Source |
|---|---|---|
| `COMPOSE_PROFILES` | `seed` on app-1, empty on app-2 | fixed |
| `LOCAL_DATA_IP` / `REMOTE_DATA_IP` | this node's data VM / the other's (10.99.0.x) | fixed |
| `DATA1_IP`, `DATA2_IP` | 10.99.0.21, 10.99.0.22 | fixed |
| `REDIS_PASSWORD`, `APP_DB_USER`, `APP_DB_PASSWORD`, `APP_DB_NAME` | same as data `.env` | data stack |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | the `enzo-app` MinIO service user (not root) | made by `setup-minio.sh` |
| `JWT_SECRET` | **identical on both app VMs**; any new value (a new one only signs everyone out) | `openssl rand -hex 32` |
| `APP_ENCRYPTION_KEY` | **identical on both**. For a faithful prod copy, use **prod's key**, or staff 2FA secrets and Gmail/Calendar tokens will not decrypt | you supply it; I do not read it from prod |
| `REVALIDATE_SECRET`, `ALERT_SHARED_SECRET` | identical on both | `openssl rand -hex 32` |
| `TUNNEL_TOKEN` | the `enzo-ha` tunnel token, same on both | `C:\Users\mrnee\enzo-ha-work\tunnel.env` |
| `WEB_PUBLIC_URL` | `https://enzo-ha-web.enzointeriors.co.uk` | fixed |
| `ADMIN_URL` / `PORTAL_URL` | `https://enzo-ha-admin.…` / `https://enzo-ha-portal.…` | fixed |
| `API_PUBLIC_URL` | `https://enzo-ha-api.enzointeriors.co.uk` | fixed |
| `MEDIA_BASE_URL` | `https://enzo-ha-media.enzointeriors.co.uk/enzo-public` (**must end `/enzo-public`**) | fixed |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | test admin; ignored once prod users are copied in | you choose |
| `ALERT_TO` | empty for now | n/a |
| `DISABLE_2FA` | `true` **on HA pre-prod only**; **never in production** | test-only |

Nothing is set for `GOOGLE_*` or `VAPID_*`: Google and push stay off. Real client data is never emailed (Mailpit catches all).

### 6.3 Build and start
```bash
cd ~/ha
sudo docker compose -f docker-compose.ha.yml --env-file .env build
sudo docker compose -f docker-compose.ha.yml --env-file .env up -d      # app-1 first (runs seed), then app-2
sudo docker compose -f docker-compose.ha.yml --env-file .env ps
```
The API image runs `prisma migrate deploy` at start on both nodes. Prisma takes a lock and migrations only add, so this is safe.

**Done when** on both VMs all containers are healthy, `curl -s localhost:4000/health` (inside the api network) returns 200, and the public API URL returns 200 on `/content/site`.

---

## 7. Cloudflare (configured; here is how to rebuild it)

Account **NPATEL GROUP LTD**, zone `enzointeriors.co.uk`. Production tunnels `enzo-tunnel` and `npatelgroupltd-primary` are never touched.

1. **Tunnel** (Zero Trust › Networks › Tunnels): create `enzo-ha`, remotely-managed, copy the token into both app `.env` files. Run cloudflared on both app VMs with the same token.
2. **Public hostnames** (tunnel config), all on `enzointeriors.co.uk`:

| Hostname | Service |
|---|---|
| `enzo-ha-web` | `http://web:3000` |
| `enzo-ha-admin` | `http://admin:80` |
| `enzo-ha-portal` | `http://portal:80` |
| `enzo-ha-api` and `enzo-ha-auth` | `http://api:4000` |
| `enzo-ha-media` | `http://haproxy:9000` |

   Anything unmatched returns 404. Service names resolve inside the compose network.
3. **DNS**: six proxied CNAMEs, `enzo-ha-<name>` → `<tunnel-id>.cfargotunnel.com`. Use these single-level names. Third-level names (such as `ha.enzo.client.…`) are not covered by the free certificate.
4. **Access gate, created before the DNS records**: an Access app covering `enzo-ha-web`, `enzo-ha-admin`, `enzo-ha-portal`, policy "allow email neel.patel@npatelgroup.ltd", 24 h session. The api, auth and media hosts are not behind Access (browser cross-host calls cannot pass a login page); they rely on the API's own login and the IP rule.
5. **IP lock (WAF custom rule, zone ruleset `http_request_firewall_custom`)**: action Block, expression
   `(starts_with(http.host, "enzo-ha-") and ip.src ne 193.237.196.213)`. If your public IP changes, update it or you are locked out.
6. **Noindex**: add a response header rule `X-Robots-Tag: noindex` for `enzo-ha-*` (not done yet; Access already keeps crawlers off the three UI hosts).
7. Leave the zone's SSL mode alone (it affects other sites). Bypass cache for `enzo-ha-api`.

**Done when** web, admin and portal return 302 to the Access login from your IP, and a request from any other IP is blocked.

---

## 8. Migrating production data (the real test)

Scripts: `infra/ha/migrate/` (PR 174; they were removed from `ha-preprod`, so copy them from `develop`). Prod keeps running; it only gets two **read-only** users.

### 8.1 On production (VM 106, Coolify containers; host and ports **verify**)
Run once, then paste back only host and port:
```sql
-- in prod Postgres (psql as the existing superuser)
CREATE ROLE ha_ro LOGIN PASSWORD '<new random>';
GRANT CONNECT ON DATABASE <db> TO ha_ro;
GRANT USAGE ON SCHEMA public TO ha_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ha_ro;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO ha_ro;
```
```bash
# prod MinIO, using an mc binary (alias "prod"), read-only user
mc admin user add prod ha-ro '<new random>'
mc admin policy attach prod readonly --user ha-ro
```
Before copying, take a fresh prod backup **and test-restore it** somewhere harmless.

### 8.2 Copy (run from ha-app-1 or a shell that reaches prod and ha-data-1)
1. `copy-db.sh`: `pg_dump` prod (including `_prisma_migrations`) → `pg_restore --no-owner --role=<APP_DB_USER> --exit-on-error` into the HA primary → empties `push_subscriptions` (devices of real people) → sets the site to coming soon. Prints elapsed seconds. Repeatable.
2. `copy-files.sh`: `mc mirror --preserve` both buckets prod → ha-data-1; site replication carries them to ha-data-2; then `mc diff` prod↔ha1 and ha1↔ha2, failing on any difference.
3. `check.sh`: exact row counts per table, prod vs HA, ignoring `push_subscriptions`. Fails on any difference.
4. Restart the API on both nodes so it re-reads the data. Then check logins by password (2FA is off), a client portal login, a document download and an invoice PDF.
5. Run steps 1 to 3 **twice**. The first finds problems, the second is timed, and that time sets the maintenance window for the real cutover.

Notes: rows created on prod after the dump are not in the copy, which is fine for a rehearsal. Prod's `APP_ENCRYPTION_KEY` is required for 2FA, Gmail and Calendar tokens to decrypt. If you skip it those entries become unreadable, but the rest of the data is intact.

**Done when** `check.sh` exits 0 twice and spot-checks pass.

---

## 9. Quorum witness and the weak points

- **Witness on node 1 (now)**: etcd and Sentinel run on `ha-witness`, which lives on node 1. Losing node 1 loses 2 of 3 votes, so DB promotion is **manual** until the witness moves to a £3 to £5 VPS (add the new etcd member, remove the old one; no rebuild).
- **Proxmox QDevice**: `apt install corosync-qnetd` on a machine **off node 1**, `apt install corosync-qdevice` on both nodes, `pvecm qdevice setup <witness-ip>` on node 1. This changes the quorum of your whole production cluster, so do it in a quiet hour only.
- **One ISP, one room**: HA protects against hardware failure only. Plan a second ISP or 4G/5G failover, plus off-site backups (pgBackRest to a UK/EU repo; add any new provider to `lib/legal.ts`).
- **Known review findings to fix before real client data**: Patroni and etcd share one certificate and etcd has no RBAC; check `local all all trust` in `patroni.yml.tpl`; Sentinel has no password; node certs expire in 825 days; rotate the MinIO `S3_SECRET_ACCESS_KEY` that appeared in a session log.

---

## 10. Infra manager: Cluster dashboard (to build)

New pane **Settings › Cluster**, visible to **Infra only** (Admin and Editor get 403), read-only. Hidden unless `DATA1_IP` and `DATA2_IP` are set, so single-node prod is unchanged. Additive migration for history. Built as one PR off `develop`, with an RBAC test added to `infra.db.test.ts`.

### 10.1 Load per deployment
Each API instance writes a heartbeat every 15 s: instance name, uptime, CPU (`process.cpuUsage`), `os.loadavg`, memory, event-loop lag, requests per minute and p95 latency (from the access middleware). The dashboard reads all heartbeats, so you see app-1 and app-2 side by side. No Docker socket is mounted (that would be root-equivalent). Per-VM CPU and RAM come from the same heartbeat.

### 10.2 Sync status (what each source gives)
| Layer | Source | Shows |
|---|---|---|
| Postgres | Patroni REST `http://10.99.0.2x:8008/cluster` + on the primary `SELECT client_addr, state, sync_state, pg_wal_lsn_diff(sent_lsn, replay_lsn) AS bytes_behind, replay_lag FROM pg_stat_replication;` | who is leader, timeline, lag in bytes and seconds, sync state |
| Redis | `INFO replication` on both and `SENTINEL master <name>` (**verify master name**) | master, replica link up/down, `master_repl_offset` minus replica offset |
| MinIO | `mc admin replicate status` for config health; for backlog, the Prometheus metrics endpoint on each node bound to the mesh (pending count and bytes — **verify exact metric names**), with a fallback that compares object count and bytes per bucket on both sites (service user, cached 5 min) | objects and bytes still pending, mismatches |

"After a node was off for hours": a returning Postgres replica shows `bytes_behind` shrinking to 0, and a returning Redis replica shows the offset gap closing. MinIO shows the pending count falling. The UI shows each as a progress bar with an estimated time to catch up, based on the last few samples.

### 10.3 History and alerts
A `cluster_samples` table (additive migration) stores one row per minute per source for 48 h, purged hourly. The graphs read from it. A `[ERROR]` alert (existing alert service) fires when: no sync standby, lag over a threshold for 5 minutes, a Redis replica down, or MinIO pending growing for 15 minutes.

### 10.4 Security
Read-only credentials only; allow-listed fields in responses (no passwords, keys or hostnames beyond node names); no write or control actions in this PR. Switchover and drain buttons come later, with password re-auth, an activity log entry and a `[SECURITY]` alert.

---

## 11. Break tests (after parts 6 to 8)

Stop only `ha-*` VMs 201 to 205, one test at a time, from the Proxmox UI (Shutdown for clean, Stop for crash). Keep `probe-http.sh` and `probe-data.sh` (in `infra/ha/tests/`) running **from your PC**, which is the only IP allowed through the lock.

| # | Stop | Expect |
|---|---|---|
| 1 | app-2 (204) | site stays up; a few failed requests at most |
| 2 | app-1 (201), after restarting app-2 | same from the other side |
| 3 | data-2 (205), the standby | site stays up; primary keeps writing |
| 4 | data-1 (202), the primary | Patroni promotes data-2 in 10 to 30 s; no acknowledged write lost |
| 5 | kill the Patroni container only | same automatic failover |
| 6 | node 2 fully (204 + 205) | site stays up from node 1; no loss |
| 7 | node 1 fully (201 + 202 + 203), **last** | writes stop; manual recovery with the T7 runbook (**etcd steps unverified**) |

After each: create a record during the stop, restart, wait for lag 0, confirm the records, clients and a document download. Never power off a Proxmox host.

---

## 12. Going to production (separate plan)

Write it from the timed run in part 8: notice to staff, maintenance window, stop the API, final dump and restore, final file sync, set the three data pointers (`DATABASE_URL`, `REDIS_URL`, `S3_ENDPOINT` via the local HAProxy), switch the production tunnel hostnames to the HA app nodes, run the checks. Keep the old Postgres and MinIO containers **stopped but intact for two weeks** as rollback (revert the three pointers). `DISABLE_2FA` must not exist in production, and the production `.env` keeps its own secrets.

---

## 13. Order of work

1. Decide the branch base (part 0) and rebuild the app images from it.
2. Fix the security findings (part 9) and merge the fixes.
3. Create the prod read-only users, back up and test-restore (8.1).
4. Run the migration twice and timed (8.2).
5. Build the Cluster dashboard (part 10) so sync is visible during the tests.
6. Run break tests 1 to 6, then 7.
7. Move the witness to a VPS and add the QDevice (part 9).
8. Second ISP, off-site backups, then the production cutover plan (part 12).
