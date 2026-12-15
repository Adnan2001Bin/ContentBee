# Starting prompts

**Easiest way:** in a new session, type one short line, e.g. `Run the F1 prompt from specs/PROMPTS.md`.
Or copy only the text inside **one** grey code block below. Don't paste the whole file.

Start a **new session** for each chunk and paste its prompt. Every prompt makes Claude read `CLAUDE.md` and `specs/STATUS.md` first, so it knows what is done.
If a chunk doesn't finish in one session, use the **Continue** prompt at the bottom.

---

## F1 · Design research + design plan
```
We are starting chunk F1 · Design research + design plan for ContentBee.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (F1), specs/design/README.md, specs/frontend/pages.md,
specs/frontend/mock-data.md and specs/product/overview.md. Also open docs/review.html and docs/wireframes.html to understand the product.

ContentBee is an AI social media marketing assistant for small businesses (international; local markets come as market packs): it researches, plans,
creates text/image/video posts, gets approval on Telegram (or runs on Autopilot) and publishes to Facebook/Instagram.
We need a marketing site and a dashboard app (20 pages, listed in specs/frontend/pages.md).

GOAL: a MODERN, premium design that looks like a top 2025–2026 SaaS product, not a generic template or an old-style admin panel.
Modern means, for example:
- clean layouts with generous white space, a clear visual hierarchy and bold, large typography
- bento-grid feature sections, real product UI shown in the hero, layered cards with soft shadows, rounded corners
- a confident brand colour with subtle gradients, glow or glass effects used with restraint, and a polished dark mode
- smooth motion: scroll reveals, hover and press micro-interactions, animated counters and charts, page and modal transitions
- a dashboard that feels light and fast: calm surfaces, clear data, friendly empty states, skeleton loaders
- mobile-first details for owners who work from their phone
Pick only references that are current (redesigned or launched in 2024–2026), and explain in the summary what makes each one feel modern.

STEP 1 · Find the references yourself (I am not giving you a list)
Research and choose 6–10 of the best modern references for OUR product. Search the web and design galleries
(e.g. land-book, godly, saaspo, lapa.ninja, Mobbin if available, Dribbble for dashboards) and look at the leading products in our space
(social media schedulers and AI marketing tools such as Buffer, Later, Hootsuite, Metricool, Predis, Ocoya, and modern AI SaaS sites).
Cover all of these needs:
- marketing landing page (hero, product story, features, pricing, FAQ, CTA)
- dashboard app shell and home dashboard
- content calendar / scheduler
- post editor with platform previews
- approval inbox and chat-style (Telegram-like) approval
- analytics with charts
- onboarding wizard
Before capturing, list the chosen references in a table (URL, what it is good for, which ContentBee pages it helps), and tell me.

STEP 2 · Collect the resources (use playwriter / Playwright, or any other browser tool that works)
For each reference, save to design/references/<site>/:
1. Full-page screenshots at 1440, 768 and 390 widths, plus one screenshot per important section or screen.
2. Useful images and visual assets (internal reference only, never used in the product).
3. motion.md: animations and interactions (scroll reveals, hover, sticky, marquee, page and modal transitions)
   with trigger, duration and easing. Record short screen captures of the important ones if possible.
4. tokens.md: colours (hex), font families, weights, type scale, spacing, grid, radius, shadows, breakpoints (from computed styles).
5. sections.md: every section or screen in order, with its purpose, layout and components.
If a site blocks automation or needs a login, use its public pages, gallery screenshots or official product screenshots, and note it.

STEP 3 · Analyse, don't copy
IMPORTANT: the references are only for analysis. Do NOT copy any site. Learn why they work, then create a NEW, original
design for ContentBee. Don't reuse their logos, text, illustrations, images or exact colour palettes.

Write specs/design/research-summary.md:
- the reference table and, for each, what we learn and why it works (patterns and principles),
- what our users need (small business owners, many on mobile, captions in several languages, low design skill, busy) and how the design serves them,
- gaps: what ContentBee needs that no reference shows well, and how we will design it,
- what to avoid or remove.

STEP 4 · Design plan
Write specs/design/design-plan.md:
- the ContentBee design direction (modern, premium, friendly): personality, palette (light + dark if chosen), typography (Latin by default; scripts added by market packs),
  spacing, radius, shadows, icon style, illustration/image style, motion rules, and why each fits ContentBee,
- the component inventory (app shell, cards, post card, platform chip/preview, calendar, status badges, chat bubbles, charts, forms, empty states...),
- the layout plan for each of the 20 pages in pages.md: sections in order, the main component and which reference pattern inspired it,
- the mock data each page needs to show the feature working (from mock-data.md); add anything missing to mock-data.md,
- the plan for F2 wireframes (files, order, how the pages will be linked).
Update pages.md if sections should be added or removed, and say why.

Show me the reference table, the key screenshots, the summary and the design plan. STOP there: don't make wireframes yet.
Update specs/STATUS.md (F1 → review, next step = F2 after my approval) and the session log.
```

## F2 · Design system + wireframes
```
We are starting chunk F2 · Design system + wireframes for ContentBee.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (F2), specs/design/research-summary.md, specs/design/design-plan.md,
specs/design/README.md, specs/frontend/pages.md and specs/frontend/mock-data.md. Also look at the blueprint screens in docs/wireframes.html.

The design must be ContentBee's own, built from the approved design plan. It must not copy any reference site.
It must look MODERN and premium (2025–2026 SaaS quality): bold type, generous spacing, bento grids, soft layered cards,
subtle gradients, a polished dark mode, and motion notes (what animates and how) written on each wireframe.
1. Write specs/design/design-system.md: tokens (colour, type, spacing, radius, shadow, motion) and the component list with states.
2. Make wireframes for all 20 pages in specs/frontend/pages.md, following the page layouts in design-plan.md, in design/wireframes/
   (HTML, with an index page and a page switcher). Use real labels and realistic mock data from the demo business "Fashion Store"
   (posts, products, calendar slots, approvals, Telegram messages, charts), so I can understand how each section and feature works.
   Make key interactions clickable (tabs, opening a post, approve/reject, connect account, switching week/month) so the flow is clear.
   Show the main states (empty, loading, error) where they matter, and the desktop and mobile layout for key pages.
3. The platform UI (connect cards, previews, filters) must show Facebook and Instagram as active and the other platforms as "Coming soon".
   The brand colour must stay editable: every brand colour comes from the `brand-*` tokens generated from one base value (design-plan.md §2), and the wireframe toolbar has a brand colour switcher.
4. If a page needs sections added or removed compared with pages.md, update pages.md and tell me why.

Open the wireframes in the browser, take screenshots and check them yourself, then show me.
Update specs/STATUS.md (F2 → review). I will approve them before frontend work starts.
```

## F3 · Frontend setup + foundations
```
We are starting chunk F3 · Frontend setup + foundations for ContentBee. F2 wireframes are approved.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (F3), specs/frontend/stack-and-structure.md, specs/frontend/mock-data.md,
specs/frontend/testing.md, specs/platforms/plugin-contract.md and specs/design/design-system.md.

Create the web/ app as described in stack-and-structure.md (check current setup docs with Context7 before installing):
- Next.js + TypeScript + Tailwind + shadcn/ui, with the design tokens wired into the theme
- base UI components and the app shell (sidebar, topbar, workspace switcher) matching the wireframes
- src/platforms/: the registry, types, manifests for all 8 platforms (facebook + instagram enabled, the rest coming_soon) and the mock adapter
- src/mocks/: types, fixtures for the demo scenario, the mock API with delays, and the scenario dev panel
- Vitest + Testing Library + Playwright + axe, with the F3 tests from testing.md

Run the app and the tests, fix what fails, then update specs/STATUS.md (F3 → done, test counts, next step = F4) and the session log.
```

## F4 – F12 · Page chunks (one prompt; change the chunk line)
```
We are starting chunk <F4 · Marketing site> for ContentBee.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (this chunk), specs/frontend/pages.md (only this chunk's rows),
specs/design/design-system.md, specs/frontend/mock-data.md and specs/frontend/testing.md, then open the matching wireframes in design/wireframes/.

Build these pages in web/ exactly as pages.md describes, using mock data through src/lib/api (no fixture imports in components):
- every feature bullet works when clicked, with realistic mock behaviour
- loading, empty and error states (forceable from the scenario panel)
- responsive (1440, 768, 390), keyboard accessible
- platform-specific UI is read from the platform registry, with no hard-coded platform names
Write the tests listed for this chunk in testing.md. Run the app, check the pages in the browser with screenshots, and run all tests.
Update specs/STATUS.md (chunk → done, test counts, next step) and the session log. If you changed a page's design, update pages.md.
```
Chunk lines to use:
- `F4 · Marketing site (landing, pricing, login/signup)`
- `F5 · Onboarding wizard + home dashboard`
- `F6 · Business brain (profile, brand kit, product library)`
- `F7 · Research + content calendar + campaigns`
- `F8 · Content studio (post editor with platform previews + video studio)`
- `F9 · Approvals inbox + Telegram simulator + automation rules`
- `F10 · Connected accounts + publishing queue`
- `F11 · Analytics & learning`
- `F12 · Settings, team and roles, billing, agency workspace switcher`

## F13 · QA + demo
```
We are starting chunk F13 · QA + demo for ContentBee.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (F13) and specs/frontend/testing.md.
1. Write the full-journey Playwright test: sign up → onboarding → plan → edit → approve (also via the Telegram simulator) → publish
   (success, and failure + retry) → analytics.
2. Run an accessibility pass (axe on every page), a responsive pass (1440/768/390 screenshots) and Lighthouse. Fix the issues.
3. Write specs/frontend/demo-script.md: a click-by-click walkthrough I can show to a reviewer.
Update specs/STATUS.md (F13 → done, Phase 2 complete) and the session log.
```

---

## B0 · Backend plan + decisions
```
We are starting chunk B0 · Backend plan + decisions for ContentBee. The frontend with mock data is finished (F3–F13).
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (Phase 3 and B0), specs/DECISIONS.md, specs/platforms/plugin-contract.md,
specs/product/markets.md, docs/architecture.html (§5 system, §14–§19), web/src/mocks/types.ts, web/src/mocks/api/index.ts and web/src/lib/api/index.ts.

Don't write app code in this chunk. Plan the backend:
1. Recommend and explain the stack for each pending tech-* decision (backend framework, database + ORM, queue, object storage,
   hosting, auth library, API style, payment provider). Prefer TypeScript so the pure code in web/src/lib (quality gate, Autopilot,
   campaign rules, registries, markets) can be shared. Check current docs (Context7 / web) for every library and provider you
   recommend, and check that the payment provider supports a company registered in our country (ask me which country).
   Show me the options with a recommendation and let me choose.
2. Write specs/backend/: architecture.md, data-model.md (a table per mock type, keys, indexes, workspace scoping),
   api.md (an endpoint for every mock API function, with roles and ApiError codes), jobs.md (queues, schedules, retries, idempotency),
   security.md (token encryption, roles, rate limits, data deletion, secrets) and testing.md (unit, API integration, contract, e2e on the real API).
3. Plan how lib/api switches from the mock to the real API one area at a time, keeping the mock for the demo and tests.
4. Refine chunks B1–B12 in ROADMAP.md if needed, and list the owner-track tasks I must start now (Meta business verification etc.).
Record the decisions in specs/DECISIONS.md, update specs/STATUS.md (B0 → review) and the session log. STOP for my approval.
```

## B1 – B12 · Backend chunks (one prompt; change the chunk line)
```
We are starting chunk <B1 · Monorepo, shared code, local infra, CI> for ContentBee.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (this chunk), specs/DECISIONS.md and the specs/backend/ files this chunk needs
(architecture, data-model, api, jobs, security, testing). Check current docs (Context7) before using any library.

Build exactly what ROADMAP.md lists for this chunk:
- every query scoped to the workspace, roles checked on every endpoint, secrets only in env
- no hard-coded platform, country, currency or language (registries and market packs only)
- when an area moves to the real API, keep the same lib/api function names and keep the mock working for the demo
Write the tests for this chunk (unit, API integration against a test database, and the matching e2e tests on the real API).
Run everything, fix what fails, commit, then update specs/STATUS.md (chunk → done, test counts, next step), the session log,
the specs/backend files you changed, and DECISIONS.md for any new decision.
```
Chunk lines to use:
- `B1 · Monorepo, shared code, local infra, CI`
- `B2 · Database: schema, migrations, seed`
- `B3 · Auth, workspaces, members, roles`
- `B4 · Core API + first frontend switch`
- `B5 · Media storage and processing`
- `B6 · Posts, planning, campaigns, approvals, automation`
- `B7 · Job queue, scheduler, publishing engine (mock platform)`
- `B8 · Facebook + Instagram plug-ins`
- `B9 · Telegram bot`
- `B10 · Analytics ingestion and reports`
- `B11 · Billing, usage, email` (after Phase 4)
- `B12 · Production readiness + Meta App Review` (LAST: only after every other chunk, when the launch gate in ROADMAP B12 passes)

---

## A0 · AI plan + decisions (Phase 4, no code; run after B10, before B11)
```
We are starting chunk A0 · AI plan + decisions for ContentBee (Phase 4). The backend B1–B10 is done; B11 billing comes after Phase 4,
and B12 production is the last chunk of the project, so everything in Phase 4 is built and tested locally.
Billing does not exist yet: meter AI usage per workspace and enforce a simple hard cost cap; B11 ties it to plans later.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (Phase 4), specs/DECISIONS.md, specs/README.md, specs/product/overview.md,
specs/product/markets.md, specs/backend/architecture.md (provider interfaces), docs/architecture.html (the AI sections),
and the current stand-ins (find where LlmProvider / ImageProvider and the rule-based planner, research and studio stand-ins live).

Don't write app code in this chunk. Plan Phase 4:
1. Split the agents (business brain, research, strategy/calendar, text, image, video, quality gate, learning loop) into chunks
   A1, A2, … with Read / Do / Done when, in the order that gives a working result soonest.
2. Recommend AI providers and models for text, image and video (check current docs and prices with Context7 / web), with
   cost per post and per workspace per month, and show me the options with a recommendation so I can choose.
3. Plan prompts and outputs (structured, validated with Zod), cost limits and usage credits per workspace, caching,
   retries and fallbacks, safety and brand checks, multi-language captions from the language registry, and how the
   research labels (VERIFIED / ESTIMATED / AI SUGGESTION) stay honest.
4. Plan testing: fakes for every provider in unit/CI tests, recorded responses, and a small @live suite with real keys run by hand.
5. List what I must do (API keys, billing limits on the provider accounts). Keys go only in .env, never in chat or git.
Write specs/ai/ (plan files), update ROADMAP.md Phase 4 with the chunks, add the A1+ prompt here in PROMPTS.md,
record decisions in specs/DECISIONS.md, update specs/STATUS.md (A0 → review) and the session log. STOP for my approval.
```

## A1 – A10 · AI chunks (one prompt; change the chunk line)
```
We are starting chunk <A1 · AI foundation + business brain> for ContentBee (Phase 4).
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (this chunk and the Phase 4 rules), specs/DECISIONS.md,
specs/ai/README.md and the specs/ai/ and specs/backend/ sections this chunk lists under "Read".
Check current docs (Context7 / the provider's docs) before using any library or provider API.

Build exactly what ROADMAP.md lists for this chunk:
- the AI suggests, code decides: every answer parsed with Zod; prices, stock, sizes, labels, roles and post states checked by code
- every AI call metered in ai_usage and checked against the workspace caps first; a reached cap answers plan_limit
- the AI acts only through the existing services with the member's role (app and Telegram alike)
- no hard-coded platform, country, currency or language in prompts or logic (registries and market packs only)
- keep the same lib/api function names; the mock and the rule-based stand-ins keep working (mock, demo, fallback)
- API keys only in .env; never print them, never put them in chat or git
Write the tests for this chunk (unit, agent tests on fakes, recorded responses, API integration, real-API e2e on fakes) and the
small @live suite. Run everything except @live, fix what fails, commit, then tell me when the @live suite is ready to run with my keys
(it prints its cost and stops above AI_LIVE_MAX_USD). Update specs/STATUS.md (chunk → done, test counts, measured AI cost, next step),
the session log, the specs/ai and specs/backend files you changed, and DECISIONS.md for any new decision.
```
Chunk lines to use:
- `A1 · AI foundation + business brain`
- `A2 · Text engine`
- `A3 · Quality gate with the AI reviewer`
- `A4 · Research agent`
- `A5 · Strategy and calendar`
- `A6 · Telegram with the AI`
- `A7 · Image engine`
- `A8 · Video engine`
- `A9 · Learning loop`
- `A10 · Phase 4 check` (full journey with real AI, measured cost per workspace for B11)

## Continue (any chunk, any time)
```
Continue ContentBee. Read CLAUDE.md and specs/STATUS.md, then the specs for the current chunk listed in specs/ROADMAP.md.
Tell me in a few lines what is done and what is next in this chunk, then continue from "Current chunk details" in STATUS.md.
At the end, update STATUS.md and the session log.
```

## Review / where are we?
```
Read CLAUDE.md, specs/STATUS.md and specs/ROADMAP.md. Give me a short report: what is done, what is in progress,
what is next, and any blockers or open decisions. Don't change any code.
```
