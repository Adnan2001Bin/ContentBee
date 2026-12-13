# Backend testing

Extends `specs/frontend/testing.md`. A chunk is done only when its tests pass. Related: [architecture.md](architecture.md), [api.md](api.md), [jobs.md](jobs.md), [security.md](security.md).

## 1. Layers
| Layer | Tool | What it covers | Runs |
|---|---|---|---|
| Unit | Vitest | pure code in `packages/shared` (quality gate, Autopilot, campaign planner, region/time, holidays, registries), services with fakes, crypto, parsers | every commit, seconds |
| Repository / DB | Vitest + real Postgres (a container; one template database cloned per test file) | migrations, constraints, RLS, queries, seed | every commit |
| API integration | Vitest + `fastify.inject` against the real app, real Postgres + Redis | every endpoint: success, validation, roles, errors, idempotency | every commit |
| Worker / engine | Vitest + real Redis + fake platform + controllable `Clock` | scheduler, publish job steps, retries, crash recovery, caps | every commit |
| Plug-in contract | the shared contract suite, run against `mock`, and against `facebook`/`instagram` with **recorded** HTTP responses | manifest shape, validate, publish idempotency, errors, metrics | every commit |
| Contract parity | route contract (`packages/shared/contract`) | the **mock** output and the **real** output both parse with the same Zod `out` schema | every commit |
| e2e (real API) | Playwright against the full Compose stack (web + api + worker + Postgres + Redis + RustFS) with a seeded DB and a pinned clock | the same user flows as the mock e2e, plus Telegram and publishing | CI on PR; full run nightly |
| e2e (mock) | the existing Playwright suite | demo and fast UI checks | CI |
| Live (`@live`) | Playwright/Vitest with real credentials | Meta test Page + test Instagram account; Telegram test bot; billing sandbox | manual / nightly, never on PRs |
| Security | Vitest + a few scripted checks | role matrix, isolation, rate limits, webhooks, secrets scan, dependency audit | every commit |
| Load (B12) | k6 | publishing queue with N due posts, API under load | before launch |

## 2. Test infrastructure
- **Docker Compose test stack** (`infra/docker-compose.test.yml`): Postgres, Redis, RustFS. Locally `pnpm test:infra` starts it; CI uses service containers.
- **Database per test file:** create from a migrated template (`CREATE DATABASE … TEMPLATE`), run in parallel, drop after. Seeds `minimal` (fast), `demo` (Fashion Store), `empty`. Built in B2: `@contentbee/db/testing` (`createTemplate` in the vitest global setup, `createTestDatabase(inject("dbTemplate"))` per file, `pgFailure()` for constraint assertions). Files named `*.db.test.ts` skip without `TEST_INFRA=1`.
- **Builders:** `makeWorkspace()`, `makeUser()`, `makeMember(role)`, `makeProduct()`, `makePost(status)`, `makeAccount(platform)` produce valid rows (B2); tests never hand-write SQL for setup.
- **Clock:** a `FakeClock` injected everywhere; tests advance it (`clock.tick("2h")`). e2e uses the pinned demo clock (`APP_CLOCK`).
- **Fakes:** `FakeEmailSender`, `FakeObjectStore` (or RustFS), `FakeBillingProvider`, `FakeTelegram` (records calls, can inject updates), the `mock` platform adapter with switches (fail next, slow, auth error, unknown outcome).
- **Recorded responses:** Meta calls are recorded once from the test accounts (secrets and personal ids scrubbed), stored under `packages/platforms-server/fixtures/`, and replayed with `undici`'s `MockAgent` (check at B8). Re-recording is a manual script.
- **Real-API e2e (built in B3):** `pnpm --filter @contentbee/web e2e:real` (`apps/web/playwright.real.config.ts`) starts `apps/api/src/testing/e2e-server.ts` (a fresh database on the test Postgres, migrated, `demo` seed, pinned demo clock, in-memory emails readable at the test-only `GET /v1/test/emails`, dropped on exit) on port 4100, and a second Next dev server on 3200 (`.next-e2e-real`) that proxies `/v1` to it with the built areas real (`NEXT_PUBLIC_API_REAL_AREAS`). One worker; tests use new rows (unique emails) or put back what they change. Seeded demo people sign in with the dev seed password `fashion-store-demo` (`SEED_SIGN_IN`). Later: truncate + reseed per file if parallel files are needed.
- **API integration harness (B3):** `apps/api/src/testing/harness.ts` builds the app on a per-file test database with `MemoryEmailSender`, a `FakeClock`, an `Agent` that keeps cookies and sends Origin + `X-CB-CSRF`, and `teamWorkspace()` (one workspace with an owner, editor, approver and viewer).

## 3. Isolation and role tests (run in B2, B3 and forever after)
1. **Schema guard:** every table must have `workspace_id`, RLS enabled and forced, a `workspace_id`-leading index, and composite FKs to its parent; the global-table allow-list is explicit.
2. **Cross-workspace read/write:** for each repository function, create two workspaces, call it as workspace A with a B id and assert `not_found` / zero rows / no change. Also assert that with `app.workspace_id` **unset** nothing is returned.
3. **Role matrix (generated from the contract):** for every endpoint × owner/editor/approver/viewer/unauthenticated/non-member, assert allowed or `permission_denied`/`unauthenticated`/`not_found` exactly as the contract says. A new endpoint without a role fails the build.
4. **Editor can't approve** (and approver can't edit, viewer can't write), on web and on Telegram.
5. **Secrets never leak:** serialize every response of the demo flow and assert no token field, no ciphertext, no `password` appears; logs captured in tests are scanned for the same.

## 4. Per-area test lists (what each B chunk adds)
| Chunk | Unit / integration | e2e on the real API |
|---|---|---|
| B1 ✓ | web tests pass from `apps/web`; config validation (missing / malformed / pinned clock refused in production); clock, ids and log redaction; route contract and error codes; real HTTP client and mock/real switch; `/health`, `/ready` (fakes, plus real Postgres + Redis + storage with `TEST_INFRA=1`); shared code stays pure (lint rule) | the existing mock e2e suite from `apps/web` |
| B2 ✓ | migrations up → down → up, and as the non-superuser `cb_migrator`; every migration has a down file; schema guard (§3.1); isolation for every repository function and with `app.workspace_id` unset (§3.2); constraints (enums, one owner, email case, prices, one account per platform, live-job and per-account job uniqueness, append-only audit, read-only plans); repositories; seeds load, match the fixtures, re-run without duplicates; seeds refuse production | — |
| B3 ✓ | sign-up/in/out, cookie flags, verification, reset (no enumeration, open-redirect guard, sessions ended, single use), session expiry, CSRF, invites (hash only, expiry, resend, wrong email, plan seats, 5/hour), accept by sign-up and by a signed-in person, roles (applied on the next request), owner protection and transfer, remove (access ends at once), Telegram unlink (self vs owner), agency list/overview/create (region, plan limit, approver invite), switch by `X-Workspace`, audit rows, rate limits (Redis shared across instances), secrets never in responses; role matrix generated from the contract + "editor can't approve" probe; repo isolation for the new functions; password and region-guess rules; mock ↔ contract parity | sign up → onboarding → dashboard; taken email; log in / out / expired session → log in → back; password reset by email link; settings team (role + undo, invite → the invitee signs up from the link and joins); editor can't approve and settings are read-only (and the API refuses); workspace switch and back; phone smoke |
| B4 ✓ | products (CRUD, Undo order, validation, other workspace → not found, photo stand-in has no price), settings (own alerts and quiet hours, country → region, region fields checked, `what` in the audit, export without secrets, delete: exact name, not the only workspace, access ends at once), notifications (workspace + own), audit (wall times, who/where/what), regions and plans (public, parity with fixtures), onboarding (empty row = no draft, autosave > 1 MB, tone samples in the country's currency, stand-ins never price, first plan for a new workspace, finish in one transaction); role matrix incl. public routes; repo isolation (prefs, draft, own notifications); mock parity for every B4 area | business brain (profile + brand kit autosave survive reload; products add/edit/delete/Undo), settings (country → region, alerts, audit log), onboarding (sign-up → finish writes the workspace; save and finish later, resumed in another browser); the mock suite still passes |
| B5 ✓ | presign (signed `Content-Type` → storage 403 on a mismatch), bad type, too big, magic-byte mismatch, decompression bomb, damaged file, re-encode strips EXIF and turns upright, SVG → PNG without script, expired upload link (403) and expired public link (404), complete before the PUT, dedupe, other workspace, video scan, platform variant, products/onboarding/brand-kit logo refs, cleanup of unused files; role matrix incl. the public route; real-client upload sequence; mock parity | product photo upload (fake JPG refused, reorder, reload), onboarding batch upload (draft holds refs, finish keeps photos and logo), studio media picker (upload, back to the AI image, library) |
| B6 ✓ | post state machine (shared unit: every listed transition, refusals with a sentence, locked statuses; API: every route that moves a post), quality gate on submit (refused draft kept, `fields.version`), approve/bulk/undo/reject (approval rows, audit), reschedule and delete rules, Undo, campaigns (create/propose/fill/duplicate/pause), research plan items, week planner, Autopilot decisions with the shared function and the daily cap, `If-Match` conflicts, `Idempotency-Key`, video make/edit/render/use, onboarding's first week as posts, other workspace `not_found`; demo parity with the fixtures; role matrix on the real `posts.approve`; real-client names; mock parity | calendar (move + reload, generate week), campaigns (create, fill slots, research Use in plan), studio (gate refuse → fix → send, video), approvals (approve, undo, reject with reason, bulk), automation (rules saved and reset, projection) |
| B7 | scheduler tick (paused, quiet hours, caps, grace window), claim/lease, per-account serial, all four error classes, backoff timings, manual retry, on hold → reconnect, **crash at each step → no double post**, Redis flush, SSE events | queue: publish now, fail → retry, smaller image, on hold → reconnect |
| B8 | OAuth state (wrong, reused, expired, other workspace), pending connection, token encryption round trip + rotation, refresh, `findExisting`, Facebook and Instagram formats, container flow, `content_publishing_limit`, data-deletion callback signature | `@live`: publish each format on the test Page/account and read metrics |
| B9 | webhook secret, update dedupe (repeated button taps), linking by code (expired, reused), role checks, typed instructions, reports, unlinked chat | `@live`: approve/reject/edit with the real test bot, visible in the app |
| B10 | metric windows, rollups for 7/30/90, best-time grid, insights evidence, CSV, PDF | analytics (seeded metrics); `@live` numbers from the test account |
| B11 | plan/usage limits enforced, webhook signature + replay, success/failure/cancel, invoices, credits, email outbox (no double send) | billing in the provider's sandbox |
| B12 | backup restore test, security headers, load, deletion and export flows | full-journey e2e on staging |

## 5. Parity of mock and real
- Scenario tests are written once against `api` and run with `API_MODE=mock` and `API_MODE=real`. A spec that only makes sense in mock (scenario panel forced states) is tagged `@mock-only`; one that needs real infrastructure (Telegram bot, live Meta) is tagged `@live` or `@real-only`.
- Forced loading/empty/error come from the scenario panel in mock; in real mode they are produced by test hooks (`X-Test-Force` header, enabled only when `NODE_ENV=test`) so the same page states can still be tested.
- The parity test parses fixtures and real responses with the same Zod schemas, so a field added to one and not the other fails fast.

## 6. CI pipeline (GitHub Actions)
`install (pnpm cache)` → `lint` + `typecheck` + `gitleaks` + `pnpm audit` → `unit` (shared) → `db + api + worker` (service containers) → `build images` → `e2e (mock)` and `e2e (real stack)` in parallel → on `main`: push images, deploy to staging, run the smoke + journey suite against staging. Required checks for merging. Nightly: full e2e, `@live` tests with staging secrets, dependency audit, container scan.

## 7. Definition of done for a B chunk
Unit + API integration + the area's e2e on the real API pass; the same e2e still passes with the mock; the isolation and role suites are green; `STATUS.md` has the counts; migrations run up and down.

## 8. How to run (after B1)
- Everything without services: `pnpm check` (lint + typecheck + unit).
- Real services: `pnpm test:infra`, then `TEST_INFRA=1 pnpm test:db` and `TEST_INFRA=1 pnpm test:api` (defaults match `infra/docker-compose.test.yml`: Postgres 5433, Redis 6380, S3 9100); `pnpm test:infra:down` wipes it.
- Browser tests on the mock: `pnpm e2e`. On the real API (B3+): `pnpm test:infra`, then `pnpm --filter @contentbee/web e2e:real` (its specs are in `apps/web/e2e-real/`; each chunk adds the flows of the areas it switches).
