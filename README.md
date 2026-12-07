# ContentBee

An AI social media marketing assistant for small businesses (Bangladesh first). It researches, plans and creates text, image and video posts, gets approval on Telegram (or runs on Autopilot), publishes through official platform APIs (Facebook and Instagram first) and learns from the results.

## Where things are
| Folder | What |
|---|---|
| `docs/` | Visual blueprint. Open `docs/index.html` (architecture, blueprint wireframes, decisions). `docs/review.html` is a one-page overview for reviewers. |
| `specs/` | Plan and tracking: [STATUS](specs/STATUS.md) (what is done and what is next), [ROADMAP](specs/ROADMAP.md), [DECISIONS](specs/DECISIONS.md), [PROMPTS](specs/PROMPTS.md) (a starting prompt for each work session) |
| `design/` | Design research (references, screenshots, notes) and wireframes |
| `web/` | Frontend app (created in chunk F3) |
| `CLAUDE.md` | Rules every Claude session follows |

## How work is done
Work goes chunk by chunk, one new Claude session per chunk. Start a session and type:
```
Run the F1 prompt from specs/PROMPTS.md
```
(change F1 to the chunk shown as next in `specs/STATUS.md`). The session updates `specs/STATUS.md` when it finishes.

## Editing the blueprint
Edit the sources in `docs/_src/`, then run `python build.py` inside `docs/`.
