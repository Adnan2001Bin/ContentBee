# Design

> **BR1 (2026-12-26):** the product is now TrendBerry. Its logo, colours ("Harbour Teal" with an orange accent) and motif are in
> [design-system.md](design-system.md) §0–§1, the only current source. Everything below is how F1 and F2 were done and keeps the
> name and the honey colours of that time.

## References (UI/UX direction)
In F1, Claude **researches and chooses the references itself** (6–10 sites or products): design galleries (land-book, godly, saaspo, lapa.ninja, Mobbin, Dribbble) and leading tools in our space (Buffer, Later, Hootsuite, Metricool, Predis, Ocoya and modern AI SaaS sites). Together they must cover the landing page, app shell and dashboard, calendar, post editor with previews, approval inbox and chat, analytics, and onboarding.
The chosen list, with the reasons, goes in `research-summary.md`.

**The design must be modern and premium**, at the level of a top 2025–2026 SaaS product: clean layouts, bold typography, generous spacing, bento grids, real product UI in the hero, soft layered cards, subtle gradients, a polished dark mode, smooth motion and micro-interactions, skeleton loaders and friendly empty states. Only use references launched or redesigned in 2024–2026.

**Don't copy these sites. Analyse them and create a new design for ContentBee.**
- Study *why* they work: layout rhythm, spacing, type scale, motion style, and how they tell a product story.
- Then design ContentBee's **own original look**, made for our project and users: small business owners in any country, an AI marketing team, Telegram approvals, Facebook/Instagram publishing.
- Don't reuse their logos, text, illustrations, images or exact colour palettes. Screenshots and assets saved during research are for internal analysis only and never go into the product.
- Every design choice in `research-summary.md` and `design-system.md` should say why it fits ContentBee, not which site it came from.

## F1 result (2026-12-07, approved)
- References captured: 10 design references + 1 functional (Telegram bot features) in `design/references/`. Start with [`design/references/README.md`](../../design/references/README.md) and the `contact-sheet-*.jpg` files.
- [research-summary.md](research-summary.md): reference table, what we learn, user needs, gaps, things to avoid.
- [design-plan.md](design-plan.md): direction (honey brand, warm paper palette, Bricolage Grotesque + Inter; other scripts come from market packs), motion rules, component inventory, the layout of every page, mock data needs and the F2 wireframe plan. §10 records the decisions made at approval. The brand colour is one editable token (§2).

## F1 output: design research + design plan (fill in during chunk F1)
Save to `design/references/<site>/`:
- `screenshots/`: full page desktop (1440), tablet (768) and mobile (390), plus one image per key section
- `motion.md`: each animation (what moves, trigger, duration, easing; scroll or hover)
- `tokens.md`: colours (hex), fonts (family, weights, sizes), radius, shadows, spacing, grid, breakpoints
- `sections.md`: section-by-section list (purpose, layout, components used)

Then write `specs/design/research-summary.md`:
- what to take from each site and why
- the **ContentBee design direction**: palette, type, components and motion rules
- **gaps**: sections or components ContentBee needs that the references don't have (e.g. calendar, approval inbox, Telegram preview, platform previews), and what the references have that ContentBee doesn't need (remove)

Then write `specs/design/design-plan.md`: the design direction (personality, palette, type (Latin by default; scripts via market packs), spacing, motion), the component inventory, a layout plan for each of the 20 pages, the mock data each page needs, and the plan for the F2 wireframes. The user approves this before F2.

## F2 result (2026-12-07, in review)
- [design-system.md](design-system.md): tokens (editable brand scale, neutrals, meaning colours, type (scripts via market packs), spacing, radius, shadow, motion) and every component with its states.
- [`design/wireframes/index.html`](../../design/wireframes/index.html): all 20 pages + `components.html`, clickable with Fashion Store mock data. Use the toolbar (bottom right) for dark mode, states, widths and the brand colour.

## F2 output: design system + wireframes (fill in during chunk F2)
- `specs/design/design-system.md`: tokens (colour, type, spacing, radius, shadow, motion) and the component list with states
- `design/wireframes/`: low-fidelity wireframes, one HTML file per page (or one file with a page switcher), using the page list in `../frontend/pages.md`
- Wireframes use real labels and realistic mock data from the demo business, with key interactions clickable
- **User review gate**: the frontend starts only after the user approves the wireframes (mark `review` → `done` in STATUS.md)
