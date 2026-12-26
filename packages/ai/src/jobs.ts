/* AI jobs (specs/ai/architecture.md §5): a route starts one (an `ai_runs` row + a queue hand-off) and answers 202 with
   its id; the worker runs it; the page follows `ai.progress` / `ai.done` / `ai.failed` on the SSE stream (ids only)
   and reads the result through the job route. A repeat while the same job is queued or running returns that job
   (idempotency key `kind:workspace:target:inputHash`). At most AI_PER_WORKSPACE run at once per workspace. */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { aiRepo, automationRepo, postsRepo, systemRepo, withSystem, withWorkspace, type AiRunRow } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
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
import { autoPlanOne } from "./auto-plan";
import { learnRun } from "./learn-run";
import { LEARN_PROMPT_VERSION } from "./prompts/learning";
import { TREND_CHECK_PROMPT_VERSION } from "./prompts/trend-check";
import { trendCheckRun } from "./trend-check-run";
import { COMMENT_REPLY_PROMPT_VERSION, suggestReplies } from "./comments-run";
import type { CampaignInput } from "@contentbee/shared/rules/posts";
import { imageFormat } from "@contentbee/shared/rules/images";
import type { Format } from "@contentbee/shared/platforms/types";

import { ImageError, makePostImage } from "./images";
import { infoOf, makePostVideo, planVideo, saveProgress, saveWaiting, setRenderState, VideoError } from "./videos";
import { STORYBOARD_PROMPT_VERSION } from "./prompts/storyboard";

export type AiJobKind = "website.read" | "post.generate" | "research.run" | "plan.week" | "plan.campaign" | "image.generate" | "video.render" | "learn.rebuild" | "trend.check" | "comment.reply";
export type JobView = { id: string; task: string; status: AiRunRow["status"]; progress: number; result: unknown; error: string | null };

export const hashInput = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 32);
export const toJobView = (r: AiRunRow): JobView => ({ id: r.id, task: r.task, status: r.status, progress: r.progress, result: r.status === "done" ? (r.output ?? null) : null, error: r.status === "failed" ? (r.error ?? "The AI couldn't finish this.") : null });

/** Starts (or joins) a job. */
export async function startJob(rt: AiRuntime, ref: { workspaceId: string; memberId: string | null }, kind: AiJobKind, input: Record<string, unknown>, target = ""): Promise<JobView> {
  const inputHash = hashInput(input);
  const idemKey = `${kind}:${ref.workspaceId}:${target}:${inputHash}`;
  const now = rt.clock.now();
  const { run, fresh } = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    let active = await aiRepo.activeByIdem(s, idemKey);
    // (A8 fix) a run whose worker died (its lease ran out) is never joined: it fails, and this start is a new run
    if (active && !runAlive(active, now)) {
      await aiRepo.failStaleRun(s, active.id, active.task === "video.render" ? VIDEO_STOPPED_TEXT : STOPPED_TEXT, now, now);
      active = null;
    }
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

/** (AWP) A job that runs right here (AI off: the rule planner), holding the same idempotency key as `startJob` while it
 *  runs: a second start for the same work (the button and ContentBee's weekly plan) joins it instead of running again.
 *  Its lease covers the short run; a process that dies leaves it to the sweeper. */
export async function inlineJob(rt: Pick<AiRuntime, "db" | "clock">, ref: { workspaceId: string; memberId: string | null }, kind: AiJobKind, input: Record<string, unknown>, target: string, work: (runId: string) => Promise<unknown>): Promise<JobView> {
  const inputHash = hashInput(input);
  const idemKey = `${kind}:${ref.workspaceId}:${target}:${inputHash}`;
  const now = rt.clock.now();
  const claim = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    const active = await aiRepo.activeByIdem(s, idemKey);
    if (active && runAlive(active, now)) return { run: active, fresh: false };
    if (active) await aiRepo.failStaleRun(s, active.id, STOPPED_TEXT, now, now);
    const run = await aiRepo.createRun(s, { memberId: ref.memberId, task: kind, inputHash, idemKey, input, provider: "stand-in", at: now });
    return { run: (await aiRepo.startRun(s, run.id, { owner: `inline:${run.id}`, until: new Date(now.getTime() + AI_LEASE_MS), now })) ?? run, fresh: true };
  }).catch(async (e: unknown) => {
    const active = await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.activeByIdem(s, idemKey));
    if (active) return { run: active, fresh: false };
    throw e;
  });
  if (!claim.fresh) return toJobView(claim.run);
  try {
    const output = await work(claim.run.id);
    const done = await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.finishRun(s, claim.run.id, { output, provider: "stand-in", at: rt.clock.now() }));
    return toJobView(done ?? claim.run);
  } catch (e) {
    await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.failRun(s, claim.run.id, failureText(e), rt.clock.now())).catch(() => {});
    throw e;
  }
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

type Handler = (rt: AiRuntime, run: AiRunRow, progress: (pct: number) => Promise<void>, final: boolean, mine: () => Promise<boolean>) => Promise<{ output: unknown; model?: string; provider?: string; promptVersion?: string }>;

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
    const { postId, brief, via, ahead } = run.input as { postId: string; brief?: string; via?: "ai" | "autopilot"; ahead?: boolean };
    const out = await writePost(rt, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id }, postId, { final, brief: brief ?? "", via: via ?? "ai", ahead: !!ahead, progress }).catch(async (e: unknown) => {
      // A4 fix: an Autopilot pre-write that can't run (out of stock, giveaway without details) is never silent.
      // (R0) Nor is an Approval-mode pre-write.
      if ((via === "autopilot" || ahead) && e instanceof PostTextError) {
        const title = await withWorkspace(rt.db, run.workspaceId, (s) => autopilotFailedInApp(s, postId, e.message, rt.clock.now(), via === "autopilot" ? "Autopilot" : BRAND.name)).catch(() => null);
        if (title) await rt.notifier?.notify(run.workspaceId, { kind: "autopilot_failed", postId, reason: e.message, ...(via === "autopilot" ? {} : { who: BRAND.name }) }).catch(() => {});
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
    const { postId, via, first, keep } = run.input as { postId: string; via?: "ai" | "autopilot" | "telegram" | "web"; first?: boolean; keep?: boolean };
    if (!rt.images) throw new AiError("invalid", "Image making is off.", { retryable: false });
    if (first) {
      // the first image only: a person's photo or a "New image" since it was queued wins
      const skip = await withWorkspace(rt.db, run.workspaceId, async (s) => {
        const r = await postsRepo.get(s, postId);
        return !r || !!r.image || !!(await postsRepo.media(s, [postId])).get(postId)?.length;
      });
      if (skip) return { output: { postId, skipped: true }, provider: "none", model: "" };
    }
    const image = await makePostImage({ meter: rt.meter, images: rt.images, db: rt.db, clock: rt.clock }, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id, jobId: run.id }, postId, { via: via ?? "web", progress, ...(keep ? { keep: true } : {}) });
    await rt.events?.emit(run.workspaceId, { type: "post.updated", postId }).catch(() => {});
    return { output: { postId, kind: image.kind, look: image.look?.id ?? null, fallback: image.fallback, check: image.check.status, renders: image.renders.length, costMicros: image.costMicros }, provider: image.scene.provider, model: image.cutout?.provider ?? "" };
  },
  // A8: the post's video: the storyboard first when asked ("Make video", Telegram's "New video" with none yet), then the
  // render (Remotion, FFmpeg when it fails), the frame check and the platform checks. Progress goes to the job and the project.
  "video.render": async (rt, run, progress, final, mine) => {
    const { postId, plan, template, via, notifyMemberId, fresh } = run.input as { postId: string; plan?: boolean; template?: string; via?: "ai" | "telegram" | "web"; notifyMemberId?: string | null; fresh?: boolean };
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
      // (A8 re-test) a new video ("Make video", "New video") rotates scenes and music; a re-render keeps them
      const out = await makePostVideo(vrt, ref, postId, { via: via ?? "web", progress: step, fresh: fresh ?? !!plan, onWait: (w) => saveWaiting(rt.db, run.workspaceId, postId, w).catch(() => {}) });
      await rt.events?.emit(run.workspaceId, { type: "post.updated", postId }).catch(() => {});
      if (notifyMemberId) await rt.notifier?.notify(run.workspaceId, { kind: "video_ready", postId, memberId: notifyMemberId, ok: true }).catch(() => {});
      return { output: { postId, mediaId: out.mediaId, renderer: out.renderer, fallback: out.fallback, check: out.check.status, seconds: out.seconds, bytes: out.bytes, renderMs: out.renderMs }, provider: out.renderer, model, ...(plan ? { promptVersion: STORYBOARD_PROMPT_VERSION } : {}) };
    } catch (e) {
      const retry = e instanceof AiError && e.retryable && !final;
      // a try that lost the run (taken over after its lease ran out) leaves the project to the try that has it
      if (!retry && (await mine())) {
        await setRenderState(rt.db, run.workspaceId, postId, { state: "failed", jobId: null, error: failureText(e) }).catch(() => {});
        if (notifyMemberId) await rt.notifier?.notify(run.workspaceId, { kind: "video_ready", postId, memberId: notifyMemberId, ok: false, reason: failureText(e) }).catch(() => {});
      }
      throw e;
    }
  },
  // A4: this week's research (the simple version stands in when the AI can't; that is still a finished job).
  "research.run": async (rt, run, progress) => {
    const out = await researchJob(rt, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id }, progress);
    // (AWP) the weekly research is done: ContentBee plans next week now (when the workspace's setting and the checks
    // allow; the worker's hourly sweep catches up a plan this couldn't start)
    // (the job's output carries what happened, and the worker's log line says it: started, or skipped and why)
    const autoPlan = (run.input as { via?: string }).via === "schedule" ? await autoPlanOne({ db: rt.db, clock: rt.clock, rt, notifier: rt.notifier }, run.workspaceId).catch((e: unknown) => ({ outcome: "failed", why: e instanceof Error ? e.message : String(e) })) : null;
    return { output: autoPlan ? { ...out, autoPlan } : out, ...(out.model ? { model: out.model } : {}), provider: out.provider, promptVersion: RESEARCH_PROMPT_VERSION };
  },
  // A5: "Generate next week" with the strategy agent (the rule planner stands in when the AI can't; still a finished job).
  "plan.week": async (rt, run, progress) => {
    const { date } = run.input as { date: string };
    // (AWP) no member: ContentBee's own weekly plan (after the weekly research)
    const out = await planWeekRun({ db: rt.db, now: () => rt.clock.now(), rt, notifier: rt.notifier }, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id, auto: run.memberId === null }, date, progress);
    if (out.count) await rt.events?.emit(run.workspaceId, { type: "notification.created" }).catch(() => {});
    return { output: out, ...(out.model ? { model: out.model } : {}), provider: out.provider, promptVersion: STRATEGY_PROMPT_VERSION };
  },
  // A9: the learning loop (lessons from edits and rejections, the insights' explanations); code's rules stand in when
  // the AI can't (still a finished job).
  "learn.rebuild": async (rt, run, progress) => {
    const out = await learnRun({ db: rt.db, now: () => rt.clock.now(), rt }, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id }, progress);
    return { output: out, ...(out.model ? { model: out.model } : {}), provider: out.provider, promptVersion: LEARN_PROMPT_VERSION };
  },
  // (R3) The twice-weekly trend check for one window (code's rules + one small AI call; at most one extra post, for
  // approval). The window comes in the input, so a run never drifts into the next one.
  "trend.check": async (rt, run, progress) => {
    const { window, via } = run.input as { window: string; via?: "schedule" | "manual" };
    await progress(10);
    const out = await trendCheckRun({ db: rt.db, clock: rt.clock, rt, notifier: rt.notifier }, { workspaceId: run.workspaceId, memberId: run.memberId, runId: run.id }, window, { via: via ?? "schedule" });
    if (out.outcome === "suggested") await rt.events?.emit(run.workspaceId, { type: "notification.created" }).catch(() => {});
    return { output: out, provider: out.by === "ai" ? rt.provider.name : "stand-in", promptVersion: TREND_CHECK_PROMPT_VERSION };
  },
  // (R4) Suggested replies to new comments on the own posts (each waits for a person; nothing is posted by itself).
  "comment.reply": async (rt, run, progress) => {
    const { ids } = run.input as { ids: string[] };
    await progress(10);
    const out = await suggestReplies({ db: rt.db, clock: rt.clock, rt, notifier: rt.notifier, events: rt.events }, run.workspaceId, ids, run.id);
    return { output: out, provider: out.by === "rules" ? "stand-in" : rt.provider.name, promptVersion: COMMENT_REPLY_PROMPT_VERSION };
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

export type RunOutcome = "done" | "failed" | "waiting" | "skipped" | "busy";

/** (A8 fix) A running job holds a lease the worker renews; one whose lease ran out (its worker died) is taken over by
 *  the queue's retry, and the sweeper fails it honestly when no retry came within SWEEP_AFTER_MS. */
export const AI_LEASE_MS = 90_000;
export const AI_HEARTBEAT_MS = 20_000;
export const SWEEP_AFTER_MS = 120_000;
/** A job started this many times (each takeover counts) fails instead of starting again. */
export const AI_MAX_STARTS = 3;
export const STOPPED_TEXT = "This stopped before it finished (the worker restarted). Try again.";
export const VIDEO_STOPPED_TEXT = "The video stopped before it finished. Try again.";

/** True when a queued/running run is really alive (not a running run whose lease ran out). */
export function runAlive(r: Pick<AiRunRow, "status" | "leaseUntil">, now: Date): boolean {
  if (r.status === "queued") return true;
  if (r.status !== "running") return false;
  return !!r.leaseUntil && r.leaseUntil.getTime() >= now.getTime();
}

/** Runs one job. `final`: no more automatic tries after this one. A passing failure on a non-final try puts the job
 *  back to queued and throws (the queue retries it later). `owner`: this try (the worker gives each try its own id).
 *  "busy": another live try holds it (the queue looks again when its lease ends). */
export async function runJob(rt: AiRuntime, ref: AiJobRef, opts: { final: boolean; owner?: string; onBusy?: (untilMs: number) => void; onEnd?: (r: { task: string; outcome: "done" | "failed"; output?: unknown; error?: string; starts?: number }) => void } = { final: true }): Promise<RunOutcome> {
  const owner = opts.owner ?? randomUUID();
  const leaseUntil = () => new Date(rt.clock.now().getTime() + AI_LEASE_MS);
  const claimed = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    await s.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"cb-ai-run:" + ref.workspaceId}, 0))`);
    const run = await aiRepo.getRun(s, ref.runId);
    if (!run || (run.status !== "queued" && run.status !== "running")) return "skipped" as const;
    const now = rt.clock.now();
    if (run.status === "running") {
      // another try holds it: alive → look again later; dead → take it over (or fail it after too many starts)
      if (runAlive(run, now)) {
        opts.onBusy?.(run.leaseUntil!.getTime());
        return "busy" as const;
      }
      if (run.starts >= AI_MAX_STARTS) {
        await aiRepo.failRun(s, run.id, run.task === "video.render" ? VIDEO_STOPPED_TEXT : STOPPED_TEXT, now);
        return { stopped: run } as const;
      }
    } else if ((await aiRepo.countRunning(s)) >= AI_PER_WORKSPACE) return "waiting" as const;
    return (await aiRepo.startRun(s, ref.runId, { owner, until: leaseUntil(), now })) ?? ("skipped" as const);
  });
  if (claimed === "skipped" || claimed === "waiting" || claimed === "busy") return claimed;
  if ("stopped" in claimed) {
    await afterStopped(rt, claimed.stopped);
    opts.onEnd?.({ task: claimed.stopped.task, outcome: "failed", error: "stopped too many times", starts: claimed.stopped.starts });
    return "failed";
  }
  const run = claimed;
  const emit = (e: Parameters<NonNullable<AiRuntime["events"]>["emit"]>[1]) => rt.events?.emit(ref.workspaceId, e).catch(() => {});
  await emit({ type: "ai.progress", jobId: run.id, pct: run.progress });
  // the lease: renewed while the job runs (the progress calls renew it too)
  const renew = () => withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.renewLease(s, run.id, owner, leaseUntil())).catch(() => true);
  const beat = setInterval(() => void renew(), AI_HEARTBEAT_MS);
  beat.unref?.();
  const progress = async (pct: number) => {
    // (A8 re-test 3) the run's progress never goes back (a takeover starts its steps again): the page hears the highest
    const now = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
      const kept = await aiRepo.progressRun(s, run.id, pct, owner);
      await aiRepo.renewLease(s, run.id, owner, leaseUntil());
      return kept;
    });
    // a try that lost the run says nothing (the try that has it speaks for the run)
    if (now != null) await emit({ type: "ai.progress", jobId: run.id, pct: now });
  };
  try {
    const handler = HANDLERS[run.task as AiJobKind];
    if (!handler) throw new AiError("invalid", `Unknown AI job ${run.task}`, { retryable: false });
    const mine = () => withWorkspace(rt.db, ref.workspaceId, async (s) => (await aiRepo.getRun(s, run.id))?.owner === owner).catch(() => false);
    const out = await handler(rt, run, progress, opts.final, mine);
    await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.finishRun(s, run.id, { output: out.output, ...(out.model ? { model: out.model } : {}), ...(out.provider ? { provider: out.provider } : {}), ...(out.promptVersion ? { promptVersion: out.promptVersion } : {}), at: rt.clock.now(), owner }));
    await emit({ type: "ai.done", jobId: run.id });
    opts.onEnd?.({ task: run.task, outcome: "done", output: out.output, starts: run.starts });
    return "done";
  } catch (e) {
    // (A8 fix) this try lost the run (its lease ran out and a retry took it over): nothing more to do here
    if (!(await withWorkspace(rt.db, ref.workspaceId, async (s) => (await aiRepo.getRun(s, run.id))?.owner === owner).catch(() => true))) return "skipped";
    const retry = e instanceof AiError && e.retryable && !opts.final;
    if (retry) {
      await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.requeueRun(s, run.id, owner));
      throw e;
    }
    await withWorkspace(rt.db, ref.workspaceId, (s) => aiRepo.failRun(s, run.id, failureText(e), rt.clock.now(), owner));
    await emit({ type: "ai.failed", jobId: run.id });
    opts.onEnd?.({ task: run.task, outcome: "failed", error: failureText(e), starts: run.starts });
    return "failed";
  } finally {
    clearInterval(beat);
  }
}

/** What a run that stopped half-way leaves behind is cleaned up: a video project goes from "rendering" to "failed"
 *  (with the sentence a person reads), and the page hears it failed. */
async function afterStopped(rt: Pick<AiRuntime, "db" | "events">, run: Pick<AiRunRow, "id" | "workspaceId" | "task" | "input">): Promise<void> {
  const postId = (run.input as { postId?: string } | null)?.postId;
  if (run.task === "video.render" && postId) {
    await withWorkspace(rt.db, run.workspaceId, async (s) => {
      const v = await automationRepo.video(s, postId);
      const info = infoOf(v);
      if (!v || v.renderState !== "rendering" || (info.jobId && info.jobId !== run.id)) return;
      await automationRepo.upsertVideo(s, postId, { renderState: "failed", info: { ...info, jobId: null, error: VIDEO_STOPPED_TEXT } });
    }).catch(() => {});
    await rt.events?.emit(run.workspaceId, { type: "post.updated", postId }).catch(() => {});
  }
  await rt.events?.emit(run.workspaceId, { type: "ai.failed", jobId: run.id }).catch(() => {});
}

/** (A8 fix) The sweeper (the worker, every minute and when it starts): running jobs whose lease ran out more than
 *  SWEEP_AFTER_MS ago (the worker died and no retry took them over) are failed honestly. */
export async function sweepStaleRuns(rt: Pick<AiRuntime, "db" | "events" | "clock">, systemDb: AiRuntime["db"]): Promise<{ failed: number }> {
  const now = rt.clock.now();
  const before = new Date(now.getTime() - SWEEP_AFTER_MS);
  const stale = await withSystem(systemDb, (s) => systemRepo.staleAiRuns(s, before));
  let failed = 0;
  for (const r of stale) {
    const row = await withWorkspace(rt.db, r.workspaceId, (s) => aiRepo.failStaleRun(s, r.id, r.task === "video.render" ? VIDEO_STOPPED_TEXT : STOPPED_TEXT, before, now)).catch(() => null);
    if (!row) continue;
    failed++;
    await afterStopped(rt, row);
  }
  return { failed };
}

/** Runs everything a MemoryAiQueue holds (tests and the e2e server). */
export async function runQueued(rt: AiRuntime, refs: AiJobRef[]): Promise<RunOutcome[]> {
  const out: RunOutcome[] = [];
  for (const r of refs) out.push(await runJob(rt, r, { final: true }));
  return out;
}
