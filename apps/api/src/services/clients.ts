/* Agency workspaces (api.md §2.2): the switcher list, the agency overview and a new client workspace.
   Switching is client-side (the web app sends another X-Workspace); the API checks membership on every request. */
import { billingRepo, membersRepo, systemRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { uuidv7 } from "@contentbee/config";
import { BRAND } from "@contentbee/shared/brand";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { initialsOf, workspaceLabel } from "@contentbee/shared/rules/initials";
import { guessCaptionLanguage } from "@contentbee/shared/rules/region-guess";
import { captionCodes, regionOffered } from "@contentbee/shared/rules/system-settings";
import type { ClientWorkspace, Workspace } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import { needGateIn } from "./billing";
import type { Ctx, WorkspaceCtx } from "../plugins/contract";
import { audit, INVITE_DAYS, newInviteToken, type ServiceDeps } from "./common";
import { nameFromEmail, regionOf } from "./views";
import { view as workspaceView } from "./workspace";

/** Every workspace the user belongs to, with what needs attention in each. */
export async function list(deps: ServiceDeps, ctx: Ctx): Promise<ClientWorkspace[]> {
  const mine = await withSystem(deps.db, (s) => systemRepo.membershipsForUser(s, ctx.user.id));
  const now = deps.clock.now();
  const out: ClientWorkspace[] = [];
  for (const m of mine) {
    out.push(
      await withWorkspace(deps.db, m.workspaceId, async (s) => {
        const w = (await workspacesRepo.getCurrent(s))!;
        const region = regionOf(w);
        const counts = await workspacesRepo.postCounts(s, now);
        const limit = (await workspacesRepo.planLimits(s)).posts ?? 0;
        const used = await workspacesRepo.usageNow(s, "posts");
        return {
          id: w.id,
          name: w.name,
          initials: w.initials || initialsOf(workspaceLabel(w.name)),
          color: w.color,
          waiting: counts.waiting,
          failed: counts.failed,
          health: counts.onHold ? "danger" : counts.failed ? "warn" : "ok",
          nextPostAt: counts.next ? instantToWallTime(counts.next, region.timezone) : null,
          paused: w.pausedForever || (!!w.pausedUntil && w.pausedUntil > now),
          usagePercent: limit ? Math.min(100, Math.round((used / limit) * 100)) : 0,
          country: region.country,
          currency: region.currency,
          ...(w.category ? { category: w.category } : {}),
        } satisfies ClientWorkspace;
      }),
    );
  }
  return out;
}

/** How many workspaces the current plan allows. */
async function workspaceLimit(deps: ServiceDeps, workspaceId: string): Promise<number> {
  // (B11a) the plan's workspaces (the trial's during the trial)
  return withWorkspace(deps.db, workspaceId, async (s) => (await billingRepo.state(s)).limits.workspaces ?? 1);
}

export async function overview(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<{ clients: ClientWorkspace[]; limit: number }> {
  await needGateIn(deps, ctx.workspaceId, "clients");
  return { clients: await list(deps, ctx), limit: await workspaceLimit(deps, ctx.workspaceId) };
}

export type ClientInput = { name: string; color: string; category: string; country: string; approverEmail?: string };

/** A client workspace managed by the current one. The caller becomes its owner; an approver can be invited at once. */
export async function create(deps: ServiceDeps, ctx: WorkspaceCtx, input: ClientInput): Promise<Workspace> {
  const offered = await deps.settings.get();
  const region = regionOffered(offered, input.country);
  if (!region) throw new HttpError("invalid", "That country isn't available yet.", { country: "unknown" });

  const mine = await withSystem(deps.db, (s) => systemRepo.membershipsForUser(s, ctx.user.id));
  const current = mine.find((m) => m.workspaceId === ctx.workspaceId);
  // A client of a client still belongs to the agency.
  const manager = current?.managedBy ?? ctx.workspaceId;
  // (B11a) client workspaces are part of the Agency plan
  await needGateIn(deps, manager, "clients");
  // The agency's plan counts the agency workspace and the clients it manages.
  const limit = await workspaceLimit(deps, manager);
  const used = 1 + mine.filter((m) => m.managedBy === manager).length;
  if (used >= limit) throw new HttpError("plan_limit", `Your plan has ${limit} workspace${limit === 1 ? "" : "s"}. Change plan to add more.`);
  const plan = await withWorkspace(deps.db, ctx.workspaceId, async (s) => (await workspacesRepo.getCurrent(s))!.planId);
  const id = uuidv7(deps.clock);
  const lang = guessCaptionLanguage({ locale: region.locale }, region, captionCodes(offered));
  const name = input.name.trim();
  const approver = input.approverEmail?.trim().toLowerCase() || undefined;
  const invite = approver ? newInviteToken() : null;

  const ws = await withWorkspace(deps.db, id, async (s) => {
    await workspacesRepo.createSelf(s, {
      name,
      initials: initialsOf(name),
      color: input.color,
      category: input.category,
      planId: plan,
      status: "active",
      createdBy: ctx.user.id,
      managedByWorkspaceId: manager,
      regionMarket: region.market,
      regionCountry: region.country,
      timezone: region.timezone,
      currency: region.currency,
      locale: region.locale,
      timeFormat: region.timeFormat,
      weekStart: region.weekStart,
      captionLanguages: [lang],
      defaultLanguage: lang,
      markets: [region.market],
    });
    await workspacesRepo.upsertBrandKit(s, { colors: [{ hex: input.color, role: "primary" }] });
    const owner = await membersRepo.create(s, { userId: ctx.user.id, email: ctx.user.email, name: ctx.user.name, role: "owner", status: "active", acceptedAt: deps.clock.now() }, uuidv7(deps.clock));
    const me = { member: { id: owner.id, role: "owner" as const, label: ctx.user.name || ctx.user.email } };
    await audit(s, me, "workspace.created", `Created the workspace ${name}`, { type: "workspace", id });
    if (approver && invite) {
      await membersRepo.create(
        s,
        { email: approver, name: nameFromEmail(approver), role: "approver", status: "invited", invitedBy: owner.id, inviteTokenHash: invite.hash, inviteExpiresAt: new Date(deps.clock.now().getTime() + INVITE_DAYS * 86_400_000) },
        uuidv7(deps.clock),
      );
      await audit(s, me, "member.invited", `Invited ${approver} as approver`);
    }
    return workspaceView(s, deps.clock.now());
  });

  await withWorkspace(deps.db, ctx.workspaceId, (s) => audit(s, ctx, "workspace.client_created", `Created the client workspace ${name}`, { type: "workspace", id }));
  if (approver && invite) {
    const link = `${deps.appOrigin}/signup?invite=${encodeURIComponent(invite.token)}&email=${encodeURIComponent(approver)}`;
    await deps.email.send({
      kind: "invite",
      to: approver,
      subject: `${ctx.member.label} invited you to approve posts for ${name}`,
      text: `${ctx.member.label} invited you to approve ${name}'s posts on ${BRAND.name}.\n\nOpen this link within ${INVITE_DAYS} days to join:\n\n${link}`,
      link,
      button: "Accept the invite",
    });
  }
  return ws;
}
