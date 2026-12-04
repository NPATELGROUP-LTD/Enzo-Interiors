# HA cutover: moving the live addresses to the new cluster

Old prod is not changed except that its API is stopped. Book **one hour** at a quiet time.
Nothing here has been run yet.

## Facts this plan rests on (checked in Cloudflare)

- Live names are CNAMEs to `enzo-tunnel` (`50490c12-b9a0-4b54-a31e-fb7488a58dad.cfargotunnel.com`).
- The new cluster's tunnel is `enzo-ha` (`f809d099-6b11-4155-81b4-c9fea8097fe2.cfargotunnel.com`).
- So the switch is a DNS edit per name, and rollback is the same edit reversed.
- `https://enzointeriors.co.uk` (no www) used to answer 404: its DNS record exists, but the tunnel has no
  apex route. Fixed on 3 Dec 2026 with a Cloudflare redirect rule (301 to `www`, path and query kept). It
  works at the edge, so it needs nothing on the day and keeps working after the switch.
- `auth.enzo.client.npatelgroup.ltd`, named in the live compose file, did not resolve.

| Name (`.enzointeriors.co.uk`) | Route on `enzo-ha` |
|---|---|
| `www` | `http://web:3000` |
| `admin` | `http://admin:80` |
| `portal` | `http://portal:80` |
| `api` (and the Google redirect host, if different) | `http://api:4000` |
| `media` | `http://haproxy:9000` |

Leave the `-preprod` names alone. Pre-prod stops working when the old server is shut down.

## Before the day

- [ ] Backups: daily timer on both nodes, restore test passed, test alert received.
- [ ] Recovery rehearsed once (`ha-recovery.md`).
- [x] Done: `main` is now the HA release branch (the old `main`, v3.7.4, is tagged `archive/main-v3.7.4`).
- [ ] No change goes to `main` from now until cutover is done.
- [ ] The VMs are spread so one Proxmox host failing does not take two of the three.
- [ ] Read the live settings (prod VM, no secrets):

```bash
sudo docker exec enzo-interiors-api-1 printenv | grep -E '^(ADMIN_URL|PORTAL_URL|WEB_PUBLIC_URL|API_PUBLIC_URL|S3_PUBLIC_BASE_URL|CORS_ORIGINS|MAIL_FROM|ALERT_FROM|ALERT_TO|SMTP_HOST|SMTP_PORT|SMTP_SECURE|SMTP_USER|GOOGLE_AUTH_REDIRECT_URI|GOOGLE_CALENDAR_REDIRECT_URI|GOOGLE_GMAIL_REDIRECT_URI|VAPID_SUBJECT|DISABLE_2FA)='
```

- [ ] Write the live `extra.env` as `~/enzo-ha-new/infra/ha/extra.live.env` (laptop). Take the secret
  values from Coolify. Never paste them in chat.

```
APP_ENCRYPTION_KEY=      # prod's, or two-step sign-in and Google links break
JWT_SECRET=              # prod's, so sessions and emailed links keep working
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=
SMTP_HOST=
SMTP_PORT=
SMTP_SECURE=
SMTP_USER=
SMTP_PASS=
MAIL_FROM=
ALERT_FROM=
ALERT_TO=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_AUTH_REDIRECT_URI=
GOOGLE_CALENDAR_REDIRECT_URI=
GOOGLE_GMAIL_REDIRECT_URI=
GOOGLE_SITE_VERIFICATION=
WEB_PUBLIC_URL=https://www.enzointeriors.co.uk
ADMIN_URL=https://admin.enzointeriors.co.uk
PORTAL_URL=https://portal.enzointeriors.co.uk
API_PUBLIC_URL=https://api.enzointeriors.co.uk
MEDIA_BASE_URL=https://media.enzointeriors.co.uk/enzo-public
# Each node caches the website separately and a publish refreshes only one.
CONTENT_REVALIDATE_SECONDS=60
```

Where prod's printed values differ from the addresses above, use prod's.

- [ ] Add the five routes above to `enzo-ha`. This does not move any traffic. The dashboard refuses a
  hostname that already has a DNS record, so ask Claude to add the routes through the Cloudflare connector.
- [ ] Copy the new compose file to both nodes (it now passes the site verification code).
- [ ] Maintenance page. The Worker `enzo-maintenance` is uploaded (source: `infra/ha/maintenance/worker.mjs`,
  check: `node infra/ha/tests/maintenance-test.mjs`) and has **no routes**, so it serves nobody yet.
  - Send Claude the wording: expected-back time (`BACK_AT`) and an urgent contact (`CONTACT`), and it
    redeploys. Until then the page says only "back shortly".
  - `BYPASS_IPS` is the only address that sees the real site during the window. It is set to
    `193.237.196.213` (this laptop on 3 Dec). Check yours the day before (`curl https://api.ipify.org`);
    if it changed, ask Claude to redeploy.
  - Pause outside monitors (UptimeRobot, Uptime Kuma): the page answers 503 on purpose.
  - Tell staff, and clients with bookings that hour, a day ahead. Anyone with the admin or portal app
    installed sees a broken screen, not the page.
  - Never route `media`: the file copy reads from `media.enzointeriors.co.uk`.
  - Do not use prod's own "coming soon" switch: it is saved in the database, so the dump would copy it
    and the new site would open hidden.

## On the day, before the window

1. Stop the deploy timers (node1, node2): `sudo systemctl stop enzo-deploy.timer`
2. In `scripts/ha-publish.sh` change the three addresses to `api.`, `www.` and `media.`
   `.enzointeriors.co.uk`, commit, push, and run `sh scripts/ha-publish.sh`. The nodes must not take it yet.
3. Rename `extra.live.env` to `extra.env`, run `scripts/ha-app-env.sh` as before, and copy each node's
   env file to `~/app/.env` (`chmod 600`). **Do not restart anything.** Real email starts when they do.
4. In Coolify, turn off auto-deploy for Enzo.

## The window

0. **Maintenance page on.** Cloudflare › Workers & Pages › `enzo-maintenance` › Settings › Domains &
   Routes, add four routes: `www.enzointeriors.co.uk/*`, `admin.enzointeriors.co.uk/*`,
   `portal.enzointeriors.co.uk/*`, `api.enzointeriors.co.uk/*` (zone `enzointeriors.co.uk`; or ask Claude).
   Check from a phone off your Wi-Fi that `www` shows the page, then carry on.
1. Stop the HA apps (node1, node2), leaving `haproxy` running, which the deploy needs:
   `cd ~/app && sudo docker compose -f docker-compose.ha.yml stop cloudflared api web admin portal`
2. **Stop old prod's API** (prod VM). Writing stops here: `sudo docker stop enzo-interiors-api-1`
3. Copy the database: `ha-migration-rehearsal.md` steps 2 and 3. **Do not** run the last command of
   step 3 (it deletes push subscriptions and hides the site). Counts must match exactly.
4. Copy the files: step 4, adding `--remove` to both `mc mirror` lines so test files go. Check the
   direction: `prod/...` first, `ha1/...` second. Both diffs must print nothing.
5. Deploy, **node1 then node2**: `cd ~/app && sudo sh deploy.sh` must end `DEPLOY OK`.
6. In Cloudflare DNS, change the five live CNAMEs to the `enzo-ha` target. Keep them proxied.
7. Check from **this laptop** (the bypass address, so the Worker lets you through to the new site; a
   phone off Wi-Fi still sees the page): website and its images; admin sign-in with two-step; portal
   sign-in; open a client document; an invoice; a test booking (the email must arrive); Google Calendar
   in Settings; one push notification; the Dashboard's Cluster card.
8. **Maintenance page off.** Delete the four Worker routes. Visitors now reach the new site.
9. From a phone off your Wi-Fi: website, a site image and admin sign-in work.
10. On the leader: `cd ~/ha/data && sudo sh backup.sh full`
11. Turn the timers back on (node1, node2): `sudo systemctl start enzo-deploy.timer`. Turn outside monitors
    back on.

## Rollback

**Before anyone has used the new system:** point the five CNAMEs back to the `enzo-tunnel` target and
run `sudo docker start enzo-interiors-api-1` on prod. Stop the HA apps so nothing sends twice. Keep the
Worker routes on until prod answers again (check from the bypass laptop), then delete them.

**After people have written data:** that data exists only on the new cluster. Switching back loses it
unless you dump the new database and restore it onto prod first. Stop and decide; do not rush it.

## After

- [ ] Delete the dump and count files and the `ha-copy` user (`ha-migration-rehearsal.md` step 6).
- [ ] Keep old prod's API **stopped**. Left running it would send duplicate emails and touch the calendar.
- [ ] Remove the `enzo-ha-*` test names, or keep them closed behind Access.
- [ ] Point outside monitoring at the new setup.
- [ ] After a week: final dump of old prod to safe storage, then shut it down.
