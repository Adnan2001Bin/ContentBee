/* (R4) The reach playbook in a week's plan on a real database (TEST_INFRA=1): with the owner's own unused video and
   this week's platform signals where Reels lead, a planned post becomes a Reel with that video attached (never the same
   video twice), and every post carries its choices with a reason and a label (VERIFIED/ESTIMATED/DEFAULT), never a
   promise of reach; without any signal or video the plan keeps its formats and only sensible defaults are listed. */
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { FakeClock, uuidv7 } from "@contentbee/config";
import { postsRepo, trendsRepo, withSystem, withWorkspace } from "@contentbee/db";
import { createTestDatabase, makeAccount, makeMember, makeProduct, makeWorkspace, type TestDb } from "@contentbee/db/testing";
import { mediaAssets } from "@contentbee/db/schema";
import { promiseIn, type PostPlaybook } from "@contentbee/shared/rules/playbook";
import { planWeekRun } from "../plan-run";

const run = process.env.TEST_INFRA === "1";
const NOW = "2026-04-08T10:00:00Z";
const NEXT = "2026-04-13";

describe.skipIf(!run)("(R4) the reach playbook in a week's plan", () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
  });
  afterAll(async () => db?.drop());
  const clock = new FakeClock(NOW);

  async function world(o: { video?: boolean; signals?: boolean }) {
    const ws = await makeWorkspace(db.db, { weekStart: "monday", timezone: "UTC" });
    const owner = await makeMember(db.db, ws.id, "owner");
    for (const name of ["Linen Dress", "Tie-dye Scarf", "Ankle Boots"]) await makeProduct(db.db, ws.id, { name, stock: 5 });
    await makeAccount(db.db, ws.id, "facebook");
    await makeAccount(db.db, ws.id, "instagram");
    const video = uuidv7();
    if (o.video) await withSystem(db.db, (s) => s.tx.insert(mediaAssets).values({ id: video, workspaceId: ws.id, kind: "video", source: "upload", storageKey: `k/${video}`, mime: "video/mp4", bytes: 900_000, width: 1080, height: 1920, durationMs: 12_400, status: "ready" }));
    if (o.signals) {
      const readAt = new Date(Date.parse(NOW) - 3 * 3600_000);
      const page = (target: string, kind: string, formats: string[]) => {
        const jobId = uuidv7();
        return formats.map((format, i) => ({ jobId, platform: "instagram", kind, target, url: `https://www.instagram.com/p/${target}${i}/`, format, likes: 500 + i, comments: 10 + i, views: format === "reel" ? 9000 : null, snippet: "", hook: "", hashtags: ["#linendress", "#slowfashion"], sound: null, postedAt: null, readAt }));
      };
      await withWorkspace(db.db, ws.id, (s) => trendsRepo.addSignals(s, [...page("linen", "hashtag", ["reel", "reel", "reel", "image", "carousel"]), ...page("explore", "explore", ["reel", "reel", "reel", "image"])]));
    }
    return { ws, ref: { workspaceId: ws.id, memberId: owner.id }, video };
  }
  const planned = async (ws: string, ids: string[]) => (await withWorkspace(db.db, ws, (s) => postsRepo.list(s))).filter((p) => ids.includes(p.id));
  const book = (p: { plan: unknown }) => (p.plan as { playbook?: PostPlaybook } | null)?.playbook;

  it("own video + signals: one Reel from the owner's video, every choice with a reason and a label, no promise", async () => {
    const w = await world({ video: true, signals: true });
    const out = await planWeekRun({ db: db.db, now: () => clock.now(), rt: null, notifier: null }, w.ref, NEXT);
    expect(out.count).toBeGreaterThan(0);
    const posts = await planned(w.ws.id, out.postIds);
    const reels = posts.filter((p) => p.format === "reel" && book(p)?.choices.some((c) => c.kind === "format" && c.why.startsWith("A Reel made from your own video")));
    // one own video: exactly one Reel made from it, with the video attached
    expect(reels).toHaveLength(1);
    const media = await withWorkspace(db.db, w.ws.id, (s) => postsRepo.media(s, [reels[0].id]));
    expect((media.get(reels[0].id) ?? []).map((m) => m.id)).toEqual([w.video]);
    const reelWhy = book(reels[0])!.choices.find((c) => c.kind === "format")!;
    expect(reelWhy.why).toMatch(/^A Reel made from your own video \(you have 1 not used yet\)\./);
    // where the post goes to the platform whose signals lead with Reels, the reason cites them (ESTIMATED)
    const onSignals = (reels[0].versions.map((v) => v.platform) as string[]).includes("instagram");
    if (onSignals) expect(reelWhy).toMatchObject({ label: "estimated", why: expect.stringContaining("(from your browser)") });
    else expect(reelWhy.label).toBe("default");
    expect(posts.some((p) => book(p)!.choices.some((c) => c.kind === "format" && c.label === "estimated" && c.why.includes("of the 5 top posts on")))).toBe(true);
    for (const p of posts) {
      const b = book(p);
      expect(b?.choices.length).toBeGreaterThan(0);
      for (const c of b!.choices) {
        expect(["verified", "estimated", "default"]).toContain(c.label);
        expect(c.why.length).toBeGreaterThan(10);
        expect(promiseIn(c.why, "en")).toBeNull();
      }
      expect(b!.choices.some((c) => c.kind === "hook")).toBe(true);
    }
  });

  it("no signals, no video: the formats stay, only defaults (the first-line rule), never a Reel nobody filmed", async () => {
    const w = await world({});
    const out = await planWeekRun({ db: db.db, now: () => clock.now(), rt: null, notifier: null }, w.ref, NEXT);
    const posts = await planned(w.ws.id, out.postIds);
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.some((p) => book(p)?.choices.some((c) => c.why.startsWith("A Reel made from your own video")))).toBe(false);
    for (const p of posts) for (const c of book(p)!.choices) expect(c.label).not.toBe("verified");
    expect(posts.every((p) => book(p)!.choices.some((c) => c.kind === "hook" && c.label === "default"))).toBe(true);
  });
});
