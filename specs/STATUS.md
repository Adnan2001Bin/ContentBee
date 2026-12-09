# Status (tracking)

**Current phase:** Phase 1, Design
**Next step:** the user reviews the F2 wireframes (open `design/wireframes/index.html`). After approval, mark F2 done and start **F3 · Frontend setup + foundations** ([PROMPTS.md](PROMPTS.md#f3--frontend-setup--foundations)).
**Blockers:** none

## Chunks
| Chunk | Title | Status | Notes |
|---|---|---|---|
| P0 | Blueprint (`docs/`) | done | Architecture, blueprint wireframes, 40 decisions, review page. Publishing updated to official APIs + plug-ins (2026-12-07). |
| F1 | Design research + design plan | done | 10 references + 1 functional captured; research-summary.md and design-plan.md approved 2026-12-07 (recommended options; brand colour editable) |
| F2 | Design system + wireframes | review | design-system.md + 20 page wireframes, component sheet, index and viewer in `design/wireframes/`. Waiting for user approval before F3 |
| F3 | Frontend setup + foundations | todo | |
| F4 | Marketing site | todo | |
| F5 | Onboarding + home | todo | |
| F6 | Business brain | todo | |
| F7 | Research + calendar + campaigns | todo | |
| F8 | Content studio | todo | |
| F9 | Approvals + Telegram + automation | todo | |
| F10 | Accounts + publishing queue | todo | |
| F11 | Analytics & learning | todo | |
| F12 | Settings, billing, agency | todo | |
| F13 | QA + demo | todo | |

## Current chunk details
_(Write here during a chunk: what is done, what is left and the exact next step. Clear it when the chunk is done.)_

**F2 (review)**
- Done: `specs/design/design-system.md` (tokens, components with states, page rules); `design/wireframes/`: `index.html` (grouped pages with thumbnails), `viewer.html` (1440/768/390 frames), `components.html`, and `01-landing` … `20-agency`. Shared `assets/wf.css` (tokens + components), `assets/wf.js` (toolbar, shell, helpers, shared demo state), `assets/mock.js` (Fashion Store data, demo clock Mon 6 Apr 2026 10:00).
- Toolbar on every page: page switcher, light/dark, width, default/empty/loading/error states, brand colour switcher (4 presets + custom, with contrast/hue warnings), motion notes (off by default; shown as ◆ pins with a hover/tap tooltip so they never shift the layout).
- Checked with Playwright screenshots at 1440, 768 and 390, light and dark, and the main states; no console errors.
- Known small issues: the Automation per-platform mode switch is tight at 390 px; Analytics 7/30/90 days changes labels only; the interface is English only (other interface languages come later); the country lists in Settings and Onboarding are a small in-page list (a country registry belongs in F3 mock data); emoji show as boxes in headless screenshots only.
- 2026-12-07 review change: **ContentBee is international**. Mock data, shared helpers and all 20 pages now read region, languages, currency and holidays from the workspace region, the language registry and market packs (`specs/product/markets.md`). Demo region: United States, USD, English + Spanish captions. Bangladesh is a later market pack. Specs, CLAUDE.md, ROADMAP (Phase 6: market packs) and the blueprint docs were updated.
- Helpers that pages copied inline and F3 should turn into shared components are listed in `design/wireframes/README.md`.
- Next: user review. Tools: `design/_tools/wf-shots.js` (screenshots to `design/wireframes/_shots/`, git-ignored) and `wf-thumbs.js` (index thumbnails).

F1 notes for later chunks: the capture tool is in `design/_tools/` (git-ignored; `npm i` to reinstall). Downloaded assets, raw probe data and recordings are local only; screenshots and notes are in git. The brand colour must stay a single editable token (design-plan.md §2).

## Tests
| Suite | Count | Last run | Result |
|---|---|---|---|
| Unit/component (Vitest) | – | – | – |
| E2E (Playwright) | – | – | – |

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
