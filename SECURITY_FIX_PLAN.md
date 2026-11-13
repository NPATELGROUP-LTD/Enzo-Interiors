# Security Fix Plan (CodeRabbit review, 28 findings)

Source: CodeRabbit CLI run on `security/coderabbit-review` vs `chore/review-baseline`.
Fix on a branch cut from `develop` (e.g. `fix/security-hardening`), NOT on the review branch. Do not merge PR #52.

Rule for every item: re-verify the finding against current `develop` code first (CodeRabbit saw a snapshot), keep the change minimal, add/adjust a test where one is cheap.

## Phase 1 - Major (do first, one commit each)

| # | File | Fix | Verify |
|---|------|-----|--------|
| 1 | `apps/api/src/modules/auth/users.ts:182` `resetTwoFactor` | Add `token_version: staff.token_version + 1` to the update (same as `setRole`), so stolen JWTs and sockets die | Test: JWT issued before reset is rejected by `authenticate()` after reset |
| 4 | `apps/api/src/modules/auth/auth.service.ts:338` `changePassword` | Pass client IP from `AuthController.changePassword`; call `assertNotLocked(email)` before verifying, `recordFailure(email, ip)` on a wrong password; add route throttle | Test: N wrong current-passwords lock the account |
| 9 | `apps/api/scripts/seed.ts:904` | Allow destructive seed only if `NODE_ENV` is `development`/`test`; otherwise require `ALLOW_DESTRUCTIVE_SEED=yes` (unset env also blocked). Leave compose seed service as is | Run with `NODE_ENV` unset: refuses |
| 15 | `apps/portal/src/components/ui/index.tsx:588` Dialog | Remove `onClose` from effect deps; keep latest in a ref, Escape handler calls ref | Type in a dialog field while parent re-renders: focus stays |
| 28 | `apps/web/src/components/seo/JsonLd.tsx:6` | Make the `<` escape real: emit `<` (six chars) via `.replace(/</g, '\\u003c')`; also escape ` / ` | Test: payload containing `</script>` serialises without a literal `<` |

## Phase 2 - Minor (grouped by area)

**API**
- #2 `clients/dto.ts:46` remove `total_spent` from `UpdateClientDto` (InvoiceStore owns it).
- #5 `auth.service.ts:187` + staff-reset log lines: mask emails (`a***@domain`), shared `maskEmail()` helper.
- #6 `conversations/messages.gateway.ts:201` `adopt()`: never join a room when `check()` returns `'signed-out'`.

**Admin / Portal**
- #10 `admin Cms.tsx:417` new entry: use `blankLike` from `paths.ts` instead of copying the first entry.
- #11 `admin lib/socket.ts:19` read token from `tokenStore` per handshake (function `auth`); `adopt` disconnects so next connect uses the rotated token.
- #13 `admin ui/index.tsx:597` Modal: module-level stack, Escape closes only the top-most.
- #14 `portal Settings.tsx:54` add `reauthSocket()` in the socket module (update auth, reconnect same instance); replace disconnect/connect.

**Web**
- #18 `api/preview/route.ts:19` add `AbortSignal.timeout(5000)` to token verification fetch.
- #20 `lib/newsletter.ts:21` `subscribe`: catch rejections, throw empty-message Error like siblings.
- #21 `lib/service-metrics.ts:45` `parsePriceLabel`: first numeric token only, strip commas, else `null`.
- #22 `lib/booking.ts:20` build query with `URLSearchParams`.
- #24 `Newsletter.tsx:110` catch failures from `confirmSubscription`/`unsubscribe`, move to failure/retry state.
- #25 `ContactWhen.tsx:79` position ticks absolutely at `week / span`.
- #26 `HeroSequence.tsx:753` return early when `rooms` is empty.
- #27 `service-detail/variant.ts:30` validate finite, floor, non-negative before modulo.

## Phase 3 - Trivial / hardening

- #3 `activity-log.service.ts:57` use `findWhere` with `order created_at desc` + `take` instead of load-all.
- #7 `scripts/import-content.ts:280` skip `cms_delete` logs missing `collection` or `slug`.
- #8 `scripts/reset-2fa.ts:20` validate email arg before connecting; write audit entry `auth_reset_2fa`.
- #16 `portal Messages.tsx:293` use shared `downloadDocument(attachment.document_id)`.
- #19 `api/revalidate/route.ts:46` strip control chars, cap `reason` at 200 chars, keep `"unspecified"` fallback.
- #23 `lib/content/index.ts:271` remove module-level `MEDIA`; pass the map per caller/render.

## Phase 4 - Architectural (own tickets, not quick fixes)

- #12 Admin and #17 Portal: bearer token in `localStorage` is readable by any XSS.
  - Short term (do now): strict CSP on portal/admin (`script-src 'self'`, no `unsafe-inline`; hash the inline theme script), shorter JWT lifetime, server-side revocation (already have `token_version`).
  - Long term: HttpOnly + Secure + SameSite=Strict cookie session with CSRF protection; logout revokes server-side. Needs API, sockets and both SPAs changed together, so plan separately.

## Execution order and checks

1. Branch `fix/security-hardening` from `develop`.
2. Phase 1, then Phase 2, then Phase 3, as small commits (one concern each).
3. After each phase: typecheck + lint + API tests (`apps/api`), build web/admin/portal.
4. Phase 4 short-term controls in a separate PR; long-term cookie migration as its own ticket.
5. Final: re-run CodeRabbit per scope (<=150 files each, Free plan limit) on the fix branch against `develop` to confirm findings are gone; also look at the 71 Dependabot alerts (5 critical, 43 high) separately, since CodeRabbit did not cover dependencies.

## Notes
- The prisma scope returned no findings.
- Findings #1, #4, #6, #11, #14 are all session/token lifecycle; fix and test them together to avoid inconsistent behaviour.
