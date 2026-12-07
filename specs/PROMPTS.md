# Starting prompts

Start a **new session** for each chunk and paste its prompt. Every prompt makes Claude read `CLAUDE.md` and `specs/STATUS.md` first, so it knows what is done.
If a chunk doesn't finish in one session, use the **Continue** prompt at the bottom.

---

## F1 · Design research
```
We are starting chunk F1 · Design research for ContentBee.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (F1), specs/design/README.md, specs/frontend/pages.md and specs/product/overview.md.

IMPORTANT: do NOT copy these sites. They are only for analysis and inspiration. Study what makes them work
(layout, spacing, typography, motion, how they tell a product story), then create a NEW, original design that
fits ContentBee: an AI social media marketing assistant for small businesses in Bangladesh, with Telegram approvals and
publishing to Facebook/Instagram. Don't reuse their logos, text, illustrations, images or exact colour palettes in our design.

Use Playwright (the playwriter MCP / browser tools) to analyse these reference sites:
- https://shopify.sunnysideup.work/?ref=land-book.com
- https://peec.ai/?ref=land-book.com
- https://primefold.ai/?ref=land-book.com
- https://buffer.com/

For each site, save to design/references/<site>/:
1. Full-page screenshots at 1440, 768 and 390 widths, plus one screenshot per section.
2. The useful images and visual assets (for internal reference only, not for use in the product).
3. motion.md: every animation and interaction (scroll reveals, hover, sticky, marquee, transitions), with trigger, duration and easing. Record a short screen capture of the important ones if possible.
4. tokens.md: colours (hex), font families, weights and type scale, spacing, grid, radius, shadows, breakpoints (read them from the computed styles).
5. sections.md: every section in order, with its purpose, layout and components.

Then write specs/design/research-summary.md:
- what we learn from each site and why it works (patterns and principles, not things to copy),
- a NEW ContentBee design direction made for our project: its own palette, type, components and motion rules, its own
  personality (friendly, trustworthy, helpful AI team for small business owners), and why each choice fits our users,
- missing pieces: sections or components ContentBee needs that the references don't have (calendar, approval inbox, Telegram preview, platform previews, etc.),
- what to remove: things in the references that don't fit ContentBee.

Show me the summary and the key screenshots, then update specs/STATUS.md (F1 → review) and the session log.
```

## F2 · Design system + wireframes
```
We are starting chunk F2 · Design system + wireframes for ContentBee.
First read CLAUDE.md, specs/STATUS.md, specs/ROADMAP.md (F2), specs/design/research-summary.md, specs/design/README.md,
specs/frontend/pages.md and specs/frontend/mock-data.md. Also look at the blueprint screens in docs/wireframes.html.

The design must be ContentBee's own, built from the research summary's design direction. It must not copy any reference site.
1. Write specs/design/design-system.md: tokens (colour, type, spacing, radius, shadow, motion) and the component list with states.
2. Make low-fidelity wireframes for all 20 pages in specs/frontend/pages.md, in design/wireframes/ (HTML, with an index page and a
   page switcher). Use greyscale boxes, real labels and realistic mock content from the demo business "Fashion Store".
   Show the main states (empty, loading, error) where they matter, and the desktop and mobile layout for key pages.
3. The platform UI (connect cards, previews, filters) must show Facebook and Instagram as active and the other platforms as "Coming soon".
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
