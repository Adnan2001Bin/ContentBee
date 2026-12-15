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
