# HA Pre-Prod plan

How we build, migrate into and break-test a highly available copy of Enzo **beside** production, on its own URLs and branch, before production changes at all.

Status: plan. Nothing here is built yet. Production and the existing `pre-prod` stay as they are throughout.

---

## 1. Goal and pass criteria

Prove, with real production data, that:

| # | Claim | Measured by |
|---|---|---|
| G1 | Losing node 2 (whole machine) causes no data loss and under 60 s of errors | probe logs (§8.1) |
| G2 | Losing the database primary *process* fails over automatically, no data loss, under 60 s | probe logs |
| G3 | Losing node 1 (whole machine, witness with it) loses no data and is recovered by hand in under 30 min with the written runbook | stopwatch + probe |
| G4 | A network split never gives two primaries | probe + `patronictl list` |
| G5 | A deploy rolls one node at a time with zero failed requests | probe |
| G6 | Prod data moves across complete (row counts, files, logins, 2FA, documents) in a timed window | §7 checks |
| G7 | A backup restores into an empty machine | §8 T12 |

RPO (data lost) target: **0**. RTO (time down) targets as above. Anything that fails a criterion is fixed and the test is re-run before sign-off.

---

## 2. Environments and branches

| | Production | Pre-prod (today) | **HA pre-prod (new)** |
|---|---|---|---|
| Branch | `main` | `pre-prod` | **`ha-preprod`** |
| Compose | `docker-compose.yml` | `docker-compose.preprod.yml` | **`docker-compose.ha.yml`** (apps) + **`infra/ha/`** (data stack) |
| Machines | node 1 | node 1 | **node 1 + node 2 + witness** (own VMs) |
| Tunnel | prod tunnel | prod/preprod | **own tunnel `enzo-ha`** |
| Hosts | live hosts | `PREPROD_*_HOST` | **`ha-web.`, `ha-admin.`, `ha-portal.`, `ha-api.`, `ha-auth.`, `ha-media.`** on `enzo.client.npatelgroup.ltd` |
| Data | live | its own | **copy of prod** (§7), wiped after (§10) |

Branch flow:
- Code changes (§5) go `feature/ha-*` → PR → `develop` as usual. They are safe on one instance too, so they don't wait for HA.
- `ha-preprod` is long-lived like `pre-prod`: cut from `develop`, updated by merging `develop` into it. Nothing is committed on it directly except by PR.
- Infra files (`docker-compose.ha.yml`, `infra/ha/`) also land through `develop`. Add both to `.github/strip-for-release.sh` until HA goes to production, so `main` stays clean.
- The rule "change `docker-compose.yml` and `docker-compose.preprod.yml` together" becomes all three files.

---

## 3. Layout

```
                    Cloudflare (tunnel enzo-ha, WAF IP allowlist)
                      │                         │
        ┌─────────────┴─────────┐   ┌───────────┴───────────┐
        │ NODE 1 (current PVE)  │   │ NODE 2 (new PVE)      │
        │                       │   │                       │
        │ VM ha-app-1           │   │ VM ha-app-2           │
        │  web admin portal api │   │  web admin portal api │
        │  cloudflared  HAProxy │   │  cloudflared  HAProxy │
        │  seed (runs here only)│   │                       │
        │                       │   │                       │
        │ VM ha-data-1          │   │ VM ha-data-2          │
        │  Postgres+Patroni ◄───┼───┼─► Postgres+Patroni    │  sync replication
        │  etcd ◄───────────────┼───┼─► etcd                │  votes
        │  Redis+Sentinel ◄─────┼───┼─► Redis+Sentinel      │
        │  MinIO ◄──────────────┼───┼─► MinIO               │  site replication
        │                       │   │                       │
        │ VM ha-witness         │   │                       │
        │  etcd  Sentinel       │   │                       │
        │  corosync-qnetd       │   │                       │
        └───────────────────────┘   └───────────────────────┘
   Private link between nodes: VLAN or WireGuard. Data VMs have no public ports.
```

Why each choice:
- **Two VMs per node (app / data):** a Coolify redeploy can never restart the database.
- **One app copy per node:** either node alone serves the whole site.
- **HAProxy on each app VM:** apps keep one `DATABASE_URL`, `REDIS_URL`, `S3_ENDPOINT` (all `localhost`). HAProxy finds the current primary:
  - Postgres: HTTP check on Patroni REST `:8008/primary`.
  - Redis: `tcp-check send "INFO replication"` / `expect string role:master`. **No API code change** (the API uses a plain `ioredis` URL in `core/rate-limit.ts`).
  - MinIO: prefer local, fall back to the other node.
- **MinIO site replication (two single-node MinIOs):** same S3 API and tooling as prod today, survives either node. Replication is asynchronous, so an upload in the last seconds before a node dies can be lost; T9 measures it. (Garage needs a quorum the witness-on-node-1 layout can't give.) Check MinIO's current licence before building.
- **Witness on node 1 for now:** costs nothing and lets us build and rehearse. Known limit: losing node 1 loses 2 of 3 votes, so G3 is a manual recovery. Moving the witness to a £3–5 VPS later makes G3 automatic with no rebuild (add an etcd member, remove the old one).
- **Coolify:** add `ha-app-1` and `ha-app-2` as servers to a Coolify, one application per server, both tracking `ha-preprod` with `docker-compose.ha.yml`. Coolify is only needed to deploy, not to serve. The data stack is plain `docker compose` over SSH, not Coolify (Coolify's Postgres can't replicate).

Sizing to check first: node 2 RAM for app VM + data VM; disk type (SSD) and link speed between nodes (sync replication waits on it every write).

---

## 4. Data stack settings that matter

| Piece | Setting | Why |
|---|---|---|
| Postgres | **same major (16)** as prod | `pg_restore` and later replication |
| Patroni | `synchronous_mode: true`, `synchronous_mode_strict: false` | zero loss while both are up; if the replica dies, the primary keeps writing instead of freezing |
| Patroni | `maximum_lag_on_failover` small, `use_pg_rewind: true` | an old primary rejoins as a replica |
| Patroni | WAL archive + backups with **pgBackRest** to an off-site repo | G7, point-in-time restore |
| etcd | 3 members, TLS + client certs | consensus traffic is not open |
| Redis | `requirepass`, `masterauth`, Sentinel `auth-pass`, quorum 2 | |
| MinIO | own root creds per node, replication user, TLS on the link | |
| All | listen on the private link only | no public exposure |

Files: `infra/ha/data/docker-compose.yml`, `patroni.yml`, `haproxy.cfg` (shared by both app VMs), `sentinel.conf`, `.env.example` (names only). Secrets live in the VMs' env files, never in git.

---

## 5. Code changes (Phase 1)

Small, each its own `feature/ha-*` PR into `develop`, each with a test.

| Change | How | Notes |
|---|---|---|
| Socket.IO across nodes | `@socket.io/redis-adapter` on the existing Redis | chat, `data:changed`, `notification:new` reach users on the other node. One new dependency, justified. |
| Timers run once | wrap each tick in `pg_try_advisory_lock(<id>)` | no new dependency. Known timers: `modules/infra` (InfraWatch), `quote-maker/designs.ts` (purge); audit for LowStockWatch, newsletter resume, access-log purge, any `setTimeout` loops. The daily digest already claims by conditional UPDATE. |
| Seed and migrate once | `seed` service only in node 1's deploy (compose profile) | node 2 never runs `migrate deploy` |
| Readiness | `/health` checks DB + Redis; HAProxy/tunnel use it | confirm what `/health` checks today |
| Alert dedup | **leave in memory for now** | shortcut: each node dedups alone, so up to 2× alert emails; move to Redis if it annoys |

Also confirm `RealtimeService` and the 15-minute message email (`CacheService`) work with Redis set, which they should.

---

## 6. Security and safety (prod data in a test env)

The copy holds real client data. Controls:

1. **Access:** Cloudflare WAF rule blocks every `ha-*` host unless the source IP is on an allowlist. `X-Robots-Tag: noindex`; site status stays `coming_soon`.
2. **Nothing leaves:** `SMTP_HOST` points at a Mailpit container. This catches every customer email, alert, digest, newsletter resume and invite. Leave `GOOGLE_*`, `GOOGLE_GMAIL_REDIRECT_URI` and `VAPID_*` **unset** (no calendar writes, no Gmail, no push). After restore, `DELETE FROM push_subscriptions`.
3. **Secrets:** `APP_ENCRYPTION_KEY` = prod's value (the test must prove 2FA secrets decrypt). Everything else is new: `JWT_SECRET`, `ALERT_SHARED_SECRET`, DB / Redis / MinIO passwords. Store them in Coolify / VM env, never in git or chat.
4. **Prod access for the copy:** a read-only Postgres role and a read-only MinIO user, created for the copy and deleted after.
5. **Transfer:** the dump goes node to node over the private link or `scp`, never through a third party; deleted after restore.
6. **Teardown:** §10. Record the test copy in the activity log; the processor terms already cover it, but don't keep it.
7. **Run `/security-review`** on each Phase 1 PR and on `infra/ha/` before it is used.

---

## 7. Migration rehearsal from prod

Do it twice. The first run finds problems; the second is timed and becomes the cutover estimate.

**Before**
- Off-site prod backup taken and **test-restored**.
- HA data stack healthy: `patronictl list` (1 leader, 1 sync standby), Sentinel sees both, MinIO replication status OK.

**Copy (prod keeps running, nothing is paused in rehearsal)**
```bash
# on prod node, read-only role
pg_dump -Fc -d "$PROD_READONLY_URL" -f enzo.dump
# includes _prisma_migrations, so migrate deploy won't re-run anything
pg_restore --no-owner -d "$HA_URL_VIA_HAPROXY" enzo.dump

mc mirror --preserve prod/<public-bucket>  ha1/<public-bucket>
mc mirror --preserve prod/<private-bucket> ha1/<private-bucket>
# site replication carries them to ha2
```

**Check (write each result down)**
| Check | Pass |
|---|---|
| `npx prisma migrate status` | up to date, nothing pending |
| row count per table, prod vs HA (one SQL script over `pg_stat_user_tables` + exact `count(*)`) | equal (prod changes made since the dump excepted) |
| `mc diff` per bucket, prod vs ha1 and ha1 vs ha2 | no differences |
| staff sign-in with password + authenticator code | works (proves `APP_ENCRYPTION_KEY`) |
| client portal sign-in | works |
| open a document, an invoice PDF, a CMS image, the public site | all load |
| chat message between a user on node 1 and one on node 2 | delivered live |
| Mailpit | the emails that should have gone, and only to Mailpit |

**Timed run** — simulate the real cutover: stop the HA API, final `pg_dump`/`pg_restore`, final `mc mirror`, start, checks. Record minutes. That plus a margin is the production maintenance window.

---

## 8. Failure tests

### 8.1 Probes running during every test
- **Availability:** `curl` `ha-api…/health` every second, log status + timestamp. Errors per test = RTO.
- **Data loss:** in a separate database `ha_probe` (not the app schema), a loop inserts `(id serial, at timestamptz)` through HAProxy and logs each acknowledged id. After the test: every acknowledged id must exist. Missing ids = RPO > 0 = fail.
- **Split brain:** after each test, `patronictl list` shows exactly one leader and probe ids never fork.

### 8.2 Tests
Run in order. Before each one: everything green. After: recover, confirm green, write result.

| # | Do | Expect | Pass |
|---|---|---|---|
| T1 | stop VM `ha-app-2` | tunnel drops its connector; all traffic on app-1 | < 30 s errors |
| T2 | stop VM `ha-app-1` (data VMs stay) | traffic on app-2; app-2's HAProxy still reaches primary on data-1 | < 30 s errors |
| T3 | stop Postgres on `ha-data-2` (replica) | primary keeps writing alone; Patroni marks no sync standby | 0 errors, 0 loss |
| T4 | stop Postgres on `ha-data-1` (primary process; etcd still up) | Patroni promotes data-2 automatically; HAProxy follows | < 60 s, 0 loss (**G2**) |
| T5 | restart data-1 after T4 | rejoins as replica via `pg_rewind` | sync standby again |
| T6 | power off **node 2** (both VMs) | node 1 + witness keep quorum; primary on node 1 | < 60 s, 0 loss (**G1**) |
| T7 | power off **node 1** (app-1, data-1, witness) | site down, DB has no quorum. Run the **manual runbook**: force etcd on data-2 to a 1-member cluster, start Patroni, confirm leader, point check | recovered < 30 min, 0 loss (**G3**). Then rebuild node 1's members and re-add. |
| T8 | cut the link between nodes (firewall drop) | node 1 side (with witness) keeps primary; node 2 Patroni demotes, refuses writes | one leader only (**G4**) |
| T9 | stop MinIO on data-1 during uploads | uploads/downloads served by data-2; after restart replication catches up | `mc diff` clean; note any object lost |
| T10 | stop Redis primary | Sentinel promotes; HAProxy follows; rate limits and sockets continue | < 30 s |
| T11 | deploy a new `ha-preprod` build: app-1 first, then app-2 | probe sees no errors | 0 errors (**G5**) |
| T12 | restore pgBackRest backup + bucket copy into an empty VM | app boots on it, checks of §7 pass | restore works, time recorded (**G7**) |
| T13 | leave running 24 h across 08:00 | one daily digest in Mailpit; purge/watch timers ran once | no duplicates |
| T14 | reboot every VM one at a time | cluster returns to green unattended | no manual step |

Write T7's runbook **before** running T7, follow it word for word, fix the runbook, run again.

---

## 9. Phases and gates

| Phase | Work | Gate to move on |
|---|---|---|
| P0 Prep | Prod backup verified off-site; node 2 installed; Proxmox cluster + QDevice (witness VM); private link; VMs created; DNS + tunnel `enzo-ha` + WAF rule; branch `ha-preprod` | restore of prod backup works; nodes see each other |
| P1 Code | §5 PRs into `develop` (+ tests, `/security-review`); merge `develop` → `ha-preprod` | CI green, `test:db` green |
| P2 Data stack | `infra/ha/` built and started on data-1, data-2, witness | `patronictl list` healthy, Sentinel healthy, MinIO replication OK |
| P3 Apps | `docker-compose.ha.yml` deployed to app-1 (with seed) and app-2 from Coolify; Mailpit; WAF | empty-DB smoke test passes on both nodes |
| P4 Migration | §7 twice | all checks pass; window timed |
| P5 Break it | §8 T1–T14 | all pass, or fixed and re-run |
| P6 Sign-off | short report: results table, timings, runbooks, open issues | owner agrees |
| P7 Before prod | move witness to a VPS (makes G3 automatic) and re-run T6, T7, T8; second ISP planned | — |
| P8 Prod cutover | separate plan, written from P4's timed run: notice, maintenance window, final copy, switch the tunnel to the HA nodes, keep old Postgres/MinIO stopped but intact 2 weeks as rollback | — |

---

## 10. Teardown after sign-off

- Drop the HA databases and empty the HA buckets (prod PII), or wipe the data VMs.
- Delete the prod read-only Postgres role and MinIO user, the dump files, and Mailpit's store.
- Keep `infra/ha/`, compose, runbooks and the report; they are the production build.

---

## 11. Decided and still open

Decided: separate branch `ha-preprod` and `ha-*` hosts; 2 nodes + witness on node 1 for now; Patroni sync (non-strict); Redis and Postgres routed by HAProxy (no app code for either); MinIO site replication; Mailpit catches all mail; prod data copied, then wiped.

Open:
- Exact host names and whether `enzo.client.npatelgroup.ltd` is the right parent.
- Node 2 hardware (RAM, SSD, NIC) and the link between nodes.
- What `/health` checks today; full list of timers.
- MinIO licence / version; pgBackRest off-site repo location (must be UK/EU, add to `lib/legal.ts` if it is a new provider).
- Who runs T7's manual recovery if it happens for real before the witness moves.
