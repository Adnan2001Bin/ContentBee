# AI providers, models and cost (A0)

Status: **chosen by the owner 2026-12-15** (see §0; the option tables below are kept for the record). Prices were read on 2026-12-15 from the providers' own pages where possible (Anthropic model list and pricing, Google AI Studio pricing, OpenAI pricing, Black Forest Labs pricing, Photoroom API pricing, Remotion licence FAQ, Voyage pricing); figures from third-party roundups are marked *(roundup)*. Prices change: the price table in code (`packages/ai/src/prices.ts`, A1) is data that is updated by hand, and A10 re-measures real costs.

## 0. Chosen by the owner (2026-12-15)
| Area | Choice | Conditions |
|---|---|---|
| Text, planning, vision, research | **(2026-12-24, owner) Claude for now: Claude Sonnet 5.6 for research-based work** (`AI_MODEL_RESEARCH`: research, trend check, trend suggestions, website reading, week and campaign plans) **and Claude Haiku 5.5 for the rest** (writing, review, chat, comments, photos, learning). Earlier: **Testing (Phase 4, local): Claude Haiku 5.5 for every task** (`AI_MODEL_WRITER=AI_MODEL_FAST=claude-haiku-5-5`), with Claude's web search tool. **Production: OpenAI**. | Built behind `LlmProvider`, so production is an env switch to the OpenAI adapter (built and compared in A10 with the same golden cases). Production research needs a search source on OpenAI's side (its own search tool or a separate search API): checked and chosen in A10, before B11 prices plans. Sonnet/Opus stay available by env if a test shows Haiku is not good enough. |
| Images | **A: compose ourselves** | (1) The real product is never generated: after the scene is made, the original cut-out is pasted back on top (since 2026-12-19 relit to the scene and checked as recognisably the same product, see specs/ai/architecture.md §23.5). (2) The scene is made **around** the product (its angle, light direction and perspective; the cut-out is given to the image model as the reference), not as a separate background, with a soft contact shadow and a light colour/light match so it doesn't look pasted on. (3) A7 starts with a side-by-side test on 10 real product photos (clothing, shiny/glass, hair/fur edges): A vs Photoroom (B), shown to the owner with cost per image; **the owner picks the default after seeing them; test budget max $3**. (4) A and Photoroom both sit behind the same image interface, so the owner can switch later or offer Photoroom as a premium option. (5) Templates only (D, no AI) is the free fallback when the cap is reached, the AI fails, or the quality check rejects the image. (6) Every image goes through the quality gate and approval before posting. |
| Video | **A: Remotion** | (1) Behind the `VideoRenderer` interface. (2) A simple FFmpeg-only renderer (zoom, slide, fade, captions) is kept as the fallback if Remotion fails or the licence becomes a problem. (3) Remotion is free while the company has 3 people or fewer; above that the company licence costs $0.01 per video with a $100/month minimum; **re-check the licence before B12**. (4) Every video goes through the quality gate and approval before posting. |
| Cost caps | **$15/month and $3/day per workspace; $30/month total for all workspaces while testing locally** | All limits from `.env`. A monthly spend limit on each AI provider's console, a little above the total. 80%: notice in the app and on Telegram. 100%: AI stops with a clear message; the free fallbacks (templates, rule-based captions and planner) keep working, and approved scheduled posts still publish (publishing uses no AI). B11 replaces the caps with plan limits, upgrades and top-up packs (§8). |
| Memory | No vector store at first (recommended option A in §5) | pgvector + Voyage only in A9 if needed. |

### Claude budget for testing (Haiku 5.5, $0.10 / $0.50 per 1M tokens for prompts up to 100K tokens)
With Haiku the tokens are tiny; **web searches ($10 per 1,000) are most of the Claude bill**.

| Unit (Haiku 5.5) | Estimate |
|---|---|
| Captions for one post (2 platforms × 2 languages × 3 options) | ~$0.002 |
| Rewrite chip, photo reading, reviewer, Telegram message | ~$0.0005–0.001 each |
| Week or campaign plan | ~$0.005 |
| Research run | ~$0.04 with 3 searches (dev setting) · ~$0.09 with 8 |

| Phase 4 testing (A1–A10, all local) | Estimate |
|---|---|
| Building and clicking through (≈1,500 caption sets, 500 rewrites, 300 photos, 60 research runs at 3 searches, 150 plans, 500 Telegram messages, 1,000 reviews) | ~$7 |
| Recording responses for the tests (by hand, once per prompt change) | ~$2 |
| `@live` suites (each chunk, a few runs; each run stops above `AI_LIVE_MAX_USD`) | ~$2 |
| A10 simulated month on the demo seed | ~$2 |
| **Total Claude for the whole of Phase 4** | **~$10–15** (about $3–5 a month) |

Recommended: **set the Anthropic Console monthly spend limit to $35** (a little above the $30 total cap), and `AI_RESEARCH_MAX_SEARCHES=3` in `.env` while testing. Images (Gemini, cut-outs, Photoroom) are billed by those providers, not Claude: the A7 comparison is capped at $3, and normal A7–A10 image testing is estimated at another $3–5.

Every choice sits behind an interface (architecture.md §2), so a later switch is an adapter plus env, not a rewrite.

## 1. Text, planning and vision (the language model)
Used by: business brain (photo reading, website reading), research synthesis, week and campaign plans, captions, rewrites and translation, the quality reviewer, Telegram chat, insight explanations.

| Option | Models and price per 1M tokens (input / output) | For | Against |
|---|---|---|---|
| **A. Claude (Anthropic), one vendor** *(recommended; also the blueprint's recommendation)* | **Claude Sonnet 5.5** `claude-sonnet-5-5` $2 / $10 (cache read $0.10) for writing, planning and research; **Claude Haiku 5.5** `claude-haiku-5-5` $0.10 / $0.50 for quick jobs (photo reading, intent, reviewer, short rewrites); Claude Opus 5.5 `claude-opus-5-5` $4 / $20 only where A10 measures a real gain. Batch API −50% for nightly jobs. | Strong writing in many languages (Bangla included) and tone; structured outputs validated against a schema; vision; **built-in web search with citations** ($10 per 1,000 searches) and web fetch for research; prompt caching for the business brain; server-side fallback on refusals | One vendor for all text (mitigated by the interface) |
| B. OpenAI | `gpt-6-luna` $0.10 / $0.50 (cheapest on its page); larger models cost more | Very cheap small model; image generation from the same vendor | Research needs a separate search provider; we would rebuild the caching and schema setup around it |
| C. Google Gemini | Gemini 3.6 / 3.8 Flash $0.75 / $3.75, **doubling on 2027-01-01**; Gemini 2.5 Flash-Lite $0.10 / $0.40 | Same vendor as the recommended image model | Flash prices are rising; writing quality would have to be measured first |
| D. A router across providers | Per task | Cheapest model per task | More code, more keys, prompts tuned per vendor; not worth it at this size |

**Recommendation: A**, with the model per task in env (`AI_MODEL_WRITER`, `AI_MODEL_FAST`), so A10 can move a task to another model after measuring.

| Task | Model (recommended) | Effort | Why |
|---|---|---|---|
| Captions, hashtags, video storyboard | Sonnet 5.5 | low | Quality of writing and voice matters; low effort keeps it cheap |
| Week plan, campaign plan, research synthesis | Sonnet 5.5 | medium | Needs reasoning over research, results and the calendar |
| Rewrite and translate chips | Sonnet 5.5 | low | Same voice as the caption |
| Product photo reading, website reading, Telegram intent, quality reviewer, lessons from edits | Haiku 5.5 | low | High volume, short answers; Sonnet as the second try when Haiku's answer fails the schema or is unsure |

## 2. Research sources
| Option | Price | Notes |
|---|---|---|
| **A. Claude web search + web fetch tools** *(recommended)* | $10 per 1,000 searches + tokens; at most 8 searches per run | Results come with source URLs and quoted text, which the label rules need (architecture.md §9). Domain allow/block lists per market pack later. |
| B. A separate search API (e.g. Parallel, Firecrawl) | Parallel lists $1–5 per 1,000 *(vendor page via roundup)* | Cheaper per search, but one more key and our own result handling. Keep as a later `SearchProvider` if search volume grows. |

Other signals need no provider: the account's own analytics (B10 rollups, grid, insights), the market pack's holiday calendar, the brain (products, stock, campaigns). Paid trend services and licensed social listening are **out of scope** for the first release (cost); competitors are read only from public pages the search finds, and are labelled ESTIMATED at best.

## 3. Images
Rule (blueprint, decision `im-approach`): the real product photo is composited, never redrawn.

| Option | Price per image | For | Against |
|---|---|---|---|
| **A. We compose it** *(recommended)*: a cut-out of the real photo (background removal API) + a scene from an image model + our own template renderer for logo, colours, fonts, text and price | Cut-out **$0.02** (Photoroom Basic) or $0.01 (fal) *(roundup)*, made once per photo and cached; scene **$0.034** at 1K / $0.05 at 2K (Gemini **Nano Banana 2.1**, batch half price); template: $0 | Product pixels are unchanged by construction; cheapest; brand overlays are exact (our fonts and colours) | Shadows and light are ours to get right (tested in A7) |
| B. Photoroom Image Editing API (AI backgrounds, shadows, relighting, expand) + our template overlay | **$0.10** | Realistic shadows and light, product kept from the photo, less code | 2–3× the cost; one vendor for the main look |
| C. Generative edit with the product as a reference (Nano Banana, GPT Image 2, FLUX.2) | $0.03–0.21 | Most creative | Can change the product's design or colour, which breaks the rule; only for scenes without a product |
| D. Templates only (no AI imagery) | $0 | Safe, instant | Little variety |

**Recommendation: A**, with D for tip, quote and price cards (no AI cost), and B wired as the second adapter if A7's tests show A's shadows look fake. Scene model alternatives behind the same interface: FLUX.2 [klein] ($0.014 first megapixel) or FLUX.2 [pro] ($0.03 first megapixel).

**As built in A7 (2026-12-17):** A, with Photoroom as the cut-out service (mask only; the product stays the photo's pixels), scenes from our library for testing (free) and OpenAI image generation for production (`gpt-image-2`, empty scene only, `AI_SCENE_PRICE_USD` default $0.04 until A10 measures it), D for cards and as a fallback; no Gemini (DECISIONS 2026-12-17). Details: `ai/architecture.md` §21.

## 4. Video
Blueprint (decision `vd-v1`, `tech-video`): template-based image-to-video from real product photos, vertical 9:16 export.

| Option | Price | For | Against |
|---|---|---|---|
| **A. Remotion templates rendered on our worker** *(recommended)* | **Free** for a company of up to 3 people (render automation included); 4 or more people: Remotion for Automators, $0.01 per render, $100/month minimum; plus our own CPU | Templates are React, so they use the design tokens and brand fonts; smooth motion, captions and layouts; renders on our VPS | Worker image gains headless Chrome; render time on the VPS (tested in A8) |
| B. FFmpeg-only templates | $0 (FFmpeg is already planned for the worker) | No new dependency | Rich layouts and text animation are hard to build |
| C. AI video clips (Veo 3.1 Lite from $0.03/s at 720p, Kling about $0.03–0.08/s, Seedance $0.10–0.30/s) *(roundup)* | $0.15–1.50 per 5 s clip | Real motion | Costly, less control, can change the product; later as an optional extra scene source |

**Recommendation: A** (B is the fallback if Remotion's licence or render time is a problem). Music: a built-in licensed library (decision `vd-music`); no voice-over in Phase 4.

**As built (A8):** A with B as the automatic fallback: Remotion 4.0.550 (free for a company of up to 3 people; the owner confirmed 3, 2026-12-17) renders on the worker in Chrome Headless Shell (downloaded once, ~131 MB); FFmpeg (apt in the worker image, `ffmpeg-static` in development) renders the same templates when Remotion is off or fails, and does frames, covers and music. Test music: 16 Pixabay tracks (Pixabay Content License) in `test-assets/music` (files git-ignored, `tracks.json` tracked); production music library still to choose (B12). Render cost is metered as CPU time (`VIDEO_CPU_PRICE_USD_PER_HOUR`, default $0.05) plus an optional per-render price (`VIDEO_RENDER_PRICE_USD`, 0 while the licence is free). Measured render times: see STATUS (A8).

## 5. Memory (the brain's "vector memory")
| Option | Price | Notes |
|---|---|---|
| **A. No vector store at first** *(recommended until A9)* | $0 | The brain (profile, brand kit, products, recent posts, lessons) is small enough to send in the prompt, cached for 5 min or 1 h. |
| B. pgvector in our Postgres + Voyage `voyage-4` embeddings | $0.06 per 1M tokens, first 200M free | Turned on in A9 only if a workspace's history outgrows the prompt. No separate vector database. |

## 6. Cost per post and per workspace (estimate, recommended options)
Assumptions: the brain block ~5k tokens (cached), 2 platforms × 2 caption languages × 3 caption options per post, low effort for writing.

| Unit | Estimate |
|---|---|
| Captions for one post (all versions and options) | ~$0.03 |
| One rewrite or translate chip | ~$0.005 |
| Quality reviewer per post | ~$0.001 |
| Reading one product photo | ~$0.001 |
| Weekly research run (≤ 8 searches) | ~$0.20 |
| Week plan or campaign plan | ~$0.08 |
| One image with a new scene (cut-out cached) | ~$0.04 (first use of a photo +$0.02) |
| One template card image | $0 |
| One video (storyboard; render on our CPU) | ~$0.02 |
| One Telegram chat message | ~$0.004 |

| Workspace per month | Estimate |
|---|---|
| **Typical** (5 posts a week, 2 platforms, 2 languages, 12 scene images + 10 "Another image", 4 videos, weekly research and plan, ~120 Telegram messages) | **~$4–5** |
| Busy (a post a day, 3 languages, more images and chat) | ~$10–12 |
| Light (3 posts a week, templates only) | ~$1.50 |

## 7. Cost limits (recommended defaults, all in env; B11 later ties them to plans)
- `AI_MONTHLY_CAP_USD=15` per workspace (hard stop for the calendar month in the workspace's time zone).
- `AI_DAILY_CAP_USD=3` per workspace (a runaway loop can't spend the month in a day).
- `AI_GLOBAL_MONTHLY_CAP_USD=30` across all workspaces while testing locally (owner, 2026-12-15; raised by the owner when needed).
- On each provider's console: a monthly spend limit a little above the global cap (owner track §11).
- At 80% of a cap: an in-app notice and a Telegram notice to the owner; at 100%: AI actions answer `plan_limit` with a clear message, the free fallbacks keep working (template images, rule-based captions, planner and rewrite chips), and approved scheduled posts still publish.

## 8. Note for B11 (owner, 2026-12-15)
Replace these env caps with plan limits; add upgrades and **top-up packs** (images, videos, posts; one-time purchases; plan credits are used first; unused top-ups carry over); keep a hidden safety cap per workspace (the env cap stays as that guard).
