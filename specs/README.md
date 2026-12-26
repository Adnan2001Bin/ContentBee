# TrendBerry specs

This folder is the project's memory. Any new session reads it to understand what exists, what is decided and what to do next.

| File | What it is | Update it when |
|---|---|---|
| [STATUS.md](STATUS.md) | **Tracking**: status of every chunk, next step, session log | End of every session |
| [ROADMAP.md](ROADMAP.md) | **Plan**: phases and chunks, each with goal, deliverables and acceptance criteria | Scope changes |
| [owner-track.md](owner-track.md) | The owner's non-code checklist for Phase 3 (company, domain, Meta, Telegram, payments) | A step is done |
| [platforms/meta-dev-setup.md](platforms/meta-dev-setup.md) | How the Development-mode Meta app, test Page, test Instagram, tokens and the local tunnel test were set up (repeatable steps) | The setup or local test steps change |
| [DECISIONS.md](DECISIONS.md) | Decisions made in chat, with dates and reasons | A new decision is made |
| [PROMPTS.md](PROMPTS.md) | Copy-paste starting prompt for each chunk's new session | A chunk is added or changed |
| [product/overview.md](product/overview.md) | What TrendBerry does, in one page | Product scope changes |
| [product/markets.md](product/markets.md) | Markets and languages: workspace region, language registry, market packs; business types and what they sell (BT1) | A market, a language or a business type is added, or region rules change |
| [platforms/plugin-contract.md](platforms/plugin-contract.md) | How platforms plug in (registry, manifest, adapter contract) | A platform is added or the contract changes |
| [design/README.md](design/README.md) | Design references, research output and the design system | Chunks F1–F2 |
| [frontend/stack-and-structure.md](frontend/stack-and-structure.md) | Frontend tech stack and folder layout | Chunk F3, or a stack change |
| [frontend/pages.md](frontend/pages.md) | Every page and route, with its sections and features | A page is added or changed |
| [frontend/mock-data.md](frontend/mock-data.md) | Mock data model, demo scenario and mock API layer | Data shapes change |
| [backend/architecture.md](backend/architecture.md) | Backend stack, repository layout, topology, environments, how lib/api switches to real | Each B chunk |
| [backend/data-model.md](backend/data-model.md) | Tables for every mock type, workspace isolation (composite keys + RLS) | B2 and any schema change |
| [backend/api.md](backend/api.md) | An endpoint for every mock API function, roles and error codes | B3–B11 |
| [backend/jobs.md](backend/jobs.md) | Queues, scheduler, publish steps, retries, idempotency, crash recovery | B7–B10 |
| [backend/security.md](backend/security.md) | Auth, roles, token encryption, rate limits, deletion, server hardening | Every B chunk |
| [backend/testing.md](backend/testing.md) | Unit, DB, API, contract, e2e on the real API, live tests | Every B chunk |
| [ai/README.md](ai/README.md) | Phase 4 AI plan: principles, chunks, owner tasks; [providers](ai/providers.md) (models, prices, cost per workspace), [architecture](ai/architecture.md) (`packages/ai`, agents, meter and caps, labels), [testing](ai/testing.md) | Each A chunk |
| [frontend/testing.md](frontend/testing.md) | Test strategy and what each chunk must test | Test approach changes |

## Other places
- `docs/`: the visual blueprint (architecture, the old blueprint wireframes, decisions, the one-page review). Open `docs/index.html`.
- `docs/decisions/blueprint-decisions.md`: the user's exported choices from the blueprint decision boxes (if exported).
- `design/`: design research output (screenshots, assets, tokens) and page wireframes, created in F1–F2.
- `apps/web/` (was `web/` until B1): the frontend app, created in F3. `apps/api/` and `apps/worker/` are the backend (B1+). `packages/db/` (B2+): `src/schema` (Drizzle tables), `migrations/` (+ `down/`), `src/scope.ts` (`withWorkspace` / `withSystem`), `src/repos`, `src/seed`, `src/testing` (template databases, builders). `packages/media/` (B5+, server only): object storage (`store.ts`, S3 API for R2/RustFS + an in-memory store for tests), sharp processing (`process.ts`), ClamAV (`scan.ts`), cleanup (`cleanup.ts`). Pure media rules (types, sizes, sniffing, keys) are in `packages/shared/src/rules/media.ts`.

## Names (BR1, 2026-12-26)
The product is **TrendBerry**. Customers never see its first name, ContentBee; the code keeps it inside: the repository, the
`@contentbee/*` packages, the database and its roles, env, Docker and bucket names, cookies, storage keys (`cb:…`), CSS and
request header names. Everything customers read comes from `packages/shared/src/brand.ts` (design-system.md §0), and
`apps/web/src/__tests__/brand-guard.test.ts` fails when the old name comes back. Rows in STATUS.md and DECISIONS.md, the chunk
descriptions in ROADMAP.md, PROMPTS.md and the F1/F2 design files keep the name of their time.

## Status words used everywhere
`todo` · `in progress` · `review` (waiting for the user) · `done` · `blocked`

## Where code lives after B1 (old path → new path)
Chunks F3–F13 and their notes in STATUS.md use the old paths. After the B1 monorepo move:
| Old | New |
|---|---|
| `web/` | `apps/web/` |
| `web/src/mocks/types.ts` | `packages/shared/src/types/index.ts` (import `@contentbee/shared/types`) |
| `web/src/mocks/data/` | `packages/shared/src/fixtures/` (`@contentbee/shared/fixtures`) |
| `web/src/platforms/`, `web/src/markets/` | `packages/shared/src/platforms/`, `packages/shared/src/markets/` |
| `web/src/lib/{quality,automation,campaign-plan,region,format,roles,kpi,brand-kit,brand-colors,product-ai,studio,onboarding}.ts` | `packages/shared/src/rules/` (`@contentbee/shared/rules/<name>`) |
| `web/src/mocks/api/`, `web/src/lib/api/`, components, pages, e2e | stay in `apps/web/` |
The mock API stays in the web app and imports `@contentbee/shared`. Imports use the package name, not `@/lib/...`, for moved code.
