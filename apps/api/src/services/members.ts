/* The team (api.md §2.2): list, invite, resend, change role, remove, transfer ownership, unlink Telegram.
   Every function runs inside the caller's workspace; the route already checked the role. */
import { billingRepo, membersRepo, telegramRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { uiLanguage } from "@contentbee/ai";
import { BRAND } from "@contentbee/shared/brand";
import { chatTexts } from "@contentbee/shared/rules/telegram-chat";
import { uuidv7 } from "@contentbee/config";
import { can, roleLabel } from "@contentbee/shared/rules/roles";
import type { Member, Role } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { AVATAR_COLORS, nameFromEmail, toMember, tzOf } from "./views";
import { audit, INVITE_DAYS, newInviteToken, type ServiceDeps } from "./common";

type InviteRole = Exclude<Role, "owner">;
const GONE = "That person is no longer in this workspace.";

async function tz(s: ScopedTx) {
  const ws = await workspacesRepo.getCurrent(s);
  return ws ? tzOf(ws) : "UTC";
}

/** All views at once, so each member's fallback colour matches their position in the list. */
async function viewAll(s: ScopedTx): Promise<Member[]> {
  const zone = await tz(s);
  return (await membersRepo.views(s)).map((m, i) => toMember(m, zone, i));
}
async function viewOne(s: ScopedTx, id: string): Promise<Member> {
  const m = (await viewAll(s)).find((x) => x.id === id);
  if (!m) throw new HttpError("not_found", GONE);
  return m;
}

export function list(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Member[]> {
  return withWorkspace(deps.db, ctx.workspaceId, viewAll);
}

export async function invite(deps: ServiceDeps, ctx: WorkspaceCtx, input: { email: string; role: InviteRole; telegram: boolean }): Promise<Member> {
  const { token, hash } = newInviteToken();
  const now = deps.clock.now();
  const result = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const existing = await membersRepo.byEmail(s, input.email);
    if (existing && existing.status !== "removed") throw new HttpError("conflict", "That person is already in the team.");
    // (B11a) the plan's seats (the trial's during the trial)
    const seats = (await billingRepo.state(s)).limits.seats ?? 1;
    if ((await membersRepo.seatsUsed(s)) >= seats) throw new HttpError("plan_limit", `All ${seats} seats are used. Remove someone or change plan.`);
    const ws = await workspacesRepo.getCurrent(s);
    const fields = {
      role: input.role,
      status: "invited" as const,
      inviteTokenHash: hash,
      inviteExpiresAt: new Date(now.getTime() + INVITE_DAYS * 86_400_000),
      invitedBy: ctx.member.id,
      userId: null,
      acceptedAt: null,
    };
    // Someone removed earlier keeps their row (history); inviting them again reuses it.
    const row = existing
      ? await membersRepo.update(s, existing.id, fields)
      : await membersRepo.create(s, { ...fields, email: input.email, name: nameFromEmail(input.email), color: AVATAR_COLORS[(await membersRepo.seatsUsed(s)) % AVATAR_COLORS.length] }, uuidv7(deps.clock));
    await audit(s, ctx, "member.invited", `Invited ${input.email} as ${input.role}${input.telegram ? " (with a Telegram link)" : ""}`, { type: "member", id: row!.id });
    return { member: await viewOne(s, row!.id), workspaceName: ws?.name ?? "" };
  });
  await sendInvite(deps, ctx, input.email, input.role, token, result.workspaceName);
  return result.member;
}

export async function resend(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<{ email: string }> {
  const { token, hash } = newInviteToken();
  const now = deps.clock.now();
  const r = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const m = await membersRepo.get(s, id);
    if (!m || m.status === "removed") throw new HttpError("not_found", GONE);
    if (m.status !== "invited") throw new HttpError("conflict", "That person has already joined.");
    await membersRepo.update(s, id, { inviteTokenHash: hash, inviteExpiresAt: new Date(now.getTime() + INVITE_DAYS * 86_400_000) });
    const ws = await workspacesRepo.getCurrent(s);
    return { email: m.email, role: m.role as InviteRole, workspaceName: ws?.name ?? "" };
  });
  await sendInvite(deps, ctx, r.email, r.role, token, r.workspaceName);
  return { email: r.email };
}

async function sendInvite(deps: ServiceDeps, ctx: WorkspaceCtx, email: string, role: InviteRole, token: string, workspaceName: string) {
  const link = `${deps.appOrigin}/signup?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
  const where = workspaceName || "their workspace";
  await deps.email.send({
    kind: "invite",
    to: email,
    subject: `${ctx.member.label} invited you to ${where} on ${BRAND.name}`,
    text: `${ctx.member.label} invited you to join ${where} on ${BRAND.name} as ${roleLabel(role)}.\n\nOpen this link within ${INVITE_DAYS} days to join:\n\n${link}\n\nAlready have a ${BRAND.name} account? Log in from the same link.`,
    link,
    button: "Accept the invite",
  });
}

export async function setRole(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, role: InviteRole): Promise<{ member: Member; before: InviteRole }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const m = await membersRepo.get(s, id);
    if (!m || m.status === "removed") throw new HttpError("not_found", GONE);
    if (m.role === "owner") throw new HttpError("invalid", "Transfer ownership to change the owner's role.");
    const before = m.role as InviteRole;
    await membersRepo.update(s, id, { role });
    const member = await viewOne(s, id);
    await audit(s, ctx, "member.role_changed", `Changed ${member.name}'s role to ${role}`, { type: "member", id });
    return { member, before };
  });
}

export async function remove(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<Member> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const m = await membersRepo.get(s, id);
    if (!m || m.status === "removed") throw new HttpError("not_found", GONE);
    if (m.role === "owner") throw new HttpError("invalid", "The owner can't be removed.");
    const member = await viewOne(s, id);
    // The row stays for history; access ends at once (every request reads the membership) and Telegram stops.
    await membersRepo.update(s, id, { status: "removed", inviteTokenHash: null, inviteExpiresAt: null });
    await membersRepo.unlinkTelegram(s, id, deps.clock.now());
    await audit(s, ctx, "member.removed", `Removed ${member.name} from the team`, { type: "member", id });
    return member;
  });
}

export async function transferOwnership(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<Member> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const to = await membersRepo.get(s, id);
    if (!to || to.status === "removed") throw new HttpError("not_found", GONE);
    const target = await viewOne(s, id);
    if (to.status !== "active") throw new HttpError("invalid", `${target.name} has to join first.`);
    if (to.role === "owner") throw new HttpError("invalid", `${target.name} is already the owner.`);
    // One transaction: the old owner steps down first (only one active owner may exist), then the new one steps up.
    await membersRepo.update(s, ctx.member.id, { role: "approver" });
    await membersRepo.update(s, id, { role: "owner" });
    await audit(s, ctx, "member.ownership_transferred", `Made ${target.name} the owner`, { type: "member", id });
    return viewOne(s, id);
  });
}

/** Unlinks a member's Telegram. The owner can unlink anyone; anyone can unlink themself. (A6 real-bot test) The chat
 *  hears that it is no longer linked, after the commit and best effort: a failed send never fails the unlink. */
export async function unlinkTelegram(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<Member> {
  if (id !== ctx.member.id && !can(ctx.member.role, "manage")) throw new HttpError("permission_denied", "Only the owner can unlink someone else's Telegram.");
  const { view: done, told } = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const m = await membersRepo.get(s, id);
    if (!m || m.status === "removed") throw new HttpError("not_found", GONE);
    const link = await telegramRepo.linkOf(s, id);
    let told: { chatId: number; workspace: string } | null = null;
    if (await membersRepo.unlinkTelegram(s, id, deps.clock.now())) {
      const member = await viewOne(s, id);
      await audit(s, ctx, "member.telegram_unlinked", `Unlinked Telegram for ${member.name}`, { type: "member", id });
      if (link) told = { chatId: link.tgChatId, workspace: (await workspacesRepo.getCurrent(s))?.name ?? "" };
    }
    return { view: await viewOne(s, id), told };
  });
  if (told && deps.bot) void deps.bot.d.client.send({ chatId: told.chatId, text: chatTexts(uiLanguage()).unlinked(told.workspace) }).catch(() => {});
  return done;
}

