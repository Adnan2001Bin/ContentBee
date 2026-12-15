# AI testing (A0 plan)

Status: **plan, in review (2026-12-15)**. Adds to `../backend/testing.md`; every A chunk ships with these layers.

## 1. Layers
| Layer | Runs | Real AI? | What it proves |
|---|---|---|---|
| Unit (`packages/ai`, `shared/rules/ai.ts`) | every CI run | no | prompt builders (registries in, no hard-coded platform/language), schema parsing and repair, `labelFor(evidence)`, cap maths, price table, fact rules, similarity check, fallbacks chosen per failure |
| Agent tests with fakes | every CI run | no | each agent end to end on `FakeLlm` / `FakeImage` / `FakeCutout` / `FakeRenderer`: schema failure → repair → fail; refusal → flagged; cap reached → `plan_limit` and stand-in fallback; invented price → reviewer fails it |
| Recorded responses | every CI run | replayed | real model answers recorded once (`pnpm --filter @contentbee/ai record`, by hand, with keys) and replayed by `RecordedLlm` keyed by task + prompt version + input hash. A prompt change without a new recording fails the test, so recordings stay current. Recordings are JSON in `packages/ai/test/recordings/` with no keys or personal data. |
| API integration (`TEST_INFRA=1`) | every CI run | no (fakes) | the routes and jobs: 202 + SSE events, idempotent repeats, workspace isolation of `ai_usage`/`ai_runs`/`ai_cache`, role checks (the role matrix generated from the contract covers new routes), meter reserve under parallel jobs (two jobs, room for one) |
| e2e on the real API | every CI run | no (fakes in the e2e API) | the pages with AI results: generate captions, pick an option, rewrite chips, research report with labels, Generate next week, Another image, render a video, cap reached message |
| e2e on the mock | every CI run | no | unchanged: the demo and stand-ins keep working |
| **`@live`** | by hand, never in CI | **yes** | a small suite per chunk with real keys from `.env`: one photo read, one caption set in two languages (one non-Latin, e.g. Bangla), one reviewer catch (an invented discount), one research run (≤ 3 searches), one week plan, one image, one 5-second render, one Telegram chat turn. Each test prints its cost; the suite refuses to start if `AI_LIVE_MAX_USD` (default 1) would be passed. |

## 2. Rules
- No test in CI calls a paid API. The AI package refuses real providers when `NODE_ENV=test` unless `AI_LIVE=1`.
- Fakes are deterministic and return schema-valid answers built from the input (e.g. the caption contains the product name and the given price), so tests can check that facts flow through.
- A test asserts every metered call wrote one `ai_usage` row with a cost.
- Golden checks for quality (A10): a fixed set of 20 brain + post cases with expected properties (language, length, price only if given, no banned words, label rules). Run with recordings in CI and live by hand when a prompt or model changes; the result goes in STATUS.md.

## 3. What A10 measures for B11
Real spend per task and per workspace over a simulated month on the demo seed (live, by hand, within a set budget): tokens, cache hit rate, searches, images, renders, and the cost table in `providers.md` §6 replaced with measured numbers.

## 4. As built in A1
- `packages/ai`: unit tests (prices, structured answers, prompts free of registry platform names, countries, currencies and fixed languages, code checks on photo and website suggestions, the brain block, fakes, recorded replays, the safe page reader), the **provider contract** suite run on both adapters with hand-written HTTP answers through an injected `fetch` (valid answer and usage, request shape, cache settings, schema/truncated/refusal/429/401, Anthropic's client-side refusal fallback and search citations), an agent test on a recorded answer (`test/recordings/photo-read-sample.json`, hand-written in the real answer's shape until the first live recording), and `meter.int.test.ts` on Postgres (`TEST_INFRA=1`: usage rows, caps, parallel reserve, 80%/100% notices once, global cap, runner rules, jobs, brain_version triggers, isolation).
- API: `ai.int.test.ts` (photo reading writes `ai_usage` and is cached, cross-workspace refusal, 402 at the cap with one notice, 503 on an outage, onboarding groups, website job 202 + repeat + events + result, finish keeps website/about, `ai.usage` for managers only, AI off keeps the stand-ins); the role matrix covers the new routes.
- Web: mock ↔ contract parity for `ai.usage`, `ai.job`, `onboarding.readWebsite`; real-API e2e (`e2e-real/ai.spec.ts`, FakeLlm on the e2e server, `POST /v1/test/ai/caps` sets the caps) for the product photo read, the cap message and onboarding's website reading.
- `@live`: `pnpm --filter @contentbee/ai live` with `AI_LIVE=1` (reads the root `.env`, never prints keys; skips without a key; stops above `AI_LIVE_MAX_USD`, default 1). It reads a generated photo and a web page through the real adapter and prints the spend. `AI_RECORD=1` saves the answers under `test/recordings/live/`.

## 5. As built in A2
- Shared: `rules/__tests__/captions.test.ts` (prices in the workspace currency and in Bengali digits, other currencies, percentages, sizes and ranges, elisions, banned words, limits, hashtags incl. non-Latin, the simple version).
- `packages/ai`: `text.test.ts` on FakeLlm (captions for 2 platforms × en + bn, an invented discount and price removed, missing languages, schema repair metered twice, refusal and cap as errors, out of stock refused before any call, rewrite kinds checked, prompts name no platform/country/currency/language and use only strict-mode-safe schemas); `text.int.test.ts` on Postgres (idea → draft with en + bn, ai_usage + audit + events, a person's caption saved meanwhile is kept, cap → simple version without a call, outage retried then simple version, a member who lost edit rights stops the job, Autopilot sweep only on Autopilot platforms and once); `text.live.test.ts` (@live, see §6).
- API: `text.int.test.ts` (202 job → captions in en + bn, prices only from the product, useOption, out of stock 422, cross-workspace 404, cap → `fallback: "cap"` + one notice + chips still work, AI off → finished job with the simple version, rewrite + translate through the engine with cache and stand-in fallback, Telegram typed change through the engine and the rules fallback); the role matrix covers `posts.generate` and `posts.useOption`.
- Web: mock ↔ contract parity for `posts.generate` / `posts.useOption`; real-API e2e `e2e-real/text.spec.ts` (Write with AI on an idea post, en + Bangla, swap an option, save and reload, `POST /v1/test/ai/fail-next` → simple version with the reason).
- `@live` A2: `AI_LIVE=1 AI_LIVE_MAX_USD=0.50 pnpm --filter @contentbee/ai exec vitest run --config vitest.live.config.ts text` (one caption set for 2 platforms × en + bn, one translation into Bangla). The shared live setup is `src/__tests__/live-env.ts`. Recorded fixtures from the live run: `test/recordings/caption-sample.json` and `translate-sample.json` (`recorded.test.ts`). Measured: one caption set for 2 platforms × 2 languages ≈ $0.0012 on claude-haiku-5-5.
