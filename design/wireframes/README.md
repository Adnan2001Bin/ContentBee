# ContentBee wireframes (F2)

Open `index.html` in a browser (no server needed). Start at **Home** for the app or **Landing** for the marketing site.

- `index.html`: all pages, grouped, with thumbnails. `viewer.html?p=05-home&w=390` shows any page at 1440 / 768 / 390.
- `components.html`: every token and component with its states (matches `specs/design/design-system.md`).
- `01-landing.html` … `20-agency.html`: one file per page in `specs/frontend/pages.md`.
- `assets/wf.css`: tokens + components. `assets/wf.js`: toolbar, app shell, render helpers, shared demo state. `assets/mock.js`: Fashion Store mock data (demo clock Mon 6 Apr 2026, 10:00 workspace time; demo region United States, USD, English + Spanish captions) plus the language registry, market packs and billing. `assets/vendor/lucide.min.js`: Lucide icons 0.469 (ISC). `assets/thumbs/`: index thumbnails.

## Toolbar (bottom right of every page)
Page switcher · previous/next · light/dark · desktop/tablet/mobile · default/empty/loading/error state · **brand colour** (Honey, Berry, Indigo, Lagoon or any custom colour; the scale regenerates and warnings show for low contrast or a hue too close to a status colour) · ◆ Motion (off by default; when on, each motion note is a small ◆ pin on the page: hover, focus or tap it to read the note, Esc or click elsewhere to close). Choices are remembered in `localStorage`.

Useful links: `?theme=dark`, `?state=empty`, `?brand=5650D8`, `?shot=1` (hides the toolbar), `?notes=1` (motion pins on), and per page: `04-onboarding.html?step=4`, `06-brand.html?tab=products`, `09-campaigns.html?id=summer`, `10-editor.html?id=c11`, `16-queue.html?tab=failed`, `18-settings.html?tab=team`.

International by design: prices use `WF.money` / `WF.planMoney` (Intl, from the workspace region and billing currency), caption-language tabs come from `WF.captionLangs()`, and Settings → Region & languages lists the market packs (Global active; local packs such as Bangladesh coming soon). See `specs/product/markets.md`.

Demo state is shared: approve a post on the Telegram page and it leaves Approvals and Home. Reset it from the index page or the Telegram page.

## Screenshots
`design/_tools/wf-shots.js <pages> [widths] [query] [full=1|0]` writes to `_shots/` (git-ignored). `design/_tools/wf-thumbs.js` refreshes `assets/thumbs/`. `design/_tools/wf-notes-check.js <pages> [width]` opens pages with motion pins on, hovers one and screenshots it.

## For F3: inline helpers to turn into shared components
Pages copied these inline; in the real app they become components or mock data:
- Marketing shell (nav, footer, mobile menu, language switch) used by pages 01–03.
- Telegram phone + chat pieces (landing, login, Telegram, component sheet), typing indicator.
- AI-rewrite shimmer, stepper input, 24-hour quiet-hours bar, percentage progress ring, music equaliser, fake QR code.
- Wizard hex stepper, mini week card, coming-soon tile, AI tag chip, tag input, finding card with confidence meter, seasonal timeline, campaign cover collage and sequence stepper.
- Table → cards on small screens, KPI card + delta chip, row flash, colour swatches.
- Quality-check scoring and banned-word matcher (editor), mock rule engine (automation).
- Mock data to move into `mock.js` / `web/src/mocks`: next week's 10 planned posts, subtitles, hashtag suggestions, Telegram reject reasons, per-platform analytics stats, account-type setup guides (belong in platform manifests).
- `store.setStatus` should accept a custom audit text; the line chart should support a dashed comparison series.

## Known small issues
- Automation: the per-platform mode switch is tight at 390 px.
- Analytics: 7 / 30 / 90 days changes labels only.
- The interface is English only; the globe menu shows the region and caption languages. Other interface languages come later.
- Emoji show as boxes only in headless screenshots (no emoji font there).
