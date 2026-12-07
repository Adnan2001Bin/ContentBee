# Design references (F1, captured 2026-12-07)

**Internal analysis only.** These are other companies' pages. Nothing here (logos, text, images, illustrations, exact colours) goes into ContentBee. The analysis and the reasons are in [`specs/design/research-summary.md`](../../specs/design/research-summary.md); the resulting design is in [`specs/design/design-plan.md`](../../specs/design/design-plan.md).

Quick look: open a `contact-sheet-<page>.jpg`. It shows the above-the-fold shots at 1440/768/390 and every section of that page on one image.

| Folder | Pages captured | Start with |
|---|---|---|
| [buffer](buffer/) | home, publish, collaborate, small-business, pricing, signup | `contact-sheet-home.jpg`, `contact-sheet-publish.jpg`, `contact-sheet-collaborate.jpg` |
| [later](later/) | scheduler, approval-workflow, analytics | `contact-sheet-scheduler.jpg` |
| [metricool](metricool/) | home, planner, analytics, approval | `contact-sheet-home.jpg`, `contact-sheet-planner.jpg` |
| [ocoya](ocoya/) | home, social, campaigns, telegram, pricing | `contact-sheet-home.jpg` |
| [predis](predis/) | home, post-generator, ecommerce, approval-flow | `contact-sheet-post-generator.jpg` |
| [peec](peec/) | home, ai-visibility, pricing | `contact-sheet-home.jpg` |
| [attio](attio/) | home, reporting, workflows, pricing | `contact-sheet-home.jpg`, `screenshots/reporting-1440-full.jpg` |
| [linear](linear/) | home, plan, mobile, signup | `contact-sheet-home.jpg`, `contact-sheet-mobile.jpg` |
| [primefold](primefold/) | home, plans | `contact-sheet-home.jpg` |
| [sunnysideup-shopify](sunnysideup-shopify/) | home | `contact-sheet-home.jpg` |
| [telegram-bots](telegram-bots/) | bot features (functional reference only) | `contact-sheet-bot-features.jpg` |
| [_galleries](_galleries/) | Saaspo and recent.design trend scans | `saaspo-landing.jpg` |

## In each folder
- `screenshots/`: `<page>-<width>-fold.jpg` (first screen), `<page>-<width>-full[-partN].jpg` (full page, split every 7,000 px) at 1440 / 768 / 390, and `<page>-sNN-<heading>.jpg` (one per section, 1440).
- `tokens.md`: colours, fonts, type scale, spacing, grid, radius, shadows, breakpoints and CSS variables, measured from computed styles.
- `motion.md`: libraries, scroll reveals, hover changes, sticky elements, transitions, easing, keyframes.
- `sections.md`: every section in order with measured layout clues and its purpose.
- Local only (git-ignored): `raw/` (probe JSON, scroll recordings `.webm`) and `assets/` (downloaded images and videos).

## Known capture limits
- Sections that animate in on scroll (Attio's pinned story, some Linear mobile scenes) can look empty in the per-section shot; the full-page shots and the recordings show them.
- Cookie banners were declined, or hidden with CSS when a site offered only "Accept all". Tracking was never accepted. Later's banner could not be hidden and covers a strip of some fold shots.
- The hover probe sometimes leaves a navigation menu open in a section shot (for example Later `scheduler-s01`).
- No logins and no accounts. App screens are the companies' own public product shots.

## Re-running
The capture tool is in `design/_tools/` (git-ignored): `npm i` there, then `node capture.js [site]` and `node gen-notes.js --sheets [site]`. Sites and pages are listed in `sites.json`; analyst notes are in `notes.js`.
