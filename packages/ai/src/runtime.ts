/* createAi: the AI runtime the API and the worker share. The provider comes from env (AI_PROVIDER, keys and model ids
   in packages/config); without one (`off`) the services keep the rule-based stand-ins. A real provider is refused
   under NODE_ENV=test unless AI_LIVE=1 (specs/ai/testing.md §2: no test in CI calls a paid API). */
import type { AiConfig, Clock } from "@contentbee/config";
import type { Db } from "@contentbee/db";
import { fakePhotoAnswer, fakeWebsiteAnswer } from "./agents/brain";
import { fakeCaptionAnswer, fakeRewriteAnswer } from "./agents/text";
import { fakeReviewAnswer } from "./agents/reviewer";
import { Meter, type AiEvents, type AiNotifier, type Caps } from "./meter";
import { AnthropicLlm } from "./providers/anthropic";
import { FakeLlm, type FakeHandler } from "./providers/fake";
import { OpenAiLlm } from "./providers/openai";
import type { AiQueue } from "./queue";
import type { Runner } from "./run";
import type { AiTask, LlmProvider } from "./types";
import { safePageFetcher, type PageFetcher } from "./web";

export type AiRuntime = Runner & {
  db: Db;
  clock: Clock;
  queue: AiQueue;
  fetchPage: PageFetcher;
  events: AiEvents | null;
  /** In-app + Telegram notices (A3: a pre-written post Autopilot sent to a person). */
  notifier: AiNotifier | null;
};

export type AiDeps = { db: Db; clock: Clock; queue: AiQueue; notifier?: AiNotifier | null; events?: AiEvents | null; fetchPage?: PageFetcher; env?: Record<string, string | undefined> };

/** The fake's answers per task (agents own them, so they stay schema-valid). */
export function fakeHandlers(): Partial<Record<AiTask, FakeHandler>> {
  return { "photo.read": fakePhotoAnswer, "website.read": fakeWebsiteAnswer, "post.generate": fakeCaptionAnswer, "post.rewrite": fakeRewriteAnswer, "post.review": fakeReviewAnswer };
}

export function providerFor(cfg: AiConfig, env: Record<string, string | undefined> = process.env): LlmProvider | null {
  if (cfg.provider === "off") return null;
  if (cfg.provider === "fake") return new FakeLlm(fakeHandlers(), { writer: "fake-writer", fast: "fake-fast" });
  if (env.NODE_ENV === "test" && env.AI_LIVE !== "1") throw new Error(`AI provider "${cfg.provider}" is refused in tests (set AI_LIVE=1 for the @live suite).`);
  if (!cfg.apiKey) throw new Error(`AI provider "${cfg.provider}" needs its API key in .env`);
  if (cfg.provider === "anthropic") return new AnthropicLlm({ apiKey: cfg.apiKey, models: cfg.models });
  return new OpenAiLlm({ apiKey: cfg.apiKey, models: cfg.models });
}

export function createAiWith(provider: LlmProvider, caps: Caps, deps: AiDeps): AiRuntime {
  const meter = new Meter({ db: deps.db, clock: deps.clock, caps, notifier: deps.notifier ?? null, events: deps.events ?? null });
  return { provider, meter, db: deps.db, clock: deps.clock, queue: deps.queue, fetchPage: deps.fetchPage ?? safePageFetcher(), events: deps.events ?? null, notifier: deps.notifier ?? null };
}

/** null when AI is off. */
export function createAi(cfg: AiConfig, deps: AiDeps): AiRuntime | null {
  const provider = providerFor(cfg, deps.env);
  return provider ? createAiWith(provider, cfg.caps, deps) : null;
}
