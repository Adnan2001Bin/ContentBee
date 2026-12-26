# TrendBerry

Your AI social media assistant: for small businesses in any country. It researches, plans and writes posts around the owner's own photos and videos, gets approval on Telegram (or runs on Autopilot), publishes to Facebook, Instagram and LinkedIn, and learns from the results.

TrendBerry was called ContentBee until 2026-12-26. The code keeps that name inside (packages, database, environment, Docker); everything customers read comes from `packages/shared/src/brand.ts`.

## Where things are
| Folder | What |
|---|---|
| `docs/` | Visual blueprint. Open `docs/index.html` (architecture, blueprint wireframes, decisions). `docs/review.html` is a one-page overview for reviewers. |
| `specs/` | Plan and tracking: [STATUS](specs/STATUS.md) (what is done and what is next), [ROADMAP](specs/ROADMAP.md), [DECISIONS](specs/DECISIONS.md), [PROMPTS](specs/PROMPTS.md) (a starting prompt for each work session) |
| `design/` | Design research (references, screenshots, notes) and wireframes |
| `apps/web/` | Frontend app (created in chunk F3) |
| `CLAUDE.md` | Rules every Claude session follows |

## How work is done
Work goes chunk by chunk, one new Claude session per chunk. Start a session and type:
```
Run the F1 prompt from specs/PROMPTS.md
```
(change F1 to the chunk shown as next in `specs/STATUS.md`). The session updates `specs/STATUS.md` when it finishes.

## Run it locally
```
pnpm install
cp .env.example .env          # local development values
pnpm infra:up                 # Postgres, Redis, S3 storage (needs Docker)
pnpm dev                      # web on 3000, api on 4000, worker
pnpm check                    # lint + typecheck + unit tests
pnpm e2e                      # browser tests (mock API)
```
The web app alone (mock data, no Docker needed): `pnpm dev:web`. API health: http://localhost:4000/health and /ready.

Admin area (`/admin`, staff only): the person signs up as usual, then the first Super admin is granted from the command line
(the only way; later staff are added in the admin area):
```
pnpm --filter @contentbee/db admin:grant -- --email you@example.com --role super_admin
pnpm --filter @contentbee/db admin:totp -- --email you@example.com   # development only: the current two-step code
```
At the first visit to `/admin` they set up two-step login (an authenticator app); see `specs/backend/security.md` (AD1).

## Editing the blueprint
Edit the sources in `docs/_src/`, then run `python build.py` inside `docs/`.
