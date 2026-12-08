# ContentBee specs

This folder is the project's memory. Any new session reads it to understand what exists, what is decided and what to do next.

| File | What it is | Update it when |
|---|---|---|
| [STATUS.md](STATUS.md) | **Tracking**: status of every chunk, next step, session log | End of every session |
| [ROADMAP.md](ROADMAP.md) | **Plan**: phases and chunks, each with goal, deliverables and acceptance criteria | Scope changes |
| [DECISIONS.md](DECISIONS.md) | Decisions made in chat, with dates and reasons | A new decision is made |
| [PROMPTS.md](PROMPTS.md) | Copy-paste starting prompt for each chunk's new session | A chunk is added or changed |
| [product/overview.md](product/overview.md) | What ContentBee does, in one page | Product scope changes |
| [product/markets.md](product/markets.md) | Markets and languages: workspace region, language registry, market packs | A market or language is added, or region rules change |
| [platforms/plugin-contract.md](platforms/plugin-contract.md) | How platforms plug in (registry, manifest, adapter contract) | A platform is added or the contract changes |
| [design/README.md](design/README.md) | Design references, research output and the design system | Chunks F1–F2 |
| [frontend/stack-and-structure.md](frontend/stack-and-structure.md) | Frontend tech stack and folder layout | Chunk F3, or a stack change |
| [frontend/pages.md](frontend/pages.md) | Every page and route, with its sections and features | A page is added or changed |
| [frontend/mock-data.md](frontend/mock-data.md) | Mock data model, demo scenario and mock API layer | Data shapes change |
| [frontend/testing.md](frontend/testing.md) | Test strategy and what each chunk must test | Test approach changes |

## Other places
- `docs/`: the visual blueprint (architecture, the old blueprint wireframes, decisions, the one-page review). Open `docs/index.html`.
- `docs/decisions/blueprint-decisions.md`: the user's exported choices from the blueprint decision boxes (if exported).
- `design/`: design research output (screenshots, assets, tokens) and page wireframes, created in F1–F2.
- `web/`: the frontend app, created in F3.

## Status words used everywhere
`todo` · `in progress` · `review` (waiting for the user) · `done` · `blocked`
