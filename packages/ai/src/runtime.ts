/* createAi: the AI runtime the API and the worker share. The provider comes from env (AI_PROVIDER, keys and model ids
   in packages/config); without one (`off`) the services keep the rule-based stand-ins. A real provider is refused
   under NODE_ENV=test unless AI_LIVE=1 (specs/ai/testing.md §2: no test in CI calls a paid API). */
import { fakeTrendsAnswer } from "./agents/trends";
import { fakeTrendCheckAnswer } from "./agents/trend-check";
import { fakeCommentReplyAnswer } from "./comments-run";
import type { AiConfig, Clock } from "@contentbee/config";
import type { ObjectStore } from "@contentbee/media";
import type { Db } from "@contentbee/db";
import { fakePictureAnswer, fakeWebsiteAnswer } from "./agents/brain";
import { fakeCaptionAnswer, fakeRewriteAnswer } from "./agents/text";
import { fakeReviewAnswer } from "./agents/reviewer";
import { fakeResearchAnswer } from "./agents/research";
import { fakeCampaignAnswer, fakeWeekAnswer } from "./agents/strategy";
import { fakeLearnAnswer } from "./agents/learning";
import { fakeChatAnswer } from "./agents/chat";
import { AnthropicSearch } from "./providers/anthropic-search";
import { FakeSearch, type SearchProvider } from "./search";
import { Meter, type AiEvents, type AiNotifier, type Caps } from "./meter";
import { AnthropicLlm } from "./providers/anthropic";
import { FakeLlm, type FakeHandler } from "./providers/fake";
import { OpenAiLlm } from "./providers/openai";
import type { AiQueue } from "./queue";
import type { Runner } from "./run";
import type { AiTask, LlmProvider } from "./types";
import { safePageFetcher, type PageFetcher } from "./web";
import type { ImageEngine } from "./images";
import type { VideoEngine } from "./videos";
import { fakeStoryboardAnswer } from "./agents/storyboard";
import { fakeAnalysisAnswer, VisionAnalysis } from "./providers/analysis";

export type AiRuntime = Runner & {
  db: Db;
  clock: Clock;
  queue: AiQueue;
  fetchPage: PageFetcher;
  events: AiEvents | null;
  /** In-app + Telegram notices (A3: a pre-written post Autopilot sent to a person). */
  notifier: AiNotifier | null;
  /** (A4) Web search for research; null: the provider has none (research then works from own data only). */
  search: SearchProvider | null;
  /** (A4) Searches allowed per research run (AI_RESEARCH_MAX_SEARCHES). */
  researchMaxSearches: number;
  /** (A4 fix) Our own safe page reader for research's quote checks (whole page text, published date; $0, no paid
   *  tool): a web quote is VERIFIED only when found on the live page. Null: no page is opened (nothing verified). */
  checkPage: PageFetcher | null;
  /** (A7) The image engine (cut-out and scene services, the library, storage); null: images keep the stand-in. */
  images: ImageEngine | null;
  /** (A8) The video engine (renderers, music library, frame check); null: videos keep the stand-in. */
  videos: VideoEngine | null;
  /** (I1) Storage to read the owner's own files (frames of their video for the caption writer), also when the image
   *  engine is off. Missing: the image engine's storage, if any. */
  files?: ObjectStore | null;
};

export type AiDeps = { db: Db; clock: Clock; queue: AiQueue; notifier?: AiNotifier | null; events?: AiEvents | null; fetchPage?: PageFetcher; env?: Record<string, string | undefined>; search?: SearchProvider | null; researchMaxSearches?: number; checkPage?: PageFetcher | null; images?: ImageEngine | null; videos?: VideoEngine | null; files?: ObjectStore | null };

/** The fake's answers per task (agents own them, so they stay schema-valid). */
export function fakeHandlers(): Partial<Record<AiTask, FakeHandler>> {
  return { "photo.read": fakePictureAnswer, "website.read": fakeWebsiteAnswer, "post.generate": fakeCaptionAnswer, "post.rewrite": fakeRewriteAnswer, "post.review": fakeReviewAnswer, "research.run": fakeResearchAnswer, "plan.week": fakeWeekAnswer, "plan.campaign": fakeCampaignAnswer, "chat.reply": fakeChatAnswer, "video.storyboard": fakeStoryboardAnswer, "image.analyze": fakeAnalysisAnswer, "learn.lessons": fakeLearnAnswer, "trends.suggest": fakeTrendsAnswer, "trend.check": fakeTrendCheckAnswer, "comment.reply": fakeCommentReplyAnswer };
}

export function providerFor(cfg: AiConfig, env: Record<string, string | undefined> = process.env): LlmProvider | null {
  if (cfg.provider === "off") return null;
  if (cfg.provider === "fake") return new FakeLlm(fakeHandlers(), { writer: "fake-writer", fast: "fake-fast" });
  if (env.NODE_ENV === "test" && env.AI_LIVE !== "1") throw new Error(`AI provider "${cfg.provider}" is refused in tests (set AI_LIVE=1 for the @live suite).`);
  if (!cfg.apiKey) throw new Error(`AI provider "${cfg.provider}" needs its API key in .env`);
  if (cfg.provider === "anthropic") return new AnthropicLlm({ apiKey: cfg.apiKey, models: cfg.models });
  return new OpenAiLlm({ apiKey: cfg.apiKey, models: cfg.models });
}

/** (A4) The web search that goes with the provider: Claude's search for Anthropic, the fake with the fake; none for
 *  OpenAI until its adapter gets one (A10), so research works from the business's own data there. */
export function searchFor(cfg: AiConfig, provider: LlmProvider): SearchProvider | null {
  if (provider.name === "fake") return new FakeSearch();
  if (cfg.provider === "anthropic" && cfg.apiKey) return new AnthropicSearch({ apiKey: cfg.apiKey, model: cfg.models.fast });
  return null;
}

/** Characters of a page's text kept for research's quote check (the reader's 1 MB cap still applies). */
export const CHECK_PAGE_TEXT = 400_000;

export function createAiWith(provider: LlmProvider, caps: Caps, deps: AiDeps): AiRuntime {
  const meter = new Meter({ db: deps.db, clock: deps.clock, caps, notifier: deps.notifier ?? null, events: deps.events ?? null });
  return {
    provider,
    meter,
    db: deps.db,
    clock: deps.clock,
    queue: deps.queue,
    fetchPage: deps.fetchPage ?? safePageFetcher(),
    events: deps.events ?? null,
    notifier: deps.notifier ?? null,
    search: deps.search ?? null,
    researchMaxSearches: deps.researchMaxSearches ?? 3,
    checkPage: deps.checkPage !== undefined ? deps.checkPage : safePageFetcher({ maxText: CHECK_PAGE_TEXT }),
    // (A7.5) PRODUCT_ANALYSIS=vision: the product analysis reads material and finish with this runtime's model (metered)
    images: deps.images ? (deps.images.analysisMode === "vision" && !deps.images.analysis ? { ...deps.images, analysis: new VisionAnalysis({ provider, meter }) } : deps.images) : null,
    videos: deps.videos ?? null,
    files: deps.files ?? deps.images?.store ?? null,
  };
}

/** null when AI is off. */
export function createAi(cfg: AiConfig, deps: AiDeps): AiRuntime | null {
  const provider = providerFor(cfg, deps.env);
  return provider ? createAiWith(provider, cfg.caps, { ...deps, search: deps.search !== undefined ? deps.search : searchFor(cfg, provider), researchMaxSearches: deps.researchMaxSearches ?? cfg.researchMaxSearches }) : null;
}
