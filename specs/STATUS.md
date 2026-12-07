# Status (tracking)

**Current phase:** Phase 1, Design
**Next step:** start **F2 · Design system + wireframes**. Use the prompt in [PROMPTS.md](PROMPTS.md#f2--design-system--wireframes).
**Blockers:** none

## Chunks
| Chunk | Title | Status | Notes |
|---|---|---|---|
| P0 | Blueprint (`docs/`) | done | Architecture, blueprint wireframes, 40 decisions, review page. Publishing updated to official APIs + plug-ins (2026-12-07). |
| F1 | Design research + design plan | done | 10 references + 1 functional captured; research-summary.md and design-plan.md approved 2026-12-07 (recommended options; brand colour editable) |
| F2 | Design system + wireframes | todo | Needs user approval before F3 |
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
