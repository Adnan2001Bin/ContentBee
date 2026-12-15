# Phase 4: AI agents (plan)

Status: **A0 done (2026-12-15)**: the owner chose the options with conditions ([providers.md](providers.md) §0): Claude Haiku 5.5 for testing and OpenAI for production, composed images (with a 10-photo test against Photoroom in A7), Remotion video with an FFmpeg fallback, caps $15/month and $3/day per workspace and $30/month in total.

Phase 4 replaces the rule-based stand-ins (`shared/rules/studio.ts`, `product-ai.ts`, `campaign-plan.ts`, the planner and research in `apps/api/src/services/planning.ts`, `analysePhoto` in `products.ts`, `parseInstruction` in `shared/rules/telegram.ts`, the rule insights in `shared/rules/analytics.ts`) with real AI behind provider interfaces. Everything is built and tested locally; B11 billing comes after Phase 4 and B12 production is the last chunk of the project.

| File | What it holds |
|---|---|
| [providers.md](providers.md) | Options for text, vision, research, image, video and memory, with prices, cost per post and per workspace, and the recommendation |
| [architecture.md](architecture.md) | `packages/ai`, provider interfaces, agents, prompts and Zod outputs, jobs, caching, retries and fallbacks, usage meter and cost cap, safety and brand checks, languages, honest research labels, Telegram with the AI |
| [testing.md](testing.md) | Fakes for every provider, recorded responses, prompt checks, the `@live` suite |

## Principles (apply to every A chunk)
1. **The AI suggests, code decides.** Every model answer is parsed with a Zod schema; facts (prices, sizes, stock, dates), labels, roles and post states are checked by code, never trusted from the model.
2. **Never invent facts.** Prices, sizes, stock, discounts and offers come only from the business brain. The real product photo is never redrawn (composited, not generated).
3. **Honest labels.** VERIFIED / ESTIMATED / AI SUGGESTION are set by code from the evidence the agent returns; code can lower a label, never raise it.
4. **Same actions, same roles.** The AI acts only through the existing services (`posts`, `planning`, `automation`...) with the member's role, in the app and on Telegram. No AI-only back doors.
5. **Every call is metered and capped per workspace.** No call runs without a cap check; the cap is a hard stop.
6. **Stand-ins stay.** The mock API and the demo keep the deterministic stand-ins. On the real API, the rule-based planner and rewrite chips stay as the fallback when a provider is down or the cap is reached.
7. **Slow work is a job.** Research, week plans, post generation, images and video renders run on the BullMQ `ai` queue with progress over the existing SSE stream; the page never waits on a request.
8. **International.** Caption languages come from the language registry, holidays and research sources from market packs, prices from `Intl` with the workspace currency. No hard-coded country, language or platform in prompts (prompts read the registries).
9. **Swappable providers.** Agents talk only to `LlmProvider`, `ImageProvider`, `CutoutProvider`, `VideoRenderer`; a provider change is a new adapter plus env, no agent change.

## Chunks (detail in ROADMAP.md, Phase 4)
Ordered so that a real result shows up as early as possible: first a real caption on a real product post, then safety, then the weekly loop, then media, then learning.

| Chunk | Title | First visible result |
|---|---|---|
| A1 | AI foundation + business brain | Product photos read by the vision model; every call metered and capped |
| A2 | Text engine | Real captions per platform and language (3 options), real rewrite and translate chips |
| A3 | Quality gate with the AI reviewer | Score with reasons, regenerate on fail, Autopilot reads the real score |
| A4 | Research agent | A weekly research report with sources and honest labels |
| A5 | Strategy and calendar | "Generate next week" and new campaigns planned by the AI from research, insights and best times |
| A6 | Telegram with the AI | Normal messages in the bot chat answered and acted on |
| A7 | Image engine | Branded product images: real cut-out on a new scene, template cards, every ratio |
| A8 | Video engine | Rendered 9:16 product videos from an AI storyboard |
| A9 | Learning loop | Lessons from edits and rejections, insights that change the next plan (with Undo) |
| A10 | Phase 4 check + OpenAI adapter | Full journey with real AI (`@live`), the OpenAI adapter for production compared on the same cases, measured cost per workspace for B11 pricing |

The roadmap order in the blueprint was brain → research → strategy → text → image → video → quality gate → learning. A0 moves **text** and the **quality gate** forward: a caption on a real product post is the soonest useful result (the planner already makes idea posts), and Autopilot must not publish AI text before the AI reviewer exists. Telegram chat comes after strategy because "create a post about the sale" needs the text engine and the planner.

## What the owner must do (keys go only in `.env`, never in chat or git)
Listed in [../owner-track.md](../owner-track.md) §11. In short:
- **Before A1**: an Anthropic Console account with billing, a **monthly spend limit of about $35** set in the Console, and `ANTHROPIC_API_KEY` in `.env` (Phase 4 testing on Haiku 5.5 is estimated at ~$10–15 of Claude in total, providers.md §0).
- **Before A10**: an OpenAI API account with a spend limit and `OPENAI_API_KEY` in `.env` (production text provider).
- **Before A7**: a Google AI Studio (Gemini API) key with a budget alert (`GEMINI_API_KEY`) and a background-removal key (Photoroom or fal, `CUTOUT_API_KEY`), each with its own spending limit.
- **Before A8**: the music library (a small set of royalty-free tracks with a licence that allows use in customers' social videos); confirm the team is still 3 people or fewer for Remotion's free licence (otherwise the Automators licence, $100/month minimum).
- **Optional, A9**: a Voyage AI key (`VOYAGE_API_KEY`) only if long-term memory search is turned on.
