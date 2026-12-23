import { beforeEach, describe, expect, it } from "vitest";
import { mockApi as api } from "@/mocks/api";
import { photoWrongShape, postNeedsPhoto, resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";
import { imageEngineOn, needOf, textPostOf, warningsOf } from "@/lib/own-photo";
import { SAMPLE_PHOTOS } from "@contentbee/shared/fixtures";

/* (I1, own images) The demo runs with the image engine off, like production: the owner's own photos, exactly as
   uploaded; a post without its photo asks for it and can be approved as a text post where a platform takes one. */

const ws = () => getDb().workspace;
const post = (id: string) => getDb().posts.find((p) => p.id === id)!;

describe("own images in the demo", () => {
  beforeEach(() => resetDemo());

  it("the engine is off unless the server says so; demo products and photo posts carry the sample photos", () => {
    expect(imageEngineOn(ws())).toBe(false);
    expect(imageEngineOn({ imageEngine: true })).toBe(true);
    for (const p of getDb().products) expect(p.images?.[0]).toMatchObject({ mime: "image/jpeg", width: SAMPLE_PHOTOS[p.id].width, height: SAMPLE_PHOTOS[p.id].height });
    const photoPosts = getDb().posts.filter((p) => ["image", "carousel", "story"].includes(p.format));
    expect(photoPosts.every((p) => p.media?.length)).toBe(true);
    // the demo's photos fit every platform: no warnings, nothing needed
    expect(photoPosts.filter((p) => warningsOf(p, ws()).length)).toEqual([]);
    expect(photoPosts.filter((p) => needOf(p, ws()))).toEqual([]);
  });

  it("“A post needs a photo”: the bell and Telegram ask; Approve is refused; Approve as text post goes to Facebook only", async () => {
    const r = postNeedsPhoto();
    expect(r.ok).toBe(true);
    const p = getDb().posts.find((x) => x.status === "review" && !x.media?.length && ["image", "carousel"].includes(x.format))!;
    expect(needOf(p, ws())).toMatchObject({ kind: "photo" });
    const bell = getDb().notifications.find((n) => n.kind === "media_needed")!;
    expect(bell.text).toContain(`“${p.title}” needs`);
    expect(bell.text).toContain("Instagram needs a photo or video, so this post goes to Facebook only, as a text post.");
    const ask = getDb().telegram.at(-1)!;
    expect(ask.link).toMatchObject({ href: `/app/studio/${p.id}` });
    expect(ask.buttons?.map((b) => b.action)).toEqual(["approve_text"]);

    await expect(api.posts.approve(p.id)).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("Approve as text post") });
    expect(textPostOf(p)).toMatchObject({ ok: true, keep: ["facebook"], skip: ["instagram"] });

    await api.telegram.press(ask.id, 0);
    const after = post(p.id);
    expect(after).toMatchObject({ status: "scheduled", format: "text", platforms: ["facebook"] });
    expect(after.media).toBeUndefined();
    expect(getDb().audit.some((a) => a.what.startsWith(`Approved “${p.title}” without a photo: Instagram needs a photo or video`))).toBe(true);
  });

  it("an Instagram-only post without a photo can't be approved as text, and says why", async () => {
    const p = getDb().posts.find((x) => x.status === "review" && x.platforms.join() === "instagram" && x.format !== "reel")!;
    p.media = undefined;
    expect(textPostOf(p)).toMatchObject({ ok: false });
    expect(textPostOf(p).note).toBe("None of this post's platforms takes a text-only post (Instagram needs a photo or video), so it can't be approved without one.");
    await expect(api.posts.approveWithoutMedia(p.id)).rejects.toMatchObject({ code: "conflict" });
    await expect(api.posts.approve(p.id)).rejects.toMatchObject({ code: "invalid" });
  });

  it("adding the photo makes the post approvable again (as it is)", async () => {
    postNeedsPhoto();
    const p = getDb().posts.find((x) => x.status === "review" && !x.media?.length && ["image", "carousel"].includes(x.format))!;
    const photos = getDb().products.flatMap((x) => x.images ?? []).slice(0, 2);
    p.media = p.format === "carousel" ? photos : photos.slice(0, 1);
    expect(needOf(p, ws())).toBeNull();
    await api.posts.approve(p.id);
    expect(post(p.id).status).toBe("scheduled");
  });

  it("“A photo in the wrong shape”: a plain warning naming the platform and what it needs (the photo is never changed)", () => {
    const r = photoWrongShape();
    expect(r.ok).toBe(true);
    expect(r.message).toBe("Instagram feed photos must be between 4:5 and 1.91:1; this one is 9:16.");
    const p = getDb().posts.find((x) => x.media?.[0]?.id === "sample-photo-tall")!;
    expect(warningsOf(p, ws()).map((w) => w.text)).toContain(r.message);
    expect(p.media![0]).toMatchObject({ width: 324, height: 576 });
  });

  it("the planner attaches the product's own photos to new photo posts", async () => {
    const before = getDb().posts.length;
    await api.posts.generateWeek("2026-04-13");
    const made = getDb().posts.slice(before).filter((p) => p.format === "image" && p.productId);
    expect(made.length).toBeGreaterThan(0);
    for (const p of made) expect(p.media?.[0]?.id).toBe(getDb().products.find((x) => x.id === p.productId)!.images![0].id);
  });

  it("an engine-era Telegram New image button points to the app instead of making an image", async () => {
    const m = getDb().telegram.find((x) => x.kind === "preview" && x.postId === "c08")!;
    m.buttons = [...(m.buttons ?? []), { label: "🖼 New image", action: "new_image" }];
    await api.telegram.press(m.id, m.buttons.length - 1);
    expect(getDb().telegram.at(-1)).toMatchObject({ link: { label: "Add a photo" } });
    expect(getDb().audit.some((a) => a.what.startsWith("Made a new image"))).toBe(false);
  });
});
