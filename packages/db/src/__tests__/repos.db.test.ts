/* Repository behaviour inside one workspace. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { auditRepo, notificationsRepo, postsRepo, productsRepo } from "../repos";
import { withWorkspace } from "../scope";
import { createTestDatabase, makePost, makeWorkspace, type TestDb } from "../testing";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("repositories", () => {
  let db: TestDb;
  let ws: string;
  const inWs = <T>(fn: Parameters<typeof withWorkspace<T>>[2]) => withWorkspace(db.db, ws, fn);

  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
    ws = (await makeWorkspace(db.db)).id;
  });
  afterAll(async () => db?.drop());

  it("products: create, update, soft delete hides it, restore brings it back", async () => {
    const p = await inWs((s) => productsRepo.create(s, { name: "Linen Dress", price: 89.5, priceKnown: true, stock: 4, tags: ["linen"] }));
    expect(p.price).toBe(89.5);
    expect((await inWs((s) => productsRepo.update(s, p.id, { stock: 0 })))?.stock).toBe(0);
    expect((await inWs((s) => productsRepo.update(s, p.id, { stock: null })))?.stock).toBeNull();
    expect((await inWs((s) => productsRepo.create(s, { name: "No stock said", price: null, priceKnown: false })))?.stock).toBeNull();
    expect(await inWs((s) => productsRepo.softDelete(s, p.id, new Date("2026-04-06T15:00:00Z")))).toBe(true);
    expect(await inWs((s) => productsRepo.softDelete(s, p.id, new Date()))).toBe(false);
    expect(await inWs((s) => productsRepo.get(s, p.id))).toBeNull();
    expect((await inWs((s) => productsRepo.list(s))).some((x) => x.id === p.id)).toBe(false);
    expect((await inWs((s) => productsRepo.list(s, { includeDeleted: true }))).some((x) => x.id === p.id)).toBe(true);
    expect(await inWs((s) => productsRepo.update(s, p.id, { name: "x" }))).toBeNull();
    expect((await inWs((s) => productsRepo.restore(s, p.id)))?.deletedAt).toBeNull();
  });

  it("posts: list by time range, with versions in platform order", async () => {
    const mk = (iso: string) => makePost(db.db, ws, "scheduled", { scheduledAt: new Date(iso), platforms: ["facebook", "instagram"] });
    const early = await mk("2026-04-01T10:00:00Z");
    const mid = await mk("2026-04-06T10:00:00Z");
    await mk("2026-04-20T10:00:00Z");
    const week = await inWs((s) => postsRepo.list(s, { from: new Date("2026-04-02T00:00:00Z"), to: new Date("2026-04-09T00:00:00Z") }));
    expect(week.map((p) => p.id)).toEqual([mid.id]);
    expect(week[0].versions.map((v) => v.platform)).toEqual(["facebook", "instagram"]);
    expect((await inWs((s) => postsRepo.get(s, early.id)))?.versions).toHaveLength(2);
  });

  it("audit: newest first; notifications: mark all read", async () => {
    await inWs((s) => auditRepo.append(s, { actorLabel: "AI", via: "ai", action: "one", at: new Date("2026-04-06T10:00:00Z") }));
    await inWs((s) => auditRepo.append(s, { actorLabel: "AI", via: "ai", action: "two", at: new Date("2026-04-06T11:00:00Z") }));
    expect((await inWs((s) => auditRepo.list(s))).map((e) => e.action)).toEqual(["two", "one"]);
    expect(await inWs((s) => notificationsRepo.markAllRead(s, new Date()))).toBe(0);
  });
});
