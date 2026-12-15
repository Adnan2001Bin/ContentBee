# Roadmap

Work goes in **chunks**. One chunk is one new session or more. Each chunk lists the specs to read, what to deliver and when it is done.
Progress is tracked in [STATUS.md](STATUS.md), and the starting prompts are in [PROMPTS.md](PROMPTS.md).

```
Phase 0  Blueprint            ✓ done
Phase 1  Design               ✓ done (F1 + F2 approved 2026-12-09)
Phase 2  Frontend (mock data) F3 setup → F4 … F12 pages → F13 QA + demo
Phase 3  Backend + Meta       B0 plan → B1–B11 (see below); B12 production moves to the very end
Phase 4  AI agents            A0 plan → A-chunks (after B10 and before B11, tested locally)
Phase 5  More platforms       one plug-in at a time (local)
Phase 6  Market packs         one pack at a time (local)
LAST     B12 production       only when every test passes (launch gate below)
```

---

## Phase 0: Blueprint ✓
`docs/` holds the architecture (20 sections), the blueprint wireframes (17 screens), 40 decisions and the one-page review. Done.

## Phase 1: Design ✓

### F1 · Design research + design plan
- **Read**: `specs/design/README.md`, `specs/frontend/pages.md`, `specs/product/overview.md`
- **Do**: research and choose 6–10 references yourself (galleries and leading social media / AI marketing tools). Capture them with playwriter, Playwright or any browser tool: screenshots (1440/768/390), assets, motion, tokens and sections. Then analyse them and write the design plan.
- **Rule**: analyse the sites, never copy them. The output is a **new, original ContentBee design** made for our users.
- **Deliver**: `design/references/<site>/…`, `specs/design/research-summary.md` (references, what we learn, gaps, things to avoid) and `specs/design/design-plan.md` (direction, components, layout of each page, mock data needs).
- **Done when**: the references are captured, the summary and plan are written, and the user approves the plan.

### F2 · Design system + wireframes
- **Read**: `specs/design/research-summary.md`, `specs/design/design-plan.md`, `specs/frontend/pages.md`, `specs/frontend/mock-data.md`, and the blueprint `docs/wireframes.html`
- **Do**: define tokens and the component list, then make wireframes for all 20 pages from the design plan, using realistic mock data and clickable key interactions. Update `pages.md` if sections are added or removed.
- **Deliver**: `specs/design/design-system.md` and `design/wireframes/` (HTML, with a page index).
- **Done when**: the user has reviewed and approved the wireframes (status `review` → `done`).

## Phase 2: Frontend with mock data

### F3 · Project setup + foundations
- **Read**: `specs/frontend/stack-and-structure.md`, `specs/frontend/mock-data.md`, `specs/frontend/testing.md`, `specs/platforms/plugin-contract.md`, `specs/product/markets.md`, `specs/design/design-system.md`
- **Do**: create `web/` (Next.js + TS + Tailwind + shadcn/ui), the design tokens, base UI components, app shell (sidebar, topbar, workspace switcher), the platform registry with manifests (Facebook and Instagram enabled, the other 6 coming soon), the language registry, market packs (Global enabled) and region-aware formatters (Intl currency, number and date), the mock adapter, the mock API layer and fixtures, the scenario dev panel, and Vitest + Playwright + axe.
- **Done when**: the app runs, the shell renders, the registry and mock API tests pass, and the smoke e2e test passes.

### F4 · Marketing site: landing, pricing, login/signup
### F5 · Onboarding wizard + home dashboard
### F6 · Business brain: profile, brand kit, product library
### F7 · Research + content calendar + campaigns
### F8 · Content studio: post editor (platform versions + previews) + video studio
### F9 · Approvals inbox + Telegram simulator + automation rules
### F10 · Connected accounts (registry-driven) + publishing queue
### F11 · Analytics & learning
### F12 · Settings, team and roles, billing, agency workspace switcher

For **F4–F12**:
- **Read**: `specs/frontend/pages.md` (the chunk's rows), the matching wireframes in `design/wireframes/`, `specs/design/design-system.md`, `specs/frontend/mock-data.md` and `specs/frontend/testing.md`
- **Do**: build the pages exactly as described in `pages.md`, using mock data through the API layer, with loading, empty and error states, responsive layouts and tests.
- **Done when**: every bullet for those pages in `pages.md` works in the browser with mock data, and the chunk's tests in `testing.md` pass.

### F13 · QA + demo
- Full-journey e2e test, an accessibility pass, a responsive pass and a performance check (Lighthouse). Also write `specs/frontend/demo-script.md`, a click-by-click walkthrough the user can follow or show to a reviewer.
- **Done when**: all tests pass and the user has walked through the demo.

## Phase 3: Backend + Meta

**Goal:** replace the mock API with a real backend, one area at a time, without changing the pages. When Phase 3 ends, a real business can sign up, connect a real Facebook Page and Instagram account, approve posts in the app or on Telegram, and have them published and measured. AI stays on the same stand-ins the frontend uses (`lib/studio.ts`), behind provider interfaces, until Phase 4.

**How the switch works:** `web/src/lib/api` keeps the same function names. Each area moves from the mock to HTTP behind a setting (`NEXT_PUBLIC_API_MODE=mock|real`, per area while migrating). The mock stays for the demo, the scenario panel and fast tests. The same scenario tests run against both.

**Rules for every B chunk:** the workspace scopes every query; no hard-coded platform, country, currency or language (registries and market packs only); secrets only in env; each chunk ships with unit, API integration and e2e tests against the real API.

```
Owner track (not code, start NOW: reviews take weeks)
  company documents · domain + business email · privacy / terms / data-deletion pages
  Meta developer account + Business Manager · business verification · Telegram bot (BotFather) · payment provider account

B0 plan & decisions ─► B1 monorepo + infra ─► B2 database ─► B3 auth + workspaces
   ─► B4 core API + frontend switch ─► B5 media ─► B6 posts / planning / approvals
   ─► B7 jobs + publishing engine ─► B8 Facebook + Instagram ─► B9 Telegram bot
   ─► B10 analytics ─► Phase 4 AI agents (local) ─► B11 billing + email
   ─► Phase 5 / Phase 6 (local) ─► launch gate: all tests pass ─► B12 production + Meta App Review (LAST)
```

### B0 · Backend plan + decisions (no code)
- **Read**: `docs/architecture.html` §5, §14–§19, `specs/platforms/plugin-contract.md`, `specs/product/markets.md`, `web/src/mocks/types.ts`, `web/src/mocks/api/index.ts`, `web/src/lib/api/index.ts`, `specs/DECISIONS.md`
- **Do**: settle the pending `tech-*` decisions (backend framework, database + ORM, queue, storage, hosting, auth library, API style, payment provider; check that the payment provider supports the company's country). Map every mock API function to an endpoint, and every mock type to a table. Plan security (token encryption, roles, rate limits, data deletion), environments (local, staging, production) and how the frontend switches area by area.
- **Deliver**: `specs/backend/architecture.md` (stack, services, folder layout, environments), `specs/backend/data-model.md` (tables, keys, indexes, workspace scoping), `specs/backend/api.md` (endpoint per mock function, errors matching `ApiError` codes, auth and roles per endpoint), `specs/backend/jobs.md` (queues, schedules, retries, idempotency), `specs/backend/security.md`, `specs/backend/testing.md`; decisions in `DECISIONS.md`; refine B1–B12 below if needed.
- **Done when**: the user approves the plan and decisions.

> **Refined in B0 (2026-12-12), approved the same day.** Stack: Fastify + Zod, Postgres + Drizzle, BullMQ, Better Auth, R2/RustFS, one VPS with Docker Compose; payment provider open. Details in `specs/backend/`. Changes to the chunks below are marked *(B0)*.

### B1 · Monorepo, shared code and local infrastructure
- **Do**: move to a pnpm workspace (`apps/web`, `apps/api`, `apps/worker`, `packages/shared`, *(B0)* `packages/db`, `packages/platforms-server`, `packages/config`). Move the pure, reusable code into `packages/shared`: types, platform manifests and registry, markets and languages, region formatters, the quality gate (`lib/quality.ts`), Autopilot (`lib/automation.ts`), campaign planning rules, the publish step model and the demo fixtures. Add Docker Compose for Postgres, Redis and MinIO, typed env config, structured logging, `/health` and `/ready`, CI (lint, typecheck, gitleaks, unit, e2e), *(B0)* the empty **route contract** (`shared/contract`) and the real HTTP client skeleton with `NEXT_PUBLIC_API_MODE` / `NEXT_PUBLIC_API_REAL_AREAS`, and a production Compose + Caddy skeleton that serves web and api on one origin.
- **Done when**: the web app still passes all its tests from the new location, the API answers `/health`, and CI is green.

### B2 · Database: schema, migrations, seed
- **Do**: tables from `data-model.md` (workspaces, members, brand kit, products and photos, social accounts, campaigns, posts with platform versions and captions per language, media, quality checks, approvals, publish jobs and attempts, results and metrics, research findings, insights, Telegram links and messages, notifications, audit events, automation rules, plans, usage, invoices). Migrations, and a seed that loads the demo "Fashion Store" so the real app looks like the mock. *(B0)* Row-level security with three database roles (`cb_migrator`, `cb_app`, `cb_system`), composite workspace foreign keys, and the schema guard test from `backend/testing.md` §3.
- **Done when**: migrations run up and down, the seed loads, and repository tests pass, including workspace isolation (one workspace can never read another's rows).
- **Done 2026-12-12.** Also added: the `migrate` one-shot image for production Compose; `email_outbox` and `data_requests` move to B11 and B12.

### B3 · Auth, workspaces, members and roles
- **Do**: sign up, log in, log out, email verification, password reset, sessions (Better Auth, identity only; our own `workspaces` and `members` tables); sign-up creates a `setup` workspace; create a workspace with its region; invites; roles (owner, editor, approver) checked on every endpoint; the agency workspace switch; audit events for sensitive actions. Switch `api.auth`, `api.members`, `api.workspace` (core) to real.
- **Done when**: the onboarding and settings e2e tests pass against the real API, and the role tests prove that an editor can't approve.
- **Done 2026-12-12.** Also switched `api.session` and `api.clients`; added `/reset-password`, log out, invite links on the auth page, the role matrix generated from the contract, and the real-API e2e stack (`e2e:real`, CI job `e2e-real`). The settings page's workspace fields stay on the mock until B4 switches `settings`.

### B4 · Core API + first frontend switch
- **Do**: endpoints for workspace and business brain (profile, brand kit, products), regions, markets, languages, settings, notifications, audit log, onboarding draft (autosave). Switch those areas of `lib/api` to real. Server-render the pages that benefit (landing, home) to fix the mobile Lighthouse score deferred from F13 *(B0)* (the VPS serves Next.js behind Caddy compression and Cloudflare caching; B4 measures it). Add the public `plans.list` for the pricing page.
- **Done when**: the business brain, settings and onboarding e2e tests pass on the real API, and the mock still passes the same tests.
- **Done 2026-12-12.** Seven areas real; `plans.list` added; landing server-rendered and measured in Brave: mobile Lighthouse stays ~68 because hydrating the large client-rendered landing blocks the main thread. Follow-up: make the landing's static illustrations server components (see DECISIONS).

### B5 · Media storage and processing
- **Do**: direct uploads to object storage (R2 in production, RustFS locally) with signed URLs that fix the `Content-Type`; type (by content), size and malware checks (sharp re-encode for images, ClamAV for videos when enabled); image resizing and conversion per platform manifest; thumbnails; several photos per product (originals kept as references for the image agent); temporary public links for platforms that pull media; cleanup of unused files.
- **Done when**: product photo upload, the onboarding batch upload and the studio media picker work on the real API, and tests cover bad types, size limits and expired links.

### B6 · Posts, planning, campaigns, approvals and automation
- **Do**: the post lifecycle as one state machine (idea → draft → review → approved → scheduled → publishing → published / failed / on hold) with allowed transitions; platform versions; the shared quality gate on send; approve, bulk approve, undo, reject with reasons; calendar moves (no past, not published); campaigns (create, propose, fill slots, duplicate, pause) with the rule-based planner; research and AI ideas served by the current stand-ins; Autopilot rules using the shared `autopilotDecision`.
- **Done when**: the calendar, campaigns, studio, approvals and automation e2e tests pass on the real API.

### B7 · Job queue, scheduler and publishing engine (mock platform)
- **Do**: the worker app with queues for publishing, media, metrics and token health; the scheduler (workspace time zone, quiet hours, daily caps); one job per platform version with an idempotency key; the six steps from architecture §15 with step tracking, retries with backoff, rate limits, on hold when a login ends, release on reconnect; live updates to the queue page (server-sent events). Publishes through the **mock** plug-in, so the whole engine is proven before real platforms. *(B0)* Adds the lease + reaper (crash recovery), the four error classes, the 2-hour grace window and the optional `findExisting` adapter method (see `backend/jobs.md`).
- **Done when**: the queue e2e tests (publish now, fail → retry, smaller image, on hold → reconnect) pass on the real API, and engine tests prove there are no double posts after a crash or retry.

### B8 · Facebook + Instagram plug-ins (Meta Graph API)
- **Needs**: the Meta app from the owner track (Development mode is enough to build and test on our own accounts, see owner track §0; business verification and App Review come in B12).
- **Do**: the OAuth connect and callback with `state` checks; the Page and Instagram account picker; encrypted tokens; refresh and daily health checks; a manifest checked against current Meta docs (`docsCheckedOn`); validate, prepare media, publish and status for Facebook (text, photo, carousel, video/reel) and Instagram (image, carousel, reel, using the container flow and `content_publishing_limit`); metrics; the data-deletion callback. Swap the connect dialog in `useConnectFlow` for the real redirect. *(B0)* Meta OAuth needs a public HTTPS URL: use staging or a tunnel. `accounts.add` takes `pendingId + externalId` (tokens never reach the browser).
- **Done when**: the shared plug-in contract suite passes for `facebook` and `instagram` with recorded responses, and a live test on a test Page and a test Instagram account publishes each format and reads its metrics.

### B9 · Telegram bot
- **Do**: bot webhook with a secret, linking by code, per-member chat links, notifications (new posts planned, waiting for approval, going out within the hour, delayed, published, failed, login ending), preview messages with Approve / Reject / Edit / Another image / Change time buttons that call the same API as the app, typed instructions (rule-based now, AI in Phase 4), daily and weekly reports, role checks.
- **Done when**: a real test bot approves, rejects and edits a post that the app then shows, and the tests cover unlinked chats, wrong roles and repeated button taps.

### B10 · Analytics ingestion and reports
- **Do**: metric collection jobs at 1 h, 24 h and 7 days after publishing, then weekly; aggregates for 7, 30 and 90 days; the best-time grid per platform; insights stored with evidence (stand-in rules until Phase 4); CSV export from the server; a PDF weekly report.
- **Telegram**: the daily and weekly Telegram reports (built in B9) show real reach, engagement and the best post from the collected metrics.
- **Done when**: the analytics e2e tests pass on the real API with seeded metrics, and the live Meta test account's numbers show up (in the app and in the Telegram reports).

### B11 · Billing, usage and email
*(Runs after Phase 4, decided 2026-12-15: it waits for a payment provider to approve the company anyway, and it can then price the plans and credits on the real AI costs measured in Phase 4.)*
- **Needs**: Phase 4 done (AI usage is already metered per workspace there); a billing sandbox account (owner track §9).
- **Do**: *(B0)* a `BillingProvider` interface, implemented first for the provider that approves the company (Paddle or Polar: you apply to both, see `backend/architecture.md` §7) (plans, trial, change plan, cancel, invoices, payment method through its hosted pages, webhooks), usage and video credits with limits enforced on the server, email notifications (invites, verification, failures, weekly report) using the notification settings.
- **Done when**: the billing e2e tests pass in the provider's test mode, and webhook tests cover payment success, failure and cancellation.

### B12 · Production readiness + Meta App Review
*(Moved to the very end, decided 2026-12-13: B12 is the last chunk of the project. It runs only after every other planned chunk (Phases 3–6, whichever the owner includes before launch) is done and the launch gate passes. Until then everything is built and tested locally, with a tunnel for the Meta OAuth callback and the billing webhooks.)*
- **Launch gate (must all be true before B12 starts)**: every unit, integration and e2e suite is green in CI on `main`; the `@live` suites pass on the local machine (Meta test Page + Instagram, Telegram test bot, billing sandbox, AI providers); the full-journey e2e passes on the real API; no open known follow-ups marked as blocking in STATUS.md; Meta business verification is done; the owner says go.
- **Do**: staging and production deployments *(B0)* (two VPSs with Docker Compose, hardening, deploy with rollback; Postgres and Redis stay on the VPS at first), backups to R2 and a restore test, error tracking and uptime alerts, rate limiting, security headers, a secrets review, a dependency audit, data export and account deletion, a load test of the publishing queue, mobile Lighthouse. Then record the Meta App Review screencast and submit the permissions (business verification must already be done).
- **Done when**: staging passes the full journey e2e, a security review is done, App Review is submitted, and after approval production is switched on for real customers.

## Phase 4: AI agents (to be detailed in A0)
Starts after B10 and before B11 (decided 2026-12-15), and is built and tested locally (B12 production comes last, after every phase). Because billing is not built yet, Phase 4 meters AI usage per workspace itself and enforces a simple hard cost cap from settings/env; B11 later ties those meters to plans and credits. Its first chunk, **A0 · AI plan + decisions (no code)**, splits this phase into chunks, picks the AI providers and models, and sets the cost limits per workspace, replacing the stand-ins behind `LlmProvider` / `ImageProvider`. Order:
Business brain → research agent → strategy/calendar → text engine → image engine → video engine → quality gate → learning loop.
**Telegram with the AI** (in the text-engine chunk or its own chunk, decided in A0): people talk to ContentBee in normal messages in the bot chat ("why this post?", "make it sound like last week's", "what should we post about the sale?"). The AI answers and acts only through the same API actions the member's role allows (security.md §9). The rule-based parser stays as the fallback. When the AI drafts posts by itself, the "new posts planned" notice (B9) tells the team.

## Phase 5: More platforms
One plug-in per chunk, following the checklist in `specs/platforms/plugin-contract.md`. A suggested order is TikTok → YouTube → LinkedIn → Threads → Pinterest → X, adjusted by customer demand.

## Phase 6: Market packs
One market pack per chunk when there are clients in that market (see `specs/product/markets.md`): its caption and interface languages, script fonts (and right-to-left layout if needed), currency, local payment methods, holiday calendar, research sources and local rules. Bangladesh is the first candidate.
