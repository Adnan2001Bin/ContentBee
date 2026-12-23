/* Seeds load, match the fixtures the mock uses, and can run again. */
import * as F from "@contentbee/shared/fixtures";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { membersRepo, postsRepo, productsRepo, workspacesRepo } from "../repos";
import * as t from "../schema";
import { withSystem, withWorkspace } from "../scope";
import { DEMO, demoFiles, EMPTY, MINIMAL, runSeed } from "../seed";
import { createTestDatabase, type TestDb } from "../testing";

const run = process.env.TEST_INFRA === "1";

describe("seed guard", () => {
  it("refuses production", async () => {
    await expect(runSeed({} as never, "demo", "production")).rejects.toThrow(/production/);
  });
});

describe.skipIf(!run)("seeds", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());

  const counts = () =>
    withSystem(db.db, async (s) => {
      const r = await s.tx.execute(
        sql`select (select count(*) from posts)::int as posts, (select count(*) from products)::int as products, (select count(*) from publish_jobs)::int as jobs, (select count(*) from members)::int as members, (select count(*) from users)::int as users`,
      );
      return r.rows[0];
    });

  it("demo loads the Fashion Store as the mock shows it", async () => {
    const res = await runSeed(db.db, "demo");
    expect(res.workspaceId).toBe(DEMO.workspaceId);
    await withWorkspace(db.db, DEMO.workspaceId, async (s) => {
      const w = (await workspacesRepo.getCurrent(s))!;
      expect([w.name, w.timezone, w.currency, w.status]).toEqual([F.workspace.name, F.workspace.region.timezone, F.workspace.region.currency, "active"]);
      expect(w.captionLanguages).toEqual(F.workspace.languages.captions);
      expect((await membersRepo.list(s)).map((m) => [m.email, m.role, m.status])).toEqual(
        F.members.map((m) => [m.email, m.role, m.invited ? "invited" : "active"]),
      );
      const products = await productsRepo.list(s);
      expect(products).toHaveLength(F.products.length);
      expect(products.find((p) => p.id === DEMO.productId("p1"))?.price).toBe(F.products[0].price);
      const posts = await postsRepo.list(s);
      expect(posts).toHaveLength(F.posts.length);
      // Times round-trip: stored as instants, read back as the same workspace wall time.
      for (const f of F.posts) {
        const p = posts.find((x) => x.id === DEMO.postId(f.id))!;
        expect(instantToWallTime(p.scheduledAt!, w.timezone!), f.id).toBe(f.scheduledAt);
        expect(p.versions.map((v) => v.platform), f.id).toEqual(f.platforms);
        expect(p.status).toBe(f.status);
      }
      const jobs = await s.tx.select().from(t.publishJobs);
      for (const j of F.jobs) expect(jobs.find((x) => x.id === DEMO.jobId(j.id))?.state, j.id).toBe(j.state);
      const grid = await s.tx.select().from(t.bestTimeGrid);
      expect(grid).toHaveLength(Object.keys(F.analytics.bestTime).length * 7 * 24);
      expect(await s.tx.select().from(t.telegramMessages)).toHaveLength(F.telegram.length);
      expect(await s.tx.select().from(t.auditEvents)).toHaveLength(F.audit.length);
      // (V1 fix round 1) the demo's Reels carry the sample video (ready, its facts, a cover), like the mock's
      const media = await postsRepo.media(s, F.posts.map((p) => DEMO.postId(p.id)));
      for (const f of F.posts.filter((p) => p.media?.some((m) => m.id === F.SAMPLE_REEL_ID))) {
        expect(media.get(DEMO.postId(f.id))?.map((m) => [m.id, m.kind, m.status, m.width, m.height, m.durationMs]), f.id).toEqual([[DEMO.sampleVideoId, "video", "ready", F.SAMPLE_REEL.width, F.SAMPLE_REEL.height, F.SAMPLE_REEL.seconds * 1000]]);
      }
      const cover = (await s.tx.select().from(t.mediaAssets).where(eq(t.mediaAssets.id, DEMO.sampleCoverId)))[0];
      expect(cover).toMatchObject({ parentId: DEMO.sampleVideoId, purpose: "thumb", mime: F.SAMPLE_REEL.cover.mime });
      const keys = demoFiles().map((f) => f.key);
      expect(keys.slice(0, 2)).toEqual([expect.stringContaining(DEMO.sampleVideoId), expect.stringContaining(DEMO.sampleCoverId)]);
      // (I1) the sample photos: one per product, the detail and the tall one; each product and photo post uses its own
      expect(keys.slice(2)).toEqual([...F.products.map((p) => p.id), "detail", "tall"].map((k) => expect.stringContaining(DEMO.samplePhotoId(k))));
      const photo = (await s.tx.select().from(t.mediaAssets).where(eq(t.mediaAssets.id, DEMO.samplePhotoId(F.products[0].id))))[0];
      expect(photo).toMatchObject({ kind: "image", source: "upload", status: "ready", mime: "image/jpeg", width: 320, height: 400, sha256: F.SAMPLE_PHOTOS[F.products[0].id].sha256 });
      expect((await s.tx.select().from(t.productMedia)).length).toBe(F.products.length);
      const photoPosts = F.posts.filter((p) => p.media?.some((m) => m.id.startsWith("sample-photo-")));
      expect(photoPosts.length).toBeGreaterThan(5);
      expect((await s.tx.select().from(t.postMedia)).filter((r) => r.mediaId !== DEMO.sampleVideoId).length).toBe(photoPosts.reduce((n, p) => n + p.media!.length, 0));
    });
    // Client workspaces are separate and isolated, owned by the same user.
    for (const id of DEMO.clientWorkspaceIds) {
      const members = await withWorkspace(db.db, id, (s) => membersRepo.list(s));
      expect(members.map((m) => m.userId)).toEqual([res.ownerUserId]);
      expect((await withWorkspace(db.db, id, (s) => productsRepo.list(s))).length).toBe(0);
    }
  });

  it("demo runs again without duplicates", async () => {
    const before = await counts();
    await runSeed(db.db, "demo");
    expect(await counts()).toEqual(before);
  });

  it("minimal and empty load next to demo, and again", async () => {
    await runSeed(db.db, "minimal");
    await runSeed(db.db, "empty");
    const before = await counts();
    await runSeed(db.db, "minimal");
    await runSeed(db.db, "empty");
    expect(await counts()).toEqual(before);
    const [m] = await withSystem(db.db, (s) => s.tx.select().from(t.workspaces).where(eq(t.workspaces.id, MINIMAL.workspaceId)));
    expect(m.status).toBe("active");
    const [e] = await withSystem(db.db, (s) => s.tx.select().from(t.workspaces).where(eq(t.workspaces.id, EMPTY.workspaceId)));
    expect([e.status, e.timezone]).toEqual(["setup", null]);
    const draft = await withWorkspace(db.db, EMPTY.workspaceId, (s) => s.tx.select().from(t.onboardingDrafts));
    expect(draft).toHaveLength(1);
  });
});
