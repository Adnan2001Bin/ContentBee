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
- The current phase is **frontend with mock data**. No real backend, no real platform API calls, no real AI calls yet.
- ContentBee is international. Never hard-code a country, currency, language, time zone or holiday in UI or business logic.
  Read them from the workspace region, the language registry and market packs (see `specs/product/markets.md`).
  Local markets (e.g. Bangladesh) are added later as market packs.
- Platforms are plug-ins (see `specs/platforms/plugin-contract.md`). Never hard-code a platform name in
  UI or business logic. Read it from the platform registry. First release: Facebook Pages + Instagram.
- Posting uses official APIs only. Never browser automation and never social passwords.
- Every chunk ships with tests (see `specs/frontend/testing.md`). A chunk is done only when its tests pass.
- Blueprint docs live in `docs/` (sources are in `docs/_src/`; run `python build.py` in `docs/` after editing).
  Keep `docs/architecture.html` about how the product works, with no plans or roadmap in it.
