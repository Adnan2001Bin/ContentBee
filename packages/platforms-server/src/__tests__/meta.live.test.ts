/* @live (testing.md §5 B8): publishes every format on the owner's TEST Page and Instagram account through the real
   Graph API, then reads status and metrics. Never in CI: run it by hand with `pnpm --filter @contentbee/platforms-server
   live` once the owner track §0 is done. Everything comes from the environment (never commit these values):
     META_APP_ID, META_APP_SECRET            the Development-mode app
     META_TEST_PAGE_ID, META_TEST_PAGE_TOKEN a test Page and its Page token (Graph API Explorer → Page token)
     META_TEST_IG_ID                         the Instagram professional account linked to that Page
     META_TEST_IMAGE_URLS                    2+ public HTTPS JPEG URLs, comma separated (4:5 or 1:1)
     META_TEST_VIDEO_URL                     a public HTTPS MP4 (9:16, 5–60 s) for reels and videos
   The posts it makes are real (on the test Page/account); delete them afterwards if you like. */
import { describe, expect, it } from "vitest";
import { manifest as facebookManifest } from "@contentbee/shared/platforms/facebook/manifest";
import { manifest as instagramManifest } from "@contentbee/shared/platforms/instagram/manifest";
import type { ConnectedAccount, Format, MediaRef, PlatformAdapter, PlatformManifest, PlatformPost } from "@contentbee/shared/platforms/types";
import { createMetaAdapters } from "../index";

const env = process.env;
const ready = !!(env.META_APP_ID && env.META_APP_SECRET && env.META_TEST_PAGE_ID && env.META_TEST_PAGE_TOKEN && env.META_TEST_IG_ID && env.META_TEST_IMAGE_URLS && env.META_TEST_VIDEO_URL);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!ready)("@live Meta Graph API on the owner's test Page and Instagram account", () => {
  const [facebook, instagram] = ready ? createMetaAdapters({ appId: env.META_APP_ID!, appSecret: env.META_APP_SECRET!, appOrigin: "https://localhost.invalid", graphVersion: env.META_GRAPH_VERSION }) : [];
  const images = (env.META_TEST_IMAGE_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const account = (m: PlatformManifest, id: string): ConnectedAccount => ({
    id,
    platform: m.id,
    name: "Live test",
    handle: "",
    accountType: m.accountTypes[0],
    followers: 0,
    token: { state: "ok", expiresAt: null },
    secret: { access: env.META_TEST_PAGE_TOKEN! },
  });
  const post = (m: PlatformManifest, format: Format): PlatformPost => {
    const img = (url: string, i: number): MediaRef => ({ kind: "image", ratio: "4:5", sizeMB: 1, type: "jpeg", mediaId: `live-img-${i}`, url });
    const media: MediaRef[] =
      format === "text" ? [] : format === "carousel" ? images.slice(0, 3).map(img) : format === "video" || format === "reel" ? [{ kind: "video", ratio: "9:16", sizeMB: 10, type: "mp4", durationSec: 10, mediaId: "live-vid", url: env.META_TEST_VIDEO_URL! }] : [img(images[0], 0)];
    return { id: `live-${format}`, platform: m.id, format, caption: `ContentBee live test (${format}) ${new Date().toISOString()}`, media };
  };

  /** The engine's path with real waits: prepare, upload + processing, publish, then status until published. */
  async function publish(a: PlatformAdapter, p: PlatformPost, acct: ConnectedAccount) {
    const jobKey = `live-${p.platform}-${p.format}-${Date.now()}`;
    const prepared = await a.prepareMedia(p);
    let upload;
    if (a.upload) {
      const u = await a.upload(p, prepared, acct, jobKey);
      if (!u.ok) throw new Error(`upload refused: ${u.errorClass} ${u.code} ${u.reason}`);
      upload = u.upload;
      for (let i = 0; a.uploadStatus; i++) {
        const st = await a.uploadStatus(upload, acct);
        if (st.state === "ready") break;
        if (st.state === "failed" || st.state === "expired") throw new Error(`upload ${st.state}: ${st.reason}`);
        if (i > 60) throw new Error("processing took over 5 minutes");
        await sleep(5_000);
      }
    }
    const r = await a.publish(p, acct, jobKey, { prepared, ...(upload ? { upload } : {}) });
    if (!r.ok) throw new Error(`publish refused: ${r.errorClass} ${r.code} ${r.reason}`);
    for (let i = 0; ; i++) {
      const st = await a.status(r.publishId, acct);
      if (st === "published") break;
      if (st === "failed") throw new Error("Meta says the post failed");
      if (i > 60) throw new Error("the post never finished");
      await sleep(5_000);
    }
    expect(r.url).toMatch(/^https:\/\//);
    return r;
  }

  const fb = () => account(facebookManifest, env.META_TEST_PAGE_ID!);
  const ig = () => account(instagramManifest, env.META_TEST_IG_ID!);

  for (const format of ["text", "image", "carousel", "video", "reel"] as Format[]) {
    if (!facebookManifest.formats.includes(format)) continue;
    it(`Facebook: ${format}`, async () => {
      const r = await publish(facebook, post(facebookManifest, format), fb());
      expect(await facebook.metrics(r.publishId, fb())).toBeTruthy();
    });
  }

  for (const format of ["image", "carousel", "reel"] as Format[]) {
    it(`Instagram: ${format}`, async () => {
      const r = await publish(instagram, post(instagramManifest, format), ig());
      expect(await instagram.metrics(r.publishId, ig())).toBeTruthy();
    });
  }

  it("Instagram's live posting allowance is readable", async () => {
    const q = await instagram.quota!(ig());
    expect(q?.limit).toBeGreaterThan(0);
    expect(q?.used).toBeGreaterThanOrEqual(0);
  });

  // (B10) Read only: yesterday's account numbers. Test accounts with no followers really are all 0s (checked by hand
  // against the raw Graph answers on 2026-12-15), so this checks the shape, not the size.
  it("account metrics: yesterday's numbers for the Page and the Instagram account", async () => {
    const to = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
    const from = new Date(to.getTime() - 864e5);
    const page = await facebook.accountMetrics!(fb(), from, to);
    const insta = await instagram.accountMetrics!(ig(), from, to);
    console.log("live account metrics", JSON.stringify({ facebook: page, instagram: insta }));
    for (const m of [page, insta]) for (const k of ["followers", "reach", "engagement", "linkClicks"] as const) expect(m[k]).toBeGreaterThanOrEqual(0);
  });

  it("the Page token is healthy", async () => {
    expect((await facebook.refresh(fb())).state).toBe("ok");
  });
});
