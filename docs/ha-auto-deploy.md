# HA auto-deploy

You run `sh scripts/ha-publish.sh` on the laptop. It tests, builds the images and publishes
them to GitHub's registry. Each node sees the new release within about 2 minutes and updates
itself, one node at a time. No GitHub Actions minutes are used, and nothing connects into
your network.

A release that does not come up healthy is rolled back and not tried again, and an alert is
sent. Only app images are deployed. Changes to `docker-compose.ha.yml`, `haproxy.cfg` or
the data layer are still copied by hand.

Do steps 1 to 3 **after** the files are committed and pushed.

## 1. Publish from the laptop

Once: GitHub → your avatar → **Settings › Developer settings › Personal access tokens ›
Tokens (classic)** → new token with **only** `write:packages`, with an expiry date. Save it
in your password manager. Then, in Git Bash, paste it at the password prompt:

```bash
docker login ghcr.io -u <your GitHub username>
```

Each release: start Docker Desktop, merge to `main` through a PR, then from a clean checkout of
`main`:

```bash
sh scripts/ha-publish.sh
```

It must end `PUBLISHED <commit>`. It publishes nothing if a check or test fails, if there is
uncommitted work, or if the commit is not the one on GitHub. `DRY_RUN=1 sh
scripts/ha-publish.sh` tests and builds without publishing.

It runs `npm ci` in each app, so stop any dev server running from that folder first.

## 2. Give each node read access to the images (node1 and node2)

GitHub → your avatar → **Settings › Developer settings › Personal access tokens ›
Tokens (classic)** → new token, **only** `read:packages`, expiry up to a year. Put the
expiry date in your calendar. Save it in your password manager.

```bash
sudo docker login ghcr.io -u <your GitHub username>
```

Paste the token at the password prompt. It must end `Login Succeeded`.

## 3. Install the deployer

Laptop, Git Bash, from the `Codebase-haprod` folder:

```bash
for ip in 10.20.0.62 10.20.0.63; do scp infra/ha/app/deploy.sh infra/ha/app/enzo-deploy.service infra/ha/app/enzo-deploy.timer neel@$ip:app/; done
```

**node1 first**, then node2 once node1 prints `DEPLOY OK`:

```bash
cd ~/app && sed -i 's/\r$//' deploy.sh enzo-deploy.* && sudo cp enzo-deploy.service enzo-deploy.timer /etc/systemd/system/ && sudo sh deploy.sh
```

The first run takes several minutes. The site stays up through the other node.

When **both** nodes have printed `DEPLOY OK`, on each:

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now enzo-deploy.timer && systemctl list-timers enzo-deploy.timer --no-pager
```

## 4. Check it

- Sign in to the HA admin; the site and portal load.
- Dashboard, Cluster card: 2 of 2 copies up.
- Publish any small change. Within a few minutes, on each
  node `cat ~/app/.release` shows the new commit.

## Day to day

| Want | Command (on a node) |
|---|---|
| What is running | `cat ~/app/.release` |
| What happened | `journalctl -u enzo-deploy -n 40 --no-pager` |
| Stop auto-deploy | `sudo systemctl disable --now enzo-deploy.timer` |
| Retry a rejected release | `rm ~/app/.release-bad`, and delete the Redis key `enzo:release-bad:<commit>`. Easier: publish a new commit. |

To undo a release that is healthy but wrong, `git revert` it on `main` (by PR), push and publish.

## Limits

- Images are not signed. Anyone with a registry token that can write can put code on the
  nodes. Keep the `write:packages` token on the laptop only.
- The laptop tests on its own Node version; the images are built with Node 22.
- "Healthy" means each app answers. It does not prove every page works.
- A request in flight on a node when it leaves the tunnel can fail.
- At cutover: change `BRANCH` and the three addresses at the top of `scripts/ha-publish.sh`.
