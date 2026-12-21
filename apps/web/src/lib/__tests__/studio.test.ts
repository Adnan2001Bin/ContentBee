import { beforeEach, describe, expect, it } from "vitest";
import { mockApi as api } from "@/mocks/api";
import { failNextRender, resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";
import { registry } from "@contentbee/shared/platforms/registry";
import { bannedHit, captionLength, findPrices, qualityChecks, qualityScore, removeBanned, replacePrices } from "@contentbee/shared/rules/quality";
import { planScenes, rewrite, versionFor } from "@contentbee/shared/rules/studio";
import { videoRuleFor } from "@contentbee/shared/rules/own-video";
import { gateFor } from "@/mocks/api/studio";

/* F8 (testing.md): caption limit comes from the manifest; platform preview switches (e2e); quality-gate warnings show. */

const US = { currency: "USD", locale: "en-US" };
const DE = { currency: "EUR", locale: "de-DE" };

describe("prices in the workspace currency", () => {
  it("finds and replaces amounts written the local way", () => {
    expect(findPrices("Now $54 · was $1,200.50", US)).toEqual([54, 1200.5]);
    expect(findPrices("Jetzt 1.234,50 € statt 99 €", DE)).toEqual([1234.5, 99]);
    expect(findPrices("54 dollars", US)).toEqual([]);
    expect(replacePrices("white. $96. The", US, "$98")).toBe("white. $98. The");
    expect(replacePrices("nur 96 € heute", DE, "98 €")).toBe("nur 98 € heute");
  });
});

describe("quality gate", () => {
  const ig = registry.manifest("instagram");
  const fb = registry.manifest("facebook");
  const base = { captions: { en: "New tunic 🌿 $54. Tap the link in bio!" }, hashtags: ["#a", "#b", "#c", "#d", "#e"], ratio: "4:5", product: { price: 54 }, region: US, banned: ["best in town", "guaranteed"], tone: "Friendly" };

  it("the uploaded photo's real shape must fit the platform", () => {
    const tall = { width: 2731, height: 4096 }; // a 2:3 phone portrait
    const shape = (c: ReturnType<typeof qualityChecks>) => c.find((x) => x.label.startsWith("Your photo fits"));
    expect(shape(qualityChecks({ ...base, manifest: ig, photo: tall }))).toMatchObject({ status: "fail" });
    expect(shape(qualityChecks({ ...base, manifest: ig, photo: { width: 1080, height: 1350 } }))).toBeUndefined();
    expect(shape(qualityChecks({ ...base, manifest: ig, photo: { width: 1200, height: 1000 } }))).toBeUndefined(); // inside 4:5–1.91:1
    expect(shape(qualityChecks({ ...base, manifest: ig }))).toBeUndefined(); // size unknown: the planned ratio decides
  });

  it("caption limit comes from the platform manifest", () => {
    const long = "x".repeat(ig.text.maxCaption);
    const igChecks = qualityChecks({ ...base, manifest: ig, captions: { en: long } });
    const fbChecks = qualityChecks({ ...base, manifest: fb, captions: { en: long }, hashtags: ["#a", "#b", "#c"] });
    expect(igChecks.find((c) => c.label.startsWith("Caption length"))).toMatchObject({ status: "fail", note: "Too long for Instagram", fix: "trim" });
    expect(fbChecks.find((c) => c.label.startsWith("Caption length"))).toMatchObject({ status: "pass" });
    expect(fbChecks.find((c) => c.label.startsWith("Caption length"))!.label).toContain("63,206");
    expect(captionLength("ab", ["#c"])).toBe(2 + 2 + 2);
    expect(captionLength("🌿")).toBe(1);
  });

  it("all good → pass and a high score", () => {
    const checks = qualityChecks({ ...base, manifest: ig });
    expect(checks.every((c) => c.status === "pass")).toBe(true);
    expect(qualityScore(checks)).toBe(96);
  });

  it("warns and fails with one-tap fixes", () => {
    const checks = qualityChecks({ ...base, manifest: ig, captions: { en: "Linen dress $96. The best dress in town!", es: "Vestido $96" }, hashtags: ["#a"], ratio: "16:9" });
    const by = (k: string) => checks.find((c) => c.label.startsWith(k))!;
    expect(by("Price matches")).toMatchObject({ status: "fail", fix: "price", fixLabel: "Use $54", note: "The caption says $96" });
    expect(by("No banned words")).toMatchObject({ status: "fail", fix: "banned", note: "“best dress in town” is on your banned list" });
    // (A9) one tone verdict: a banned word is its own check, not a tone warning
    expect(by("Tone")).toMatchObject({ status: "pass" });
    const pushy = qualityChecks({ ...base, manifest: ig, captions: { en: "Linen dress $54. BUY IT NOW!!", es: "Vestido $54" } });
    expect(pushy.find((c) => c.label.startsWith("Tone"))).toMatchObject({ status: "warn" });
    expect(by("Hashtags")).toMatchObject({ status: "warn", fix: "tags", fixLabel: "Add 4" });
    expect(by("Image ratio")).toMatchObject({ status: "fail", fix: "ratio" });
    expect(qualityScore(checks)).toBeLessThan(80);
    expect(qualityChecks({ ...base, manifest: ig, captions: { en: "No price here" } }).find((c) => c.label.startsWith("Price"))).toMatchObject({ status: "warn", fix: "addprice" });
    expect(qualityChecks({ ...base, manifest: ig, hashtags: Array.from({ length: 31 }, (_, i) => `#t${i}`) }).find((c) => c.label.startsWith("Hashtags"))).toMatchObject({ status: "fail" });
  });

  it("banned words match whole words, also with one word between", () => {
    expect(bannedHit("Guaranteed fit", ["guaranteed"])?.text).toBe("Guaranteed");
    expect(bannedHit("unguaranteedly", ["guaranteed"])).toBeNull();
    expect(bannedHit("the best shop in town", ["best in town"])?.text).toBe("best shop in town");
    expect(bannedHit("best of all in our town", ["best in town"])).toBeNull();
    expect(removeBanned("Sand and white. The best dress in town!", "best dress in town")).toBe("Sand and white. The!");
  });
});

describe("studio rules", () => {
  it("a new version uses brand hashtags and the platform's best ratio", () => {
    const v = versionFor({ captions: { en: "Hi" } as never }, registry.manifest("instagram"), ["#A", "#B", "#C", "#D", "#E", "#F"]);
    expect(v).toEqual({ captions: { en: "Hi" }, hashtags: ["#A", "#B", "#C", "#D"], ratio: "4:5" });
  });

  it("AI rewrite chips are predictable", () => {
    const ctx = { price: "$54", region: US };
    expect(rewrite("New tunic 🌿 Breathable and easy. $54 · Sizes S–XL. Tap the link!", "shorter", ctx)).toBe("New tunic 🌿 Breathable and easy. $54 · Sizes S–XL.");
    expect(rewrite("New tunic in mint.", "price", ctx)).toBe("New tunic in mint. $54.");
    expect(rewrite("Love it 🌿!! So comfy!", "pro", ctx)).toBe("Love it. So comfy.");
    expect(rewrite("anything", "translate", { ...ctx, source: "Nueva túnica" })).toBe("Nueva túnica");
  });

  it("plans video scenes over the length, with the price on the last one", () => {
    const s = planScenes("Lookbook", [{ productId: "p3", name: "Scarf", price: "$24" }, { productId: "p2", name: "Tunic", price: "$54" }], "3 ways", 15);
    // (A8 fix) an opening line, looks in turn (about 2 s each; a repeat look shows without words), a closing line
    // with the first product's price; nothing holds still
    const t = s.map((x) => x.text);
    expect([t[0], t[1], t[2], t.at(-1)]).toEqual(["3 ways", "Scarf", "Tunic", "Scarf · $24"]);
    expect(t.slice(3, -1).every((x) => x === "")).toBe(true);
    expect(s.some((x) => x.motion === "still")).toBe(false);
    expect(s.at(-1)!.price).toBe(true);
    expect(s.every((x) => x.motion)).toBe(true);
    expect(s[0].from).toBe(0);
    expect(s.at(-1)!.to).toBe(15);
    expect(planScenes("Lookbook", [], "x")).toEqual([]);
  });
});

describe("studio API", () => {
  beforeEach(() => resetDemo());
  const draftOf = (id: string) => {
    const p = getDb().posts.find((x) => x.id === id)!;
    const ws = getDb().workspace;
    return { title: p.title, platforms: p.platforms, scheduledAt: p.scheduledAt, versions: Object.fromEntries(p.platforms.map((pid) => [pid, versionFor(p, registry.manifest(pid), ws.brand.hashtags)])) };
  };

  it("failed checks block sending for approval; fixing them lets it through", async () => {
    const d = draftOf("c11");
    await expect(api.posts.submit("c11", d)).rejects.toMatchObject({ code: "invalid" });
    const fixed = Object.fromEntries(Object.entries(d.versions).map(([pid, v]) => [pid, { ...v!, captions: { en: "Our Linen Summer Dress now in sand, sage and white. $98." } }]));
    const p = await api.posts.submit("c11", { ...d, versions: fixed });
    expect(p).toMatchObject({ status: "review", changesRequested: false, issues: [] });
    expect(p.score).toBeGreaterThanOrEqual(80);
    expect(getDb().posts.find((x) => x.id === "c11")!.versions?.instagram?.captions.en).toContain("$98");
    expect(getDb().audit.some((a) => a.what === "Sent “Linen dress, three colours” for approval")).toBe(true);
  });

  it("saving keeps platform versions and refuses published posts or past times", async () => {
    const d = draftOf("c14");
    await api.posts.save("c14", { ...d, title: "Friday style tips v2", scheduledAt: "2026-04-10T19:00" });
    expect(getDb().posts.find((x) => x.id === "c14")).toMatchObject({ title: "Friday style tips v2", scheduledAt: "2026-04-10T19:00" });
    await expect(api.posts.save("c06", draftOf("c06"))).rejects.toMatchObject({ code: "conflict" });
    await expect(api.posts.save("c14", { ...d, scheduledAt: "2026-04-01T10:00" })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.posts.save("c14", { ...d, platforms: [] })).rejects.toMatchObject({ code: "invalid" });
  });

  it("starts new posts from a product, an AI brief or blank", async () => {
    const fromProduct = await api.posts.create({ start: "product", productId: "p2", date: "2026-04-20" });
    expect(fromProduct).toMatchObject({ status: "draft", productId: "p2", title: "Breezy Cotton Tunic" });
    expect(fromProduct.scheduledAt.startsWith("2026-04-20")).toBe(true);
    expect(fromProduct.captions.en).toContain("$54");
    const blank = await api.posts.create({ start: "blank" });
    expect(blank.captions.en).toBe("");
    await expect(api.posts.create({ start: "ai", brief: " " })).rejects.toMatchObject({ code: "invalid" });
  });

  it("video: make, edit, render and use it on the post", async () => {
    expect((await api.video.get("c14")).scenes).toEqual([]);
    const v = await api.video.make("c14", "Tips");
    expect(v.scenes.length).toBeGreaterThan(1);
    expect(v.scenes[1].text).toMatch(/^Tip 1/);
    const e = await api.video.update("c14", { music: "Golden Hour", textStyle: "clean" });
    expect(e.music.find((m) => m.selected)!.title).toBe("Golden Hour");
    expect(e.render.state).toBe("idle");
    failNextRender();
    await expect(api.video.render("c14")).rejects.toThrow(/track didn't load/);
    expect((await api.video.render("c14")).render.state).toBe("done");
    const p = await api.video.use("c14");
    expect(p).toMatchObject({ hasVideo: true, format: "reel" });
    expect(p.platforms.every((id) => registry.manifest(id).formats.includes("reel"))).toBe(true);
    expect((await api.video.get()).postId).toBe("c09");
  });
});

describe("(V1) the owner's own video in the demo", () => {
  beforeEach(() => resetDemo());
  const ws = () => getDb().workspace;
  const draftOf = (id: string) => {
    const p = getDb().posts.find((x) => x.id === id)!;
    return { title: p.title, platforms: p.platforms, scheduledAt: p.scheduledAt, versions: Object.fromEntries(p.platforms.map((pid) => [pid, versionFor(p, registry.manifest(pid), ws().brand.hashtags)])) };
  };
  const editable = () => getDb().posts.find((p) => ["draft", "review", "idea"].includes(p.status) && p.platforms.length > 0 && p.scheduledAt > "2026-04-07")!;

  it("an uploaded video is kept in the library as a video; a non-video file is refused with what to do", async () => {
    const v = await api.media.upload(new File([new Uint8Array(2048)], "clip.mp4", { type: "video/mp4" }), "video");
    expect(v).toMatchObject({ kind: "video", mime: "video/mp4", status: "ready" });
    expect((await api.media.list("video")).map((m) => m.id)).toContain(v.id);
    await expect(api.media.upload(new File([new Uint8Array(10)], "notes.txt", { type: "text/plain" }), "video")).rejects.toMatchObject({ code: "invalid" });
  });

  it("a video on a post makes it a Reel (a feed video only when every platform takes one); the gate checks the video", async () => {
    const p = editable();
    const d = draftOf(p.id);
    const clip = { id: "own1", src: "blob:clip", thumb: "blob:cover", name: "clip.mp4", kind: "video" as const, width: 1080, height: 1920, seconds: 14, bytes: 12_000_000, mime: "video/mp4" };
    const saved = await api.posts.save(p.id, { ...d, media: [clip] });
    expect(saved.format).toBe("reel");
    const asVideo = await api.posts.save(p.id, { ...d, media: [clip], format: "video" });
    expect(asVideo.format).toBe(p.platforms.every((pid) => registry.manifest(pid).formats.includes("video")) ? "video" : "reel");
    // longer than every platform's Reels take: the gate says so with the fix, and it can't be sent for approval
    const longest = Math.max(...p.platforms.map((pid) => videoRuleFor(registry.manifest(pid), "reel")?.maxSec ?? 0));
    const long = await api.posts.save(p.id, { ...d, media: [{ ...clip, seconds: longest + 60 }], format: "reel" });
    const gate = gateFor(getDb().posts.find((x) => x.id === long.id)!);
    expect(gate.every((g) => g.checks.some((c) => c.status === "fail" && /Reels need .*; yours is .*Trim it and upload it again\./.test(c.note ?? "")))).toBe(true);
    await expect(api.posts.submit(p.id, { ...d, media: [{ ...clip, seconds: longest + 60 }], format: "reel" })).rejects.toMatchObject({ code: "invalid" });
  });
});

/* (V1 fix round 1) the browser test's approval bypass, on the demo: "Fast, free shipping" is scheduled on Facebook
   (Autopilot); adding Instagram (Approval) or a video (Reels always come to you) must not keep it scheduled. */
describe("a change to a scheduled post in the demo (same shared rule as the real API)", () => {
  beforeEach(() => resetDemo());
  const c10 = () => getDb().posts.find((p) => p.id === "c10")!;
  const tags = () => getDb().workspace.brand.hashtags;
  const draftOf = (platforms: ("facebook" | "instagram")[], over: Record<string, unknown> = {}) => {
    const p = c10();
    return { title: p.title, platforms, scheduledAt: p.scheduledAt, versions: Object.fromEntries(platforms.map((id) => [id, versionFor(p, registry.manifest(id), tags())])), ...over };
  };

  it("(fix round 2) the editor's payload with only the time changed keeps Approved and a Scheduled Reel scheduled", async () => {
    for (const [id, status] of [["c19", "approved"], ["c18", "scheduled"]] as const) {
      const p = getDb().posts.find((x) => x.id === id)!;
      const d = { title: p.title, platforms: p.platforms, scheduledAt: `${p.scheduledAt.slice(0, 10)}T11:00`, versions: Object.fromEntries(p.platforms.map((pid) => [pid, versionFor(p, registry.manifest(pid), tags())])), media: p.media ?? [], ...(p.format === "reel" ? { format: "reel" as const } : {}) };
      expect((await api.posts.save(id, d)).status, id).toBe(status);
    }
  });

  it("the time or the name alone keeps it scheduled", async () => {
    const out = await api.posts.save("c10", draftOf(["facebook"], { title: "Free shipping, fast", scheduledAt: "2026-04-07T15:00" }));
    expect(out.status).toBe("scheduled");
  });

  it("adding a platform on Approval takes it off the schedule (with an audit line naming the platform)", async () => {
    const out = await api.posts.save("c10", draftOf(["facebook", "instagram"]));
    expect(out).toMatchObject({ status: "draft", platforms: ["facebook", "instagram"] });
    expect(getDb().audit[0].what).toBe(`Took “Fast, free shipping” off the schedule: the change needs an approval (${registry.manifest("instagram").name} is on Approval)`);
  });

  it("a refused Send for approval saves the change off the schedule too; the error says why", async () => {
    await expect(api.posts.submit("c10", draftOf(["facebook", "instagram"]))).rejects.toThrow(/^Fix \d+ problems? first/);
    expect(c10().status).toBe("draft");
  });

  it("a video makes it a Reel: Reels always come to you, so it leaves the schedule", async () => {
    const video = { id: "v-own", src: "blob:x", name: "clip.mp4", kind: "video" as const, width: 1080, height: 1920, seconds: 8, bytes: 2_000_000, mime: "video/mp4", codec: "h264" };
    const out = await api.posts.save("c10", draftOf(["facebook"], { media: [video], format: "reel" }));
    expect(out).toMatchObject({ status: "draft", format: "reel" });
  });
});
