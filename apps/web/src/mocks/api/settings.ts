/* Mock API for F12: settings (workspace, region, notifications, danger zone), the team, the signed-in member,
   billing changes and agency workspaces. */
import { addDays } from "@contentbee/shared/rules/region";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import * as F from "@contentbee/shared/fixtures";
import { toConnected } from "../publishing";
import { addAudit, getDb, me, nextId, nowWall, type NotifyChannel, type NotifyPrefs } from "../state";
import type { ClientWorkspace, Member, PlanId, Role, Workspace } from "@contentbee/shared/types";
import { dropWorkspace, initialsOf, liveClients, seedClient, switchWorkspace } from "../workspaces";
import { ApiError, read, write } from "./core";

export const NOTIFY_EVENTS: { group: string; items: { key: string; label: string; def: [boolean, boolean, boolean] }[] }[] = [
  { group: "Approvals", items: [{ key: "approval_waiting", label: "A post needs my approval", def: [true, false, true] }, { key: "changes_requested", label: "Changes were requested on a post", def: [true, false, true] }, { key: "others_decided", label: "Someone else approved or rejected", def: [false, false, true] }] },
  { group: "Publishing", items: [{ key: "published", label: "A post was published", def: [true, false, true] }, { key: "publish_failed", label: "A post failed", def: [true, true, true] }, { key: "reconnect", label: "An account needs reconnecting", def: [true, true, true] }] },
  { group: "Learning", items: [{ key: "weekly_report", label: "Weekly report", def: [true, true, false] }, { key: "learned", label: "The AI learned something new", def: [false, false, true] }, { key: "daily_summary", label: "Daily summary", def: [true, false, false] }] },
  { group: "Team", items: [{ key: "joined_left", label: "Someone joined or left", def: [false, true, true] }, { key: "role_changed", label: "A role was changed", def: [false, true, true] }] },
];
export const CHANNELS: NotifyChannel[] = ["telegram", "email", "inapp"];

function prefs(): NotifyPrefs {
  const db = getDb();
  if (!db.notifyPrefs) db.notifyPrefs = Object.fromEntries(NOTIFY_EVENTS.flatMap((g) => g.items).map((e) => [e.key, { telegram: e.def[0], email: e.def[1], inapp: e.def[2] }]));
  return db.notifyPrefs;
}
const quiet = () => (getDb().quietHours ??= { on: true, from: "23:00", to: "08:00" });

const findMember = (id: string): Member => {
  const m = getDb().members.find((x) => x.id === id);
  if (!m) throw new ApiError("That person is no longer in this workspace.", "not_found");
  return m;
};
const seats = () => {
  const db = getDb();
  return db.plans.find((p) => p.id === db.workspace.plan)?.seats ?? 1;
};

export type WorkspacePatch = Partial<Pick<Workspace, "name" | "color" | "category" | "city" | "website" | "phone" | "hours" | "region" | "languages">>;

export const sessionApi = {
  /** The signed-in member and their role. */
  me: () => read("shell", () => me(), () => me()),
  /** Demo only (scenario panel): sign in as another member of this workspace. */
  signInAs: (memberId: string) =>
    write(() => {
      const m = findMember(memberId);
      if (m.invited) throw new ApiError(`${m.name} hasn't joined yet.`, "invalid");
      getDb().meId = m.id;
      return m;
    }),
};

export const settingsApi = {
  get: () => read("page", () => ({ notify: prefs(), quietHours: quiet() }), () => ({ notify: prefs(), quietHours: quiet() })),
  /** Saves workspace fields; `what` names the change for the audit log. */
  saveWorkspace: (patch: WorkspacePatch, what: string) =>
    write(() => {
      const ws = getDb().workspace;
      if (patch.name !== undefined) {
        if (!patch.name.trim()) throw new ApiError("The workspace needs a name.", "invalid");
        patch.name = patch.name.trim();
        ws.initials = initialsOf(patch.name);
      }
      if (patch.languages && !patch.languages.captions.length) throw new ApiError("Keep at least one caption language.", "invalid");
      Object.assign(ws, patch);
      addAudit(me().name, "web", `Changed ${what}`);
      return ws;
    }),
  /** Picks a country: currency, time zone and formats follow it. */
  setCountry: (country: string) =>
    write(() => {
      const r = F.regionOptions.find((x) => x.country === country);
      if (!r) throw new ApiError("That country isn't available yet.", "invalid");
      const ws = getDb().workspace;
      ws.region = { ...r, market: ws.region.market };
      addAudit(me().name, "web", `Set the region to ${r.country} · ${r.currency}`);
      return ws;
    }),
  setNotify: (key: string, channel: NotifyChannel, on: boolean) =>
    write(() => {
      const p = prefs();
      if (!p[key]) throw new ApiError("Unknown alert.", "invalid");
      p[key][channel] = on;
      return p;
    }),
  setQuietHours: (q: { on: boolean; from: string; to: string }) =>
    write(() => {
      getDb().quietHours = q;
      addAudit(me().name, "web", q.on ? `Set quiet hours ${q.from}–${q.to}` : "Turned quiet hours off");
      return q;
    }),
  /** Everything in this workspace as one file (mock). */
  exportAll: () =>
    write(() => {
      const db = getDb();
      addAudit(me().name, "web", "Exported all data");
      return { filename: `${db.workspace.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-export.json`, data: { workspace: db.workspace, members: db.members.map((m) => ({ name: m.name, role: m.role })), products: db.products, campaigns: db.campaigns, posts: db.posts, audit: db.audit } };
    }),
  /** Disconnects every account: upcoming posts wait until someone connects again. */
  disconnectAll: () =>
    write(async () => {
      const db = getDb();
      const n = db.accounts.length;
      if (!n) throw new ApiError("No accounts are connected.", "invalid");
      for (const a of db.accounts) await registry.get(a.platform).disconnect(toConnected(a));
      db.accounts = [];
      const now = nowWall();
      let held = 0;
      for (const p of db.posts) if ((p.status === "scheduled" || p.status === "approved") && p.scheduledAt > now) { p.status = "reconnect"; held++; }
      addAudit(me().name, "web", "Disconnected all accounts");
      return { accounts: n, held };
    }),
  /** Deletes the current workspace and opens another one (or none). */
  deleteWorkspace: (confirmName: string) =>
    write(() => {
      const db = getDb();
      const ws = db.workspace;
      if (confirmName.trim() !== ws.name) throw new ApiError(`Type ${ws.name} to confirm.`, "invalid");
      const rest = db.clients.filter((c) => c.id !== ws.id);
      if (!rest.length) throw new ApiError("This is your only workspace. Cancel your plan instead.", "conflict");
      switchWorkspace(rest[0].id);
      db.clients = rest;
      dropWorkspace(ws.id);
      return { deleted: ws.name, now: db.workspace.name };
    }),
};

export const membersExtraApi = {
  invite: (input: { email: string; role: Exclude<Role, "owner">; telegram: boolean }) =>
    write(() => {
      const db = getDb();
      const email = input.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError("Enter a valid email address.", "invalid");
      if (db.members.some((m) => m.email.toLowerCase() === email)) throw new ApiError("That person is already in the team.", "conflict");
      if (db.members.length >= seats()) throw new ApiError(`All ${seats()} seats are used. Remove someone or change plan.`, "conflict");
      const name = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      const m: Member = { id: nextId("m"), name, initials: initialsOf(name), color: "#E36B00", role: input.role, email, telegramLinked: false, lastActiveAt: null, invited: true };
      db.members.push(m);
      addAudit(me().name, "web", `Invited ${email} as ${input.role}${input.telegram ? " (with a Telegram link)" : ""}`);
      return m;
    }),
  resend: (id: string) => write(() => ({ email: findMember(id).email })),
  /** Changes a role; returns the old one so the page can offer Undo. */
  setRole: (id: string, role: Exclude<Role, "owner">) =>
    write(() => {
      const m = findMember(id);
      if (m.role === "owner") throw new ApiError("Transfer ownership to change the owner's role.", "invalid");
      const before = m.role;
      m.role = role;
      addAudit(me().name, "web", `Changed ${m.name}'s role to ${role}`);
      return { member: m, before };
    }),
  remove: (id: string) =>
    write(() => {
      const db = getDb();
      const m = findMember(id);
      if (m.role === "owner") throw new ApiError("The owner can't be removed.", "invalid");
      db.members = db.members.filter((x) => x.id !== id);
      addAudit(me().name, "web", `Removed ${m.name} from the team`);
      return m;
    }),
  /** Simulates the member linking (or unlinking) Telegram from their phone. */
  setTelegram: (id: string, linked: boolean) =>
    write(() => {
      const m = findMember(id);
      m.telegramLinked = linked;
      addAudit(m.name, "telegram", linked ? "Linked Telegram" : "Unlinked Telegram");
      return m;
    }),
  transferOwnership: (id: string) =>
    write(() => {
      const db = getDb();
      const to = findMember(id);
      if (to.invited) throw new ApiError(`${to.name} has to join first.`, "invalid");
      const from = db.members.find((m) => m.role === "owner")!;
      from.role = "approver";
      to.role = "owner";
      addAudit(from.name, "web", `Made ${to.name} the owner`);
      return to;
    }),
};

export const billingExtraApi = {
  changePlan: (plan: PlanId, cycle: "month" | "year") =>
    write(() => {
      const db = getDb();
      const p = db.plans.find((x) => x.id === plan);
      if (!p) throw new ApiError("That plan isn't available.", "invalid");
      const cur = db.plans.find((x) => x.id === db.workspace.plan)!;
      if (p.id === cur.id && (db.billing.cycle ?? "month") === cycle) throw new ApiError("You're already on this plan.", "conflict");
      if (db.members.length > p.seats) throw new ApiError(`${p.name} has ${p.seats} seats and your team has ${db.members.length}. Remove someone first.`, "conflict");
      const today = nowWall().slice(0, 10);
      const charge = cycle === "year" ? p.year : Math.max(0, p.month - cur.month);
      if (charge > 0) db.invoices.unshift({ id: `INV-${today.replace(/-/g, "")}-${db.invoices.length + 1}`, date: today, amount: charge, status: "paid" });
      db.workspace.plan = p.id;
      db.billing.cycle = cycle;
      db.billing.cancelAt = null;
      db.usage = db.usage.map((u) => ({ ...u, of: u.key === "Posts" ? p.posts : u.key === "AI images" ? p.images : u.key.startsWith("Video") ? p.video : u.of }));
      addAudit(me().name, "web", `Changed the plan to ${p.name}, paid ${cycle === "year" ? "yearly" : "monthly"}`);
      return { plan: p.name, charged: charge };
    }),
  cancel: (undo = false) =>
    write(() => {
      const db = getDb();
      db.billing.cancelAt = undo ? null : (db.billing.renewsOn ?? addDays(nowWall().slice(0, 10), 30));
      addAudit(me().name, "web", undo ? "Kept the plan" : "Cancelled the plan at the end of the period");
      return db.billing;
    }),
  addVideoCredits: () =>
    write(() => {
      const db = getDb();
      const u = db.usage.find((x) => x.key.startsWith("Video"));
      if (!u) throw new ApiError("Video credits aren't on this plan.", "invalid");
      u.of += 10;
      const today = nowWall().slice(0, 10);
      db.invoices.unshift({ id: `INV-${today.replace(/-/g, "")}-${db.invoices.length + 1}`, date: today, amount: 8, status: "paid" });
      addAudit(me().name, "web", "Added 10 video credits");
      return u;
    }),
  setEmail: (email: string) =>
    write(() => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new ApiError("Enter a valid email address.", "invalid");
      getDb().billing.email = email.trim();
      return getDb().billing;
    }),
};

/** An account with client workspaces is an agency: its workspaces count against the Agency plan (mock). */
export function workspaceLimit() {
  const db = getDb();
  const plan = db.clients.length > 1 ? "agency" : db.workspace.plan;
  return db.plans.find((p) => p.id === plan)?.workspaces ?? 1;
}

export const clientsExtraApi = {
  list: () => read("shell", () => liveClients(), () => liveClients().filter((c) => c.id === getDb().workspace.id)),
  /** The agency overview (page data: can be forced empty or failing). */
  overview: () => read("page", () => ({ clients: liveClients(), limit: workspaceLimit() }), () => ({ clients: [] as ClientWorkspace[], limit: workspaceLimit() })),
  switchTo: (id: string) =>
    write(() => {
      switchWorkspace(id);
      return getDb().workspace;
    }),
  create: (input: { name: string; color: string; category: string; country: string; approverEmail?: string }) =>
    write(() => {
      const db = getDb();
      const name = input.name.trim();
      if (!name) throw new ApiError("Give the client a name.", "invalid");
      const limit = workspaceLimit();
      if (db.clients.length >= limit) throw new ApiError(`Your plan has ${limit} workspace${limit === 1 ? "" : "s"}. Change plan to add more.`, "conflict");
      if (input.approverEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.approverEmail.trim())) throw new ApiError("Enter a valid email for the approver.", "invalid");
      const r = F.regionOptions.find((x) => x.country === input.country) ?? db.workspace.region;
      const c: ClientWorkspace = { id: nextId("ws"), name, initials: initialsOf(name), color: input.color, waiting: 0, failed: 0, health: "ok", nextPostAt: null, paused: false, usagePercent: 0, country: r.country, currency: r.currency, category: input.category };
      const data = seedClient({ ...c, approverEmail: input.approverEmail?.trim() || undefined }, true);
      db.clients.push(c);
      db.shelf = { ...db.shelf, [c.id]: data };
      addAudit(me().name, "web", `Created the client workspace ${name}`);
      switchWorkspace(c.id);
      return getDb().workspace;
    }),
};

/** Caption languages the workspace may add (from the language registry). */
export const captionChoices = () => languages.captionLanguages();
