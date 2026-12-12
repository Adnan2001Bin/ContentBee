/* Workspace isolation (specs/backend/testing.md §3.2): for every repository function, workspace A can never read or
   change workspace B's rows; with app.workspace_id unset nothing is visible; RLS refuses writes into another
   workspace; composite foreign keys refuse cross-workspace references even when RLS is bypassed. */
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { auditRepo, membersRepo, notificationsRepo, onboardingRepo, postsRepo, prefsRepo, productsRepo, systemRepo, workspacesRepo } from "../repos";
import * as schema from "../schema";
import { GLOBAL_TABLES } from "../schema";
import { withSystem, withWorkspace } from "../scope";
import { createTestDatabase, makeMember, makePost, makeProduct, makeWorkspace, type TestDb, pgFailure, declaredTables } from "../testing";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("workspace isolation", () => {
  let db: TestDb;
  type Side = { ws: string; product: string; post: string; member: string };
  let A: Side;
  let B: Side;

  const side = async (name: string): Promise<Side> => {
    const w = await makeWorkspace(db.db, { name });
    const member = await makeMember(db.db, w.id, "owner");
    const product = await makeProduct(db.db, w.id, { name: `${name} product` });
    const post = await makePost(db.db, w.id, "draft", { productId: product.id, scheduledAt: new Date("2026-04-06T15:00:00Z") });
    await withWorkspace(db.db, w.id, async (s) => {
      await auditRepo.append(s, { actorMemberId: member.id, actorLabel: name, via: "web", action: "test.created" });
    });
    await withSystem(db.db, (s) => s.tx.insert(schema.notifications).values({ id: crypto.randomUUID(), workspaceId: w.id, kind: "published", text: `${name} note` }));
    return { ws: w.id, product: product.id, post: post.id, member: member.id };
  };

  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
    A = await side("A");
    B = await side("B");
  });
  afterAll(async () => db?.drop());

  const asA = <T>(fn: Parameters<typeof withWorkspace<T>>[2]) => withWorkspace(db.db, A.ws, fn);

  it("workspaces.getCurrent / update only see the scoped workspace", async () => {
    expect((await asA((s) => workspacesRepo.getCurrent(s)))?.name).toBe("A");
    await asA((s) => workspacesRepo.update(s, { city: "Somewhere" }));
    const b = await withWorkspace(db.db, B.ws, (s) => workspacesRepo.getCurrent(s));
    expect(b?.city).toBe("");
  });

  it("members.list / get", async () => {
    const list = await asA((s) => membersRepo.list(s));
    expect(list.map((m) => m.id)).toEqual([A.member]);
    expect(await asA((s) => membersRepo.get(s, B.member))).toBeNull();
  });

  it("members (B3): views / view / activeForUser / byEmail / update / unlinkTelegram never touch B", async () => {
    const bMember = await withWorkspace(db.db, B.ws, (s) => membersRepo.get(s, B.member));
    expect((await asA((s) => membersRepo.views(s))).map((m) => m.id)).toEqual([A.member]);
    expect(await asA((s) => membersRepo.view(s, B.member))).toBeNull();
    expect(await asA((s) => membersRepo.activeForUser(s, bMember!.userId!))).toBeNull();
    expect(await asA((s) => membersRepo.byEmail(s, bMember!.email))).toBeNull();
    expect(await asA((s) => membersRepo.update(s, B.member, { role: "viewer" }))).toBeNull();
    expect(await asA((s) => membersRepo.unlinkTelegram(s, B.member, new Date()))).toBe(false);
    expect(await asA((s) => membersRepo.seatsUsed(s))).toBe(1);
    expect((await withWorkspace(db.db, B.ws, (s) => membersRepo.get(s, B.member)))?.role).toBe("owner");
  });

  it("workspaces (B3): modes / brand kit / counts / usage stay in the scoped workspace", async () => {
    await withWorkspace(db.db, B.ws, async (s) => {
      await workspacesRepo.setMode(s, "facebook", "autopilot");
      await workspacesRepo.upsertBrandKit(s, { tone: "B tone" });
    });
    expect(await asA((s) => workspacesRepo.modes(s))).toEqual({});
    expect(await asA((s) => workspacesRepo.brandKit(s))).toBeNull();
    await asA((s) => workspacesRepo.setMode(s, "facebook", "approval"));
    expect(await withWorkspace(db.db, B.ws, (s) => workspacesRepo.modes(s))).toEqual({ facebook: "autopilot" });
    expect((await asA((s) => workspacesRepo.postCounts(s, new Date("2026-01-01T00:00:00Z")))).waiting).toBe(0);
    expect(await asA((s) => workspacesRepo.usageNow(s, "posts"))).toBe(0);
  });

  it("workspaces.createSelf can only create the scoped workspace", async () => {
    const id = crypto.randomUUID();
    const w = await withWorkspace(db.db, id, (s) => workspacesRepo.createSelf(s, { name: "Self", planId: "starter", status: "setup" }));
    expect(w.id).toBe(id);
    // Inserting a row for another id from inside a scope is refused by RLS.
    expect(await pgFailure(asA((s) => s.tx.insert(schema.workspaces).values({ id: crypto.randomUUID(), name: "Other", planId: "starter" })))).toMatch(/row-level security/);
  });

  it("systemRepo: memberships and invites are found across workspaces only through the system role", async () => {
    const bMember = await withWorkspace(db.db, B.ws, (s) => membersRepo.get(s, B.member));
    const list = await withSystem(db.db, (s) => systemRepo.membershipsForUser(s, bMember!.userId!));
    expect(list.map((m) => m.workspaceId)).toEqual([B.ws]);
    // From inside A's scope the same query sees nothing of B.
    expect((await asA((s) => s.tx.select().from(schema.members))).every((m) => m.workspaceId === A.ws)).toBe(true);
    expect(await withSystem(db.db, (s) => systemRepo.inviteByTokenHash(s, "nope"))).toBeNull();
  });

  it("products.list / get / update / softDelete / restore never touch B", async () => {
    expect((await asA((s) => productsRepo.list(s, { includeDeleted: true }))).map((p) => p.id)).toEqual([A.product]);
    expect(await asA((s) => productsRepo.get(s, B.product))).toBeNull();
    expect(await asA((s) => productsRepo.update(s, B.product, { name: "hacked" }))).toBeNull();
    expect(await asA((s) => productsRepo.softDelete(s, B.product, new Date()))).toBe(false);
    expect(await asA((s) => productsRepo.restore(s, B.product))).toBeNull();
    const b = await withWorkspace(db.db, B.ws, (s) => productsRepo.get(s, B.product));
    expect(b?.name).toBe("B product");
    expect(b?.deletedAt).toBeNull();
  });

  it("products.create always writes into the scoped workspace", async () => {
    const p = await asA((s) => productsRepo.create(s, { name: "New" }));
    expect(p.workspaceId).toBe(A.ws);
    expect(await withWorkspace(db.db, B.ws, (s) => productsRepo.get(s, p.id))).toBeNull();
  });

  it("posts.list / get", async () => {
    const list = await asA((s) => postsRepo.list(s));
    expect(list.every((p) => p.workspaceId === A.ws)).toBe(true);
    expect(list.some((p) => p.id === B.post)).toBe(false);
    expect(await asA((s) => postsRepo.get(s, B.post))).toBeNull();
  });

  it("audit.list / notifications.list / markAllRead", async () => {
    expect((await asA((s) => auditRepo.list(s))).map((e) => e.actorLabel)).toEqual(["A"]);
    expect((await asA((s) => notificationsRepo.list(s))).map((n) => n.text)).toEqual(["A note"]);
    expect(await asA((s) => notificationsRepo.markAllRead(s, new Date()))).toBe(1);
    const bUnread = await withWorkspace(db.db, B.ws, (s) => notificationsRepo.list(s));
    expect(bUnread[0].readAt).toBeNull();
  });

  it("B4: member prefs and the onboarding draft stay in the scoped workspace; a member's notifications too", async () => {
    await asA((s) => prefsRepo.upsert(s, A.member, { quietOn: true, quietFrom: "22:00", quietTo: "06:00" }));
    // B's member id used from A: RLS + the composite key refuse it (no row can point at another workspace's member).
    await expect(asA((s) => prefsRepo.upsert(s, B.member, { quietOn: true }))).rejects.toThrow();
    expect(await withWorkspace(db.db, B.ws, (s) => prefsRepo.get(s, B.member))).toBeNull();
    expect(await asA((s) => prefsRepo.get(s, B.member))).toBeNull();
    await asA((s) => onboardingRepo.save(s, 3, { starterId: "fashion", name: "A draft" }));
    expect((await asA((s) => onboardingRepo.get(s)))?.step).toBe(3);
    expect(((await withWorkspace(db.db, B.ws, (s) => onboardingRepo.get(s)))?.data as { name?: string } | undefined)?.name).not.toBe("A draft");
    await asA((s) => onboardingRepo.remove(s));
    expect(await asA((s) => onboardingRepo.get(s))).toBeNull();
    expect((await asA((s) => notificationsRepo.list(s, 50, B.member))).map((n) => n.text)).toEqual(["A note"]);
  });

  it("systemRepo.planCatalogue reads the global plans only", async () => {
    const plans = await withSystem(db.db, (s) => systemRepo.planCatalogue(s));
    expect(plans.length).toBeGreaterThan(0);
  });

  it("with app.workspace_id unset, cb_app sees zero rows in every scoped table", async () => {
    const tables = declaredTables().filter((n) => !(GLOBAL_TABLES as readonly string[]).includes(n));
    await db.db.transaction(async (tx) => {
      await tx.execute(sql`set local role cb_app`);
      for (const t of tables) {
        const r = await tx.execute(sql`select count(*)::int as n from ${sql.identifier(t)}`);
        expect((r.rows[0] as { n: number }).n, t).toBe(0);
      }
    });
    // …while the system role sees both workspaces.
    const all = await withSystem(db.db, (s) => s.tx.select().from(schema.products));
    expect(new Set(all.map((p) => p.workspaceId))).toEqual(new Set([A.ws, B.ws]));
  });

  it("RLS refuses inserting into, or moving a row to, another workspace", async () => {
    expect(await pgFailure(
      asA((s) => s.tx.insert(schema.products).values({ id: crypto.randomUUID(), workspaceId: B.ws, name: "sneaky" })),
    )).toMatch(/row-level security/);
    expect(await pgFailure(asA((s) => s.tx.update(schema.products).set({ workspaceId: B.ws }).where(sql`id = ${A.product}`)))).toMatch(/row-level security/);
  });

  it("composite foreign keys refuse a reference into another workspace, even for the system role", async () => {
    expect(await pgFailure(
      withSystem(db.db, (s) => s.tx.insert(schema.posts).values({ id: crypto.randomUUID(), workspaceId: A.ws, format: "image", productId: B.product })),
    )).toMatch(/foreign key/);
    expect(await pgFailure(
      withSystem(db.db, (s) => s.tx.insert(schema.postVersions).values({ workspaceId: A.ws, postId: B.post, platform: "mock" })),
    )).toMatch(/foreign key/);
  });

  it("withWorkspace refuses an id that is not a uuid", async () => {
    expect(await pgFailure(withWorkspace(db.db, "' or true --", async () => 1))).toMatch(/uuid/);
  });
});
