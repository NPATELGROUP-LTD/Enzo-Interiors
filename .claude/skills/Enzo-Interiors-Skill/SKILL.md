---
name: Enzo-Interiors-Skill
description: Working context and token-efficiency rules for the Enzo Interiors platform (apps/api NestJS+Prisma, apps/admin, apps/portal, apps/web). Use for ANY task in this repo - features, fixes, reviews, migrations, RBAC, CMS, invoices, bookings.
---

# Enzo Interiors - project skill

## Prime directive
**Best output, fewest tokens, zero quality loss.** Never trade correctness, security or tests for brevity; trade only wasted reading, re-deriving and prose.

### How to spend few tokens
1. Don't re-read what is below or in CLAUDE.md. Go straight to the file; `Grep` for the symbol, then `Read` only the line range needed.
2. Parallelise independent reads/greps in one message. Never sweep whole directories; never read `docs/Boilerplate Codebase.md`, `package-lock.json`, `seed-media/`, `prisma/migrations/*` (except to add one).
3. Reuse before writing: check `apps/api/src/common`, `core/`, and the sibling module for an existing helper (`AccessService`, `PrismaRepository.findWhere`, `reauth.ts`, `totals.ts`, `useStages()`).
4. Smallest diff at the root cause (grep all callers first). No speculative abstractions, no scaffolding.
5. Verify narrowly: run only the checks for the app touched (table below), not the whole repo.
6. Reply short: what changed, what was verified, what was not. No recaps of the diff.
7. Delegate wide read-only searches to an Explore agent only when >3 files of unknown location; otherwise do it inline.

## Repo map (single-tenant, 4 independent apps, no workspace install)
| App | Stack | Check |
|---|---|---|
| `apps/api` | NestJS, Prisma, PostgreSQL 16 | `npm run typecheck`, `npm test`, `npm run test:db` (needs compose postgres), `npm run build` |
| `apps/admin` | React/Vite PWA (staff) | `npm run typecheck`, `npm test`, `npm run build` |
| `apps/portal` | React/Vite PWA (clients) | `npm run typecheck`, `npm run lint`, `npm run build` |
| `apps/web` | Next.js App Router (public) | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` |

Each app keeps its OWN copy of API types (`src/types`); API copy is `apps/api/src/common/types/domain.ts`. Changing an API shape = update every consuming app's types. Invoice sheet components (`components/invoice/`) must stay identical in admin and portal.

Schema: `apps/api/prisma/schema.prisma`; docs: `docs/architecture.md` (read first for structural work), `docs/Enzo_Interiors_Backend_Schema_v2.0.md`, `docs/websitemap.md`, `docs/prelaunch.md`.

## Hard rules (never break)
- **Migrations only add** (tables, nullable/defaulted columns, indexes). No DROP/RENAME/ALTER COLUMN/data UPDATE; never edit a migration that has run. New-setting defaults are computed on read.
- **Money** = `Decimal` (`Prisma.Decimal`), never float. Invoice maths only via `modules/invoices/totals.ts`.
- **Business logic only in `apps/api`**; frontends are thin. Frontends never touch DB/S3.
- **RBAC via Guards/`@Roles`** on every route (clients/projects/invoices/documents name roles explicitly). `RolesGuard` denies `Client` unless `'Client'` is listed. Scope via `AccessService` (`projectScope`, `documentScope`). Out of scope = 404. Test with multiple roles.
- Roles: Admin (all) / Editor (CMS draft + review requests only) / Designer (+legacy Installer) (own projects only; no money). Client = portal, own `client_visible` data, never Draft invoices, never `storage_url`.
- **Storage**: S3 keys only in DB; public bucket (marketing images, `site/` keys) vs private bucket (documents, signed 5-min links per request, never cached/stored).
- **Destructive deletes** (client, project, Paid invoice) need `{ password }` via `modules/auth/reauth.ts`.
- No payment gateway, no `tenant_id`, no native apps, no 3D generation, quotes/part-library retired (tables stay, unused).
- Services reach Prisma only through `DatabaseService` -> `PrismaRepository`; hot paths use `findWhere/countWhere/updateWhere` (SQL), not `findAll(predicate)`.
- Sessions: JWT `tv` = `token_version`; password/email/role change invalidates sessions. Staff login = 2FA (`two-factor.ts`); `DISABLE_2FA` is emergency only.
- Content: everything on the public site is a `cms_entries` row (draft + published JSONB); forms are generated from `modules/cms/schemas.ts` + content shape. `cms:import` never overwrites edited entries.
- Stages come from `site_settings.project_stages` (`useStages()`), not hard-coded.
- Booking times computed in Europe/London (`modules/booking/slots.ts`); `appointments.slot` unique enforces no double-booking.

## Where things live
- Auth/2FA/Google: `modules/auth/*`, `common/guards/jwt-auth.guard.ts`
- CMS: `modules/cms`; admin editor `apps/admin/src/components/cms` (`guide.ts` hides retired fields)
- Site status/pages/opening hours/brand: `modules/site-settings`; web gate `isLive()` in `apps/web/src/lib/content`
- Booking/calendar: `modules/booking`, `modules/calendar`
- Clients/projects/documents/invoices/dashboard/messages(+gateway)/newsletter/notifications(+`push.ts`): `apps/api/src/modules/<name>`
- Mail: `core` `MailService` (unset `SMTP_HOST` = logged). Rate limits: `core/rate-limit.ts`.
- Web content: normalised JSON in `apps/web/src/data`, joined by `lib/content`.

## Workflow
- Branch from `develop` (`feature|fix|chore|docs/...`), conventional commits (`feat(api):`, `fix(web):`), squash PRs to `develop`. Never merge `develop` into `main`; releases via `release/vX.Y.Z` + `.github/strip-for-release.sh`. Never force-push; rollback = revert.
- Commit/push/PR only when asked.
- Structural change => update the relevant `docs/` file and CLAUDE.md line.
- Local stack: Docker only for Postgres/MinIO (`docker compose up -d --wait postgres minio minio-init redis`); never start a host PostgreSQL.
- Windows host; use forward-slash/Bash syntax or PowerShell accordingly.

## Done checklist (keep it tight)
1. Root cause fixed once, where all callers route.
2. RBAC/scope checked for non-Admin roles if data access changed.
3. Types mirrored in each consuming app.
4. Only the affected app's checks run and green (state if not run).
5. One-line summary to user.
