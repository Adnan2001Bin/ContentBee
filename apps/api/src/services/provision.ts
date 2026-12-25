/* New users and new workspaces (specs/backend/data-model.md §3.2): sign-up makes a workspace in status `setup` with a
   region guessed from the browser, or joins the workspace of the invite it came with. */
import { membersRepo, systemRepo, usersRepo, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { uuidv7 } from "@contentbee/config";
import { guessCaptionLanguage, guessRegion, type RegionHint } from "@contentbee/shared/rules/region-guess";
import { captionCodes, regionsOn } from "@contentbee/shared/rules/system-settings";
import type { Member } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { SignUpHints } from "../auth/better-auth";
import { audit, hashToken, type ServiceDeps } from "./common";
import { toMember, tzOf } from "./views";
import { startIncomplete } from "@contentbee/billing";

type NewUser = { id: string; name: string; email: string };

export async function onUserCreated(deps: ServiceDeps, user: NewUser, hints: SignUpHints): Promise<void> {
  if (hints.invite) {
    try {
      await acceptInvite(deps, user, hints.invite);
      return;
    } catch {
      // A bad or expired invite must not block the sign-up: the person gets their own workspace instead.
    }
  }
  await createSetupWorkspace(deps, user, hints);
}

/** The empty workspace a new owner starts in (onboarding fills it and sets it active). */
export async function createSetupWorkspace(deps: ServiceDeps, user: NewUser, hint: RegionHint = {}): Promise<string> {
  const id = uuidv7(deps.clock);
  const offered = await deps.settings.get();
  const region = guessRegion(hint, regionsOn(offered));
  const lang = guessCaptionLanguage(hint, region, captionCodes(offered));
  await withWorkspace(deps.db, id, async (s) => {
    const plan = await workspacesRepo.firstPlanId(s);
    if (!plan) throw new Error("No plans in the catalogue: seed the plans before anyone signs up.");
    await workspacesRepo.createSelf(s, {
      name: "",
      planId: plan,
      status: "setup",
      createdBy: user.id,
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
    await membersRepo.create(s, { userId: user.id, email: user.email, name: user.name, role: "owner", status: "active", acceptedAt: deps.clock.now() }, uuidv7(deps.clock));
    // (B11a) a new owner adds a card (the free trial) before onboarding: the subscription waits for it
    if (deps.billing?.requireCard) await startIncomplete(s, plan);
  });
  return id;
}

/** (G1) The live invite behind a token (not used, not expired), or null. */
async function liveInvite(deps: ServiceDeps, token: string) {
  const hit = await withSystem(deps.db, (s) => systemRepo.inviteByTokenHash(s, hashToken(token)));
  return hit && !(hit.expiresAt && hit.expiresAt <= deps.clock.now()) ? hit : null;
}

/** (G1) The email a live invite is for (a Google sign-in from its link must be that email). */
export async function inviteEmail(deps: ServiceDeps, token: string): Promise<string | null> {
  return (await liveInvite(deps, token))?.email ?? null;
}

/** (G1) The workspace a live invite joins (opened first after the Google redirect). */
export async function inviteWorkspace(deps: ServiceDeps, token: string): Promise<string | null> {
  return (await liveInvite(deps, token))?.workspaceId ?? null;
}

/** (G1) An existing user came back from Google with an invite: join it like "log in, then accept" (errors ignored by the caller). */
export async function acceptInviteOnSignIn(deps: ServiceDeps, userId: string, token: string): Promise<void> {
  const user = await withSystem(deps.db, (s) => usersRepo.get(s, userId));
  if (!user) return;
  await acceptInvite(deps, { id: user.id, name: user.name, email: user.email }, token);
}

/** Joins the workspace of an invite. The signed-in email must be the invited one; the link proves the email. */
export async function acceptInvite(deps: ServiceDeps, user: NewUser, token: string): Promise<{ workspaceId: string; member: Member }> {
  const hit = await withSystem(deps.db, (s) => systemRepo.inviteByTokenHash(s, hashToken(token)));
  if (!hit || (hit.expiresAt && hit.expiresAt <= deps.clock.now())) throw new HttpError("not_found", "This invite has expired or was already used. Ask for a new one.");
  if (hit.email.toLowerCase() !== user.email.toLowerCase()) throw new HttpError("conflict", `This invite is for ${hit.email}. Log in with that email to join.`);

  return withWorkspace(deps.db, hit.workspaceId, async (s) => {
    if (await membersRepo.activeForUser(s, user.id)) throw new HttpError("conflict", "You're already in this workspace.");
    const joined = await membersRepo.update(s, hit.memberId, { userId: user.id, status: "active", acceptedAt: deps.clock.now(), inviteTokenHash: null, inviteExpiresAt: null });
    if (!joined) throw new HttpError("not_found", "This invite has expired or was already used. Ask for a new one.");
    await usersRepo.markEmailVerified(s, user.id);
    const view = await membersRepo.view(s, joined.id);
    const ws = await workspacesRepo.getCurrent(s);
    const member = toMember(view!, ws ? tzOf(ws) : "UTC");
    await audit(s, { member: { id: joined.id, role: member.role, label: member.name } }, "member.joined", `${member.name} joined the team as ${member.role}`, { type: "member", id: joined.id });
    return { workspaceId: hit.workspaceId, member };
  });
}
