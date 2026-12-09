# Status (tracking)

**Current phase:** Phase 2, Frontend with mock data
**Next step:** **F7 · Research, calendar, campaigns** (`/app/research`, `/app/calendar`, `/app/campaigns`, wireframes 07–09). The user waived per-chunk approval until the frontend is finished (F5–F13), so each chunk is built, tested, committed and pushed in turn.
**Blockers:** none

## Chunks
| Chunk | Title | Status | Notes |
|---|---|---|---|
| P0 | Blueprint (`docs/`) | done | Architecture, blueprint wireframes, 40 decisions, review page. Publishing updated to official APIs + plug-ins (2026-12-07). |
| F1 | Design research + design plan | done | 10 references + 1 functional captured; research-summary.md and design-plan.md approved 2026-12-07 (recommended options; brand colour editable) |
| F2 | Design system + wireframes | done | Approved by the user 2026-12-09. design-system.md + 20 simplified page wireframes, component sheet, index, viewer and a temporary single-file review copy (git-ignored). All 20 pages kept for now. |
| F3 | Frontend setup + foundations | done | `web/`: Next.js 16 + Tailwind 4 + shadcn, tokens, base components, app shell, platform registry (8 + mock), markets, formatters, mock API + scenario panel, placeholder pages for every route. 120 unit + 8 e2e tests pass. |
| F4 | Marketing site | done | Landing, pricing, log in / sign up in the `(public)` routes. Copy, plans, FAQ and platforms come from the mock API and registries; mock auth. 134 unit + 30 e2e tests pass (one is phone-only). |
| F5 | Onboarding + home | done | 7-step onboarding with a live business-brain preview, official-login connect (mock), Telegram link, posting mode and first plan; Home dashboard (Needs you, Publishing now + Next up, This week, Last 30 days, pause). 153 unit + 48 e2e tests (47 pass, 1 phone-only skip). |
| F6 | Business brain | done | `/app/brand` with Profile, Brand kit and Products tabs (`?tab=`). Profile and brand kit save as you type; products: search, category and stock filters, grid/table, out-of-stock note, add from a photo (AI fills details, price typed by the owner), edit drawer, delete with Undo. 162 unit + 62 e2e tests (61 pass, 1 phone-only skip). |
| F7 | Research + calendar + campaigns | todo | |
| F8 | Content studio | todo | |
| F9 | Approvals + Telegram + automation | todo | |
| F10 | Accounts + publishing queue | todo | |
| F11 | Analytics & learning | todo | |
| F12 | Settings, billing, agency | todo | |
| F13 | QA + demo | todo | |

## Current chunk details
_(Write here during a chunk: what is done, what is left and the exact next step. Clear it when the chunk is done.)_

_(No chunk in progress.)_

F6 notes for later chunks:
- Business brain code is in `web/src/components/brand/` (`brand-page.tsx` with `useWorkspaceSaver`: 600 ms debounced `api.workspace.update`, merged patches, "Saving… / All changes saved / Not saved · Try again"). Rules (tags, colours, stock, product checks, opening hours) are in `lib/brand-kit.ts`.
- Workspace now has `category`, `openingHours`, `delivery`, `ordersByInbox`, `logoOnPosts`; tone is stored as a tone key ("Friendly"), compare it case-insensitively. Products have optional `names` per caption language, `confirmedTags` and `promote`.
- New mock calls: `api.products.analysePhoto(n)` (never returns a price), `api.products.restore(product, index)` (Undo after delete). `lib/use-media.ts` has `useMediaQuery`; drawers use a bottom sheet under 761 px.
- Products with stock 0 are never promoted (`promotable`); later chunks that pick products for posts should use it.

F5 notes for later chunks:
- Onboarding code is in `web/src/components/onboarding/` (state in `context.tsx`, steps in `steps-profile.tsx` and `steps-launch.tsx`); mock calls in `web/src/mocks/api/onboarding.ts` (`api.onboarding`: get, toneSamples, analysePhotos, saveDraft, firstPlan, finish). `?step=n` opens a step directly and fills earlier steps with the business type's examples.
- Connecting an account always goes through `api.accounts.connect` → the platform's login (a dialog in the mock) → `completeConnect(platform, state, "ok" | "denied")` → pick an account → `api.accounts.add`. F10's Accounts page should reuse the same flow.
- Shared helpers added: `lib/region.ts` (`regionFmt` formatters bound to the workspace region and demo clock, `weekDates`, `addDays`, `greeting`, `pauseUntil`/`pauseOptions`), `lib/kpi.ts`, `components/ui/native-select.tsx`, `FORMAT_LABEL` in `platforms/types.ts`, the `--ok-solid` token (green buttons with white text), `api.regions.list()`.
- Home is `components/home/home-page.tsx`; the setup checklist (empty workspace) is `components/home/setup-checklist.tsx`.
- After a mutation that changes the workspace, invalidate the queries that read it (onboarding finish invalidates everything).

F4 notes for later chunks:
- Marketing code is in `web/src/components/marketing/`; the public layout adds `(public)/marketing.css`. Shared pieces F5+ can reuse: `components/telegram/phone.tsx` (phone, chat bubbles, inline keyboard), `components/ui/score-ring.tsx` (quality ring and publish tracker), `components/ui/segmented.tsx` (one-of-few switch, a radio group), `lib/product-art.ts` (the demo product and post art).
- Mock auth (`api.auth`): any login works, the password "wrong" fails, sign-up with an existing member's email fails, login goes to `/app` and sign-up to `/onboarding`. Nothing is stored. Forced loading / error from the scenario panel apply to these calls too.
- Plans and FAQ text use `{platforms}`, `{captionLanguageCount}` and `{captionLanguages}` placeholders that the mock API fills from the registries.
- The scenario panel's forced state resets on a full page load (it is not saved).

F3 notes for later chunks:
- Run the app: `pnpm dev` in `web/` (or the "web" entry in `.claude/launch.json`, port 3100). Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm e2e`, `pnpm build`.
- Every app route is a placeholder (`components/layout/route-placeholder.tsx`) that names its chunk and previews its mock data with loading / empty / error states. A chunk replaces its page file with the real page; delete the placeholder entry when the last page is built.
- Public routes `/`, `/pricing`, `/login`, `/signup` are built (F4). `/onboarding` is still a placeholder for F5. `/dev/components` is the component gallery.
- Data goes through `src/lib/api` (`api` = mock API) and the hooks in `src/lib/api/hooks.ts`; add a hook per page as it is built. Never import fixtures in components.
- The mock API and scenario panel cover everything F5–F12 need (approve/reject, publish now, retry, connect/reconnect, products CRUD, pause/resume, automation rules). Add calls there as pages need them.
- Search (Ctrl K) jumps to pages only; posts and products join the results when their pages exist.
- Workspace switching and "New workspace" show a toast for now (F12).
- The Next.js dev badge is hidden (`devIndicators: false`) because it covered the phone bottom bar; build errors still show.

F2 notes for F3 (kept for reference): helpers that pages copied inline and should become shared components are listed in `design/wireframes/README.md`; known small issues: the interface is English only, the country lists in Settings and Onboarding are a small in-page list, Analytics 7/30/90 days changes labels only. Onboarding examples and step 1 options per business type come from `MOCK.onboarding.starters`.)_

F1 notes for later chunks: the capture tool is in `design/_tools/` (git-ignored; `npm i` to reinstall). Downloaded assets, raw probe data and recordings are local only; screenshots and notes are in git. The brand colour must stay a single editable token (design-plan.md §2).

## Tests
| Suite | Count | Last run | Result |
|---|---|---|---|
| Unit/component (Vitest) | 153 (11 files) | 2026-12-09 | pass |
| E2E (Playwright) | 48 (24 tests × desktop + mobile; 1 phone-only test skips on desktop) | 2026-12-09 | 47 pass, 1 skipped |

## Session log
| Date | Chunk | Summary |
|---|---|---|
| 2026-12-06 | P0 | Built the blueprint in `docs/` (architecture, wireframes, decisions, review page). |
| 2026-12-07 | P0 | Decided on official APIs, Facebook and Instagram first, and the platform plug-in model. Updated architecture §14 and the review page, and added the `pb-method` decision. Created `specs/` (roadmap, tracking, decisions, prompts) and `CLAUDE.md`. |
| 2026-12-07 | F1 | Chose and captured 10 design references + Telegram bot docs with Playwright (screenshots, tokens, motion, sections, contact sheets). Wrote research-summary.md and design-plan.md (honey brand, Bangla type system, motion rules, components, 20 page layouts, F2 plan). Updated pages.md and mock-data.md. F1 → review. |
| 2026-12-07 | F1 | User approved the design plan with the recommended options (Bricolage headlines, fixed demo clock, use-case cards) and asked for an editable brand colour: added the brand-token rules to design-plan.md §2, DECISIONS and the F2 prompt. F1 → done. |
| 2026-12-07 | F2 | Wrote design-system.md. Built the wireframe kit (tokens, shell, toolbar with brand switcher, mock data) and all 20 pages + component sheet, index and viewer (4 pages by Claude, 16 by parallel helper agents, all reviewed in screenshots). Updated pages.md (F2 changes) and DECISIONS. F2 → review. |
| 2026-12-07 | F2 | Review fix: motion notes were boxes inside the page and pushed layouts around. Now off by default; when on they are small ◆ pins with a hover/tap tooltip. All 20 pages rechecked with pins on (no errors, no oversized notes). |
| 2026-12-07 | F2 | Review change: made ContentBee international. Added `specs/product/markets.md` (workspace region, language registry, market packs) and the decision. Rewrote mock data (demo region United States, USD, English + Spanish; Earth Day, Mother’s Day; new names) and shared helpers (Intl money, caption languages, globe language menu). 4 helper agents updated all 20 pages; Settings got Region & languages with a market-pack list. Updated CLAUDE.md, specs, ROADMAP, blueprint docs and memory. All pages screenshot-checked at 1440 and 390 with no errors; no Bangladesh content left outside the market-pack entries. |
| 2026-12-07 | F2 | Review fix: the landing hero phone covered the calendar (Sunday + Create). The hero pieces now sit side by side on a 1300 × 620 canvas; on phones they stack (phone, then status chips). Also fixed the empty phone in the bottom CTA band and a broken line in the approval steps. |
| 2026-12-07 | F2 | Review fix: onboarding examples now follow "What do you sell?". Each business type (clothing, food, beauty, fitness, electronics, something else) has its own example shop, colours, 3 products with matching pictures, tone samples and first-week plan (`MOCK.onboarding.starters`, new product illustrations in `WF.productImg`). Text the owner typed is kept. Checked every type on steps 1, 2, 3 and 7 (no errors). |
| 2026-12-07 | F2 | Review fix: onboarding step 3 now has **Add a product** (empty row with an Add photo slot; the mock AI fills the empty fields) and a remove button on each product, with Undo in the toast and an empty state. Step 4 connect window: the Pages list now uses the business name, and a 3-step guide (Log in → Allow access → Choose your Page) explains where you are. Checked at 1440 and 390 (no errors). |
| 2026-12-08 | F2 | Committed and pushed F2 (9ec44fe). Built a temporary single-file review copy, `design/review/ContentBee-design-review.html` (2.5 MB, all 20 pages + overview + component sheet, links work inside it; git-ignored; rebuild with `python design/_tools/build-review.py`; delete after the review). Checked every page (no errors). |
| 2026-12-08 | F2 | Review change: simplified every page for the starting phase (no pages removed). Cut secondary sections, cards and explainer text; one short intro line per page. Landing 15 → 7 sections; all pages about 8,970 → 4,030 words. Removed e.g. Brand Competitors tab, Research tabs/competitor/mix/heatmap panels, Home account health and quick actions, Analytics by-format/pillar and weekly report, Billing plan table, Telegram button explainer, Automation "What this means". FAQ and plan text now read platform names from the registry. All pages and states checked at 1440/390 (no errors). Rebuilt the review copy. The user decides next which pages to keep. |
| 2026-12-09 | F2 | Review change: restored three sections the user wants kept: the landing weekly loop ("One loop, every week", 7 steps) and "Approve between customers. On Telegram, in one tap." (with How should posts go out?), and Home's Publishing now card with Next up. Home layout rearranged so no card leaves empty space. Checked at 1440/390 and all Home states (no errors). Rebuilt the review copy. |
| 2026-12-09 | F2 | Review change: onboarding step 1 text boxes "What makes your shop special?" and "Who buys from you?" are now option chips that follow the business type (pick up to 4 special points; Mostly / Age / Type for buyers; Add your own). Checked all 6 types at 1440/390 (no errors); other onboarding tests still pass. |
| 2026-12-09 | F2 | Fix: hovering a selected chip made its text disappear (shared hover colour overrode the selected text colour). Added a selected-chip hover style in wf.css; checked light and dark. |
| 2026-12-09 | F2 | **User approved F2.** Marked done; all 20 pages kept for now (which pages ship first can still change later). Next: F3 when the user says go. |
| 2026-12-09 | F3 | Built `web/` (checked Next.js, Tailwind, shadcn, Vitest and Playwright setup docs first): design tokens in Tailwind 4 with the editable brand colour (boot script, presets, guard rails), base components restyled to the design system, app shell (sidebar that collapses to icons under 1100 px, top bar with search, mode and pause popover, notifications, language and region, theme; phone bottom bar and More sheet; workspace switcher). Platform registry with 8 manifests + mock adapter (FB and IG checked in Meta's docs), market packs + language registry, region-aware formatters, typed fixtures generated from the wireframe mock data, mock API with delays, forced states and ApiError, scenario panel. Placeholder pages for every route, public placeholders, component gallery. Tests: 120 unit/component (registry, contract suite for all plug-ins, validation, mock API, scenario controls, formatters, brand, markets, components) and 8 e2e (smoke, navigation, forced error, axe on desktop + mobile). Fixed what the tests found: Threads/LinkedIn/Pinterest/X manifests lacked media specs for formats they list; faint text failed contrast. Checked at 1440/768/390, light and dark. Updated stack-and-structure, plugin-contract, mock-data, design-system and DECISIONS. F3 → done. |
| 2026-12-09 | F4 | Built the marketing site from wireframes 01–03. Landing: hero stage (calendar, post card, Telegram phone, quality and published chips, scaled canvas), platform strip from the registry (marquee on phones), the weekly loop (7 steps with a sticky screen, swipe cards under 1024 px), 4 features (caption language switch, product variants, reel, checks), "Approve between customers" (playing Telegram chat, Approval/Autopilot switch per platform), pricing teaser, FAQ, CTA. Pricing: plans with Monthly/Yearly, comparison table built from plan features, billing FAQ. Log in / sign up: one page with a switch, Google button, validation, password strength, mock errors, email-link screen with resend countdown, brand panel. Added mock `api.auth` and registry placeholders for caption languages. Tests: 14 unit (auth, placeholders, plans, FAQ, platform strip, auth form) and 15 e2e × 2 (sections, CTA → sign-up, yearly → plan sign-up, mode switch + chat, phone menu and no overflow, pricing table, login error, axe on 4 pages). Fixed what they found: tabs used as switches had no panels (now a radio-group `Segmented`), dimmed loop steps failed contrast, phone mock-ups marked as images held buttons, swipe cards weren't keyboard-reachable, the login prefill overwrote typed email. Checked at 1440/768/390, light and dark, and forced error states. Updated pages.md and DECISIONS. F4 → done. |
| 2026-12-09 | F6 | Built the business brain from wireframe 06. Profile: name (never saved empty), business type, about, audience, city, phone, website check, read-only region linking to Settings, opening hours, delivery, orders by inbox, Complete badge. Brand kit: logo on light and dark, logo on post images, up to 6 shop colours with a live post preview, tone of voice with a sample caption per caption language, caption languages from the registry (add/remove), banned words and hashtags with checks. Products: search, category chips, stock filter, grid and table, out-of-stock note, add from a photo (mock AI fills name, category, sizes, colour, tags; price must be typed), edit drawer (names per caption language, tag confirm, promote switch off at 0 stock, used in posts), delete with Undo. Tests: 9 unit (brand-kit rules, products create/update/remove/restore, photo read has no price, kit saves) and 7 e2e × 2 (autosave, kit checks, caption languages, product CRUD, filters/table, forced empty/error, axe on every tab and the drawer). Fixed what they found: chips with a remove button inside were nested buttons, faded out-of-stock text failed contrast, the photo was read twice in Strict Mode, the landing axe test measured mid-animation (now reduced motion) and the chat time text was too faint. F6 → done. |
