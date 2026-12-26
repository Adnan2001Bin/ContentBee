/* Things every service needs: dependencies, the audit writer and the invite token helpers. */
import type { AiRuntime } from "@contentbee/ai";
import { createHash, randomBytes } from "node:crypto";
import { auditRepo, type Db, type ScopedTx, type SettingsReader } from "@contentbee/db";
import type { Clock } from "@contentbee/config";
import type { ObjectStore, Scanner } from "@contentbee/media";
import type { Engine } from "@contentbee/engine";
import type { Bot } from "@contentbee/telegram";
import { BRAND } from "@contentbee/shared/brand";
import type { SwitchId } from "@contentbee/shared/rules/system-settings";
import type { EmailSender } from "../email";
import type { WorkspaceCtx } from "../plugins/contract";
import type { BrowserGateway } from "../browser/gateway";
import type { ApiBilling } from "./billing";

/** store: the object store (R2 / RustFS, or memory in tests); scanner: ClamAV when configured; engine: the publishing
 *  engine (B7: accounts, publish now, retry; its queue and events go to the worker and the SSE stream). */
export type ServiceDeps = {
  db: Db;
  clock: Clock;
  email: EmailSender;
  appOrigin: string;
  store: ObjectStore;
  scanner: Scanner;
  engine?: Engine;
  /** Public media links send the file itself instead of redirecting to storage (tunnel testing, B8). */
  publicMediaStream?: boolean;
  /** The Telegram bot (B9), or none when Telegram isn't set up. */
  bot?: Bot | null;
  telegram?: { username: string; webhookSecret: string } | null;
  /** (A1) The AI runtime, or none when AI_PROVIDER is off (the rule-based stand-ins answer). */
  ai?: AiRuntime | null;
  /** The AI caps from config (shown on the usage page even when AI is off). */
  aiCaps?: { monthlyUsd: number; dailyUsd: number; globalMonthlyUsd: number };
  /** (V1) VIDEO_MAKER_ENABLED (default off): the video studio, "New video" and render jobs exist only when on. */
  videoMaker?: boolean;
  /** (I1) IMAGE_ENGINE_ENABLED (default off): off, photos are kept as uploaded, no engine image, no "New image". */
  imageEngine?: boolean;
  /** (X1) The browser route's socket gateway (present when the engine has the browser route). */
  browserGateway?: BrowserGateway | null;
  /** (R3) TREND_CHECK_FAST (dev tests only): a trend-check window every 15 minutes, so "Check now" can run again. */
  trendCheckFast?: boolean;
  /** (B11a) Billing: the payment provider (the fake in development and tests), whether sign-up asks for a card, and
   *  the development test tools. None: workspaces are unbilled (no limits, every feature), as before B11a. */
  billing?: ApiBilling | null;
  /** (AD2) The product-wide settings staff change in the admin area (switches, languages and packs on offer, the trial's
   *  offer, cost alerts): a copy a few seconds old at most. */
  settings: SettingsReader;
  /** (AD2) What the server's own environment allows for each switch (left out: allowed). */
  switchBounds: Partial<Record<SwitchId, boolean>>;
};

export type AuditVia = "web" | "telegram" | "ai" | "autopilot" | "system";

/** Appends one audit row (security.md §3). `what` is the sentence the audit page shows. Without a member (AI, Autopilot)
 *  the row is written as "ContentBee". */
export function audit(s: ScopedTx, ctx: Partial<Pick<WorkspaceCtx, "member">>, action: string, what: string, target?: { type: string; id: string }, via: AuditVia = "web", extra: Record<string, unknown> = {}) {
  return auditRepo.append(s, {
    actorMemberId: ctx.member?.id ?? null,
    actorLabel: ctx.member?.label ?? BRAND.name,
    via,
    action,
    targetType: target?.type ?? null,
    targetId: target?.id ?? null,
    detail: { ...extra, what },
  });
}

/** Invite tokens: 32 random bytes in the link; only the SHA-256 is stored (a database leak can't be used to join). */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const INVITE_DAYS = 7;
