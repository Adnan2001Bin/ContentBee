/* Test helpers: the fake and recorded providers, and a runtime on the fake (specs/ai/testing.md). */
export { FakeLlm, fakeUsage, textOf, type FakeFailure, type FakeHandler } from "./providers/fake";
export { RecordedLlm, MissingRecordingError, loadRecordings, requestKey, type Recording } from "./providers/recorded";
import type { Clock } from "@contentbee/config";
import type { Db } from "@contentbee/db";
import type { AiEvents, AiNotifier, Caps } from "./meter";
import { FakeLlm } from "./providers/fake";
import { MemoryAiQueue } from "./queue";
import { createAiWith, fakeHandlers, type AiRuntime } from "./runtime";
import type { PageFetcher } from "./web";

export const TEST_CAPS: Caps = { monthlyUsd: 15, dailyUsd: 3, globalMonthlyUsd: 30 };

/** A runtime on FakeLlm with an in-memory queue. `inline`: queued jobs run right away (in the background). */
export function fakeAi(o: { db: Db; clock: Clock; caps?: Caps; fake?: FakeLlm; notifier?: AiNotifier | null; events?: AiEvents | null; fetchPage?: PageFetcher }): AiRuntime & { fake: FakeLlm; memQueue: MemoryAiQueue } {
  const fake = o.fake ?? new FakeLlm(fakeHandlers());
  const memQueue = new MemoryAiQueue();
  const rt = createAiWith(fake, o.caps ?? TEST_CAPS, { db: o.db, clock: o.clock, queue: memQueue, notifier: o.notifier ?? null, events: o.events ?? null, ...(o.fetchPage ? { fetchPage: o.fetchPage } : {}) });
  return { ...rt, fake, memQueue };
}
