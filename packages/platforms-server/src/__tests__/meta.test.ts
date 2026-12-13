/* Facebook and Instagram plug-ins against recorded Graph responses: the login, the formats' calls, the container flow,
   findExisting, the live publishing limit, error classes, token checks, metrics and signed requests. */
import { describe, expect, it } from "vitest";
import { manifest as facebookManifest } from "@contentbee/shared/platforms/facebook/manifest";
import { manifest as instagramManifest } from "@contentbee/shared/platforms/instagram/manifest";
import { runPublishFlow, samplePost } from "@contentbee/shared/platforms/testing/contract-suite";
import { RATE_LIMITED } from "@contentbee/shared/rules/publishing";
import { createMetaAdapters, GraphError, mapGraphError, metaRedirectUri, signRequest, verifySignedRequest } from "../index";
import { FAKE_APP, FAKE_IDS, fakeAccount, fakeMeta, TEST_ORIGIN } from "../testing";

const fbAcct = () => fakeAccount("facebook");
const igAcct = () => fakeAccount("instagram");

describe("the Meta login", () => {
  it("sends people to Meta's own dialog with our state, the redirect for the platform and the manifest's scopes", async () => {
    const { facebook, instagram } = fakeMeta();
    const fb = await facebook.connect("ws1");
    const u = new URL(fb.redirectUrl);
    expect(u.origin + u.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(u.searchParams.get("client_id")).toBe(FAKE_APP.appId);
    expect(u.searchParams.get("state")).toBe(fb.state);
    expect(fb.state).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes
    expect(u.searchParams.get("redirect_uri")).toBe(`${TEST_ORIGIN}/app/oauth/facebook`);
    expect(u.searchParams.get("scope")!.split(",")).toEqual(facebookManifest.oauth.scopes);
    const ig = new URL((await instagram.connect("ws1")).redirectUrl);
    expect(ig.searchParams.get("redirect_uri")).toBe(metaRedirectUri(TEST_ORIGIN, "instagram"));
    expect(ig.searchParams.get("scope")!.split(",")).toEqual(instagramManifest.oauth.scopes);
    expect((await facebook.connect("ws1")).state).not.toBe(fb.state);
  });

  it("uses a Login for Business configuration instead of scopes when one is set", async () => {
    const [fb] = createMetaAdapters({ ...FAKE_APP, appOrigin: TEST_ORIGIN, loginConfigId: "cfg-123", fetch: fakeMeta().graph.fetch });
    const u = new URL((await fb.connect("ws1")).redirectUrl);
    expect(u.searchParams.get("config_id")).toBe("cfg-123");
    expect(u.searchParams.has("scope")).toBe(false);
  });

  it("exchanges the code on the server for a long-lived token and lists the Pages the person can post to", async () => {
    const { graph, facebook } = fakeMeta();
    const { state } = await facebook.connect("ws1");
    const pages = await facebook.handleCallback("AQB-code", state);
    expect(pages.map((p) => p.id)).toEqual(["200000000000001", "200000000000002"]); // the ANALYZE-only Page is left out
    expect(pages[0]).toMatchObject({ platform: "facebook", name: "Fashion Store Test Page", handle: "@fashionstoretest", accountType: "page", followers: 1840, token: { state: "ok", expiresAt: null }, secret: { access: "PAGE-TOKEN-1" }, ownerId: FAKE_IDS.user });
    const exchanges = graph.calls.filter((c) => c.path.endsWith("/oauth/access_token"));
    expect(exchanges[0].params).toMatchObject({ code: "AQB-code", redirect_uri: `${TEST_ORIGIN}/app/oauth/facebook`, client_secret: FAKE_APP.appSecret });
    expect(exchanges[1].params).toMatchObject({ grant_type: "fb_exchange_token", fb_exchange_token: "SHORT-USER-TOKEN" });
    // every call made with a token carries its appsecret_proof
    for (const c of graph.calls.filter((x) => x.params.access_token)) expect(c.params.appsecret_proof).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lists only Instagram professional accounts linked to the person's Pages, with the Page's token", async () => {
    const { instagram } = fakeMeta();
    const accounts = await instagram.handleCallback("AQB-code", (await instagram.connect("ws1")).state);
    expect(accounts).toEqual([
      { id: FAKE_IDS.ig, platform: "instagram", name: "Fashion Store", handle: "@fashionstore.test", accountType: "business_profile", followers: 2310, token: { state: "ok", expiresAt: null }, secret: { access: "PAGE-TOKEN-1" }, ownerId: FAKE_IDS.user },
    ]);
  });

  it("treats a refused login and an unticked posting permission as 'not allowed'", async () => {
    const { graph, facebook, instagram } = fakeMeta();
    await expect(facebook.handleCallback("denied", "s")).rejects.toMatchObject({ name: "PermissionDeniedError" });
    graph.decline("instagram_content_publish");
    await expect(instagram.handleCallback("AQB-code", "s")).rejects.toMatchObject({ name: "PermissionDeniedError" });
    expect((await facebook.handleCallback("AQB-code", "s")).length).toBe(2); // Facebook didn't need it
  });

  it("fails a used code without leaking a token in the error", async () => {
    const { facebook } = fakeMeta();
    const err = await facebook.handleCallback("bad-code", "s").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GraphError);
    expect(String((err as Error).message)).not.toMatch(/TOKEN|secret/i);
  });

  it("checks a stored token with debug_token (Page tokens have no end date)", async () => {
    const { graph, facebook } = fakeMeta();
    expect(await facebook.refresh(fbAcct())).toEqual({ state: "ok", expiresAt: null });
    graph.invalidate(FAKE_IDS.pageToken);
    expect((await facebook.refresh(fbAcct())).state).toBe("expired");
    expect((await facebook.refresh({ ...fbAcct(), secret: undefined })).state).toBe("expired");
    const dbg = graph.calls.find((c) => c.path.endsWith("/debug_token"))!;
    expect(dbg.params.access_token).toBe(`${FAKE_APP.appId}|${FAKE_APP.appSecret}`);
  });
});

describe("Facebook publishing", () => {
  it("posts a carousel as unpublished photos attached to one feed post", async () => {
    const { graph, facebook } = fakeMeta();
    const post = samplePost(facebookManifest, "carousel");
    const { result, upload } = await runPublishFlow(facebook, post, fbAcct(), "k1");
    expect(result.ok).toBe(true);
    const photos = graph.calls.filter((c) => c.path.endsWith(`/${FAKE_IDS.page}/photos`));
    expect(photos.map((c) => [c.params.url, c.params.published])).toEqual(post.media.map((m) => [m.url, "false"]));
    const feed = graph.calls.find((c) => c.path.endsWith("/feed"))!;
    expect(feed.params.message).toBe(post.caption);
    expect(upload!.parts!.map((id, i) => JSON.parse(feed.params[`attached_media[${i}]`]).media_fbid)).toEqual(upload!.parts);
    expect(graph.posts).toHaveLength(1);
  });

  it("publishes a reel in three phases, handing Meta the file's link, and waits for processing", async () => {
    const { graph, facebook } = fakeMeta({ videoPolls: 2 });
    const post = samplePost(facebookManifest, "reel");
    const { result } = await runPublishFlow(facebook, post, fbAcct(), "k2");
    expect(result).toMatchObject({ ok: true, url: expect.stringContaining("/reel/") });
    const phases = graph.calls.filter((c) => c.path.endsWith("/video_reels")).map((c) => c.params.upload_phase);
    expect(phases).toEqual(["start", "finish"]);
    const up = graph.calls.find((c) => c.host === "rupload.facebook.com")!;
    expect(up.headers.file_url).toBe(post.media[0].url);
    expect(up.headers.authorization).toBe(`OAuth ${FAKE_IDS.pageToken}`);
    expect(graph.calls.find((c) => c.params.upload_phase === "finish")!.params).toMatchObject({ video_state: "PUBLISHED", description: post.caption });
  });

  it("finds the post an earlier call made (no idempotency key on Facebook) and nothing for another text", async () => {
    const { graph, facebook } = fakeMeta();
    const post = samplePost(facebookManifest, "text", "Spring sale starts today");
    const calledAt = new Date().toISOString();
    const first = await facebook.publish(post, fbAcct(), "k3");
    const found = await facebook.findExisting!(post, fbAcct(), "k3", { calledAt });
    expect(found).toMatchObject({ ok: true, idempotent: true, publishId: first.ok ? first.publishId : "?" });
    expect(await facebook.findExisting!({ ...post, caption: "Something else" }, fbAcct(), "k4", { calledAt })).toBeNull();
    expect(graph.posts).toHaveLength(1);
  });

  it("needs a public link for every file", async () => {
    const { facebook } = fakeMeta();
    const post = samplePost(facebookManifest, "image");
    await expect(facebook.prepareMedia({ ...post, media: [{ ...post.media[0], url: undefined }] })).rejects.toThrow(/no public link/);
  });

  it("reads reactions, comments, shares and unique viewers", async () => {
    const { facebook } = fakeMeta();
    expect(await facebook.metrics(`${FAKE_IDS.page}_1`, fbAcct())).toEqual({ reach: 2310, likes: 57, comments: 6, shares: 3, saves: 0 });
  });
});

describe("Instagram publishing (containers)", () => {
  it("creates the container in Upload, waits for FINISHED, then publishes that container", async () => {
    const { graph, instagram } = fakeMeta({ containerPolls: 3 });
    const post = samplePost(instagramManifest, "reel");
    const { result, upload } = await runPublishFlow(instagram, post, igAcct(), "k1");
    expect(result).toMatchObject({ ok: true, url: expect.stringContaining("instagram.com/p/") });
    expect(graph.calls.find((c) => c.path.endsWith(`/${FAKE_IDS.ig}/media`))!.params).toMatchObject({ media_type: "REELS", video_url: post.media[0].url, caption: post.caption });
    expect(graph.calls.filter((c) => c.params.fields === "status_code,status")).toHaveLength(4);
    expect(graph.calls.find((c) => c.path.endsWith("/media_publish"))!.params.creation_id).toBe(upload!.ref);
  });

  it("builds a carousel from child containers", async () => {
    const { graph, instagram } = fakeMeta();
    const post = samplePost(instagramManifest, "carousel");
    const { result, upload } = await runPublishFlow(instagram, post, igAcct(), "k2");
    expect(result.ok).toBe(true);
    const made = graph.calls.filter((c) => c.path.endsWith("/media"));
    expect(made.slice(0, -1).every((c) => c.params.is_carousel_item === "true" && !c.params.caption)).toBe(true);
    expect(made.at(-1)!.params).toMatchObject({ media_type: "CAROUSEL", children: upload!.parts!.join(","), caption: post.caption });
  });

  it("reuses a published container after a crash instead of posting again", async () => {
    const { graph, instagram } = fakeMeta();
    const post = samplePost(instagramManifest, "image");
    const calledAt = new Date().toISOString();
    const { result, upload } = await runPublishFlow(instagram, post, igAcct(), "k3");
    const found = await instagram.findExisting!(post, igAcct(), "k3", { upload, calledAt });
    expect(found).toMatchObject({ ok: true, idempotent: true, publishId: result.ok ? result.publishId : "?" });
    // a container that was never published: safe to publish it now
    const fresh = await instagram.upload!(post, await instagram.prepareMedia(post), igAcct(), "k4");
    expect(await instagram.findExisting!(post, igAcct(), "k4", { upload: fresh.ok ? fresh.upload : undefined, calledAt })).toBeNull();
    expect(graph.igMedia).toHaveLength(1);
  });

  it("reports a container error, an expired container and media that isn't ready", async () => {
    const { graph, instagram } = fakeMeta();
    const post = samplePost(instagramManifest, "reel");
    const up = await instagram.upload!(post, await instagram.prepareMedia(post), igAcct(), "k5");
    if (!up.ok) throw new Error("upload failed");
    graph.setContainer(up.upload.ref, "ERROR");
    expect(await instagram.uploadStatus!(up.upload, igAcct())).toMatchObject({ state: "failed", code: "container_error" });
    graph.setContainer(up.upload.ref, "EXPIRED");
    expect(await instagram.uploadStatus!(up.upload, igAcct())).toMatchObject({ state: "expired" });
    graph.setContainer(up.upload.ref, "IN_PROGRESS");
    expect(await instagram.publish(post, igAcct(), "k5", { upload: up.upload })).toMatchObject({ ok: false, errorClass: "transient", code: "media_not_ready" });
  });

  it("reads the live publishing limit, and waits an hour when Meta says it is used up", async () => {
    const { graph, instagram } = fakeMeta();
    expect(await instagram.quota!(igAcct())).toEqual({ used: 2, limit: 50 });
    const post = samplePost(instagramManifest, "image");
    const up = await instagram.upload!(post, await instagram.prepareMedia(post), igAcct(), "k6");
    graph.setQuotaUsage(50);
    const r = await instagram.publish(post, igAcct(), "k6", { upload: up.ok ? up.upload : undefined });
    expect(r).toMatchObject({ ok: false, errorClass: "transient", code: RATE_LIMITED.account, retryAfterMs: 3_600_000 });
  });

  it("reads reach, likes, comments, shares and saves, and falls back to counts for a carousel", async () => {
    const { graph, instagram } = fakeMeta();
    expect(await instagram.metrics("17900000000000001", igAcct())).toEqual({ reach: 1842, likes: 131, comments: 12, shares: 7, saves: 23 });
    graph.failNext(/\/insights$/, "error_permission");
    expect(await instagram.metrics("17900000000000002", igAcct())).toEqual({ reach: 0, likes: 40, comments: 3, shares: 0, saves: 0 });
  });
});

describe("Graph errors → the engine's classes", () => {
  const g = (status: number, code: number | null, subcode: number | null = null, retryAfterMs: number | null = null) => new GraphError(status, code, subcode, null, "x", retryAfterMs);
  it.each([
    ["expired token", g(400, 190, 463), "auth", "token_expired"],
    ["password changed", g(400, 190, 460), "auth", "token_invalid"],
    ["permission removed", g(403, 200), "auth", "permission_missing"],
    ["Page rate limit", g(400, 80001, null, 420_000), "transient", RATE_LIMITED.account],
    ["app rate limit", g(400, 4), "transient", RATE_LIMITED.app],
    ["temporary", g(503, 2), "transient", "graph_2"],
    ["server error without a body", g(502, null), "transient", "http_502"],
    ["aspect ratio", g(400, 36003, 2207009), "permanent", "media_ratio"],
    ["duplicate", g(400, 506), "permanent", "duplicate"],
    ["container expired", g(400, 24, 2207008), "transient", "upload_expired"],
  ])("%s", (_label, err, cls, code) => {
    expect(mapGraphError(err)).toMatchObject({ errorClass: cls, code });
  });

  it("takes the wait from X-Business-Use-Case-Usage (minutes)", async () => {
    const { graph, facebook } = fakeMeta();
    graph.failNext(/\/feed$/, "error_page_rate_limit", { headers: { "X-Business-Use-Case-Usage": JSON.stringify({ [FAKE_IDS.page]: [{ type: "pages", call_count: 100, total_cputime: 30, total_time: 40, estimated_time_to_regain_access: 7 }] }) } });
    const r = await facebook.publish(samplePost(facebookManifest, "text"), fbAcct(), "k");
    expect(r).toMatchObject({ ok: false, errorClass: "transient", code: RATE_LIMITED.account, retryAfterMs: 7 * 60_000 });
    if (!r.ok) expect(r.reason).toMatch(/slow down/);
  });

  it("says a refused post in the owner's words and never echoes the token", async () => {
    const { graph, instagram } = fakeMeta();
    const post = samplePost(instagramManifest, "image");
    graph.failNext(/\/media$/, "error_ig_ratio", { method: "POST" });
    const r = await instagram.upload!(post, await instagram.prepareMedia(post), igAcct(), "k");
    expect(r).toMatchObject({ ok: false, errorClass: "permanent", code: "media_ratio", retryable: false });
    if (!r.ok) {
      expect(r.reason).toBe("Instagram refused the post: the picture's shape (aspect ratio) isn't allowed. Nothing was posted.");
      expect(JSON.stringify(r)).not.toContain(FAKE_IDS.pageToken);
    }
  });

  it("an account without a stored token is an ended login (reconnect)", async () => {
    const { facebook } = fakeMeta();
    expect(await facebook.publish(samplePost(facebookManifest, "text"), { ...fbAcct(), secret: undefined }, "k")).toMatchObject({ ok: false, errorClass: "auth" });
  });
});

describe("signed_request (data deletion, deauthorize)", () => {
  it("accepts Meta's signature and refuses anything else", () => {
    const good = signRequest({ user_id: "10000000000000001", issued_at: 1765600000 }, FAKE_APP.appSecret);
    expect(verifySignedRequest(good, FAKE_APP.appSecret)).toEqual({ userId: "10000000000000001", issuedAt: 1765600000 });
    expect(verifySignedRequest(good, "another-secret")).toBeNull();
    const [sig, payload] = good.split(".");
    const tampered = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "999" })).toString("base64url");
    expect(verifySignedRequest(`${sig}.${tampered}`, FAKE_APP.appSecret)).toBeNull();
    expect(verifySignedRequest(`${sig}.${payload}.x`, FAKE_APP.appSecret)).toBeNull();
    expect(verifySignedRequest(signRequest({ algorithm: "HMAC-SHA1", user_id: "1" }, FAKE_APP.appSecret), FAKE_APP.appSecret)).toBeNull();
    expect(verifySignedRequest("garbage", FAKE_APP.appSecret)).toBeNull();
  });
});
