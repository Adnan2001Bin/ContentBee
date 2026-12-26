# Backend architecture (plan, B0)

Status: **approved 2026-12-12** (B0 done). **B1 built 2026-12-12**: the monorepo, shared package, config, `/health` + `/ready`, local infra, CI and the Compose + Caddy skeleton exist; the rest is built chunk by chunk. Libraries were checked in their current docs on 2026-12-12 (Fastify, Zod type provider, Drizzle, BullMQ, Better Auth, `@fastify/rate-limit`, sharp, Cloudflare R2 presigned URLs). Anything not listed there is marked **check at install** and is looked up in the chunk that installs it.

Related: [data-model.md](data-model.md) · [api.md](api.md) · [jobs.md](jobs.md) · [security.md](security.md) · [testing.md](testing.md)

## 1. Decisions

| Area | Choice | Status | Why |
|---|---|---|---|
| Language | TypeScript everywhere | recommended | The pure code in `apps/web/src/lib` (quality gate, Autopilot, campaign rules, registries, markets, formatters) runs unchanged on the server. |
| API framework | **Fastify 5 + Zod** (`@fastify/type-provider-zod`) | **chosen by you** | Schemas are the single source of validation and types; plugins (encapsulation) fit workspace and role checks. Lighter than NestJS. |
| API style | **REST + JSON**, versioned `/v1`, one route contract shared with the web app | **chosen** | Matches the mock's function-per-endpoint shape. No GraphQL/tRPC: the mock's `api.<area>.<fn>` names stay. |
| Database | **PostgreSQL 16+** (with `pgvector` later, Phase 4) | **chosen** | Relational data, row-level security, jsonb for caption-per-language. |
| ORM / migrations | **Drizzle ORM + drizzle-kit** (node-postgres driver) | **chosen** | SQL-like, types from the schema, generates SQL migration files, supports RLS policies (`pgTable.withRLS`, `pgPolicy`). |
| Queue | **BullMQ on Redis** | recommended (blueprint) | Delayed and retried jobs, custom job ids, job schedulers (`upsertJobScheduler`). Postgres stays the source of truth (see jobs.md). |
| Object storage | **S3-compatible: Cloudflare R2** in production, **RustFS** locally (MinIO stopped publishing images; see DECISIONS 2026-12-12) (via the S3 API, `@aws-sdk/client-s3` + presigner) | **chosen** (R2) | Presigned PUT/GET URLs with a signed `Content-Type`; no egress fees. |
| Auth | **Better Auth** for identity only (users, sessions, email verification, password reset, Google), mounted on Fastify at `/v1/auth/*` | recommended | Our own `workspaces` and `members` tables hold roles (see §4). |
| Image processing | **sharp** (re-encode every upload, strip metadata, auto-orient, `limitInputPixels`) | recommended | Fast, verified docs; re-encoding removes hidden payloads. |
| Video | **FFmpeg** in the worker (probe, transcode, thumbnails); template rendering in Phase 4 | recommended | Check at install (B5). |
| Rate limiting | `@fastify/rate-limit` with a Redis store, per-route config | recommended | Verified options: `global:false`, `keyGenerator`, `allowList`, `redis`. |
| Logging | Pino (Fastify's built-in logger), JSON, secrets and tokens redacted | recommended | |
| Hosting | **One VPS, Docker Compose** (Caddy, web, api, worker, Postgres, Redis) | **chosen** | Cheapest start; you run updates, backups and uptime. Web (Next.js) is self-hosted too, not Vercel. See §6. |
| Email sending | An `EmailSender` interface; first provider chosen in B11 (candidates: Resend, Postmark, Amazon SES) | open | Owner track needs an account. Check at install. |
| Payments | A `BillingProvider` interface; **Paddle** (owner 2026-12-24) | decided | See §7. |
| AI (Phase 4) | Provider interfaces; stand-ins in `lib/studio.ts` until then | unchanged | |
| Error tracking / uptime | Sentry (or GlitchTip) and an external uptime monitor | check at install (B12) | |

## 2. Repository layout (after B1)

```
contentbee/                      pnpm workspace
├─ apps/
│  ├─ web/                      Next.js (today's web/), App Router, SSR for landing + home
│  ├─ api/                      Fastify: routes, plugins, auth, webhooks, SSE
│  └─ worker/                   BullMQ workers, scheduler tick, media + metrics jobs
├─ packages/
│  ├─ shared/                   PURE code, no I/O, runs in browser and server
│  │   ├─ types/                (was mocks/types.ts)
│  │   ├─ fixtures/             (demo data, was mocks/data; seed for B2)
│  │   ├─ contract/             route table: method, path, area, role, Zod in/out (see §5)
│  │   ├─ platforms/            manifests, registry, types, mock adapter, contract test suite
│  │   ├─ markets/              market packs, languages, holidays
│  │   └─ rules/                quality.ts, automation.ts, campaign-plan.ts, roles.ts, region.ts, format.ts, publish steps
│  ├─ db/                       Drizzle schema, migrations, repositories, seed, RLS helpers
│  ├─ media/                    object storage (S3 API), sharp processing, ClamAV, cleanup (server only, B5)
│  ├─ engine/                   publishing engine (server only, B7): tick, publish job, leases + reaper, retries, connect flow, token encryption, queues (BullMQ), live events (Redis pub/sub); used by worker and API
│  ├─ platforms-server/         REAL adapters (facebook, instagram), HTTP clients, recorded fixtures. Never imported by web.
│  └─ config/                   typed env (Zod), logger, clock, ids
├─ infra/                       docker-compose.*.yml, Caddyfile, backup + deploy scripts
└─ specs/ docs/ design/         unchanged
```
Rules:
- `packages/shared` imports nothing from Node or the browser. The mock API stays in `apps/web/src/mocks` and imports `shared`.
- `apps/api` and `apps/worker` never import `apps/web`. `apps/web` never imports `db` or `platforms-server`.
- Platform manifests stay data-only and shared (the UI reads them). Real adapters (HTTP, tokens) live in `platforms-server` and register themselves in the **server** registry; the web registry keeps the mock adapter.

## 3. Runtime topology (production, one VPS)

```
Internet ─► Cloudflare (DNS, proxy, static cache)  [optional but recommended]
          ─► Caddy (HTTPS, compression, headers)  :80/:443 are the only open ports
               ├─ /v1/*, /webhooks/*  ─► api    (Fastify, 2 instances)
               └─ everything else     ─► web    (Next.js standalone)
          api ──► Postgres ◄── worker (BullMQ workers + scheduler tick)
          api ──► Redis    ◄── worker   (queues, rate limits, SSE pub/sub)
          api, worker ──► R2 (S3 API) · Meta Graph API · Telegram Bot API · email · billing provider
```
- Postgres and Redis listen only on the Docker network (never on a public port).
- Same origin: Caddy serves web and api on one hostname (`app.<domain>`; the API under `/v1`). Cookies are first-party `SameSite=Lax`, so there is no CORS and no token in `localStorage`.
- Public marketing pages are server-rendered by Next.js. With Cloudflare in front and Caddy compression, this is the fix for the mobile Lighthouse score deferred from F13 (B4 measures it).
- Staging is a **second, smaller VPS** with its own compose project and its own Meta app in test mode. Production is only deployed from a tagged build that passed staging.

**Single-VPS risks (accepted for launch):** one machine is one point of failure, and a reboot interrupts publishing. Mitigations: restart policies, the lease and reaper in jobs.md (jobs resume after a restart), nightly backups to R2 plus a tested restore (B12), uptime alerts. Move Postgres and Redis to managed services when uptime matters more than cost, and nothing in the code changes (only `DATABASE_URL` and `REDIS_URL`).

## 4. How the main pieces fit

- **Identity vs workspace.** Better Auth owns `users`, `sessions`, `auth_accounts`, `verifications`. TrendBerry owns `workspaces`, `members` (role per workspace) and invites. (G1) Google sign-in adds an `auth_accounts` row (`providerId: google`, no tokens kept) to the same user, so one person has one user whatever way they log in. We do not use Better Auth's organization plugin: roles live in the shared `roles.ts` (`can(role, action)`) that the UI already uses, and every row needs a `workspace_id` for isolation anyway. A user can be a member of many workspaces (agencies).
- **Active workspace.** The web client sends `X-Workspace: <id>` on every request. The API checks the session user is an active member of that workspace and loads the role. The id never comes from the body.
- **Request path.** `session → workspace membership → role check (route contract) → Zod validation → service → repository (transaction with `SET LOCAL app.workspace_id`) → Zod-checked response`. Services call repositories; routes never touch SQL.
- **Services reuse the shared rules.** Send-for-approval runs `quality.ts`; approve/auto-approve runs `autopilotDecision`; campaign proposals run `campaign-plan.ts`. The web app and the server therefore agree by construction.
- **Time.** The database stores instants (`timestamptz`). The API accepts and returns the same `WallTime` strings as the mock (`"2026-04-06T20:00"` in the workspace time zone), converting with the workspace `timezone`. Daylight-saving gaps and overlaps are resolved in one place (`packages/shared/rules/region.ts`) and tested.
- **IDs.** UUIDv7 (time-sortable) as strings. The mock's short ids (`p1`, `acc-facebook`) are seed data only.
- **Clock.** Everything reads time from an injected `Clock`. Production uses the real clock. Dev, e2e and the demo can pin it (`APP_CLOCK=2026-04-06T10:00:00-05:00`, refused when `NODE_ENV=production`), which is how the demo "Fashion Store" keeps its fixed date.
- **Live updates.** `GET /v1/events` is a server-sent-events stream per workspace, fed by Redis pub/sub. Events: `post.updated`, `job.updated`, `account.updated`, `notification.created`, `usage.updated`. The web app invalidates the matching TanStack Query keys. A 10-second poll is the fallback.
- **Webhooks** (all signature-checked, idempotent, answered fast and processed in a job): Telegram (`secret_token` header), Meta (data deletion / deauthorize, `X-Hub-Signature-256`), the billing provider.
- **Emails (BR1):** a service writes only the words (`subject`, `text`, the one `link`, the `button` label). `brandedEmail` (`apps/api/src/email.ts`), put around every sender by `buildApp`, adds `from` ("TrendBerry <hello@trendberry.tech>"), `replyTo` and the HTML version with the logo and a button (`shared/rules/email.ts`; the addresses are in `shared/brand.ts`). A real provider (B11b) only delivers those fields. The worker's billing reminders still go through the console sender: when B11b gives the worker a real one, wrap it with `emailBrand` the same way.
- **Providers behind interfaces:** `EmailSender`, `BillingProvider`, `ObjectStore`, `MalwareScanner`, `LlmProvider` / `ImageProvider` (Phase 4), each with a fake for tests. The platform plug-in contract is already one.

## 5. One route contract, shared by mock, API and tests

`packages/shared/contract` is a table of every endpoint:
```ts
{ id: "posts.approve", area: "posts", method: "POST", path: "/v1/posts/:id/approve",
  role: "approve", in: z.object({ via: z.enum(["web","telegram"]).optional() }), out: PostSchema, errors: ["conflict","invalid","not_found"] }
```
- `apps/api` registers routes from it (so no endpoint exists without a role and schemas).
- The web real client is generated from it (`api.posts.approve(id)` → the HTTP call, parsed with `out`).
- Tests use it three ways: the **role matrix** test (every endpoint × every role), the **mock parity** test (the mock's output must parse with the same `out` schema), and the **API contract** test (real responses parse too).
- Zod schemas are added area by area as that area switches. Types stay as TypeScript types until their area moves, then become `z.infer` of the schema.

## 6. Environments and deployment

| Env | Where | Data | Notes |
|---|---|---|---|
| local | Docker Compose (Postgres, Redis, RustFS (S3), optional ClamAV) + `pnpm dev` | seed "Fashion Store" | Meta login works on `http://localhost` in Development mode (no redirect URI needed). Photo and video posts need a public HTTPS URL because Meta fetches media: run a tunnel to the web app (`cloudflared tunnel --url http://localhost:3100`), start the API and worker with `APP_ORIGIN=<tunnel URL>` and `PUBLIC_MEDIA_STREAM=true`, start the web app with `ALLOWED_DEV_ORIGINS=<tunnel host>` (Next blocks dev assets for other hosts), list `<APP_ORIGIN>/app/oauth/facebook` and `/instagram` as Valid OAuth Redirect URIs, and use the app through the tunnel URL (B8). |
| ci | GitHub Actions service containers | per-test databases | lint, typecheck, unit, API integration, e2e on the real API |
| staging | small VPS, Compose | seed + test accounts | Meta app in test mode, billing provider sandbox, Telegram test bot, pinned clock allowed |
| production | VPS, Compose | real | no pinned clock, no scenario panel (`NEXT_PUBLIC_DEMO` unset) |

- Config is typed env validated at boot (`packages/config`); the process refuses to start if a required value is missing. `.env.example` is committed; real values live in a root-owned `0600` env file on the server and in the password manager. Never in git, chat or specs.
- Deploy: CI builds images, pushes them to a registry (GHCR), then a deploy script on the VPS runs `docker compose pull`, the migration job, then `up -d` with a health check and automatic rollback to the previous image.
- Migrations are forward-only SQL files from drizzle-kit, run by a one-shot `migrate` container before the new api starts. Destructive changes use two releases (add, switch, remove).
- Health: `GET /health` (process up) and `GET /ready` (Postgres, Redis, storage reachable).

## 7. Payments (open, needs your action)

Company country: **Bangladesh**. Findings (checked 2026-12-12; the Paddle facts are from Paddle's own pages, Polar's from its supported-countries page):
- **Stripe** cannot be opened for a Bangladesh-registered business. A US LLC route exists but adds US tax filing and bank problems (Mercury lists Bangladesh as unsupported); not recommended now.
- **Paddle** (merchant of record: it collects and pays VAT/sales tax): Bangladesh is not on its unsupported list. **BDT is not a payout currency**; payouts are USD (and others) by wire or Payoneer, **monthly, minimum 100 USD**, a 15-unit SWIFT fee unless the currency matches your bank's country, fee **5% + 50 cents per transaction**. It has a sandbox and subscription webhooks. Still unconfirmed: whether a Bangladeshi business passes Paddle's account verification, and whether Payoneer is open to you.
- **Polar** (merchant of record): lists Bangladesh in its payout countries (paid through Stripe Connect Express). Fee, payout currencies and subscription/sandbox details are **not confirmed** (its payout page was not read).
- **Lemon Squeezy** is reported to be shutting down (payments stop 2027-03-31, per one secondary source). Not recommended.

**Plan:** B11 builds against a `BillingProvider` interface (create checkout, hosted customer portal, change plan, cancel, normalized webhook events `subscription.activated|updated|canceled`, `payment.succeeded|failed`, `invoice.paid`). You apply to **both Paddle and Polar now** (owner-track item); the one that approves and pays out to you is implemented first, the other can follow. Until then the product runs on trials with the billing page in mock mode.

## 8. How lib/api switches from mock to real

1. **B1** moves shared code and adds the route contract (empty) and a real HTTP client skeleton in `apps/web/src/lib/api/real/`.
2. `lib/api/index.ts` builds `api` per area: `NEXT_PUBLIC_API_MODE=mock|real` is the default; `NEXT_PUBLIC_API_REAL_AREAS=auth,workspace,members,…` overrides per area while migrating. Same function names, same return types.
3. Each area moves in the chunk named in api.md. The area's e2e tests run twice, once with the mock and once on the real API; both must pass.
4. Things the mock does that the real API does not: scenario panel forces (loading/empty/error), demo controls (`accounts.demo/setDemo`, `telegram.trigger/reset`, `session.signInAs`). They stay mock-only and are shown only when `NEXT_PUBLIC_DEMO=1` (checked per page when its area switches).
5. The mock stays for the demo (`/demo` build or `NEXT_PUBLIC_DEMO=1`), the component gallery, Storybook-style unit tests and fast page tests.
6. New client-side error codes are added to `ApiError` (additive): `unauthenticated` (401 → redirect to log in), `rate_limited` (429), `plan_limit` (402). Existing codes keep their meaning.
7. **Same origin (B3):** the browser calls `/v1/*` on the web origin. Production: Caddy routes `/v1` to the API. Development and e2e: Next.js rewrites `/v1/*` to `API_PROXY_URL` (`NEXT_PUBLIC_API_URL` stays empty). So the session cookie is first-party and no CORS is needed. Every mutation sends `X-CB-CSRF: 1`.
8. **Active workspace (B3):** the real client keeps the workspace id in `localStorage` (`cb:workspace`, an id, not a secret) and sends it as `X-Workspace`; with none it asks `GET /v1/session` first. Switching checks the new one with `GET /v1/workspace` before keeping it. A 401 clears it and sends `/app` pages to `/login?next=…`.
9. **Mixed mode (until the last area switches):** real `session.me` tells the mock who is signed in (by email), so mock areas apply the same role. Areas not switched yet keep mock data (e.g. in B3 the settings page's workspace fields still save to the mock; they switch in B4).
10. **Server-run work (B7):** `api.publishing.serverRuns` is `false` in the mock (the queue page runs the six steps itself) and `true` in the real client (the worker runs them; the page shows the job's step and note and toasts the outcome). `api.publishing.live(onEvent)` is the event stream (`EventSource` on `/v1/events?w=<workspace>`; a no-op in the mock); `useLiveUpdates()` in the app shell turns events into query refetches.

## 9. Open items for approval
See the end of the B0 summary in `../STATUS.md`. In short: approve the stack above, tell me which payment provider you want first once you have applied, and start the owner-track items for hosting, Cloudflare, email and error tracking.
