/* The usage meter and the hard cost cap (specs/ai/architecture.md §8, providers.md §7). Before a call: reserve the
   worst-case estimate against the workspace's day and month caps and the global month cap (a refusal is `cap`, which
   the API answers as plan_limit). After it: the real cost replaces the estimate. At 80% and 100% of a cap the owner
   gets one in-app notice (and one on Telegram) per period. */
import { uuidv7, type Clock } from "@contentbee/config";
import { aiRepo, billingRepo, membersRepo, notificationsRepo, settingsRepo, withWorkspace, workspacesRepo, type Db } from "@contentbee/db";
import { capMessage, capPeriods, noticeLevel, noticeText, type CapScope, type NoticeLevel } from "@contentbee/shared/rules/ai";
import type { LiveEvent } from "@contentbee/shared/contract";
import { micros } from "./prices";
import { AiError, type AiTask, type Usage } from "./types";

export type Caps = { monthlyUsd: number; dailyUsd: number; globalMonthlyUsd: number };

/** Telegram (the bot) and the live events bus, both optional. */
/** Notices the AI layer sends (the engine's Notifier: in-app + Telegram). A3: a post Autopilot held for a person. */
export type AiNotifier = {
  notify(
    workspaceId: string,
    notice: { kind: "ai_budget"; scope: CapScope; level: NoticeLevel; text: string } | { kind: "approval_waiting"; postId: string } | { kind: "autopilot_failed"; postId: string; reason: string }
      // (A5) The strategy agent planned posts (the B9 "new posts planned" notice).
      | { kind: "posts_planned"; count: number; what: string; by: string; link: string; exceptMemberId?: string | null }
      // (A8) A video someone asked for on Telegram is ready (or couldn't be made): sent to that person's chat.
      | { kind: "video_ready"; postId: string; memberId: string; ok: boolean; reason?: string }
      // (AWP) ContentBee planned next week by itself: the summary to the approvers' chats.
      | { kind: "week_planned"; week: string; postIds: string[] }
      // (R4) A new comment on an own post waits with a suggested reply (or a flag): Approve / Edit / Skip.
      | { kind: "comment_new"; commentId: string }
      // (B11a) plan usage at 80% / 100% after the planner made posts
      | { kind: "billing"; text: string; link?: string; label?: string },
  ): Promise<void>;
};
export type AiEvents = { emit(workspaceId: string, event: LiveEvent): Promise<void> };

export type MeterDeps = { db: Db; clock: Clock; caps: Caps; notifier?: AiNotifier | null; events?: AiEvents | null };

export type CallRef = { workspaceId: string; memberId: string | null; runId?: string | null; jobId?: string | null; requestId?: string | null };

export class Meter {
  constructor(readonly d: MeterDeps) {}

  private capsMicros() {
    return { dayMicros: micros(this.d.caps.dailyUsd), monthMicros: micros(this.d.caps.monthlyUsd), globalMicros: micros(this.d.caps.globalMonthlyUsd) };
  }

  /** Holds `estimateMicros`; returns the reservation id. Throws AiError("cap") with the person's message. */
  async reserve(ref: CallRef, task: AiTask, provider: string, model: string, estimateMicros: number): Promise<string> {
    const id = uuidv7(this.d.clock);
    const now = this.d.clock.now();
    const res = await withWorkspace(this.d.db, ref.workspaceId, async (s) => {
      const w = await workspacesRepo.getCurrent(s);
      const p = capPeriods(now, w?.timezone);
      // (B11a) a free trial has a hidden AI cap for the whole trial (on top of the per-workspace safety caps); (AD2) staff
      // set it on the admin Plans page
      const sub = await billingRepo.subscription(s);
      const trial = sub?.status === "trialing" && sub.trialStartedAt ? { since: sub.trialStartedAt, micros: micros((await settingsRepo.trial(s)).aiCapUsd) } : null;
      return aiRepo.reserve(s, {
        trial,
        id,
        memberId: ref.memberId,
        task,
        provider,
        model,
        estimateMicros: Math.max(1, Math.ceil(estimateMicros)),
        at: now,
        dayStart: p.dayStart,
        monthStart: p.monthStart,
        globalPeriod: p.globalPeriod,
        caps: this.capsMicros(),
        runId: ref.runId ?? null,
        jobId: ref.jobId ?? null,
        requestId: ref.requestId ?? null,
      });
    });
    if (!res.ok) {
      await this.notice(ref.workspaceId, res.reason, 100).catch(() => {});
      throw new AiError("cap", capMessage(res.reason), { retryable: false, detail: res.reason });
    }
    // The 80% notice also goes out when this reservation (the worst case of the call) crosses 80%: with a cap only a
    // few calls wide, the next estimate can be refused before recorded spend ever reaches 80%. Never the 100% notice
    // here (the real cost is usually lower); that one waits for the recorded cost or a refused reservation.
    await this.checkNotices(ref.workspaceId, 80).catch(() => {});
    return id;
  }

  /** The real cost replaces the estimate; notices go out when a cap passes 80% or 100%. */
  async record(ref: CallRef, reservationId: string, model: string, usage: Usage): Promise<void> {
    const now = this.d.clock.now();
    await withWorkspace(this.d.db, ref.workspaceId, (s) => aiRepo.record(s, reservationId, { model, ...usage, at: now }));
    await this.checkNotices(ref.workspaceId).catch(() => {});
  }

  /** The call never reached the provider (or was refused before any cost): the estimate is given back. */
  async release(ref: CallRef, reservationId: string): Promise<void> {
    await withWorkspace(this.d.db, ref.workspaceId, (s) => aiRepo.release(s, reservationId, this.d.clock.now()));
  }

  /** Spend and caps now (Settings → Billing, the `ai.usage` route). */
  async summary(workspaceId: string) {
    const now = this.d.clock.now();
    return withWorkspace(this.d.db, workspaceId, async (s) => {
      const w = await workspacesRepo.getCurrent(s);
      const p = capPeriods(now, w?.timezone);
      const spent = await aiRepo.spend(s, p.dayStart, p.monthStart);
      const tasks = await aiRepo.byTask(s, p.monthStart);
      const c = this.capsMicros();
      return {
        month: { key: p.monthKey, spentMicros: spent.month, capMicros: c.monthMicros },
        day: { key: p.dayKey, spentMicros: spent.day, capMicros: c.dayMicros },
        tasks,
      };
    });
  }

  /** Spend so far (reservations count with their estimate) against each cap; `max` limits the level sent. */
  private async checkNotices(workspaceId: string, max: NoticeLevel = 100) {
    const s = await this.summary(workspaceId);
    for (const scope of ["month", "day"] as const) {
      const level = noticeLevel(s[scope].spentMicros, s[scope].capMicros);
      if (level) await this.notice(workspaceId, scope, Math.min(level, max) as NoticeLevel);
    }
  }

  /** Once per period and level: an in-app notice for the owners, then Telegram (the bot checks their alert settings). */
  private async notice(workspaceId: string, scope: CapScope, level: NoticeLevel) {
    const now = this.d.clock.now();
    const text = noticeText(scope, level);
    const sent = await withWorkspace(this.d.db, workspaceId, async (s) => {
      const w = await workspacesRepo.getCurrent(s);
      const p = capPeriods(now, w?.timezone);
      const period = scope === "day" ? p.dayKey : scope === "month" ? p.monthKey : p.globalPeriod;
      if (!(await aiRepo.once(s, "ai.notice", `${scope}:${period}:${level}`, now))) return false;
      const owners = (await membersRepo.list(s)).filter((m) => m.role === "owner" && m.status === "active");
      for (const o of owners) await notificationsRepo.add(s, { kind: "ai_budget", text, link: "/app/settings?tab=billing", memberId: o.id, at: now });
      return true;
    });
    if (!sent) return;
    await this.d.events?.emit(workspaceId, { type: "notification.created" }).catch(() => {});
    await this.d.notifier?.notify(workspaceId, { kind: "ai_budget", scope, level, text }).catch(() => {});
  }
}
