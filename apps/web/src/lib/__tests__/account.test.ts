import { beforeEach, describe, expect, it } from "vitest";
import { can } from "@contentbee/shared/rules/roles";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";

/* F12 (testing.md): roles restrict actions; the workspace switch changes data. */

const waitingPost = () => getDb().posts.find((p) => p.status === "review")!;

describe("roles", () => {
  beforeEach(() => resetDemo());

  it("the role table matches the product rules", () => {
    expect(can("owner", "manage")).toBe(true);
    expect(can("approver", "approve")).toBe(true);
    expect(can("approver", "edit")).toBe(false);
    expect(can("editor", "edit")).toBe(true);
    expect(can("editor", "approve")).toBe(false);
    expect(can("viewer", "edit")).toBe(false);
    expect(can(undefined, "edit")).toBe(false);
  });

  it("an editor can't approve; an approver can't edit or change settings", async () => {
    const editor = getDb().members.find((m) => m.role === "editor")!;
    await api.session.signInAs(editor.id);
    expect((await api.session.me()).name).toBe(editor.name);
    await expect(api.posts.approve(waitingPost().id)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("Editor") });

    const approver = getDb().members.find((m) => m.role === "approver")!;
    await api.session.signInAs(approver.id);
    const p = waitingPost();
    await api.posts.approve(p.id);
    expect(getDb().posts.find((x) => x.id === p.id)!.status).not.toBe("review");
    await expect(api.settings.saveWorkspace({ name: "Mine now" }, "the name")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(api.members.invite({ email: "x@y.example", role: "viewer", telegram: false })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(api.billing.changePlan("agency", "month")).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("invited members can't be signed in as", async () => {
    const invited = getDb().members.find((m) => m.invited)!;
    await expect(api.session.signInAs(invited.id)).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("workspaces", () => {
  beforeEach(() => resetDemo());

  it("switching opens the client's own data, and switching back keeps changes", async () => {
    const before = getDb().workspace.name;
    const fashionPosts = getDb().posts.map((p) => p.id);
    const ws = await api.clients.switchTo("ws2");
    expect(ws.name).toBe("Spice Route Restaurant");
    expect(ws.region.currency).toBe("GBP");
    const posts = await api.posts.list({});
    expect(posts.some((p) => fashionPosts.includes(p.id))).toBe(false);
    expect(posts.filter((p) => p.status === "review")).toHaveLength(5);
    expect((await api.products.list()).length).toBeGreaterThan(0);

    await api.posts.approve(posts.find((p) => p.status === "review")!.id);
    await api.clients.switchTo("ws1");
    expect(getDb().workspace.name).toBe(before);
    expect(getDb().posts.map((p) => p.id)).toEqual(fashionPosts);
    const list = await api.clients.list();
    expect(list.find((c) => c.id === "ws2")!.waiting).toBe(4);
    await api.clients.switchTo("ws2");
    expect(getDb().posts.filter((p) => p.status === "review")).toHaveLength(4);
  });

  it("a client with a broken login shows problems and is paused", async () => {
    await api.clients.switchTo("ws4");
    expect(getDb().workspace.pausedUntil).toBe("forever");
    expect(getDb().accounts.some((a) => a.health === "needs_reconnect")).toBe(true);
    const c = (await api.clients.list()).find((x) => x.id === "ws4")!;
    expect(c.health).toBe("danger");
    expect(c.failed).toBe(2);
  });

  it("a new client workspace starts blank and opens", async () => {
    await expect(api.clients.create({ name: " ", color: "#2F7FE0", category: "food", country: "Germany" })).rejects.toMatchObject({ code: "invalid" });
    const ws = await api.clients.create({ name: "Bäckerei Sonne", color: "#2F7FE0", category: "food", country: "Germany", approverEmail: "anna@sonne.example" });
    expect(ws.name).toBe("Bäckerei Sonne");
    expect(ws.region.currency).toBe("EUR");
    expect(getDb().posts).toHaveLength(0);
    expect(getDb().members.find((m) => m.email === "anna@sonne.example")?.invited).toBe(true);
    await expect(api.clients.create({ name: "Too many", color: "#2F7FE0", category: "food", country: "Germany" })).rejects.toMatchObject({ code: "conflict" });
  });

  it("deleting needs the exact name and moves to another workspace", async () => {
    await expect(api.settings.deleteWorkspace("fashion store")).rejects.toMatchObject({ code: "invalid" });
    const r = await api.settings.deleteWorkspace("Fashion Store");
    expect(r.now).toBe("Spice Route Restaurant");
    expect((await api.clients.list()).some((c) => c.name === "Fashion Store")).toBe(false);
  });
});

describe("settings, team and billing", () => {
  beforeEach(() => resetDemo());

  it("renaming updates the initials and the client list", async () => {
    await api.settings.saveWorkspace({ name: "Fashion House" }, "the workspace name");
    expect(getDb().workspace.initials).toBe("FH");
    expect((await api.clients.list()).find((c) => c.id === "ws1")!.name).toBe("Fashion House");
    await expect(api.settings.saveWorkspace({ name: "  " }, "the name")).rejects.toMatchObject({ code: "invalid" });
  });

  it("a country sets currency, time zone and formats", async () => {
    const ws = await api.settings.setCountry("Germany");
    expect(ws.region).toMatchObject({ currency: "EUR", timezone: "Europe/Berlin", locale: "de-DE" });
    await expect(api.settings.setCountry("Atlantis")).rejects.toMatchObject({ code: "invalid" });
  });

  it("invites check the email, duplicates and seats; roles change and undo", async () => {
    await expect(api.members.invite({ email: "nope", role: "viewer", telegram: false })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.members.invite({ email: getDb().members[1].email, role: "viewer", telegram: false })).rejects.toMatchObject({ code: "conflict" });
    const m = await api.members.invite({ email: "lee.park@example.com", role: "editor", telegram: true });
    expect(m).toMatchObject({ name: "Lee Park", invited: true, role: "editor" });
    await expect(api.members.invite({ email: "six@example.com", role: "viewer", telegram: false })).rejects.toMatchObject({ code: "conflict" });

    const ryan = getDb().members.find((x) => x.role === "editor" && !x.invited)!;
    const r = await api.members.setRole(ryan.id, "viewer");
    expect(r.before).toBe("editor");
    await api.members.setRole(ryan.id, r.before as "editor");
    expect(getDb().members.find((x) => x.id === ryan.id)!.role).toBe("editor");
  });

  it("transferring ownership makes the old owner an approver", async () => {
    const tom = getDb().members.find((m) => m.role === "approver")!;
    await api.members.transferOwnership(tom.id);
    expect(getDb().members.find((m) => m.id === tom.id)!.role).toBe("owner");
    expect(getDb().members[0].role).toBe("approver");
  });

  it("(B11a) changing plan: moving to yearly is charged now, a smaller plan waits for the period's end; cancel and keep; video credits", async () => {
    // the demo account has client workspaces, so it is billed as Agency
    expect((await api.billing.get()).currentPlan).toBe("agency");
    const invoices = getDb().invoices.length;
    const r = await api.billing.changePlan("agency", "year");
    expect(r).toMatchObject({ starts: "now" });
    expect(r.charged).toBeGreaterThan(0);
    expect(getDb().invoices.length).toBe(invoices + 1);
    expect(getDb().invoices[0]).toMatchObject({ kind: "proration" });
    await expect(api.billing.changePlan("agency", "year")).rejects.toMatchObject({ code: "conflict" });
    const down = await api.billing.changePlan("growth", "year");
    expect(down).toMatchObject({ charged: 0 });
    expect(down.starts).not.toBe("now");
    expect((await api.billing.get()).pendingPlan).toMatchObject({ plan: "growth" });
    expect(getDb().invoices.length).toBe(invoices + 1);

    await api.billing.cancel();
    expect((await api.billing.get()).billing.cancelAt).toBeTruthy();
    await api.billing.cancel(true);
    expect((await api.billing.get()).billing.cancelAt).toBeNull();
    // (V1) no video credits; (I1) the plan cards list own photos and videos; no video top-up exists
    expect(getDb().usage.map((u) => u.key)).not.toContainEqual(expect.stringMatching(/video/i));
    expect("addVideoCredits" in api.billing).toBe(false);
    expect((await api.billing.get()).plans.every((p) => !("video" in p) && p.features.some((f) => /own photos and videos/.test(f)))).toBe(true);
  });

  it("notification switches and disconnect all", async () => {
    const s = await api.settings.get();
    expect(s.notify.publish_failed).toEqual({ telegram: true, email: true, inapp: true });
    await api.settings.setNotify("publish_failed", "email", false);
    expect((await api.settings.get()).notify.publish_failed.email).toBe(false);
    const r = await api.settings.disconnectAll();
    expect(r.accounts).toBe(2);
    expect(getDb().accounts).toHaveLength(0);
    expect(r.held).toBeGreaterThan(0);
  });
});
