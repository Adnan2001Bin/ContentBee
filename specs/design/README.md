# Design

## References (UI/UX direction)
| Site | URL | Look at |
|---|---|---|
| Sunnyside (Shopify theme) | https://shopify.sunnysideup.work/?ref=land-book.com | layout rhythm, typography, product/image presentation, section transitions |
| Peec AI | https://peec.ai/?ref=land-book.com | AI SaaS landing structure, dashboard/product screenshots, data visuals, trust sections |
| Primefold | https://primefold.ai/?ref=land-book.com | hero, motion and animation, feature storytelling, CTA style |

**Don't copy these sites. Analyse them and create a new design for ContentBee.**
- Study *why* they work: layout rhythm, spacing, type scale, motion style, and how they tell a product story.
- Then design ContentBee's **own original look**, made for our project and users: small business owners in Bangladesh, an AI marketing team, Telegram approvals, Facebook/Instagram publishing.
- Don't reuse their logos, text, illustrations, images or exact colour palettes. Screenshots and assets saved during research are for internal analysis only and never go into the product.
- Every design choice in `research-summary.md` and `design-system.md` should say why it fits ContentBee, not which site it came from.

## F1 output: design research (fill in during chunk F1)
Save to `design/references/<site>/`:
- `screenshots/`: full page desktop (1440), tablet (768) and mobile (390), plus one image per key section
- `motion.md`: each animation (what moves, trigger, duration, easing; scroll or hover)
- `tokens.md`: colours (hex), fonts (family, weights, sizes), radius, shadows, spacing, grid, breakpoints
- `sections.md`: section-by-section list (purpose, layout, components used)

Then write `specs/design/research-summary.md`:
- what to take from each site and why
- the **ContentBee design direction**: palette, type, components and motion rules
- **gaps**: sections or components ContentBee needs that the references don't have (e.g. calendar, approval inbox, Telegram preview, platform previews), and what the references have that ContentBee doesn't need (remove)

## F2 output: design system + wireframes (fill in during chunk F2)
- `specs/design/design-system.md`: tokens (colour, type, spacing, radius, shadow, motion) and the component list with states
- `design/wireframes/`: low-fidelity wireframes, one HTML file per page (or one file with a page switcher), using the page list in `../frontend/pages.md`
- Wireframes are greyscale boxes and real labels, with realistic mock text from the demo business
- **User review gate**: the frontend starts only after the user approves the wireframes (mark `review` → `done` in STATUS.md)
