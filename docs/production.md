# Production: the rules

Production is the **HA cluster**, and its code is the `main` branch. This page is the one place for how code gets there. The cluster itself is described in `ha-guidebook.md`.

## Branches

| Branch | Purpose | Rules |
|---|---|---|
| `main` | Production. Default branch. | Changes only by PR, CI green. Never force-pushed. Releases use a merge commit. |
| `develop` | Integration. | PR required, CI green, no force-push. Feature PRs are squash-merged here. |
| `feature/` `fix/` `chore/` `docs/` | One concern each, cut from `develop`. | Squash-merged, then deleted. No stacked PRs. |
| `hotfix/` | Urgent production fix, cut from `main`. | PR to `main` (squash), release at once, then merge `main` into `develop` by PR the same day. |
| `ha-preprod` | HA rehearsal. | Experiments on the HA stack before they reach `main`. |
| `pre-prod` | Old single-server Coolify stack. | Not production any more. Local and experiments only. |

Every branch is tagged `archive/<name>` before it is deleted, so nothing is lost: `git switch -c <name> archive/<name>`. The old Coolify `main` (v3.7.4) is `archive/main-v3.7.4`.

## Releasing

1. `develop` is green and everything you want is merged. Decide on purpose what is in the release: `develop` also holds work that production does not have yet (for example the inventory and 2D quote maker), and a release ships all of it.
2. Open a PR `develop` → `main` titled `release: vX.Y.Z`. CI must pass, including `api (database tests)` and `secrets (gitleaks)`.
3. Merge it with a **merge commit**, never squash. Squashing makes `main` diverge from `develop` and the next release conflicts.
4. Tag the merge commit `vX.Y.Z` on `main` and push the tag.
5. From a clean checkout of `main`, with Docker running: `sh scripts/ha-publish.sh`. It must end `PUBLISHED <commit>`. The nodes update themselves within about 2 minutes, one at a time, and roll back on their own if the new release is unhealthy (`ha-auto-deploy.md`).
6. Anything that is not an app image (`docker-compose.ha.yml`, `haproxy.cfg`, the data layer, `infra/ha`) is copied to the nodes by hand: see `ha-app-stack.md` and `infra/ha/README.md`.

`main` is not stripped any more: it holds the same files as `develop`. The app images are built per app, so docs and tooling never ship.

## Rolling back

`git revert` the release (or the PR) on `main` by PR, then publish again. Never force-push `main`. Database restore from backup is separate: `ha-recovery.md`.

## Never

- Commit to `main` directly, or force-push it.
- Put a real secret in the repo. Test values are listed in `.gitleaksignore`; real keys live only on the nodes (`infra/ha/data/.env`, `backup.env`), which are gitignored.
- Change a migration that has run. Migrations only add (see `CLAUDE.md`).
- Merge a PR with a red required check.

## Where things are

| Question | File |
|---|---|
| What is the cluster, step by step? | `ha-guidebook.md`, `ha-app-stack.md`, `ha-infra-map.html` |
| How does a release reach the nodes? | `ha-auto-deploy.md` |
| Backups, restore, recovery | `ha-backups.md`, `ha-recovery.md` |
| Cutover record | `ha-cutover.md` |
| Monitoring and alerts | `monitoring.md` |
| App architecture | `architecture.md`, `CLAUDE.md` |

`deployment.md`, `prelaunch.md`, `ci-runner.md` and the `*-preprod-*` pages describe the old Coolify stack or the rehearsal and are kept for history.
