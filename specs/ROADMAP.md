# Roadmap

Work goes in **chunks**. One chunk is one new session or more. Each chunk lists the specs to read, what to deliver and when it is done.
Progress is tracked in [STATUS.md](STATUS.md), and the starting prompts are in [PROMPTS.md](PROMPTS.md).

```
Phase 0  Blueprint            ✓ done
Phase 1  Design               ✓ done (F1 + F2 approved 2026-12-09)
Phase 2  Frontend (mock data) F3 setup → F4 … F12 pages → F13 QA + demo
Phase 3  Backend + Meta       B0 plan → B1–B11 (see below); B12 production moves to the very end
Phase 4  AI agents            A0 plan → A1–A10 (after B10 and before B11, tested locally)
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

### B11 · Billing, usage and email (split 2026-12-24: B11a now, B11b with the provider)
- **B11a · Billing core with a fake payment provider** (needs nothing from the owner): the `BillingProvider` interface with a fake provider and fake hosted checkout; **the free trial (owner 2026-12-24): 14 days of Growth (or the plan picked), up to 15 posts, 1 workspace, 2 seats, 2 research runs + 2 week plans, the trend check, a hidden $2 AI cap; a card is required at checkout to start it (no charge for 14 days); reminders 3 days and 1 day before the first charge (app, Telegram, email); one click to cancel, access to day 14; one trial per card, per account and per Facebook Page; after a cancel the workspace is read-only for 30 days**; plan limits (posts, workspaces, seats) replace the env caps, with the 80% notice and the upgrade / top-up choice at 100%; usage meters; the Billing page on the fake provider; emails through the console sender; plus (from A10) the measured AI cost per workspace and the full-journey e2e with real AI. Plan cards no longer count "AI images" (I1).
- **B11b · Real provider**: Paddle or Polar (whichever approves the company), its sandbox, webhooks, hosted pages, real email sending.
*(Runs after Phase 4, decided 2026-12-15: it waits for a payment provider to approve the company anyway, and it can then price the plans and credits on the real AI costs measured in Phase 4.)*
- **Needs**: Phase 4 done (AI usage is already metered per workspace there); a billing sandbox account (owner track §9).
- **AI limits (owner, 2026-12-15)**: replace Phase 4's env caps with plan limits; add upgrades and top-up packs (images, videos, posts; one-time; plan credits used first; unused top-ups carry over); keep a hidden safety cap per workspace (`ai/providers.md` §8).
- **Do**: *(B0)* a `BillingProvider` interface, implemented first for the provider that approves the company (Paddle or Polar: you apply to both, see `backend/architecture.md` §7) (plans, trial, change plan, cancel, invoices, payment method through its hosted pages, webhooks), usage and video credits with limits enforced on the server, email notifications (invites, verification, failures, weekly report) using the notification settings.
- **At the limit** *(decided 2026-12-15)*: plan limits replace the Phase 4 env caps (a hidden safety cap per workspace stays). At 80% a notice in the app and on Telegram; at 100% AI generation stops with three choices: **upgrade** (new limits at once, difference charged pro-rata), **buy a top-up pack** (one-time extra credits for AI images, videos or posts; plan credits are used first; unused top-ups carry over to the next month; each pack priced above its real AI cost measured in Phase 4) or **wait** for the monthly reset. The free fallbacks (templates, rule-based captions and planner) keep working, and approved scheduled posts always publish.
- **Done when**: the billing e2e tests pass in the provider's test mode, and webhook tests cover payment success, failure and cancellation, and tests cover the limit choices: upgrade, top-up purchase (ledger, carry-over, plan credits used first) and reset.

### B12 · Production readiness (launch with the browser extension; Meta App Review is not part of launch, owner 2026-12-24)
*(Moved to the very end, decided 2026-12-13: B12 is the last chunk of the project. It runs only after every other planned chunk (Phases 3–6, whichever the owner includes before launch) is done and the launch gate passes. Until then everything is built and tested locally, with a tunnel for the Meta OAuth callback and the billing webhooks.)*
- **Launch gate (must all be true before B12 starts)**: every unit, integration and e2e suite is green in CI on `main`; the `@live` suites pass on the local machine (the browser-extension route on the test Facebook Page + Instagram, Telegram test bot, billing sandbox, AI providers); the full-journey e2e passes on the real API; no open known follow-ups marked as blocking in STATUS.md; the Remotion licence re-checked (free only up to 3 people); the owner says go.
- **Do**: staging and production deployments *(B0)* (two VPSs with Docker Compose, hardening, deploy with rollback; Postgres and Redis stay on the VPS at first), backups to R2 and a restore test, error tracking and uptime alerts, rate limiting, security headers, a secrets review, a dependency audit, data export and account deletion, a load test of the publishing queue, mobile Lighthouse. Then record the Meta App Review screencast and submit the permissions (business verification must already be done).
- **Done when**: staging passes the full journey e2e, a security review is done, and production is switched on for real customers (browser-extension route; Meta App Review and business verification come later, when the Meta API route is wanted).
- *(X1, owner decision 2026-12-21)* **At B12 the browser route (the ContentBee extension) is the default publishing route for launch** (`PUBLISH_ROUTE_DEFAULT=browser`, the extension published on the Chrome Web Store, production builds for the production API origin over WSS). The Meta API route (App Review + business verification) comes later and stays available per workspace.

## Phase 4: AI agents
Starts after B10 and before B11 (decided 2026-12-15), and is built and tested locally (B12 production comes last, after every phase). Because billing is not built yet, Phase 4 meters AI usage per workspace itself and enforces a hard cost cap from env; B11 later ties those meters to plans and credits. The plan is in `specs/ai/` (README, providers, architecture, testing).

**Rules for every A chunk:** the principles in `ai/README.md` (the AI suggests, code decides; never invent facts; honest labels set by code; same actions and roles as the app; every call metered and capped; stand-ins stay as the mock and the fallback; slow work is a job; no hard-coded platform, country, currency or language in prompts). Each chunk ships with unit tests, agent tests on fakes, recorded responses, API integration and real-API e2e tests (on fakes), and a small `@live` suite run by hand (`ai/testing.md`). **Browser gate (owner, 2026-12-15):** after the tests and `@live` pass, the chunk is checked by hand in a real browser (Brave + Playwriter) on the local real-API stack with **real AI**; the next chunk does not start until that browser test passes (failures are fixed and re-tested first).

```
A0 plan ─► A1 foundation + brain ─► A2 text ─► A3 quality gate ─► A4 research ─► A5 strategy
   ─► A6 Telegram chat ─► A7 images ─► A8 video ─► A9 learning ─► A10 Phase 4 check ─► B11
```

### A0 · AI plan + decisions (no code)
- **Deliver**: `specs/ai/`, these chunks, provider choices in `DECISIONS.md`, the A1+ prompt in `PROMPTS.md`.
- **Done when**: the owner approves the plan and picks the options in `ai/providers.md`. *(Done 2026-12-15: choices and conditions in `ai/providers.md` §0.)*

### A1 · AI foundation + business brain
- **Read**: `ai/README.md`, `ai/architecture.md` §1–§8, §13–§14, `ai/providers.md`, `ai/testing.md`, `backend/jobs.md`, `backend/security.md`
- **Needs**: `ANTHROPIC_API_KEY` in `.env` with a ~$35 monthly spend limit on the Console (owner track §11). Testing runs every task on Claude Haiku 5.5 (models from env).
- **Do**: `packages/ai` with a **provider-neutral** `LlmProvider` (no Anthropic-only types in agents; caching, effort and refusal handling are adapter options) with the Anthropic adapter (structured outputs, effort, prompt caching, refusal fallback), fakes + `RecordedLlm`, and **an OpenAI adapter skeleton passing the same provider contract tests on recorded/hand-written responses** (no OpenAI key needed; the live comparison stays in A10); `prices.ts`, the meter (reserve → record) with daily, monthly and global caps, 80%/100% notices, `ai.usage`; tables `ai_usage`, `ai_runs`, `ai_cache`, `workspaces.brain_version`; the BullMQ `ai` queue with idempotency and SSE `ai.*` events; the brain block builder; **real product photo reading** (`products.analysePhoto` with the media id, never price/stock/sizes/SKU) and optional website reading in onboarding (profile suggestions the owner confirms).
- **Done when**: onboarding and the product sheet read real photos on the real API (fakes in CI, `@live` by hand), every call writes `ai_usage`, a reached cap answers `plan_limit`, and the mock is unchanged.

### A2 · Text engine
- **Read**: `ai/architecture.md` §3–§4, §11, `platforms/plugin-contract.md` (text limits), `product/markets.md`
- **Do**: `post.generate` job: captions per platform version and caption language (3 options, best one pre-selected, decision `tx-variants`), hashtags and CTA from the manifest and brand kit, saved in `posts.ai`; idea posts get "Write it" (and Autopilot generates them ahead of time); real rewrite chips and Translate; Telegram typed edits ("make it shorter") go to the text engine with `parseInstruction` as the fallback; the editor and approvals show the options.
- **Done when**: an idea post becomes a full post with captions in two languages (one non-Latin) on the real API, prices only from the product, and the e2e tests pass on fakes.

### A3 · Quality gate with the AI reviewer
- **Read**: `ai/architecture.md` §10, `shared/rules/quality.ts`, `shared/rules/automation.ts`
- **Do**: fact rules in code (offers, discounts, sizes, colours), the reviewer (tone, unbacked claims, safety, language, near copies), score with reasons, regenerate on fail (max 2), "needs a person" flag; Autopilot reads the real score; the same gate runs in the app and on Telegram.
- **Done when**: invented prices or offers and wrong-language captions are caught in tests (fakes + recordings), Autopilot holds a failing post, and the UI shows the reasons.

### A4 · Research agent
- **Read**: `ai/architecture.md` §5, §9, `docs/architecture.html` §7, `product/markets.md` (calendar, research sources)
- **Do**: `research.run` as a job (weekly schedule on the region's week start + Run again): web search and fetch (≤ `AI_RESEARCH_MAX_SEARCHES` searches a run, 3 now, at most 8) behind a **`SearchProvider` interface** (Claude's web search tool is the testing adapter; agents get results with URL, date and quoted text, never vendor-specific blocks, so A10 can plug in OpenAI's search or a search API), own analytics, the pack's holidays, products and campaigns → top opportunity, findings with evidence, competitor notes, content mix; `labelFor(evidence)` sets the labels; sources with URL and date shown in the Why? drawer; stand-in fallback.
- **Done when**: a live run gives a report whose VERIFIED findings all have checkable evidence, the label tests pass, and the research page works on the real API.

### A5 · Strategy and calendar
- **Read**: `ai/architecture.md` §3, `docs/architecture.html` §8, `shared/rules/campaign-plan.ts`, `shared/rules/analytics.ts`
- **Do**: the strategy agent plans the week and campaigns (teaser → launch → showcase → reminder → last chance) from research, insights, the best-time grid, products in stock, paused campaigns and platforms, and posting limits; each slot has a "why"; `generateWeek`, `campaigns.propose` and `fillSlots` use it; rule planner as fallback; the "new posts planned" notice.
- **Done when**: Generate next week and a new campaign give AI plans on the real API that respect stock, limits, pauses and best times (tests on fakes), with the rule planner taking over when the AI is unavailable.

### A6 · Telegram with the AI
- **Read**: `ai/architecture.md` §12, `backend/security.md` §9, `packages/telegram/src/render.ts`
- **Do**: normal messages go to the chat agent with the member's allowed tools (`edit_post`, `new_image`, `create_post`, `change_time`, `explain`, `report`); one action per message through the same services with a fresh role check; approve/reject stay buttons; automation questions get a link to the app; `parseInstruction` fallback.
- **Done when**: the e2e tests cover each tool and a refused action per role, and a live chat with the test bot works.

### A7 · Image engine
- **Read**: `ai/architecture.md` §3, §10 (images), `ai/providers.md` §3, `docs/architecture.html` §9B, `packages/media`
- **Needs**: `CUTOUT_API_KEY` with a spending limit (owner track §11) and ~10 real product photos. Scenes: a pre-made library for testing (made with the Figma image tool), OpenAI images for production (decided 2026-12-17; no Gemini).
- **First**: a side-by-side test on 10 real product photos (clothing, shiny/glass, hair/fur edges): composed (A) vs Photoroom (B), shown to the owner with cost per image (budget max $3); **the owner picks the default** before the rest is finished.
- **Do**: `ImageProvider` + `CutoutProvider` adapters (composed and Photoroom, switchable, Photoroom possible as a premium option) and fakes; cut-outs cached per photo; scenes made around the product (cut-out as reference, matching angle, light and perspective), the original cut-out pasted back on top, soft contact shadow and light/colour match; a template renderer (brand fonts, colours, logo, price, text) for composed images and tip/quote/price cards; every ratio from the manifest; "Another image" in the app and on Telegram; the product-area check; template cards as the free fallback (cap reached, AI failed, image rejected by the gate); every image through the gate and approval; media saved through `packages/media`.
- **Done when**: a product post gets a branded image in each needed ratio on the real API, the product pixels are unchanged (tested; since A7.5, 2026-12-19: recognisably the same product, tested by the same-product check), and the e2e tests pass on fakes.

### A8 · Video engine
- **Read**: `ai/providers.md` §4, `docs/architecture.html` §9C, `backend/jobs.md` (media queue)
- **Needs**: the licensed music set; Remotion licence confirmed (owner track §11).
- **Do**: the storyboard from the text engine (scenes, on-screen text, timing, transitions, music mood); `VideoRenderer` (Remotion templates; a simple FFmpeg-only renderer with zoom, slide, fade and captions as the fallback if Remotion fails or its licence becomes a problem) in the worker; every video through the gate and approval; 9:16 MP4 + cover, sized per platform; subtitles from scene text; render progress over SSE; the video studio and "Use video" on the real API.
- **Done when**: a 15-second product video renders on the local worker from real photos, plays in the studio and passes the platform checks; tests on the fake renderer pass.

### A8.5 · Video quality (owner approved 2026-12-18) · **shelved (video maker off by owner decision 2026-12-20)**
- **Shelved**: ContentBee no longer makes videos (V1 below). The code stays, switched off behind `VIDEO_MAKER_ENABLED` (default off); its package tests keep running. Not done: the browser test with a quality judgement never ran.
- **Read**: `ai/architecture.md` §22.4–22.5, `ai/testing.md` §10
- **Needs**: nothing new from the owner (no backgrounds or music to add); the bundled fonts are SIL OFL 1.1.
- **Do**: looks per product in three layers (code-drawn styles with variants; parameters drawn inside each style's ranges; scene blocks); the product's visual profile (measured, "unknown" when not) and business info kept apart and stored with the video; product lighting (contact + cast shadow, own-pixel reflection, rim glow, one capped uniform exposure/white-balance gain the frame check undoes); mask cleaning (no sandbox watermark); type per look with measured 4.5:1 contrast; larger product, slower camera for calm styles; photo quality tips; the FFmpeg fallback keeps the look; the AI may suggest a style, code decides.
- **Done when**: samples of ≥ 8 different products (plus the prototype perfumes, a brand card and a no-product post) each get a fitting look, pass the frame check and read at ≥ 4.5:1; tests cover look selection, every style's parameter constraints, contrast, exposure bounds and the product check (swap, warp, recolour fail; the known uniform gain passes); the browser test judges the quality.
- **Follow-up (later chunk)**: the owner's own background photos as an optional look source (upload, cut to the stage, lit by the look's rig); a production music source (still open); beat-synced cuts; Meta ads safe zones as a registry field.

### V1 · Own videos (owner decision 2026-12-20)
- **Read**: `product/overview.md` (own videos), `platforms/plugin-contract.md` (`media.videoFormats`), `ai/architecture.md` §22 (video maker off), `backend/billing.md`, DECISIONS 2026-12-20
- **Do**: the customer uploads their own product video (MP4/MOV/WebM ≤ 500 MB; FFmpeg reads length, shape and codec and takes a cover); it plays in the editor, previews, the calendar sheet and approvals; the post becomes a Reel (or a feed video when every platform takes one); platform checks per placement from each plug-in's `videoFormats` with friendly fixes; publishing through the official video APIs (Facebook Page video or Reel, Instagram Reel); captions see the video's cover frame (context only, never facts); Telegram previews the video with Approve / Edit / Reject; Autopilot waits for the video; the video maker (A8/A8.5) switched off behind `VIDEO_MAKER_ENABLED` (default off: no UI, route, Telegram button, Autopilot or planner path makes videos); plans without a video quota (posts, AI images, workspaces, seats; prices unchanged).
- **Done when**: upload, platform checks (pass and fail), caption with the cover frame, approval and publish of a video post (mock and fake Meta) and the flag-off guard are tested; all suites pass.

### AWP · Automatic weekly plan (owner decision 2026-12-21)
- **Read**: `ai/architecture.md` §19 (strategy), §9 (research), §24 (this chunk), `specs/frontend/pages.md` (Automation), DECISIONS 2026-12-21
- **Do**: after a workspace's weekly research, plan next week by itself with the same `plan.week` job and key as "Generate next week" (never two plans for one week); skip with a logged reason when the setting is off, posting is paused, the plan has no posts left, no platform is connected, or the week already has a plan or enough posts; respect `AI_RESEARCH_AUTORUN` with the AI on, and plan with the rule planner when it is off; a Telegram summary to the approvers with a link to that week; the "Plan next week automatically" setting on the Automation page (on by default, audited); posts marked "Planned by ContentBee".
- **Done when**: unit tests for the decision, API/worker integration tests (once a week, idempotent, setting off, click ↔ auto, Telegram summary through the fake Bot API), mock e2e for the setting and a real-API e2e with the test clock knob pass; all suites pass.

### X1 · Browser extension publishing (owner decision 2026-12-21)
- **Read**: `platforms/browser-extension.md`, `platforms/plugin-contract.md` (`routes`, `browser`), `backend/jobs.md` §X1, `backend/security.md` §X1, DECISIONS 2026-12-21
- **Do**: a publishing route per plug-in and workspace (`api` | `browser`, default from env); the ContentBee MV3 extension for Chrome and Brave (popup, service worker with a kept-alive socket, per-platform drivers with selectors in one place, pacing, daily cap, dedupe, `ui_changed` stop); a WebSocket gateway in the API (pairing with one-time codes, hashed and rotated device tokens, version check, presence, one job at a time per browser, several browsers per workspace and workspaces per browser); browser jobs for publish (with a check before any second try), metrics (daily for 7 days, "from the page") and account lists; waiting for a browser with a grace window; the Accounts page (route, risk notice, install guide, pairing, browsers, Pause, Disconnect, Pages found, health); the privacy page; store-ready packaging and a tester zip.
- **Done when**: unit, API integration with a fake extension over a real WebSocket, driver tests against local fake pages, mock e2e and real-API e2e pass; all suites pass; then the X1 browser test (Brave, one post to the owner's TEST Page and its numbers).

### A7.5 · Image quality (owner approved 2026-12-19)
- **Read**: `ai/architecture.md` §23, `ai/testing.md`
- **Needs**: nothing new from the owner (Photoroom sandbox key and the Pexels test library are already there; OpenAI waits for A10).
- **Do**: inspect A7 and write why it looks templated; research → rules in code; product analysis by code (+ vision for material/finish only, "unknown" when unsure) kept apart from business info; photo tips (never blocking); provider interfaces switched by env (no OpenAI in testing); mask validation with a framed-on-set fallback; built, lit environments per look (one look system with video); library scenes only when they score well for the product; independent layouts per format from the registry's safe areas; designed type with measured contrast; deterministic QA with bounded retries; the full creative config saved (re-render keeps it, New image picks another direction, the previous image kept).
- **Done when**: BEFORE/AFTER samples (Copper Cologne in several directions; ≥ 8 kinds of product in 4:5, 1:1 and 9:16, ≥ 5 in several directions) pass QA with sample notes; unit tests (analysis, tips, scene scoring, look variety, layouts, contrast, QA swap/warp/recolour, provider switching) and integration tests (reproducibility) pass; the browser test judges the quality.

### A9 · Learning loop
- **Read**: `ai/architecture.md` §3, §13, `shared/rules/analytics.ts`, `docs/architecture.html` §17
- **Do**: lessons from edits and rejection reasons (`brain_lessons`, with evidence and Undo); insight explanations written by the AI from B10's numbers (labels unchanged: verified at 5+ posts a side); the strategy agent reads insights and lessons (with the existing Undo / Bring it back); a small experiment per week (hook style, time, format) labelled as an experiment; pgvector + Voyage only if a workspace's history outgrows the prompt.
- **Done when**: an undone lesson or insight stops affecting the next plan (tested), and the analytics page and weekly report show AI explanations on the real API.

### R0 · Offline safety + finished posts for approval (owner decision 2026-12-22) · done 2026-12-22 (browser test passed)
- **Read**: `platforms/browser-extension.md`, `ai/architecture.md` (Autopilot pre-write, AWP), `backend/jobs.md` §X1, DECISIONS 2026-12-22
- **Do**: (1) **Approval mode writes too**: idea posts on a platform in Approval mode are written automatically 48 h before their time (the same `post.generate` pre-write as Autopilot) and sent as a finished post for Approve / Edit / Reject in the app and on Telegram; (2) **remind before, not after**: about 1 h before a browser-route post, if no browser of the workspace is online, a Telegram/app notice ("open Chrome so your 18:00 post can go out"); (3) **one tap after a miss**: a post that missed its grace window offers "Post now", "Move to the next good time" or "Skip" (app + Telegram); (4) **keep running**: the extension asks for the `background` permission so it keeps working with the browser window closed, and the install guide shows "Continue running background apps" and "open the browser when Windows starts" for Chrome and Brave (tested on both before promising it); (5) **catch up**: a missed research gathering runs when the browser comes back, and the weekly plan waits a little for it.
- **Done when**: unit, integration and e2e tests pass; the browser test shows the before-post reminder, a missed post's three choices, an Approval-mode post written 48 h ahead and approved from Telegram's fake harness, and the extension still connected after the browser window is closed.
- **As built (2026-12-22)**: (1)–(4) built (extension 1.0.17). (5) **catch up** is not code in R0: browser publish jobs already wake when a device connects, and the weekly plan already waits for this week's research through the worker's hourly catch-up; a browser research gathering only exists from R1, so "a missed gathering runs when the browser comes back, and the plan waits a capped time then uses what it has" is an R1 requirement (DECISIONS 2026-12-22, R0).

### R1 · Platform trend signals (owner decision 2026-12-22) · done 2026-12-23 (browser test passed)
- **Read**: `platforms/browser-extension.md`, DECISIONS 2026-12-22 (Research 2), `ai/architecture.md` §9
- **Also (from R0)**: a browser gathering missed while no browser was online runs when one comes back; the weekly plan waits a capped time for it, then plans with what it has (never blocks the plan).
- **Do**: onboarding/settings pick 2–5 competitors and 5–10 niche hashtags (AI suggests, the owner confirms); browser jobs that read, in the customer's own logged-in browser, the niche's hashtag pages (top posts and their likes/comments), the niche's Reels/Explore (formats, hooks, sound names only) and the chosen competitors' recent posts with their counts; only numbers and short public text are kept, never data about the people who commented. **Human pace (required):** a few pages with varied pauses (seconds to a minute) spread over hours, a daily page limit per account, one job at a time, a background window that never slows the customer's work, and a full stop with a notice on any checkpoint, warning or block.
- **Done when**: driver tests against local fake pages, pacing/limit/stop tests and the browser test on the owner's TEST accounts (read only) pass.
- **As built (2026-12-23)**: picks in Settings → Trend reading and (optional) onboarding; `readTrends` browser jobs (extension ≥ 1.0.18, drivers `instagram.trends@1` hashtag/Explore/competitor, `facebook.trends@1` competitor; which kinds a platform reads comes from its manifest `browser.trends`); pace enforced by the server planner and again in the extension; checkpoint/login wall/"try again later" → full stop per platform with one notice in the app and on Telegram until Resume; signals in `trend_signals` (migration 0022), on the Research page and in research prompt `research-5` (only when there are signals). See `platforms/browser-extension.md` §9.

### R2 · The page's own insights · done 2026-12-23 (browser re-test passed)
- **Do**: browser jobs read the Page's and Instagram's insights (reach, followers, the hours followers are online, top posts) from Business Suite / the Professional Dashboard, with the same human-pace rules; stored as the business's own results with evidence; best times and formats come from the audience's online hours.
- **Done when**: tests pass and the browser test reads the TEST accounts' insights.
- **As built (2026-12-23)**: own switch in Settings → Trend reading → "Your page's insights"; read-only `readInsights` browser jobs (extension ≥ 1.0.22 after fix round 1, drivers `facebook.insights@1` Business Suite Results (metric cards; Viewers as reach) + Audience (`people?…&audience_tab=demographics`: followers, "not enough followers yet") + the public Page, `instagram.insights@1` own profile (checked) + insights page + own posts; URLs checked live; the reading budget counts in the workspace's day on both sides), only for the workspace's own connected accounts that the browser's scan shows; trend reading's pace, budget, one-job-at-a-time and stops shared (DECISIONS 2026-12-23, R2); each account about every two days; snapshots in `account_insights` (migration 0023) with the hours moved into the workspace's zone; best-time grid blend, ESTIMATED audience insights for research/plan/learning, Analytics "Your audience · From your browser". See `platforms/browser-extension.md` §10, `ai/architecture.md` §27.

### R3 · Trend analyst in the research agent · done 2026-12-23 (browser test with real AI passed)
- **Do**: the research agent combines web research with R1 and R2 (every finding with evidence, labels checked by code as today); a fast trend check twice a week that suggests one extra post for approval when a strong trend fits the business.
- **Done when**: golden cases and integration tests pass; the browser test with real AI shows a report built on platform signals.
- **As built (2026-12-23)**: research prompt `research-6` when there are platform signals or browser-read insights (`research-4` unchanged otherwise); code caps anything browser-derived at ESTIMATED and every finding shows its origins (From your browser / From the web / Your results / Holiday calendar). The trend check (`trend.check`, `trend-check-1`, fast model): twice a week in the workspace's zone (week start + 1 and + 4 days, from 10:00), one `trend_checks` row per window (migration 0025); code picks strong trends (fresh ≤ 4 days, ≥ 3 posts, format ≥ 60 %, plannable, supported by another page, research or own insights) and skips weak/stale/duplicate/off-brand/no room; the small AI call only chooses among them and proposes the idea, which code checks; ONE extra post, written and sent for approval (Approvals + Telegram card), never Autopilot. Switch in Settings → Trend reading (on by default), "Check now" + last/next check on the Research page, mock + scenario panel. Dev: `TREND_CHECK_FAST=true`. See `ai/architecture.md` §28.

### R4 · Reach playbook + comment helper · done 2026-12-23 (browser test passed)
- **Do**: the strategy and text agents always try the approach most likely to raise reach (never promised): formats by what works (Reels from the customer's own videos), first-line hooks, carousels for saves, a niche + medium + local hashtag mix checked against R1, posting at the audience's online hours, one A/B experiment a week measured by A9, a warning when the posting rhythm drops; the comment helper: new comments on our posts arrive on Telegram with a suggested reply, and the extension posts the reply the owner approves.
- **Done when**: tests pass and the browser test shows a plan following the playbook and one approved reply posted on the TEST accounts.
- **As built (2026-12-23)**: **Reach playbook** (`shared/rules/playbook.ts`, `ai/architecture.md` §29): after the week is planned (AI or rules) and A9's experiment is picked, code's `applyPlaybook` sets formats by evidence (own results' format insight → R2's audience format → R1's signals: a format with ≥ 60 % of a page's 3+ top posts) and makes up to 2 Reels from the owner's OWN unused ready videos that pass every platform's Reel checks (the video is attached; never a Reel nobody filmed), at most 1 carousel for saves (a product with 3+ photos), at most 2 other switches; campaign, experiment and trend posts keep their format; every post gets `plan.playbook.choices` (kind, what, why, label VERIFIED/ESTIMATED/DEFAULT; a reason that promises reach is dropped by code). The writer (`caption-8` when a playbook is set, `caption-7` otherwise) gets the hook limit from the manifest (`text.hookChars`), a hashtag mix (niche + medium + local, local tags from the workspace's city/country or the market pack) sized by R1's signals and checked by code (`hookProblem`: empty, long, clickbait, promise or shouting first line by the language registry's words; `checkMix`), and saves the hashtag choice. Time choices come from R2's audience hours (ESTIMATED) or the best-time note (DEFAULT); A9's weekly experiment is the one A/B test (reused, not duplicated). **Rhythm warning**: the worker's hourly `rhythmSweep` warns once a week per workspace (audit `playbook.rhythm`) when the last 7 days had half the usual weekly posts or fewer and the coming week doesn't make up for it: in-app `rhythm_drop` + Telegram "📉", never a promise. **Comment helper** (owner decision 2026-12-22 under Research 2): its own switch in Settings → Trend reading → "Comment helper" (`trend_settings.comments_on`, default off, managers, audited); read-only `readComments` browser jobs (extension ≥ 1.0.23, drivers `facebook.comments@1`, `instagram.comments@1`; platforms with `browser.comments` in the manifest) on the workspace's own posts published in the last 7 days (≤ 3 posts a read, each platform about every 4 h, `TREND_FAST` 10 min) at trend reading's pace, page budget, one job at a time, hours, publish-first and checkpoint stops; only the comment's text and the commenter's display handle are kept (`post_comments`, migration 0026, deduped by platform + post + comment id, pruned after 30 days by the read and the worker's hourly maintenance); the Page's own comments and ones it already answered are skipped. Each new comment: code flags spam and abuse; the AI (`comment.reply`, `comment-reply-1`, fast model, the comment as untrusted data) suggests a one-line reply in the brand's voice or says a person must answer (`cant_answer`); code checks the reply (no link, no price but the product's, no offer, no promise, no banned word); AI off → code thanks praise and flags the rest. In the app (Approvals → Comments, Waiting/All) and on Telegram (card with ✅ Approve / ✏️ Edit / Skip; Edit takes the next typed message): Approve, Edit or Skip (approvers). Only an approval makes a `postReply` job (key `reply:<id>:p<n>`) that types exactly the approved text into that comment's reply box with the publish route's trusted typing (only the reply box and its submit button; Enter through CDP where the page has no button), verifies it shows, dedupes by job key and by platform + post + comment id; a failure after the button or a timeout makes a `check` job first (`reply:<id>:c<n>`), a check that finds nothing allows one more try (at most 2), `ui_changed`/`post_gone` before the button stops with the error. Never an automatic reply (Autopilot included, no switch for it). Every step audited (`comment.approve/edit/skip/replied/failed/read`); "✅ Replied to …" on Telegram. **R3 follow-up**: `facebook.metrics@3` reads a post's numbers only inside the post itself (the article, an `[aria-posinset]` feed unit, or the `/photo/?fbid=` viewer's main/dialog holding the post's actions), never from comments or captions (leaf labels first), and a removed post fails `post_gone`; fixture tests for the new layouts. Mock + scenario panel ("New comment arrives", "Rhythm drop"). See `platforms/browser-extension.md` §11. **Fix round 1 (2026-12-23, extension 1.0.24)**: Facebook replies only as the Page through Business Suite's inbox (Facebook comments view; the post page acts as the person's profile and is only read), an identity guard on every reply surface (`wrong_account`, nothing typed), a send proven by an empty box + the Page's reply, `postReply` only to ≥ 1.0.24 (`REPLY_MIN_VERSION`; the job carries the Page's asset id), approved replies with no live job queued by housekeeping, post links keep their identity parameters (`postUrlKey`).

### I1 · Own images (owner decision 2026-12-24) · done 2026-12-24 (browser test with real AI passed after fix round 1)
- **Read**: DECISIONS 2026-12-24 (own images), V1 (own videos, the model to follow), `platforms/plugin-contract.md` (`media`, `text.textOnlyPosts`), `ai/architecture.md` (A7/A7.5 image engine), `frontend/pages.md` (editor, approvals, calendar sheet)
- **Do**: the image engine is switched off by a flag, like the video maker (default off: no Photoroom background removal, no built scenes or designs, no text on images, no image analysis); posts use the owner's own photos (product library or upload) **exactly as uploaded**, never cropped, resized for looks or written on; each platform's shape and size rules are checked from its plug-in manifest and a photo that doesn't fit gets a plain warning (which platform, what it needs), never an automatic change; a planned post that needs media (photo, carousel, Reel/short video) and has none **asks the owner for it** in the app and on Telegram before it can go out; the owner can add the media, or approve without it: then the post is written as a text post (a caption made for text) and goes only to platforms whose manifest allows text-only posts (others are skipped with a clear note, e.g. "Instagram needs a photo or video"); the strategy agent plans with the media the business has (and asks for what's missing) instead of assuming generated images.
- **Done when**: unit, integration and e2e tests cover the flag-off guard, as-uploaded publishing, the shape warnings, the ask for media (app + fake Telegram), approve-without-media gives a text post on text-capable platforms only, and a Reel/short asked for; all suites pass; then a browser test with real AI.
- **As built (2026-12-24)**: `IMAGE_ENGINE_ENABLED` (default off; `config.imageEngine`, process-wide `imageEngineOn()`); off: the four engine routes unregistered (404), no image jobs, Photoroom or `image.analyze`, engine images hidden and not published, `workspace.imageEngine` hides the engine's buttons. Uploads keep the photo as uploaded (`media/own-photo.ts` `keepAsUploaded`: metadata stripped without re-encoding, orientation kept, ClamAV scan, decode/bomb check, WebP thumbnail); publishing sends the stored bytes (`createMediaLinks(asUploaded)`, no smaller copy). Shape/size checks from manifests (`shared/rules/own-photo.ts`; manifest `media.image.minWidth`/`maxEdge`, Instagram 320 px) → plain warnings in the editor, Approvals, calendar sheet, Telegram preview and the gate (`fix: "media"`); a platform that would refuse the photo fails its job with the same sentence. Ask for media (`mediaNeed`, scheduler `mediaAsks`: 48 h ahead, ideas 24 h, once per scheduled time, bell `media_needed` + Telegram deep link "Add a photo" + "✅ Approve as text post"; approval previews too). `POST /v1/posts/:id/approve-without-media` (+ Telegram `approve_text`): text-only platforms kept (manifest `textOnlyPosts`), others skipped with a note shown before approving, caption rewritten (`text_post` edit kind or code), audited `post.text_only`. Plain Approve of a post that needs a photo → 422 (a video post may still be approved, V1). Planner attaches product photos (`pickPhotos`); strategy gets `media` facts (prompt versions unchanged). Mock + demo seed use sample product photos; scenario panel "A post needs a photo", "A photo in the wrong shape". No migration. DECISIONS 2026-12-24 (I1 ×6).

### G1 · Google sign-in (owner 2026-12-24) · ON HOLD
- **Needs**: a Google Cloud project with an OAuth web client (Google Auth Platform: Branding, Audience External, Client with `http://localhost:3100` and `/v1/auth/callback/google`); `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in `.env`. Plain Google Cloud Console, not Firebase. Held 2026-12-24: the console could not be driven reliably in the browser test session; resume with the owner.
- **Do**: Better Auth's Google provider, on only when both keys exist; sign-up with Google (verified email, region hints kept through the redirect, onboarding as usual); same verified email links to the existing account; invites accepted with a matching Google email; settings show "Signed in with Google"; fake Google server in tests.
- **Done when**: tests pass and a browser test signs up and logs in with a Google test user.

### A10 · Phase 4 check + OpenAI adapter · SKIPPED (owner 2026-12-24)
*(Claude stays the AI provider for now: Sonnet 5.6 for research-based work, Haiku 5.5 for the rest. The OpenAI adapter is not built. The two parts that still matter move to B11a: measuring the real AI cost per workspace for pricing, and the full-journey e2e with real AI.)*
- **Needs**: `OPENAI_API_KEY` in `.env` with a spend limit (owner track §11).
- **Do**: the **OpenAI adapter** for production (owner's choice) behind `LlmProvider`, with a search source for research on OpenAI's side (its own search tool or a separate search API, checked in current docs), compared with Claude on the golden cases and recorded; the full-journey e2e with AI on the real API (fakes in CI) and once live (`@live`, budget set by the owner); golden quality cases; a simulated month on the demo seed to measure real cost per task and per workspace on the production provider (replace the estimates in `ai/providers.md` §6); the cache hit rate; follow-ups recorded.
- **Done when**: all suites are green, the live journey passes, and the measured cost table is ready for B11 pricing.

## Phase 5: More platforms
*(Owner 2026-12-24: launch with Facebook + Instagram only; Phases 5 and 6 come after launch.)*
One plug-in per chunk, following the checklist in `specs/platforms/plugin-contract.md`. A suggested order is TikTok → YouTube → LinkedIn → Threads → Pinterest → X, adjusted by customer demand.

## Phase 6: Market packs
One market pack per chunk when there are clients in that market (see `specs/product/markets.md`): its caption and interface languages, script fonts (and right-to-left layout if needed), currency, local payment methods, holiday calendar, research sources and local rules. Bangladesh is the first candidate.
