/* @contentbee/ai: the provider-neutral AI layer (specs/ai/architecture.md). Agents and services use these; no
   provider-only type leaves src/providers. */
export * from "./types";
export * from "./prices";
export { strictJsonSchema, parseAnswer, wrapUntrusted } from "./structured";
export { Meter, type Caps, type CallRef, type AiNotifier, type AiEvents } from "./meter";
export { callLlm, type Runner } from "./run";
export { renderBrain, loadBrain, type BrainData } from "./brain";
export { readProductPhoto, readWebsite, toSuggestion, toWebsiteSuggestion, type PhotoSuggestion, type WebsiteSuggestion } from "./agents/brain";
export { PHOTO_PROMPT_VERSION } from "./prompts/photo";
export { WEBSITE_PROMPT_VERSION } from "./prompts/website";
export { CAPTION_PROMPT_VERSION } from "./prompts/caption";
export { REWRITE_PROMPT_VERSION, type EditKind } from "./prompts/rewrite";
export { writeCaptions, editCaption, checkAnswer, captionFacts, moneyOf, type PostFacts, type TextProduct, type EditInput, type WrittenCaptions } from "./agents/text";
export { loadPostFacts, saveCaptions, writePost, writePostSimple, standIn, fallbackFor, capScopeOf, toTextProduct, PostTextError, reviewOptions, handOn, MAX_REGENERATIONS, type WriteOutcome } from "./post-text";
export { REVIEW_PROMPT_VERSION } from "./prompts/review";
export { reviewTexts, codeItems, toItems, memoryMemo, chainMemo, type ReviewMemo, type ReviewMemoEntry, type ReviewTarget, type ReviewedTargets } from "./agents/reviewer";
export { loadGate, targetsOf, buildReview, reviewLoaded, dbReviewMemo, REVIEW_MEMO_MS, ruleGate, hardFailures, storeGate, rulesOf, autopilotCheck, autopilotInput, RECENT_CAPTIONS, type GateLoad, type RuleGate, type Rules, type AutopilotPostIn } from "./gate";
export { prewriteSweep, PREWRITE_HOURS } from "./prewrite";
export { safePageFetcher, normalizeUrl, isPrivateAddress, toPage, PageError, type Page, type PageFetcher } from "./web";
export { AI_QUEUE, AI_CONCURRENCY, AI_PER_WORKSPACE, AI_RETRY_DELAYS_MS, BullAiQueue, MemoryAiQueue, aiJobId, type AiQueue, type AiJobRef } from "./queue";
export { startJob, finishedJob, jobView, runJob, runQueued, failureText, hashInput, toJobView, type JobView, type AiJobKind } from "./jobs";
export { createAi, createAiWith, providerFor, fakeHandlers, type AiRuntime, type AiDeps } from "./runtime";
export { startAiWorker } from "./worker";
export { AnthropicLlm } from "./providers/anthropic";
export { OpenAiLlm } from "./providers/openai";
