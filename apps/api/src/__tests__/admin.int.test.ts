/* (AD1) The admin dashboard on the real API: the staff gate (404 for non-staff, 403 without two-step login or without
   the route's permission), two-step setup and the sign-in code step, the admin audit with reasons, suspending people
   (sessions end, no login) and workspaces (nothing publishes, no changes), view as customer (read-only on the server),
   the role rules (last Super admin, no granting beyond your own) and the privacy export and delete. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminRepo, grantStaff, totpFromUri, withSystem, withWorkspace, workspacesRepo } from "@contentbee/db";
import { makeAccount, makePost } from "@contentbee/db/testing";
import { tick, SUSPENDED_NOTE } from "@contentbee/engine";
import { adminRoutes, AdminMeSchema, AdminAuditPageSchema, AdminStaffListSchema, TwoFactorSetupSchema } from "@contentbee/shared/contract";
import { ADMIN_TEXT, LAST_SUPER_ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { Agent, makeHarness, PASSWORD, signUp, teamWorkspace, uniqueEmail, type Harness, type Role } from "../testing/harness";

const run = process.env.TEST_INFRA === "1";
const UUID = "0190f3a1-0000-7000-8000-000000000001";

describe.skipIf(!run)("admin dashboard (AD1)", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await makeHarness();
  });
  afterAll(async () => h?.close());

  /** A new person made staff with a role (by the command line's own function), signed in. */
  async function staffMember(role: string) {
    const p = await signUp(h.app, { name: `Staff ${role}` });
    await grantStaff(h.db.db, { email: p.email, role }, h.clock.now());
    return p;
  }
  /** Sets up two-step login through the admin routes; returns the authenticator link. */
  async function twoStep(a: Agent) {
    const setup = await a.post("/v1/admin/2fa/setup", { password: PASSWORD });
    expect(setup.statusCode, setup.body).toBe(200);
    const s = TwoFactorSetupSchema.parse(setup.json());
    const ok = await a.post("/v1/admin/2fa/confirm", { code: totpFromUri(s.totpUri) });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(AdminMeSchema.parse(ok.json()).twoFactor).toMatchObject({ enabled: true, verified: true });
    return s;
  }
  async function readyStaff(role: string) {
    const p = await staffMember(role);
    const s = await twoStep(p.agent);
    return { ...p, totpUri: s.totpUri, backupCodes: s.backupCodes };
  }
  const path = (p: string) => p.replace(/:id/g, UUID);
  const auditFor = async (a: Agent, target: string) => AdminAuditPageSchema.parse((await a.get(`/v1/admin/audit?target=${encodeURIComponent(target)}`)).json()).items;

  it("non-staff and signed-out visitors get the same 404 as an unknown endpoint, on every admin route", async () => {
    const customer = await signUp(h.app);
    const unknown = await customer.agent.get("/v1/admin/no-such-page");
    expect(unknown.statusCode).toBe(404);
    for (const r of adminRoutes) {
      for (const a of [customer.agent, new Agent(h.app)]) {
        const res = await a.call(r.method, path(r.path), r.method === "GET" ? undefined : {});
        expect(res.statusCode, `${r.id}`).toBe(404);
        expect(res.json().error.message, r.id).toBe(unknown.json().error.message);
      }
    }
    // a disabled staff member is not staff
    const off = await staffMember("support");
    await withSystem(h.db.db, (s) => adminRepo.setStaffDisabled(s, off.userId, h.clock.now(), h.clock.now()));
    expect((await off.agent.get("/v1/admin/me")).statusCode).toBe(404);
  });

  it("staff without two-step login: only their own status and the setup; everything else 403 (set it up)", async () => {
    const p = await staffMember("support");
    const me = AdminMeSchema.parse((await p.agent.get("/v1/admin/me")).json());
    expect(me).toMatchObject({ role: { id: "support", name: "Support" }, twoFactor: { enabled: false, verified: false, needsPassword: true }, viewAs: null });
    expect(me.permissions).toEqual(["overview.view", "users.view", "workspaces.view", "workspaces.view_as", "audit.view"]);
    const res = await p.agent.get("/v1/admin/overview");
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatchObject({ code: "permission_denied", message: ADMIN_TEXT.twoFactorSetup, fields: { twoFactor: "setup" } });
    // the setup asks for the password (this person has one), then a wrong code is refused
    expect((await p.agent.post("/v1/admin/2fa/setup", {})).json().error.fields).toEqual({ password: "required" });
    expect((await p.agent.post("/v1/admin/2fa/setup", { password: "wrong password!!" })).statusCode).toBe(422);
    const setup = TwoFactorSetupSchema.parse((await p.agent.post("/v1/admin/2fa/setup", { password: PASSWORD })).json());
    expect(setup.totpUri).toMatch(/^otpauth:\/\/totp\/ContentBee:/);
    expect(setup.secret).toMatch(/^[A-Z2-7]+$/);
    expect(setup.backupCodes).toHaveLength(10);
    expect((await p.agent.post("/v1/admin/2fa/confirm", { code: "000000" })).statusCode).toBe(422);
    expect((await p.agent.get("/v1/admin/overview")).statusCode).toBe(403);
    const ok = await p.agent.post("/v1/admin/2fa/confirm", { code: totpFromUri(setup.totpUri) });
    expect(ok.statusCode, ok.body).toBe(200);
    // the confirmed session is a new one (Better Auth replaces it) and it is the verified one
    expect((await p.agent.get("/v1/admin/overview")).statusCode).toBe(200);
    expect((await p.agent.post("/v1/admin/2fa/setup", { password: PASSWORD })).statusCode).toBe(409);
  });

  it("sign-in with two-step login on: the code step, then the session is verified; a backup code works once", async () => {
    const p = await readyStaff("support");
    const fresh = new Agent(h.app);
    const first = await fresh.post("/v1/auth/sign-in/email", { email: p.email, password: PASSWORD });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
    expect((await fresh.get("/v1/session")).statusCode).toBe(401);
    expect((await fresh.post("/v1/auth/two-factor/verify-totp", { code: "000000" })).statusCode).toBe(422);
    const ok = await fresh.post("/v1/auth/two-factor/verify-totp", { code: totpFromUri(p.totpUri), trustDevice: true });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toEqual({ user: { id: p.userId, name: "Staff support", email: p.email } });
    expect(ok.body).not.toMatch(/token/);
    expect(Object.keys(fresh.cookies).join()).not.toMatch(/trust/);
    expect((await fresh.get("/v1/session")).statusCode).toBe(200);
    expect((await fresh.get("/v1/admin/overview")).statusCode).toBe(200);

    // a backup code at sign-in, once
    const again = new Agent(h.app);
    await again.post("/v1/auth/sign-in/email", { email: p.email, password: PASSWORD });
    expect((await again.post("/v1/auth/two-factor/verify-backup-code", { code: p.backupCodes[0] })).statusCode).toBe(200);
    expect((await again.get("/v1/admin/me")).statusCode).toBe(200);
    const third = new Agent(h.app);
    await third.post("/v1/auth/sign-in/email", { email: p.email, password: PASSWORD });
    expect((await third.post("/v1/auth/two-factor/verify-backup-code", { code: p.backupCodes[0] })).statusCode).toBe(422);

    // the rest of the two-factor plugin isn't served to the browser
    for (const x of ["enable", "disable", "get-totp-uri", "generate-backup-codes", "send-otp"]) expect((await fresh.post(`/v1/auth/two-factor/${x}`, { password: PASSWORD })).statusCode, x).toBe(404);
    // a customer (two-step off) signs in as before
    const c = await signUp(h.app);
    const plain = await new Agent(h.app).post("/v1/auth/sign-in/email", { email: c.email, password: PASSWORD });
    expect(plain.json().user.email).toBe(c.email);
  });

  it("the code check lasts 12 hours: then the admin area asks for a code again (step-up)", async () => {
    const p = await readyStaff("support");
    expect((await p.agent.get("/v1/admin/users")).statusCode).toBe(200);
    const before = h.clock.now();
    h.clock.tick("13h");
    try {
      const res = await p.agent.get("/v1/admin/users");
      expect(res.statusCode).toBe(403);
      expect(res.json().error.fields).toEqual({ twoFactor: "verify" });
      expect((await p.agent.post("/v1/admin/2fa/verify", { code: "000000" })).statusCode).toBe(422);
      expect((await p.agent.post("/v1/admin/2fa/verify", { code: totpFromUri(p.totpUri) })).statusCode).toBe(200);
      expect((await p.agent.get("/v1/admin/users")).statusCode).toBe(200);
    } finally {
      h.clock.set(before);
    }
  });

  it("a permission the role lacks: 403 naming it; a permission it has: 200", async () => {
    const p = await readyStaff("support");
    const res = await p.agent.get("/v1/admin/staff");
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatchObject({ code: "permission_denied", fields: { permission: "staff.view" } });
    expect(res.json().error.message).toMatch(/See staff and roles/);
    expect((await p.agent.get("/v1/admin/users")).statusCode).toBe(200);
    expect((await p.agent.post(`/v1/admin/users/${UUID}/suspend`, { reason: "testing" })).statusCode).toBe(403);
  });

  it("every admin write needs a reason and leaves an audit row with it (who, what, target, why)", async () => {
    const boss = await readyStaff("super_admin");
    const c = await signUp(h.app);
    const none = await boss.agent.post(`/v1/admin/users/${c.userId}/suspend`, {});
    expect(none.statusCode).toBe(422);
    expect((await boss.agent.post(`/v1/admin/users/${c.userId}/suspend`, { reason: "x" })).statusCode).toBe(422);
    expect((await boss.agent.post(`/v1/admin/users/${c.userId}/suspend`, { reason: "Chargeback fraud report #12" })).statusCode).toBe(200);
    const rows = await auditFor(boss.agent, c.userId);
    expect(rows[0]).toMatchObject({ action: "user.suspended", permission: "users.suspend", targetType: "user", targetId: c.userId, targetLabel: c.email, reason: "Chargeback fraud report #12" });
    expect(rows[0].staff).toEqual({ id: boss.userId, label: `Staff super_admin (${boss.email})` });
    expect(rows[0].detail).toMatchObject({ sessionsEnded: 1 });
  });

  it("suspending a person ends their sessions and blocks every login; restoring lets them back in", async () => {
    const boss = await readyStaff("super_admin");
    const c = await signUp(h.app);
    expect((await c.agent.get("/v1/session")).statusCode).toBe(200);
    expect((await boss.agent.post(`/v1/admin/users/${c.userId}/suspend`, { reason: "Abuse report" })).json().suspendedAt).toBeTruthy();
    expect((await c.agent.get("/v1/session")).statusCode).toBe(401);
    const login = await new Agent(h.app).post("/v1/auth/sign-in/email", { email: c.email, password: PASSWORD });
    expect(login.statusCode).toBe(403);
    expect(login.json().error.message).toBe(ADMIN_TEXT.suspendedUser);
    // staff can't be suspended while their access is on, nor can staff suspend themselves
    expect((await boss.agent.post(`/v1/admin/users/${boss.userId}/suspend`, { reason: "Testing myself" })).statusCode).toBe(422);
    const restored = await boss.agent.post(`/v1/admin/users/${c.userId}/restore`, { reason: "Resolved with the customer" });
    expect(restored.json().suspendedAt).toBeNull();
    expect((await new Agent(h.app).post("/v1/auth/sign-in/email", { email: c.email, password: PASSWORD })).statusCode).toBe(200);
  });

  async function team() {
    const people = { owner: await signUp(h.app), editor: await signUp(h.app), approver: await signUp(h.app), viewer: await signUp(h.app) } as Record<Role, Awaited<ReturnType<typeof signUp>>>;
    const t = await teamWorkspace(h.db.db, people, { planId: "growth", timezone: "UTC" });
    const as = (role: Role) => {
      const a = new Agent(h.app);
      a.cookies = new Map(people[role].agent.cookies);
      a.workspace = t.ws.id;
      return a;
    };
    return { ...t, as };
  }

  it("suspending a workspace: nothing publishes (queued jobs fail plainly), no changes, members see it; restore", async () => {
    const boss = await readyStaff("super_admin");
    const t = await team();
    await makeAccount(h.db.db, t.ws.id, "facebook");
    const due = await makePost(h.db.db, t.ws.id, "approved", { scheduledAt: new Date(h.clock.now().getTime() - 60_000), platforms: ["facebook"] });
    await tick(h.engine.e);
    const queued = h.engine.queue.published.filter((p) => p.ref.workspaceId === t.ws.id).length;
    expect(queued).toBeGreaterThan(0);

    const s = await boss.agent.post(`/v1/admin/workspaces/${t.ws.id}/suspend`, { reason: "Spam reports from the platform" });
    expect(s.statusCode, s.body).toBe(200);
    expect(s.json().suspendedAt).toBeTruthy();
    const results = await h.engine.runAll(20, t.ws.id);
    expect(results.every((r) => r === "skipped")).toBe(true);
    const jobs = (await t.as("viewer").get("/v1/publishing/jobs")).json() as { postId: string; state: string; note?: string }[];
    expect(jobs.find((j) => j.postId === due.id)).toMatchObject({ state: "failed" });
    expect(JSON.stringify(jobs)).toContain(SUSPENDED_NOTE);
    // the schedules skip it: a new due post gets no job
    await makePost(h.db.db, t.ws.id, "approved", { scheduledAt: new Date(h.clock.now().getTime() - 30_000), platforms: ["facebook"] });
    h.engine.queue.published.length = 0;
    await tick(h.engine.e);
    expect(h.engine.queue.published.filter((p) => p.ref.workspaceId === t.ws.id)).toHaveLength(0);
    // changes are refused with a plain message; reads work; the session says so
    const change = await t.as("owner").patch("/v1/workspace", { city: "Elsewhere" });
    expect(change.statusCode).toBe(403);
    expect(change.json().error).toMatchObject({ message: ADMIN_TEXT.suspendedWorkspace, fields: { suspended: "true" } });
    expect((await t.as("owner").get("/v1/posts")).statusCode).toBe(200);
    expect((await t.as("owner").get("/v1/session")).json().workspace.suspended).toBe(true);
    expect((await t.as("owner").get("/v1/workspace")).json().suspended).toBe(true);
    // billing stays open (a customer can still cancel)
    expect((await t.as("owner").get("/v1/billing")).statusCode).toBe(200);
    // restore: changes work again
    await boss.agent.post(`/v1/admin/workspaces/${t.ws.id}/restore`, { reason: "Cleared after review" });
    expect((await t.as("owner").patch("/v1/workspace", { city: "Elsewhere" })).statusCode).toBe(200);
    expect((await t.as("owner").get("/v1/workspace")).json().suspended).toBeUndefined();
    const audit = await auditFor(boss.agent, t.ws.id);
    expect(audit.map((a) => a.action)).toEqual(["workspace.restored", "workspace.suspended"]);
  });

  it("view as customer: audited, the main screens' reads only, every change refused on the server", async () => {
    const boss = await readyStaff("super_admin");
    const t = await team();
    const post = await makePost(h.db.db, t.ws.id, "review", { platforms: ["facebook"] });
    const va = (extra: Record<string, string> = {}) => ({ workspace: t.ws.id, headers: { "x-view-as": "1", ...extra } });
    // not started: refused
    expect((await boss.agent.get("/v1/posts", va())).json().error.fields).toEqual({ viewAs: "ended" });
    expect((await boss.agent.post(`/v1/admin/workspaces/${t.ws.id}/view-as`, {})).statusCode).toBe(422);
    const start = await boss.agent.post(`/v1/admin/workspaces/${t.ws.id}/view-as`, { reason: "Ticket 881: calendar looks empty" });
    expect(start.statusCode, start.body).toBe(200);
    expect(start.json()).toMatchObject({ workspaceId: t.ws.id });
    expect((await auditFor(boss.agent, t.ws.id))[0]).toMatchObject({ action: "workspace.viewed_as", reason: "Ticket 881: calendar looks empty" });
    expect(AdminMeSchema.parse((await boss.agent.get("/v1/admin/me")).json()).viewAs).toMatchObject({ workspaceId: t.ws.id });

    // the session as the customer sees it, as a Viewer, nothing written
    const sess = (await boss.agent.get("/v1/session", va())).json();
    expect(sess.workspace.id).toBe(t.ws.id);
    expect(sess.member.role).toBe("viewer");
    expect(sess.workspaces).toHaveLength(1);
    expect(sess.viewAs.until).toBeTruthy();
    expect((await boss.agent.get("/v1/posts", va())).statusCode).toBe(200);
    expect((await boss.agent.get("/v1/workspace", va())).statusCode).toBe(200);
    // changes: refused, whatever the route, the role or the header
    const approve = await boss.agent.post(`/v1/posts/${post.id}/approve`, {}, va());
    expect(approve.statusCode).toBe(403);
    expect(approve.json().error).toMatchObject({ message: ADMIN_TEXT.viewAsReadOnly, fields: { viewAs: "read_only" } });
    expect((await boss.agent.patch("/v1/workspace", { city: "X" }, va())).statusCode).toBe(403);
    expect((await boss.agent.post(`/v1/posts/${post.id}/approve`, {}, { workspace: t.ws.id })).statusCode).toBe(403);
    expect((await withWorkspace(h.db.db, t.ws.id, (s) => workspacesRepo.getCurrent(s)))?.city).not.toBe("X");
    // reads outside the main screens: refused
    expect((await boss.agent.get("/v1/settings", va())).json().error.fields).toEqual({ viewAs: "not_shown" });
    expect((await boss.agent.get("/v1/telegram/messages", va())).statusCode).toBe(403);
    // ended: refused again
    await boss.agent.post("/v1/admin/view-as/end", {});
    expect((await boss.agent.get("/v1/posts", va())).json().error.fields).toEqual({ viewAs: "ended" });
    // a role without "View as customer" can't start it
    const billing = await readyStaff("billing");
    expect((await billing.agent.post(`/v1/admin/workspaces/${t.ws.id}/view-as`, { reason: "Just looking around" })).statusCode).toBe(403);
  });

  it("a workspace that never finished setup has no name: staff can suspend, restore and view it, under its owner's name", async () => {
    const boss = await readyStaff("super_admin");
    const c = await signUp(h.app, { name: "Sam Reed" });
    const ws = (await c.agent.get("/v1/workspace")).json();
    // the owner's own screens get letters for its badge (the label is "Your workspace")
    expect(ws).toMatchObject({ name: "", initials: "YW" });
    expect((await c.agent.get("/v1/clients")).json()[0]).toMatchObject({ name: "", initials: "YW" });
    for (const [path, reason] of [["suspend", "Chargeback investigation"], ["restore", "Resolved with the customer"]]) {
      const res = await boss.agent.post(`/v1/admin/workspaces/${ws.id}/${path}`, { reason });
      expect(res.statusCode, res.body).toBe(200);
    }
    const start = await boss.agent.post(`/v1/admin/workspaces/${ws.id}/view-as`, { reason: "Ticket 81: stuck in setup" });
    expect(start.statusCode, start.body).toBe(200);
    expect(start.json()).toMatchObject({ workspaceId: ws.id, name: "Sam's workspace" });
    expect(AdminMeSchema.parse((await boss.agent.get("/v1/admin/me")).json()).viewAs).toMatchObject({ workspaceId: ws.id, name: "Sam's workspace" });
    expect((await auditFor(boss.agent, ws.id)).map((a) => [a.action, a.targetLabel])).toEqual([
      ["workspace.viewed_as", "Sam's workspace"], ["workspace.restored", "Sam's workspace"], ["workspace.suspended", "Sam's workspace"],
    ]);
    // one that doesn't exist is still "not found"
    expect((await boss.agent.post(`/v1/admin/workspaces/${UUID}/suspend`, { reason: "Chargeback investigation" })).statusCode).toBe(404);
  });

  it("roles: the last Super admin stays; nobody grants what they don't have; built-in and used roles stay", async () => {
    // a database of its own would be cleaner; here the other tests' Super admins exist too, so make the rule bite with
    // the staff list as it is: disable every other Super admin first
    const boss = await readyStaff("super_admin");
    const all = AdminStaffListSchema.parse((await boss.agent.get("/v1/admin/staff")).json());
    for (const s of all.staff.filter((x) => x.roleId === "super_admin" && x.userId !== boss.userId && !x.disabled)) {
      expect((await boss.agent.post(`/v1/admin/staff/${s.userId}/disable`, { reason: "Tidy test" })).statusCode).toBe(200);
    }
    const me1 = await boss.agent.post(`/v1/admin/staff/${boss.userId}/disable`, { reason: "Leaving" });
    expect(me1.statusCode).toBe(409);
    expect(me1.json().error.message).toBe(LAST_SUPER_ADMIN_TEXT);
    expect((await boss.agent.patch(`/v1/admin/staff/${boss.userId}`, { roleId: "support", reason: "Downgrade" })).statusCode).toBe(409);

    // a custom role: staff managers who can see staff and users, nothing else
    const made = await boss.agent.post("/v1/admin/roles", { name: "Team lead", description: "Adds helpers", permissions: ["staff.view", "staff.manage", "users.view"], reason: "New team structure" });
    expect(made.statusCode, made.body).toBe(200);
    const lead = AdminStaffListSchema.parse(made.json()).roles.find((r) => r.name === "Team lead")!;
    expect(lead.permissions).toEqual(["users.view", "staff.view", "staff.manage"]);
    const leader = await staffMember("support");
    expect((await boss.agent.patch(`/v1/admin/staff/${leader.userId}`, { roleId: lead.id, reason: "Promoted" })).statusCode).toBe(200);
    await twoStep(leader.agent);
    const target = await signUp(h.app);
    // can't give Super admin, nor Support (it has View as customer, which the lead lacks)
    const up = await leader.agent.post("/v1/admin/staff", { email: target.email, roleId: "super_admin", reason: "Help needed" });
    expect(up.statusCode).toBe(403);
    expect(up.json().error.message).toMatch(/can't give permissions you don't have/);
    expect((await leader.agent.post("/v1/admin/staff", { email: target.email, roleId: "support", reason: "Help needed" })).statusCode).toBe(403);
    // can give their own role, can't manage roles, can't touch the Super admin
    expect((await leader.agent.post("/v1/admin/staff", { email: target.email, roleId: lead.id, reason: "Help needed" })).statusCode).toBe(200);
    expect((await leader.agent.post("/v1/admin/roles", { name: "Mine", permissions: ["users.view"], reason: "Trying" })).statusCode).toBe(403);
    expect((await leader.agent.post(`/v1/admin/staff/${boss.userId}/disable`, { reason: "Coup" })).statusCode).toBe(403);
    // the role editor refuses what the editor lacks; Super admin is fixed; built-in and used roles stay
    expect((await boss.agent.patch("/v1/admin/roles/super_admin", { permissions: ["users.view"], reason: "Less" })).statusCode).toBe(422);
    expect((await boss.agent.post("/v1/admin/roles/support/delete", { reason: "Cleanup" })).statusCode).toBe(409);
    expect((await boss.agent.post(`/v1/admin/roles/${lead.id}/delete`, { reason: "Cleanup" })).statusCode).toBe(409);
    // a permission that comes with AD2 can't be granted yet (not a valid choice)
    const coming = await boss.agent.post("/v1/admin/roles", { name: "Coming", permissions: ["billing.view"], reason: "Early" });
    expect(coming.statusCode).toBe(422);
    // every change above is in the audit with its reason
    const log = AdminAuditPageSchema.parse((await boss.agent.get("/v1/admin/audit?action=role.created")).json());
    expect(log.items[0]).toMatchObject({ targetLabel: "Team lead", reason: "New team structure" });
  });

  it("privacy: the export is the person's own data (no secrets) and audited; delete needs the email typed", async () => {
    const boss = await readyStaff("super_admin");
    const c = await signUp(h.app, { name: "Dana Delete" });
    const file = await boss.agent.post(`/v1/admin/users/${c.userId}/export`, { reason: "GDPR access request #4" });
    expect(file.statusCode, file.body).toBe(200);
    expect(file.headers["content-disposition"]).toMatch(/attachment; filename="contentbee-account-/);
    const data = JSON.parse(file.body);
    expect(data.user).toMatchObject({ email: c.email, name: "Dana Delete" });
    expect(data.logins.map((l: { provider: string }) => l.provider)).toEqual(["password"]);
    expect(file.body).not.toMatch(/"(token|password|accessToken|refreshToken|secret)"\s*:/);
    expect(file.body).not.toContain(c.agent.cookies.get("cb.session_token")!.split(".")[0]);
    expect((await auditFor(boss.agent, c.userId))[0]).toMatchObject({ action: "privacy.exported", reason: "GDPR access request #4" });

    expect((await boss.agent.post(`/v1/admin/users/${c.userId}/delete`, { reason: "GDPR erasure #5", confirmEmail: "someone@else.test" })).statusCode).toBe(422);
    const del = await boss.agent.post(`/v1/admin/users/${c.userId}/delete`, { reason: "GDPR erasure #5", confirmEmail: c.email });
    expect(del.statusCode, del.body).toBe(200);
    expect(del.json()).toEqual({ deleted: true, workspacesDeleting: 1 });
    expect((await c.agent.get("/v1/session")).statusCode).toBe(401);
    expect((await boss.agent.get(`/v1/admin/users/${c.userId}`)).statusCode).toBe(404);
    const ws = await withWorkspace(h.db.db, c.ownWorkspace, (s) => workspacesRepo.getCurrent(s));
    expect(ws?.status).toBe("deletion_pending");
    const row = (await auditFor(boss.agent, c.userId))[0];
    expect(row).toMatchObject({ action: "privacy.deleted", targetLabel: "deleted account", reason: "GDPR erasure #5" });
    expect(JSON.stringify(row)).not.toContain(c.email);
  });

  it("admin pages never carry secrets; lists and details answer", async () => {
    const boss = await readyStaff("super_admin");
    const c = await signUp(h.app, { email: uniqueEmail("findme") });
    const list = await boss.agent.get(`/v1/admin/users?q=${encodeURIComponent(c.email.slice(0, 12))}`);
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((u: { email: string }) => u.email)).toContain(c.email);
    const detail = await boss.agent.get(`/v1/admin/users/${c.userId}`);
    expect(detail.json()).toMatchObject({ email: c.email, methods: ["password"], twoFactor: false, staff: null });
    expect(detail.json().memberships[0]).toMatchObject({ workspaceId: c.ownWorkspace, role: "owner" });
    const w = await boss.agent.get(`/v1/admin/workspaces/${c.ownWorkspace}`);
    expect(w.statusCode, w.body).toBe(200);
    expect(w.json()).toMatchObject({ id: c.ownWorkspace, owner: { email: c.email } });
    const ws = await boss.agent.get(`/v1/admin/workspaces?q=${encodeURIComponent(c.email)}`);
    expect(ws.json().items.map((x: { id: string }) => x.id)).toEqual([c.ownWorkspace]);
    const ov = await boss.agent.get("/v1/admin/overview");
    expect(ov.statusCode, ov.body).toBe(200);
    expect(ov.json().signUps.daily).toHaveLength(30);
    expect(ov.json().signUps.d30).toBeGreaterThan(0);
    for (const body of [list.body, detail.body, w.body, ov.body]) expect(body).not.toMatch(/"(password|accessToken|refreshToken|idToken|secret|token)"\s*:/);
    expect(w.headers["cache-control"]).toBe("private, no-store");
  });
});
