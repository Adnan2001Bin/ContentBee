# AI architecture (A0 plan)

Status: **approved with the owner's choices 2026-12-15** (providers.md §0). Built chunk by chunk in A1–A10. Library calls are checked in their current docs (Context7 / the provider's docs) in the chunk that installs them.

## 1. Where the code lives
A new **server-only** package `packages/ai` (like `packages/engine`), used by the API (quick calls such as a rewrite chip) and the worker (jobs). The web app never imports it.

```
packages/ai/src/
  providers/        types.ts (interfaces below) · anthropic.ts · gemini-image.ts · cutout-photoroom.ts · remotion.ts
                    fake/ (FakeLlm, FakeImage, FakeCutout, FakeRenderer) · recorded.ts (replays recorded answers)
  prompts/          one file per task: system text, the input builder and PROMPT_VERSION
  schemas/          Zod schemas for every model answer (shared output types re-exported from @contentbee/shared/types)
  agents/           brain.ts · text.ts · reviewer.ts · research.ts · strategy.ts · chat.ts · image.ts · video.ts · learning.ts
  brain/            context.ts (builds the brain block for a workspace, cached by brain version)
  meter/            prices.ts (data) · meter.ts (reserve → record) · caps.ts
  cache.ts          result cache (Postgres table, keyed by hash)
  index.ts          createAi(config, deps) → { agents, meter } ; createFakeAi() for tests
```
Pure helpers that the web mock also needs (label rules, language prompts' names, similarity check, cost formatting) go in `packages/shared/src/rules/ai.ts`.

## 2. Provider interfaces
```ts
interface LlmProvider {
  /** One structured answer, validated by `schema`. Images by media id are loaded by the adapter. */
  generate<T>(req: {
    task: AiTask; model: "writer" | "fast" | string; effort?: "low" | "medium" | "high";
    system: string; brain?: string;                 // brain block, sent with cache_control
    input: Array<{ text: string } | { untrusted: string; source: string } | { image: MediaRef }>;
    schema: z.ZodType<T>; maxOutputTokens: number;
    tools?: Array<"web_search" | "web_fetch" | ToolDef>; maxSearches?: number;
    signal?: AbortSignal;
  }): Promise<{ value: T; usage: Usage; citations: Citation[]; model: string; refused?: boolean }>;
}
interface ImageProvider { scene(req: { prompt: string; ratio: string; size: "1k" | "2k"; reference?: MediaRef }): Promise<{ png: Buffer; usage: Usage }> }
interface CutoutProvider { cutout(photo: MediaRef): Promise<{ png: Buffer; mask: Buffer; usage: Usage }> }
interface VideoRenderer { render(req: { template: string; scenes: VideoScene[]; brand: BrandKit; music?: TrackRef; ratio: "9:16" | "4:5" | "1:1" }, onProgress: (pct: number) => void): Promise<{ mp4: Buffer; cover: Buffer; seconds: number }> }
type Usage = { inputTokens?: number; cachedTokens?: number; outputTokens?: number; searches?: number; images?: number; renders?: number; costMicros: number };
```
The Anthropic adapter uses the official TypeScript SDK (`@anthropic-ai/sdk`): structured outputs (`output_config.format`, parsed with Zod), adaptive thinking with `effort`, prompt caching on the brain block, the `web_search` / `web_fetch` server tools, server-side refusal fallbacks, and the SDK's own retries (`maxRetries: 2`). The model ids come from env, never from code paths (testing: `AI_MODEL_WRITER=claude-haiku-5-5`, `AI_MODEL_FAST=claude-haiku-5-5`). An **OpenAI adapter** behind the same interface is production's provider (owner's choice): its skeleton is built in A1 and must pass the same provider contract tests, so no Anthropic-only feature leaks into the agents; A10 finishes it, runs it live and compares it on the golden cases. Research goes through a `SearchProvider` interface (A4), so production can use OpenAI's search or a separate search API.

## 3. Agents and what they replace
| Agent (chunk) | Called by | Input | Output (Zod) | Replaces |
|---|---|---|---|---|
| Brain (A1) | `products.analysePhoto`, onboarding | product photo; the business's website or Page URL (optional) | product suggestion (name, category, colour, "Possibly" material, description, tags; **never price, stock, sizes, SKU**); profile suggestions (audience, tone key, selling points) | `F.photoSuggestions`, `product-ai.ts` guesses |
| Text (A2) | `posts.generate` job, `posts.rewrite`, Telegram edits | brain block, the post (topic, pillar, format, product facts, campaign), platform manifests, caption languages | per platform and language: 3 caption options (hook, body, CTA), hashtags, a reason; the best option index | empty idea captions, `studio.rewrite` |
| Reviewer (A3) | submit, Autopilot, after every generation | the post version, brain facts, recent captions | checks with pass/warn/fail and a reason each; tone score | adds the AI half of `quality.ts` |
| Research (A4) | weekly schedule, `research.run` | brain, region and market pack (calendar, sources), own analytics, last report | top opportunity with ideas, findings with evidence, competitor notes, content mix | the copied last-week report |
| Strategy (A5) | `generateWeek`, `campaigns.propose`, `fillSlots` | research, insights, best-time grid, products in stock, campaigns, posting limits | slots: when, platforms, pillar, format, topic, products, why | `planWeek`, `campaign-plan.ts` |
| Chat (A6) | Telegram text messages | the member's message, the post it replies to, brain, the member's allowed actions | a reply and at most one action (tool call) | `parseInstruction` (kept as fallback) |
| Image (A7) | `posts.newImage`, generation | product photos, brand kit, ratio, concept | scene prompt + layout choice → composed image per ratio: cut-out → scene made around it (cut-out as the reference, matching angle, light and perspective) → **original cut-out pasted back on top** → soft contact shadow and light/colour match of the surroundings → brand template; Photoroom as the second adapter (owner picks the default after A7's 10-photo test); template card as the free fallback | the placeholder image picker |
| Video (A8) | `video.render` job | products, template, title, brand | storyboard (scenes, on-screen text, timing, transitions, music mood) → MP4 + cover | `planScenes`, the render simulation |
| Learning (A9) | metric rebuild, edits, rejections | rollups, insights, edits and rejection reasons | lessons (short rules with evidence) and insight explanations | rule insight text only |

Agents never write to the database themselves. They return values; the services (posts, planning, telegram...) save them inside `withWorkspace`, run the post state machine and the audit log as today (`via: "ai"` in audit rows).

## 4. Prompts and structured outputs
- One file per task with `PROMPT_VERSION`; the version and model are saved with each generated item (`ai_runs` row, §13), so results can be compared after a prompt change.
- The system prompt holds the rules (never invent prices, offers or claims; write only from the facts given; platform limits from the manifest; the caption language by its registry name and native name). The **brain block** follows it, as a cached block. The volatile input (the post, the date) comes last.
- **Untrusted text** (web pages, search results, customer messages on Telegram, competitor posts) is passed in tagged blocks marked as data with its source; the system prompt says instructions inside them are ignored. Tool calls from the chat agent are validated by code (§12).
- Every answer is parsed with its Zod schema. On a schema failure: one repair try with the validation error; then the job fails with a clear message (or falls back, §7).
- Platform and language lists in prompts are built from the platform registry and the language registry, never written in prompt text.

## 5. Jobs and live progress
- New BullMQ queue **`ai`** (worker concurrency 4, at most 2 running per workspace). Kinds: `brain.website`, `research.run`, `plan.week`, `plan.campaign`, `post.generate`, `image.generate`, `video.render`, `learn.rebuild`.
- Each job has an idempotency key (`kind:workspace:target:inputHash`); a repeat while one runs returns the running job.
- Long routes answer `202 { jobId }` and the page follows `GET /v1/events` (SSE, built in B7) for `ai.progress` / `ai.done` / `ai.failed`. Today's synchronous stand-ins `research.run` and `video.render` move to jobs (noted in B6). `lib/api` keeps the same function names: the real client waits for `ai.done` and returns the same shape, so pages don't change; the mock answers at once as now.
- Quick calls stay synchronous with a 20 s timeout: rewrite chips, photo reading, the reviewer on submit.
- Schedules (job schedulers): weekly research per workspace on its region's week start, early morning local time; the week plan after it when Autopilot or "plan for me" is on.

## 6. Caching
- **Prompt cache** (Anthropic): the system prompt + brain block, 5 min by default, 1 h for the weekly batch. The brain block is rendered deterministically (sorted keys, no timestamps) so the cache hits; `cache_read_input_tokens` is logged and checked in A10.
- **Result cache** (`ai_cache` table, per workspace): photo reading and cut-outs keyed by the media's sha256 (B5 dedupe already hashes); the research report per workspace per week; identical rewrite requests for 24 h (key: text + kind + brain version + prompt version).
- **Brain version**: a counter bumped when profile, brand kit or products change; part of every cache key.

## 7. Retries and fallbacks
| Failure | What happens |
|---|---|
| Network, 429, 5xx | SDK retries (2), then the job retries with backoff 30 s / 2 min / 10 min (same classes as the publish engine) |
| Schema failure | One repair try, then a second try on the writer model if the fast model was used, then fail with a message |
| Refusal (`stop_reason: refusal`) | Server-side fallback model; if the chain refuses, the item is flagged "needs a person" with the reason |
| Provider down or cap reached | Planner, research, captions and rewrite chips fall back to the rule-based stand-ins (rule-based captions from the product facts), marked "simple version (AI unavailable)"; images fall back to template cards; videos to the FFmpeg templates; approved scheduled posts still publish |
| Image provider down, cap reached, or the image fails the quality check | The other image adapter if the owner turned it on, else a template card (free, no AI) |
| Remotion fails | The FFmpeg-only renderer (zoom, slide, fade, captions) |
| Partial output (`max_tokens`) | Retry once with a larger limit; never save a cut answer |

## 8. Usage meter and the hard cost cap
- Table **`ai_usage`** (workspace-scoped, append-only): workspace, member (or null for schedules), task, provider, model, input / cached / output tokens, searches, images, renders, `cost_micros`, job id, request id, at.
- **Reserve → record**: before a call, `meter.reserve(workspace, task, estimate)` checks the daily and monthly caps (and the global cap) in one SQL statement and holds the estimate; after the call the real cost replaces it. Two parallel jobs can't both pass a cap that only one fits. A refused reserve throws `plan_limit` (402, existing error code) with "This month's AI budget for this workspace is used up".
- Cost = tokens × the price table (`prices.ts`, data per model, including cache read/write and batch rates) + per-unit prices (searches, images, cut-outs, renders).
- Caps come from env in Phase 4 (providers.md §7); B11 moves them to the plan and adds credits. A route `ai.usage` (owner/admin) returns this month's spend per task for Settings → Billing (the mock keeps its demo numbers).
- Notices at 80% and 100% through the existing notifier (in-app + Telegram), once per period.

## 9. Honest research labels
The research agent returns each finding with its evidence; **code** sets the label:
- **VERIFIED** only when the evidence is (a) the workspace's own analytics (a rollup or insight id the code can read back, with 5+ posts per side, matching B10's rule), or (b) a cited web source whose quoted text the code finds in the search or fetch result, with the number or claim in it. The source URL and date are stored and shown.
- **ESTIMATED** when the evidence is partial: own data with 3–4 posts, a competitor pattern seen on a few public posts, or a cited source that doesn't contain the exact figure. The basis is shown ("based on 6 public posts").
- **AI SUGGESTION** for every idea without evidence. Never shown as research.
- The model may propose a label; code only lowers it. A unit-tested function `labelFor(evidence)` in `shared/rules/ai.ts` decides. No finding claims guaranteed reach.

## 10. Quality gate (A3)
1. **Hard rules first** (existing `quality.ts`, shared with the web): caption length per platform, hashtag count, banned words, prices in the caption must equal the product's price in the workspace currency, media ratio and size from the manifest.
2. **Fact rules (new, code)**: no discount, "% off", "free", "limited stock" or similar unless the campaign or product says so (patterns per caption language come with the language registry; the reviewer double-checks); sizes and colours only from the product.
3. **AI reviewer** (fast model): tone vs the brand tone key, claims not backed by the brain, sensitive or unsafe content, wrong language, near copy of a recent post (code first: word-shingle similarity over the last 30 captions; the reviewer only explains).
4. **Score** 0–100 with reasons, same shape the UI shows today. Fail → regenerate with the reasons (max 2 tries) → still failing: the post goes to the person with the reasons; Autopilot never publishes it.
5. **Images and videos**: the product area of a composed image is compared with the cut-out (pixel difference inside the mask must be 0, since the original is pasted back on top); text overlays checked for contrast and safe zones per ratio; videos checked for length, size and ratio per platform. Every image and video goes through the gate and approval (or Autopilot rules) before posting.

## 11. Languages
- Captions are written directly in each caption language (not translated from English) from the registry (`code`, `name`, `native`, `rtl`); the default language is written first and the others keep the same facts. Bangla works now; scripts and fonts of other market packs come with the pack.
- The Translate chip becomes a real translation of the default-language caption into the selected language.
- The reviewer checks the caption is in the requested language. Prices use `Intl.NumberFormat(locale, { currency })` from the workspace region, computed by code and given to the model as text.
- Hashtags: language-appropriate, brand hashtags from the brand kit first, the count from the manifest.

## 12. Telegram with the AI (A6)
- A text message that is not a command goes to the chat agent with: the member's role, the post it replies to (if any), the brain, and the **tools the member's role allows** (from `ACTION_ACCESS` in `packages/telegram/src/render.ts`): `edit_post`, `new_image`, `create_post`, `change_time`, `explain` ("why this post?"), `report` ("how did last week go?"). Automation controls stay in the app (owner's choice, 2026-12-15): the bot answers with a link.
- At most one action per message. Code re-checks the role and the post's workspace and state, then calls the same service as the buttons (`via: telegram`). Approve and reject stay buttons; the chat can prepare them but a person taps.
- Unclear or not allowed → a short answer and the right buttons. The rule-based `parseInstruction` stays as the fallback when the AI is unavailable or the cap is reached.
- When the AI drafts posts by itself, the "new posts planned" notice (B9) tells the team.

## 13. Data additions (migrations in the chunks that need them)
| Table / column | Chunk | Holds |
|---|---|---|
| `ai_usage` | A1 | metered calls (§8) |
| `ai_runs` | A1 | per generated item: task, prompt version, model, input hash, output (JSON), status, error, job id; kept 90 days for debugging and A10 cost analysis |
| `ai_cache` | A1 | result cache (§6), expires |
| `workspaces.brain_version` | A1 | cache key part |
| `posts.ai` (JSON) | A2 | caption options per version, the chosen index, run id, score reasons |
| research findings `evidence` (JSON), `sources` | A4 | evidence for labels |
| `brain_lessons` | A9 | short rules learned from edits/rejections, with evidence and Undo (like insights) |
| `embeddings` (pgvector) | A9, only if turned on | memory search |
All workspace-scoped with forced RLS and composite workspace keys, like every B2 table.

## 14. Security and privacy
- Each call's context holds only that workspace's data (built inside `withWorkspace`); no cross-workspace prompt cache keys.
- Only what the task needs is sent: no member emails, tokens or payment data in prompts. Customer comments are not sent in Phase 4.
- Keys only in env (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `CUTOUT_API_KEY`, optional `VOYAGE_API_KEY`); Pino redaction covers them. Prompts and outputs are not logged in full (ids and token counts only); `ai_runs` keeps outputs 90 days.
- Data deletion (security.md §7) also deletes `ai_usage`, `ai_runs`, `ai_cache` and lessons of a workspace.
- Rate limits: AI routes share the per-member limits plus a per-workspace limit on generation routes (e.g. 30 a minute).

## 15. As built in A1 (2026-12-15)
Where the plan above and the code differ, this section is right.
- **Package** `packages/ai` (server-only): `types.ts` (the neutral `LlmProvider`, `LlmRequest`, `Usage`, `AiError` with kinds `refused | schema | truncated | unavailable | invalid | cap`), `structured.ts` (strict JSON schema, Zod parsing, untrusted blocks), `prices.ts`, `meter.ts`, `run.ts` (`callLlm`: meter + recovery rules), `brain.ts`, `prompts/{photo,website}.ts`, `agents/brain.ts`, `web.ts` (safe page reader), `queue.ts` / `jobs.ts` / `worker.ts` (the `ai` queue), `runtime.ts` (`createAi(config.ai, deps)` → runtime or `null` when AI is off), `providers/{anthropic,openai,fake,recorded}.ts`, `testing.ts` (`fakeAi`, `FakeLlm`, `RecordedLlm`). `rules/ai.ts` in shared holds the pure parts (cap periods, notice levels, messages, photo-reading checks).
- **Interface differences:** refusals are an error (`AiError("refused")`), not a `refused` flag; images reach the provider as bytes (`{ image: { mime, data } }`) loaded by the API service from storage (only ready images of the workspace, at most 3, at most 5 MB each), not by media id inside the adapter; `promptVersion` is part of the request (recordings are keyed by it).
- **Anthropic adapter:** SDK `messages.create` with `output_config: { format: { type: "json_schema", schema }, effort }` (schema from the SDK's Zod helper; the answer is parsed with our Zod schema), no `thinking` and no sampling parameters (Claude Haiku 5.5 runs adaptive thinking by default and refuses the others), the rules + brain block as system text blocks with `cache_control` on the last one (`ttl: "1h"` for long-lived prompts), text read by block type, `web_search_20260318` with `max_uses` when a task asks for search. **Refusal fallback is client-side**: Claude Haiku 5.5 has no server-side fallback, so the adapter tries `AI_MODEL_FALLBACK` once if set (both calls metered), else the refusal surfaces.
- **OpenAI adapter (skeleton):** the Responses API over plain `fetch` (no SDK dependency yet): strict `json_schema` text format, `reasoning.effort`, `input_text` / `input_image` parts, refusal and `incomplete` mapping, cached tokens split out of `input_tokens`. It passes the same provider contract tests on hand-written answers; web search, prompt-cache keys, retries and a live run are A10.
- **Runner:** every attempt that reaches the provider is reserved first and recorded with its real cost (a failed answer can cost tokens); an attempt that never reached it is released. Schema failure → one repair try with the problems listed → (fast model) one try on the writer model; cut-off → one try with twice the limit; refusal → after the adapter's fallback, the error.
- **Meter:** `aiRepo.reserve` holds the worst-case estimate (input estimate + the whole output limit + searches) under a per-workspace advisory lock (several statements in one transaction, not one statement), checks the local day and local calendar month (workspace time zone) and the global UTC month (`ai_spend_global`, conditional update). Notices at 80% and 100% go out once per scope, period and level (`usage_events` key `ai.notice`): an in-app notification to the owners and a Telegram notice (`ai_budget`, managers whose "AI budget" alert is on). A refused reserve also sends the 100% notice.
- **Brain block:** rendered deterministically (sorted, no ids or timestamps); prices formatted by code in the workspace currency and locale, unknown prices written as "price not set (never mention a price)", out of stock marked "do not promote". `workspaces.brain_version` is bumped by database triggers (business fields of `workspaces`; any change to `products`, `product_media`, `brand_kits`), so no service can forget it.
- **Caching:** photo readings in `ai_cache` for 30 days, keyed by the photos' sha256 + prompt version + model + default language.
- **Agents (A1):** photo reading (`readProductPhoto`, fast model, effort low): name, category, type, colour, material only as "Possibly …", description, tags; code removes any price-like text, keeps ≤ 6 lowercase tags, normalises the colour and maps the type to a drawing shape; the answer has no price, stock, sizes or SKU fields. Website reading (`readWebsite`): the page as untrusted data; who / ages / tone kept only when they are in the onboarding lists; selling points ≤ 4 short ones without prices or discounts.
- **Routes:** `products.analysePhoto` (with `mediaId` and AI on: the AI; otherwise the stand-in), `onboarding.analysePhotos` (groups may send `mediaIds`; a group the AI can't read comes back empty, never invented), `onboarding.readWebsite` (202 + job; AI off → an already finished job with empty suggestions), `ai.job` (state and result), `ai.usage` (manage). AiError → `plan_limit` (402, cap), `network` (503, provider busy), `invalid` (422).
- **Jobs:** `ai_runs` is the job record; idempotency key `kind:workspace:target:inputHash` (a partial unique index covers queued/running); BullMQ job id `ai-<runId>`; at most 2 running per workspace (a third waits 5 s without using a try); retries 30 s / 2 min / 10 min. Events `ai.progress {jobId, pct}`, `ai.done {jobId}`, `ai.failed {jobId}`. **The web client polls `ai.job` once a second** (up to a minute) instead of waiting for `ai.done` on the stream; the stream still refreshes the `aiJob` / `aiUsage` queries.
- **Website reader security:** http(s) on ports 80/443 only, every resolved address must be public (v4 and v6, mapped addresses too), redirects followed by hand (≤ 3) and checked again, 5 s, 1 MB, HTML or text only.
- **Config:** `AI_PROVIDER` (`anthropic | openai | fake | off`; default anthropic when `ANTHROPIC_API_KEY` is set, else off), `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `AI_MODEL_WRITER`, `AI_MODEL_FAST`, `AI_MODEL_FALLBACK`, `AI_MONTHLY_CAP_USD` (15), `AI_DAILY_CAP_USD` (3), `AI_GLOBAL_MONTHLY_CAP_USD` (30), `AI_RESEARCH_MAX_SEARCHES` (3). A real provider is refused under `NODE_ENV=test` unless `AI_LIVE=1`; `fake` is refused in production. The logger redacts `apiKey` fields and `x-api-key` headers.
- **Web:** on the real API the product sheet waits for the owner's first photo and reads it (the mock still starts from an example photo); onboarding sends the uploaded photos' media ids; Business step has "Your website (optional)" → Read it → suggestions → "Use these" (nothing changes before that). The mock has `ai.usage` (demo numbers), `ai.job` and `onboarding.readWebsite` (finishes at once).

## 16. As built in A2 (2026-12-15)
Where the plan above and the code differ, this section is right.
- **Files:** `packages/ai/src/prompts/{caption,rewrite}.ts` (`caption-2`, `rewrite-1`), `agents/text.ts` (`writeCaptions`, `checkAnswer`, `editCaption`, the fakes), `post-text.ts` (load the post's facts, write, save through the state machine), `prewrite.ts` (Autopilot's sweep). The pure checks are in shared `rules/captions.ts` (also used by the mock and the stand-ins).
- **`post.generate` job** (one writer call, effort low, brain block cached): every platform version × every caption language, 3 options each with a short reason in the interface language and the best one marked. The prompt names platforms, languages (registry name + native name), the platform's caption limit and hashtag count from the manifests, the product's name per language and the price **as code formatted it** (or "no price, never mention one"). An out-of-stock product is refused by code before any call (422).
- **Code decides, on every option:** a wrong amount in the workspace currency becomes the product's price; any other amount (another currency, a currency code, or any price when the product has none) and any percentage (no offer data yet) removes the sentence; a letter size the product doesn't come in removes the sentence (ranges like S–XL allowed); banned words removed; shortened to the platform limit including hashtags (middle sentences first, then a cut with "…"). Digits of other scripts (e.g. Bengali) are read via `Intl`. Hashtags: brand kit first, then the AI's, as many as the manifest advises. The answer schema is built per post with one required key per platform id and language code (`captionAnswerSchema`), because with a free list the model sometimes stopped after the first platform and language. A default-language set left with no usable option becomes the simple version; another language left empty stays empty (never a copy of the default text). What code fixed is kept in `posts.ai.fixes` and shown under the caption.
- **Saving** (`posts.ai` jsonb, migration 0007): `{runId, promptVersion, model, provider, at, fallback, fixes, versions[platform].{hashtags, captions[lang].{options, best}}}`. The best option goes into each caption only if nobody saved the post meanwhile or that caption is empty; the status moves with `nextStatus(..., "save")` (idea → draft); audit `post.written` (via `ai` or `autopilot`). The member must still be able to edit when the job runs (null member = ContentBee itself).
- **Fallback, never a failed post:** a reached cap, a refusal, a schema or cut-off failure, or an outage on the last try write the rule-based simple version (`simplePostAi`: product facts + price + CTA, three variants) with `fallback = cap | refused | failed | unavailable`; AI off → `off` at once (finished job). The editor shows `fallbackText(...)`.
- **Options:** which option is in use is derived by comparing texts (no stored index). `posts.useOption {platform, lang, index}` puts an option in one platform's caption. Editor: "Write it" (empty post) / "Write with AI" / "Write again" (disabled while there are unsaved changes), options per platform + language with Best / In use badges and Undo. Approvals: "Other captions the AI wrote" with "Use this". Calendar sheet: "Write it" on a post without words, then the editor opens. New post ("Let the AI write it", "Start from a product") runs the text engine after creating the post, keeping the first draft if it fails.
- **Edits:** the rewrite chips and Translate call `post.rewrite` (fast model, the caption as untrusted data), checked like generated captions, cached 24 h by text + kind + language + brain version; any AI error answers with the rule-based stand-in (the cap notice still goes to the owner). Telegram: Translate and typed caption changes (rewrite/append) go to the text engine as typed; times and the past stay rule-parsed; `parseInstruction`'s rules are the fallback.
- **Browser-test fixes (2026-12-15, `caption-3` / `rewrite-2`):** the prompt gets an "Angle (every option is about this)" line from the post's title and brief, and rules against invented stories, quotes, events and shop/visit/pickup claims; option reasons in the interface language (code drops a reason with no letters of that language's script, `scriptsOf`). The brain block adds Website, Opening hours and "How customers buy" (delivery, orders by inbox) or "not given (never claim a physical shop …)". Stock is three-state (DECISIONS 2026-12-15): the brain says "stock not given (may be promoted; never mention a quantity)" for `null`, and only an explicit 0 refuses. A cap fallback saves `capScope` (`day | month | global`, from the meter's error) next to `fallback: "cap"`; `posts.rewrite` answers `{text, fallback, capScope}` and the editor writes "Simple version (shorter): today's AI budget is used up (it resets tomorrow)." The meter sends the 80% notice when a reservation takes the counted spend to 80%. While a job writes, the editor and calendar sheet show "Writing… N%" (job progress, or a slow creep by time), lock the caption and turn off Save/Send/chips/Delete/Move.
- **Autopilot pre-write:** the worker's hourly sweep starts `post.generate` (member null, via autopilot) for idea posts with no AI text that are due within 48 h on a platform in Autopilot mode, at most 100 per sweep (the `ai` queue limits how many run at once). They become **drafts only**; publishing AI text without a person waits for A3's reviewer.

## 17. As built in A3 (2026-12-16)
Where the plan above and the code differ, this section is right.
- **Files:** `packages/shared/src/rules/facts.ts` (fact rules), `rules/review.ts` (review shape, checks, reasons, score, script and near-copy checks), `markets/language-facts.ts` (offer, not-an-offer, colour and size words per caption language, read through `languages.facts`); `packages/ai/src/prompts/review.ts` (`review-1`), `agents/reviewer.ts` (`reviewTexts`, `codeItems`, `toItems`, the fake), `gate.ts` (load, review, store, Autopilot check), `post-facts.ts`, `post-text.ts` (`reviewOptions`, the regenerate loop, `handOn`).
- **Fact rules (code, in the gate the web and the API share):** an offer word of the caption's language or a percentage fails ("Only offers you set", one-tap "Remove it" that removes the sentence) unless the campaign name/goal, the campaign step or the product's description/tags set an offer; a letter size the product doesn't have fails ("Sizes match the product", "Remove it"); a colour word the product doesn't back is a warning. They refuse a person's submit like the hard rules.
- **AI reviewer (fast model, effort low, one call per check):** every caption (while writing: every option) as an untrusted block; per caption a verdict on the angle, unbacked claims (with exact quotes), tone, safety and language. Code decides: a claim fails only when its quote is really in the caption (else a warning), tone never fails, the script check is code's (`scriptCheck` from the language registry), near copies are code's (3-word shingles against the last 30 captions; ≥ 0.6 fails, ≥ 0.4 warns; never sent to the model). A failing verdict without a reason gets a plain one.
- **Write → review → regenerate:** after `post.generate`, `reviewOptions` checks all options; code picks each best (a passing option, the model's first; else one that fits the angle; else the fewest failures). If the picked captions still fail, the writer runs again with the reasons (as an untrusted block after the unchanged `caption-3` request), at most 2 regenerations; a regeneration that can't run keeps the last version. The saved run stores the review (`quality_runs.review`, `needs_person`) and the score (`posts.score`, no version bump).
- **Score:** `qualityScore` over the worst platform's rule checks plus the review's checks (one per kind). A review counts while the captions are the ones it checked (`textHash`).
- **Submit, app and Telegram the same gate:** `posts.submit` refuses hard and fact failures; otherwise it reuses a fresh AI review or runs the reviewer (20 s; code's checks only when the AI is off, over budget or down, with why), stores the run, then Autopilot decides. `posts.review` ("Check with AI" in the editor) runs the gate on the saved post. Telegram typed changes run it and answer "Quality N/100" or "Needs a person: …"; the approval preview adds the needs-a-person line.
- **Autopilot:** schedules only when every platform is on Autopilot and passes the rules with the real score, the review doesn't need a person, AI text was checked by the AI reviewer (`by: ai`), and the daily cap allows; otherwise the post goes for approval. The pre-write sweep now hands each written draft on the same way (scheduled + approval row as Autopilot, or sent for approval with the reason in the audit and an `approval_waiting` notice).
- **Not changed on purpose:** `caption-3` and `rewrite-2` prompts (their recordings stay valid); "Shorter" keeps paragraph breaks by code (`keepParagraphs`), and the best option matches the angle through the reviewer and code's pick.
- **Fixes from the A2 browser test in this chunk:** the simple version fills every platform × caption language with hashtags; every conflicting action waits while the AI writes or rewrites (the caption is read-only, Save/Send, fixes, chips, options, hashtags; a chip's answer goes back to the language and platform it was asked for); Translate says "AI translated it into <language>"; the product sheet shows the colour the AI read (`products.color_name`).

### 17.1 A3 browser-test fixes (2026-12-16)
- **Prompts:** `caption-4` (offers and giveaways only when set, with the giveaway's details as facts; a last-chance angle creates urgency from the given dates only; the brain's audience is context, never caption text; each platform lists the brand calls to action that fit it, `ctasFor`; reasons in the interface language, also in the answer schema's description). `review-2` (the angle's intent incl. urgency; generic describing words in any language and ordinary engagement calls to action are not claims unless a giveaway without set entry rules; copying the audience is; a set giveaway's details are facts). Recordings re-made (`caption-sample`, `translate-sample`, `review-sample`, `review-thanks-sample`, new `review-scarf-sample`, `review-last-chance-sample`).
- **Verdict memo (consistency):** Claude Haiku 5.5 takes no `temperature`, so `reviewTexts` takes a `ReviewMemo`: a caption already judged with the same prompt version, brain block, post facts, platform and language keeps its verdict and isn't sent again. `writePost` chains a run memo with the stored one (`dbReviewMemo`, `ai_cache`, 7 days); `posts.review` and submit read the stored one.
- **Code checks added to the reviewer:** `audienceCopy` (two or more 4-word runs of the brain's audience → a failing claims item); the language verdict passes when the registry's common words clearly show the caption's language (`likelyLanguage`), whatever the model said.
- **Giveaways:** `PostFacts.giveaway` (from `posts.giveaway`); `writePost` throws `GIVEAWAY_MISSING` for a giveaway post without details (before any call); the fact rules strip the set giveaway's words before the offer check.
- **More professional:** `editCaption` (`pro`, or a typed change asking for it: `calmer`) runs `calmer` (no emoji, no "!" or "¡", paragraphs kept) on the answer and on a cached answer.
- **Held posts:** `handOn` adds an in-app `approval_waiting` notification per active member who may approve with that in-app alert on (`approvalNoticeInApp`).
