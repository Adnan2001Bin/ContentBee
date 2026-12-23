/* Test helpers: the fake and recorded providers, and a runtime on the fake (specs/ai/testing.md). */
export { FakeLlm, fakeUsage, textOf, type FakeFailure, type FakeHandler } from "./providers/fake";
export { FakeSearch, RecordedSearch, fakeResults, recordedPages, type SearchProvider, type SearchRequest, type SearchResult } from "./search";
export { RecordedLlm, MissingRecordingError, loadRecordings, requestKey, type Recording } from "./providers/recorded";
import type { Clock } from "@contentbee/config";
import type { Db } from "@contentbee/db";
import type { AiEvents, AiNotifier, Caps } from "./meter";
import { FakeLlm } from "./providers/fake";
import { FakeSearch } from "./search";
import { MemoryAiQueue } from "./queue";
import { createAiWith, fakeHandlers, type AiRuntime } from "./runtime";
import type { PageFetcher } from "./web";
import type { LlmProvider } from "./types";
import type { ObjectStore } from "@contentbee/media";
import { fakeImageEngine, type ImageEngine } from "./images";
import { fakeVideoEngine, type VideoEngine } from "./videos";
export { FakeCutout, PhotoroomCutout, type CutoutProvider, type FakeCutoutFailure } from "./providers/cutout";
export { FakeScenes, LibraryScenes, OpenAiScenes, type SceneProvider, type FakeSceneFailure } from "./providers/scenes";
export { fakeImageEngine } from "./images";
export { fakeVideoEngine } from "./videos";
export { FakeRenderer, TINY_MP4 } from "@contentbee/video";

export const TEST_CAPS: Caps = { monthlyUsd: 15, dailyUsd: 3, globalMonthlyUsd: 30 };

/** A runtime on FakeLlm with an in-memory queue. `inline`: queued jobs run right away (in the background). */
export function fakeAi(o: { db: Db; clock: Clock; caps?: Caps; fake?: FakeLlm; /** (A6) A real provider instead of the fake: the @live API suite only (AI_LIVE=1). */ provider?: LlmProvider; search?: FakeSearch | null; researchMaxSearches?: number; notifier?: AiNotifier | null; events?: AiEvents | null; fetchPage?: PageFetcher; checkPage?: PageFetcher | null; /** (A7) Storage for the image engine (fake cut-out + the library); without it images keep the stand-in. */ store?: ObjectStore; images?: ImageEngine | null; /** (A8) The video engine (the fake renderer with `store`); null: videos keep the stand-in. */ videos?: VideoEngine | null }): AiRuntime & { fake: FakeLlm; fakeSearch: FakeSearch | null; memQueue: MemoryAiQueue } {
  const fake = o.fake ?? new FakeLlm(fakeHandlers());
  const fakeSearch = o.search === undefined ? new FakeSearch() : o.search;
  const memQueue = new MemoryAiQueue();
  const rt = createAiWith(o.provider ?? fake, o.caps ?? TEST_CAPS, { db: o.db, clock: o.clock, queue: memQueue, notifier: o.notifier ?? null, events: o.events ?? null, search: fakeSearch, researchMaxSearches: o.researchMaxSearches ?? 3, ...(o.fetchPage ? { fetchPage: o.fetchPage } : {}),
    // (A4 fix) Quote checks never touch the network in tests: the fake search serves its own pages.
    checkPage: o.checkPage !== undefined ? o.checkPage : (fakeSearch?.readPage ?? null),
    images: o.images !== undefined ? o.images : o.store ? fakeImageEngine(o.store) : null,
    videos: o.videos !== undefined ? o.videos : o.store ? fakeVideoEngine(o.store) : null,
    ...(o.store ? { files: o.store } : {}) });
  return { ...rt, fake, fakeSearch, memQueue };
}
