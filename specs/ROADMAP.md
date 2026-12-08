# Roadmap

Work goes in **chunks**. One chunk is one new session or more. Each chunk lists the specs to read, what to deliver and when it is done.
Progress is tracked in [STATUS.md](STATUS.md), and the starting prompts are in [PROMPTS.md](PROMPTS.md).

```
Phase 0  Blueprint            ✓ done
Phase 1  Design               F1 research + plan → F2 design system + wireframes → user review
Phase 2  Frontend (mock data) F3 setup → F4 … F12 pages → F13 QA + demo
Phase 3  Backend + Meta       (planned after Phase 2 review)
Phase 4  AI agents            (planned after Phase 3)
Phase 5  More platforms       one plug-in at a time
```

---

## Phase 0: Blueprint ✓
`docs/` holds the architecture (20 sections), the blueprint wireframes (17 screens), 40 decisions and the one-page review. Done.

## Phase 1: Design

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

## Phase 3: Backend + Meta (to be detailed after Phase 2)
Rough order: decide the remaining `tech-*` decisions → backend foundation (auth, workspaces, DB, storage, queue) → replace the mock API with the real API page by page → Meta developer app, business verification and app review → Facebook and Instagram plug-ins (OAuth, publish, status, metrics) → Telegram bot.

## Phase 4: AI agents (to be detailed later)
Business brain → research agent → strategy/calendar → text engine → image engine → video engine → quality gate → learning loop.

## Phase 5: More platforms
One plug-in per chunk, following the checklist in `specs/platforms/plugin-contract.md`. A suggested order is TikTok → YouTube → LinkedIn → Threads → Pinterest → X, adjusted by customer demand.

## Phase 6: Market packs
One market pack per chunk when there are clients in that market (see `specs/product/markets.md`): its caption and interface languages, script fonts (and right-to-left layout if needed), currency, local payment methods, holiday calendar, research sources and local rules. Bangladesh is the first candidate.
