/* AI jobs (specs/ai/architecture.md §5): a route starts one (an `ai_runs` row + a queue hand-off) and answers 202 with
   its id; the worker runs it; the page follows `ai.progress` / `ai.done` / `ai.failed` on the SSE stream (ids only)
   and reads the result through the job route. A repeat while the same job is queued or running returns that job
   (idempotency key `kind:workspace:target:inputHash`). At most AI_PER_WORKSPACE run at once per workspace. */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { aiRepo, postsRepo, withWorkspace, type AiRunRow } from "@contentbee/db";
import * as F from "@contentbee/shared/fixtures";
import { capMessage } from "@contentbee/shared/rules/ai";
import { readWebsite } from "./agents/brain";
import { loadBrain } from "./brain";
import { WEBSITE_PROMPT_VERSION } from "./prompts/website";
import { AI_PER_WORKSPACE, type AiJobRef } from "./queue";
import type { AiRuntime } from "./runtime";
import { AiError } from "./types";
import { PageError } from "./web";
import { autopilotFailedInApp, PostTextError, writePost } from "./post-text";
import { CAPTION_PROMPT_VERSION } from "./prompts/caption";
import { RESEARCH_PROMPT_VERSION } from "./prompts/research";
import { researchJob } from "./research-run";
import { STRATEGY_PROMPT_VERSION } from "./prompts/strategy";
import { fillRun, planWeekRun, proposeRun } from "./plan-run";
import type { CampaignInput } from "@contentbee/shared/rules/posts";
import { imageFormat } from "@contentbee/shared/rules/images";
import type { Format } from "@contentbee/shared/platforms/types";

import { ImageError, makePostImage } from "./images";
import { makePostVideo, planVideo, saveProgress, setRenderState, VideoError } from "./videos";
import { STORYBOARD_PROMPT_VERSION } from "./prompts/storyboard";

export type AiJobKind = "website.read" | "post.generate" | "research.run" | "plan.week" | "plan.campaign" | "image.generate" | "video.render";
export type JobView = { id: string; task: string; status: AiRunRow["status"]; progress: number; result: unknown; error: string | null };

export const hashInput = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 32);
export const toJobView = (r: AiRunRow): JobView => ({ id: r.id, task: r.task, status: r.status, progress: r.progress, result: r.status === "done" ? (r.output ?? null) : null, error: r.status === "failed" ? (r.error ?? "The AI couldn't finish this.") : null });

/** Starts (or joins) a job. */
export async function startJob(rt: AiRuntime, ref: { workspaceId: string; memberId: string | null }, kind: AiJobKind, input: Record<string, unknown>, target = ""): Promise<JobView> {
  const inputHash = hashInput(input);
  const idemKey = `${kind}:${ref.workspaceId}:${target}:${inputHash}`;
  const now = rt.clock.now();
  const { run, fresh } = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    const active = await aiRepo.activeByIdem(s, idemKey);
    if (active) return { run: active, fresh: false };
    return { run: await aiRepo.createRun(s, { memberId: ref.memberId, task: kind, inputHash, idemKey, input, at: now }), fresh: true };
  }).catch(async (e: unknown) => {
    // Two starts at the same moment: the unique index lets one in; the other joins it.
    const active = await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.activeByIdem(s, idemKey));
    if (active) return { run: active, fresh: false };
    throw e;
  });
  if (fresh) await rt.queue.add({ workspaceId: ref.workspaceId, runId: run.id });
  return toJobView(run);
}

/** A job that is finished at once (AI off: the stand-in's answer, with the same shape and the same job route). */
export async function finishedJob(rt: Pick<AiRuntime, "db" | "clock">, ref: { workspaceId: string; memberId: string | null }, kind: AiJobKind, input: Record<string, unknown>, output: unknown): Promise<JobView> {
  const run = await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.createRun(s, { memberId: ref.memberId, task: kind, inputHash: hashInput(input), input, output, status: "done", provider: "stand-in", at: rt.clock.now() }));
  return toJobView(run);
}

export async function jobView(db: AiRuntime["db"], workspaceId: string, id: string): Promise<JobView | null> {
  const r = await withWorkspace(db, workspaceId, (s) => aiRepo.getRun(s, id));
  return r ? toJobView(r) : null;
}

type Handler = (rt: AiRuntime, run: AiRunRow, progress: (pct: number) => Promise<void>, final: boolean) => Promise<{ output: unknown; model?: string; provider?: string; promptVersion?: string }>;

const HANDLERS: Record<AiJobKind, Handler> = {
  "website.read": async (rt, run, progress) => {
    const { url } = run.input as { url: string };
    const page = await rt.fetchPage(url);
    await progress(40);
    const brain = await withWorkspace(rt.db, run.workspaceId, (s) => loadBrain(s));
    const options = { tones: F.onboarding.tones.map((t) => t.key), who: F.onboarding.who, ages: F.onboarding.ages };
    const r = await readWebsite(rt, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id, jobId: run.id }, { page, brain: brain.text, options });
    return { output: r.suggestion, model: r.model, provider: r.provider, promptVersion: WEBSITE_PROMPT_VERSION };
  },
  // A2: the post's captions per platform and language (the simple version when the AI can't), saved on the post.
  "post.generate": async (rt, run, progress, final) => {
    const { postId, brief, via } = run.input as { postId: string; brief?: string; via?: "ai" | "autopilot" };
    const out = await writePost(rt, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id }, postId, { final, brief: brief ?? "", via: via ?? "ai", progress }).catch(async (e: unknown) => {
      // A4 fix: an Autopilot pre-write that can't run (out of stock, giveaway without details) is never silent.
      if (via === "autopilot" && e instanceof PostTextError) {
        const title = await withWorkspace(rt.db, run.workspaceId, (s) => autopilotFailedInApp(s, postId, e.message, rt.clock.now())).catch(() => null);
        if (title) await rt.notifier?.notify(run.workspaceId, { kind: "autopilot_failed", postId, reason: e.message }).catch(() => {});
      }
      throw e;
    });
    await rt.events?.emit(run.workspaceId, { type: "post.updated", postId }).catch(() => {});
    // (A7) A post with an image format and no image yet gets one next (its own job, so captions never wait for it).
    if (rt.images) await queueFirstImage(rt, { workspaceId: run.workspaceId, memberId: run.memberId }, postId, via ?? "ai").catch(() => {});
    return { output: out, model: out.model, provider: out.provider, promptVersion: CAPTION_PROMPT_VERSION };
  },
  // A7: the post's image in every ratio its platforms take (a simpler image when a service or the budget can't).
  "image.generate": async (rt, run, progress) => {
    const { postId, via, first } = run.input as { postId: string; via?: "ai" | "autopilot" | "telegram" | "web"; first?: boolean };
    if (!rt.images) throw new AiError("invalid", "Image making is off.", { retryable: false });
    if (first) {
      // the first image only: a person's photo or a "New image" since it was queued wins
      const skip = await withWorkspace(rt.db, run.workspaceId, async (s) => {
        const r = await postsRepo.get(s, postId);
        return !r || !!r.image || !!(await postsRepo.media(s, [postId])).get(postId)?.length;
      });
      if (skip) return { output: { postId, skipped: true }, provider: "none", model: "" };
    }
    const image = await makePostImage({ meter: rt.meter, images: rt.images, db: rt.db, clock: rt.clock }, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id, jobId: run.id }, postId, { via: via ?? "web", progress });
    await rt.events?.emit(run.workspaceId, { type: "post.updated", postId }).catch(() => {});
    return { output: { postId, kind: image.kind, fallback: image.fallback, check: image.check.status, renders: image.renders.length, costMicros: image.costMicros }, provider: image.scene.provider, model: image.cutout?.provider ?? "" };
  },
  // A8: the post's video: the storyboard first when asked ("Make video", Telegram's "New video" with none yet), then the
  // render (Remotion, FFmpeg when it fails), the frame check and the platform checks. Progress goes to the job and the project.
  "video.render": async (rt, run, progress, final) => {
    const { postId, plan, template, via, notifyMemberId } = run.input as { postId: string; plan?: boolean; template?: string; via?: "ai" | "telegram" | "web"; notifyMemberId?: string | null };
    if (!rt.videos || !rt.images) throw new AiError("invalid", "Video making is off.", { retryable: false });
    const vrt = { meter: rt.meter, images: rt.images, videos: rt.videos, db: rt.db, clock: rt.clock, llm: rt };
    const ref = { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id, jobId: run.id };
    const step = async (pct: number) => {
      await progress(pct);
      await saveProgress(rt.db, run.workspaceId, postId, pct).catch(() => {});
    };
    try {
      await setRenderState(rt.db, run.workspaceId, postId, { state: "rendering", jobId: run.id, error: null, progress: 5 });
      let model = "";
      if (plan) {
        const board = await planVideo(vrt, ref, postId, template ?? "");
        model = board.info.model ?? "";
        await step(10);
      }
      const out = await makePostVideo(vrt, ref, postId, { via: via ?? "web", progress: step });
      await rt.events?.emit(run.workspaceId, { type: "post.updated", postId }).catch(() => {});
      if (notifyMemberId) await rt.notifier?.notify(run.workspaceId, { kind: "video_ready", postId, memberId: notifyMemberId, ok: true }).catch(() => {});
      return { output: { postId, mediaId: out.mediaId, renderer: out.renderer, fallback: out.fallback, check: out.check.status, seconds: out.seconds, bytes: out.bytes, renderMs: out.renderMs }, provider: out.renderer, model, ...(plan ? { promptVersion: STORYBOARD_PROMPT_VERSION } : {}) };
    } catch (e) {
      const retry = e instanceof AiError && e.retryable && !final;
      if (!retry) {
        await setRenderState(rt.db, run.workspaceId, postId, { state: "failed", jobId: null, error: failureText(e) }).catch(() => {});
        if (notifyMemberId) await rt.notifier?.notify(run.workspaceId, { kind: "video_ready", postId, memberId: notifyMemberId, ok: false, reason: failureText(e) }).catch(() => {});
      }
      throw e;
    }
  },
  // A4: this week's research (the simple version stands in when the AI can't; that is still a finished job).
  "research.run": async (rt, run, progress) => {
    const out = await researchJob(rt, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id }, progress);
    return { output: out, ...(out.model ? { model: out.model } : {}), provider: out.provider, promptVersion: RESEARCH_PROMPT_VERSION };
  },
  // A5: "Generate next week" with the strategy agent (the rule planner stands in when the AI can't; still a finished job).
  "plan.week": async (rt, run, progress) => {
    const { date } = run.input as { date: string };
    const out = await planWeekRun({ db: rt.db, now: () => rt.clock.now(), rt, notifier: rt.notifier }, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id }, date, progress);
    if (out.count) await rt.events?.emit(run.workspaceId, { type: "notification.created" }).catch(() => {});
    return { output: out, ...(out.model ? { model: out.model } : {}), provider: out.provider, promptVersion: STRATEGY_PROMPT_VERSION };
  },
  // A5: a new campaign's proposal (nothing saved) or "Fill empty slots" of a saved one.
  "plan.campaign": async (rt, run, progress) => {
    const input = run.input as { mode: "propose"; campaign: CampaignInput } | { mode: "fill"; campaignId: string };
    const deps = { db: rt.db, now: () => rt.clock.now(), rt, notifier: rt.notifier };
    const ref = { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id };
    const out = input.mode === "propose" ? await proposeRun(deps, ref, input.campaign, progress) : await fillRun(deps, ref, input.campaignId, progress);
    if ("count" in out && out.count) await rt.events?.emit(run.workspaceId, { type: "notification.created" }).catch(() => {});
    return { output: out, ...(out.model ? { model: out.model } : {}), provider: out.provider, promptVersion: STRATEGY_PROMPT_VERSION };
  },
};

/** (A7) The first image of a post that has none: queued after its captions (owner photos and text posts need none). */
export async function queueFirstImage(rt: AiRuntime, ref: { workspaceId: string; memberId: string | null }, postId: string, via: string): Promise<boolean> {
  const need = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    const r = await postsRepo.get(s, postId);
    if (!r || r.image || !imageFormat(r.format as Format)) return false;
    return !((await postsRepo.media(s, [postId])).get(postId)?.length);
  });
  if (need) await startJob(rt, ref, "image.generate", { postId, via, first: true }, postId);
  return need;
}

/** The sentence a person reads when a job fails. */
export function failureText(e: unknown): string {
  if (e instanceof PageError || e instanceof PostTextError || e instanceof ImageError || e instanceof VideoError) return e.message;
  if (e instanceof AiError) {
    if (e.kind === "cap") return e.message || capMessage("month");
    if (e.kind === "refused") return "The AI couldn't use this. Fill in the answers yourself.";
    if (e.kind === "unavailable") return "The AI is busy right now. Try again in a minute.";
  }
  return "The AI couldn't finish this. Try again, or fill in the answers yourself.";
}

export type RunOutcome = "done" | "failed" | "waiting" | "skipped";

/** Runs one job. `final`: no more automatic tries after this one. A passing failure on a non-final try puts the job
 *  back to queued and throws (the queue retries it later). */
export async function runJob(rt: AiRuntime, ref: AiJobRef, opts: { final: boolean } = { final: true }): Promise<RunOutcome> {
  const claimed = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    await s.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"cb-ai-run:" + ref.workspaceId}, 0))`);
    const run = await aiRepo.getRun(s, ref.runId);
    if (!run || run.status !== "queued") return "skipped" as const;
    if ((await aiRepo.countRunning(s)) >= AI_PER_WORKSPACE) return "waiting" as const;
    return (await aiRepo.startRun(s, ref.runId)) ?? ("skipped" as const);
  });
  if (claimed === "skipped" || claimed === "waiting") return claimed;
  const run = claimed;
  const emit = (e: Parameters<NonNullable<AiRuntime["events"]>["emit"]>[1]) => rt.events?.emit(ref.workspaceId, e).catch(() => {});
  await emit({ type: "ai.progress", jobId: run.id, pct: 5 });
  const progress = async (pct: number) => {
    await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.progressRun(s, run.id, pct));
    await emit({ type: "ai.progress", jobId: run.id, pct });
  };
  try {
    const handler = HANDLERS[run.task as AiJobKind];
    if (!handler) throw new AiError("invalid", `Unknown AI job ${run.task}`, { retryable: false });
    const out = await handler(rt, run, progress, opts.final);
    await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.finishRun(s, run.id, { output: out.output, ...(out.model ? { model: out.model } : {}), ...(out.provider ? { provider: out.provider } : {}), ...(out.promptVersion ? { promptVersion: out.promptVersion } : {}), at: rt.clock.now() }));
    await emit({ type: "ai.done", jobId: run.id });
    return "done";
  } catch (e) {
    const retry = e instanceof AiError && e.retryable && !opts.final;
    if (retry) {
      await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.requeueRun(s, run.id));
      throw e;
    }
    await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.failRun(s, run.id, failureText(e), rt.clock.now()));
    await emit({ type: "ai.failed", jobId: run.id });
    return "failed";
  }
}

/** Runs everything a MemoryAiQueue holds (tests and the e2e server). */
export async function runQueued(rt: AiRuntime, refs: AiJobRef[]): Promise<RunOutcome[]> {
  const out: RunOutcome[] = [];
  for (const r of refs) out.push(await runJob(rt, r, { final: true }));
  return out;
}
