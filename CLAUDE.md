# ContentBee: instructions for every session

ContentBee is an AI social media marketing assistant for small businesses, international from the start.
It researches, plans, creates text, image and video posts, asks for approval on Telegram (or runs on Autopilot),
publishes through official platform APIs, and learns from the results.

## Start of every session
1. Read `specs/STATUS.md` to see what is done, what is in progress and what is next.
2. Read `specs/README.md`, then only the specs the current chunk needs (each chunk in `specs/ROADMAP.md` lists them).
3. If the user says "follow the blueprint decisions", read `docs/decisions/blueprint-decisions.md`.
   Chosen options override recommended ones. `specs/DECISIONS.md` records decisions made in chat and overrides both.

## End of every session (or when a chunk is finished)
1. Update `specs/STATUS.md`: chunk status, what was done, what is left, the next step, and any blockers.
2. Add a line to the session log in `specs/STATUS.md`.
3. If a spec changed (new page, new component, new decision), update that spec file in the same session.
4. Record new decisions in `specs/DECISIONS.md` (date, decision, reason).

## Rules
- Work one roadmap chunk at a time. Don't start the next chunk without the user.
- The current phase is **Phase 3: backend + Meta** (frontend with mock data is finished). Build the real backend chunk by chunk (B1–B10, then Phase 4 AI agents, then B11 billing; B12 production is the last chunk of the whole project, after Phases 4–6 and the launch gate in `specs/ROADMAP.md`); an area of `lib/api` switches from the mock to the real API only in the chunk that says so, with the same function names, and the mock keeps working for the demo and tests. Still no real AI calls (stand-ins behind interfaces until Phase 4).
- The repo is a pnpm monorepo: `apps/web`, `apps/api`, `apps/worker`, `packages/shared` (pure code, no I/O), `packages/config`, `packages/db`, `packages/platforms-server`, `infra/`. Path map: `specs/README.md`.
- ContentBee is international. Never hard-code a country, currency, language, time zone or holiday in UI or business logic.
  Read them from the workspace region, the language registry and market packs (see `specs/product/markets.md`).
  Local markets (e.g. Bangladesh) are added later as market packs.
- Platforms are plug-ins (see `specs/platforms/plugin-contract.md`). Never hard-code a platform name in
  UI or business logic. Read it from the platform registry. First release: Facebook Pages + Instagram.
- Posting uses official APIs by default. The browser-extension route (the ContentBee extension in the customer's own Chrome/Brave, `specs/platforms/browser-extension.md`) is allowed only as the owner-approved route (DECISIONS 2026-12-21). Never social passwords, and the extension never reads or sends cookies, passwords or private messages. It reads page content only for the owner-approved reads (results and comments of our own posts; from R1, at a human pace, niche hashtag pages, Reels/Explore, chosen competitors and the Page's own insights, DECISIONS 2026-12-22), and besides publishing it writes only approved comment replies (R4: typed into that comment's reply box after a person approved it, never automatically).
- Every chunk ships with tests (see `specs/frontend/testing.md`). A chunk is done only when its tests pass.
- Blueprint docs live in `docs/` (sources are in `docs/_src/`; run `python build.py` in `docs/` after editing).
  Keep `docs/architecture.html` about how the product works, with no plans or roadmap in it.
