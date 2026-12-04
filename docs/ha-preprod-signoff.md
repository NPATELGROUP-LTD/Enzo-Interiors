# HA pre-prod sign-off report

Status: **template**. No test has been run yet; every result below is blank. Fill it in from `infra/ha/tests/README.md` as each test finishes. Sign-off needs every goal G1-G7 to pass (or be fixed and re-run).

## 1. Goals (docs/ha-preprod-plan.md §1)

| # | Claim | Target | Measured | Pass? |
|---|---|---|---|---|
| G1 | Lose node 2 (whole machine) | no data loss, <60 s errors | | |
| G2 | Lose DB primary process | automatic failover, no loss, <60 s | | |
| G3 | Lose node 1 (witness with it) | no loss, manual recovery <30 min | | |
| G4 | Network split | never two primaries | | |
| G5 | Rolling deploy | zero failed requests | | |
| G6 | Prod data copied across | counts, files, logins, 2FA, documents all match; window timed | | |
| G7 | Backup restores to empty machine | restore works | | |

## 2. Break tests (T1-T14)

| Test | Date | Failed requests | Longest outage (s) | Acked writes missing | Pass? | Notes / fix |
|---|---|---|---|---|---|---|
| T1-T14 | | | | | | one row each |

## 3. Migration timings

| Run | Dump+restore (s) | File mirror (s) | check.sh | Total window |
|---|---|---|---|---|
| Rehearsal 1 | | | | |
| Rehearsal 2 (timed) | | | | |

## 4. Runbooks used
- T7 (lose node 1): `infra/ha/tests/README.md`. Corrections made after the run: ...
- Migration: `infra/ha/migrate/README.md`. Corrections: ...

## 5. Open issues carried forward
- Witness still on node 1: losing node 1 is a manual recovery until moved to a VPS (Phase 7).
- MinIO site replication is asynchronous; T9 result above is the real loss window.
- pgBackRest off-site repo not chosen (UK/EU; add provider to `lib/legal.ts`). T12 was pg_dump only.
- MinIO image licence unresolved; Postgres/Patroni images unpinned.
- Only etcd has TLS; Postgres/Redis/MinIO rely on the private link.
- Alert dedup is in memory (up to 2x alert emails with two nodes).
- Coolify `COMPOSE_PROFILES` behaviour for seed unconfirmed.
- /security-review of `infra/ha/` and `docker-compose.ha.yml` outstanding.
- Node 2 hardware and inter-node link speed not recorded.

## 6. Teardown (plan §10), tick when done
- [ ] HA databases dropped, buckets emptied
- [ ] Prod read-only Postgres role and MinIO user deleted
- [ ] Dump files and Mailpit store deleted

## 7. Decision
Owner: ____________  Date: ________  Agreed to proceed to Phase 7 (witness to VPS): yes / no
