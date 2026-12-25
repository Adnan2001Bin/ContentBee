/* (X1) The browser route's pure rules: the extension protocol (strict, versioned messages; only platform URLs), pairing
   codes, route choice, error outcomes (after the post button = unknown), presence and the page's numbers. */
import { describe, expect, it } from "vitest";
import {
  ClientMsg, Job, PLATFORM_HOSTS, PROTOCOL_VERSION, ServerMsg, formatPairCode, isAvatarUrl, isPlatformUrl, normalisePairCode, parseClient, parseResult, parseServer, versionAtLeast,
} from "../browser-protocol";
import { browserPlatforms, deviceOnline, deviceOutdated, errorOutcome, isWaitCode, metricsFromPage, platformRoute, routeOf, waitText } from "../browser-route";
import { browserTexts, fill } from "../browser-texts";
import { registry } from "../../platforms/registry";

const UUID = "01a298f2-2de8-718c-9e6c-f4aebf2ee44c";
const job = (body: unknown) => ({ jobId: UUID, key: "k1", workspaceId: UUID, expiresAt: "2026-04-06T15:00:00.000Z", body });

describe("protocol", () => {
  it("hello, results and errors parse; unknown fields, kinds and codes don't", () => {
    expect(parseClient(JSON.stringify({ t: "hello", v: PROTOCOL_VERSION, token: "x".repeat(43), ext: { version: "1.0.0", browser: "brave" } }))?.t).toBe("hello");
    expect(parseClient(JSON.stringify({ t: "hello", v: 1, token: "x".repeat(43), ext: { version: "1.0.0", browser: "brave" }, cookies: "a=b" }))).toBeNull();
    expect(parseClient("not json")).toBeNull();
    expect(parseClient(JSON.stringify({ t: "screenshot", data: "…" }))).toBeNull();
    const err = ClientMsg.parse({ t: "error", jobId: UUID, code: "ui_changed", message: "The post button wasn't found." });
    expect(err).toMatchObject({ stage: "before_submit" });
    expect(() => ClientMsg.parse({ t: "error", jobId: UUID, code: "made_up", message: "x" })).toThrow();
    expect(() => ClientMsg.parse({ t: "error", jobId: UUID, code: "internal", message: "x".repeat(301) })).toThrow();
  });

  it("only four job kinds; metrics only read platform URLs; publish carries media tokens, not URLs", () => {
    expect(Job.safeParse(job({ kind: "ping" })).success).toBe(true);
    expect(Job.safeParse(job({ kind: "eval", code: "alert(1)" })).success).toBe(false);
    expect(Job.safeParse(job({ kind: "readMetrics", platform: "facebook", account: { id: "1", name: "P" }, postId: "1", url: "https://www.facebook.com/1/posts/2" })).success).toBe(true);
    expect(Job.safeParse(job({ kind: "readMetrics", platform: "facebook", account: { id: "1", name: "P" }, postId: "1", url: "https://evil.example/posts/2" })).success).toBe(false);
    expect(Job.safeParse(job({ kind: "publish", platform: "facebook", account: { id: "1", name: "P" }, format: "text", caption: "Hi", media: [], mode: "post" })).success).toBe(true);
    expect(Job.safeParse(job({ kind: "publish", platform: "facebook", account: { id: "1", name: "P" }, format: "text", caption: "Hi", media: [{ url: "https://x" }], mode: "post" })).success).toBe(false);
    expect(parseServer(JSON.stringify({ t: "job", job: job({ kind: "ping" }) }))?.t).toBe("job");
    expect(ServerMsg.safeParse({ t: "update_required", min: "1.2.0" }).success).toBe(true);
  });

  it("platform and avatar URLs: https on the platform's own hosts only", () => {
    expect(isPlatformUrl("https://www.facebook.com/x")).toBe(true);
    expect(isPlatformUrl("https://www.instagram.com/p/abc/", "instagram")).toBe(true);
    expect(isPlatformUrl("https://www.instagram.com/p/abc/", "facebook")).toBe(false);
    expect(isPlatformUrl("http://www.facebook.com/x")).toBe(false);
    expect(isPlatformUrl("https://facebook.com.evil.example/x")).toBe(false);
    expect(isPlatformUrl("https://user:pw@www.facebook.com/x")).toBe(false);
    expect(isAvatarUrl("https://scontent-lhr8-1.xx.fbcdn.net/a.jpg")).toBe(true);
    expect(isAvatarUrl("https://evil.example/a.jpg")).toBe(false);
    for (const hosts of Object.values(PLATFORM_HOSTS)) for (const h of hosts) expect(h).toMatch(/(^|\.)(facebook|instagram|linkedin)\.com$/);
  });

  it("answers are checked per kind; bad avatars are dropped, not stored", () => {
    expect(parseResult("publish", { found: true, url: "https://www.facebook.com/1/posts/2" })).toMatchObject({ found: true });
    expect(parseResult("readMetrics", { views: 10, likes: 2 })).toMatchObject({ views: 10 });
    expect(parseResult("readMetrics", { likes: -1 })).toBeNull();
    const a = parseResult("listAccounts", { accounts: [{ platform: "facebook", id: "1", name: "P", avatarUrl: "https://evil.example/a.jpg" }, { platform: "instagram", id: "2", name: "Q", avatarUrl: null }], loggedIn: { facebook: true } });
    expect(a?.accounts.map((x) => x.avatarUrl)).toEqual([undefined, undefined]);
    expect(parseResult("listAccounts", { accounts: [], loggedIn: {}, cookies: "x" })).toBeNull();
  });

  it("a Facebook Page's asset id travels from the scan to the publish job (optional, an id only)", () => {
    expect(parseResult("listAccounts", { accounts: [{ platform: "facebook", id: "61597200884481", name: "P", assetId: "1572867569237945" }], loggedIn: { facebook: true } })?.accounts[0].assetId).toBe("1572867569237945");
    expect(parseResult("listAccounts", { accounts: [{ platform: "facebook", id: "1", name: "P", assetId: "x/../y" }], loggedIn: {} })).toBeNull();
    const pub = (account: unknown) => job({ kind: "publish", platform: "facebook", account, format: "text", caption: "Hi", media: [], mode: "post" });
    expect(Job.safeParse(pub({ id: "61597200884481", name: "P", assetId: "1572867569237945" })).success).toBe(true);
    expect(Job.safeParse(pub({ id: "61597200884481", name: "P" })).success).toBe(true);
    expect(Job.safeParse(pub({ id: "1", name: "P", assetId: "" })).success).toBe(false);
  });

  it("versions compare by number", () => {
    expect(versionAtLeast("1.2.10", "1.2.9")).toBe(true);
    expect(versionAtLeast("1.0.0", "1.0.0")).toBe(true);
    expect(versionAtLeast("0.9.9", "1.0.0")).toBe(false);
    expect(deviceOutdated("0.9.0", "1.0.0")).toBe(true);
    expect(deviceOutdated("", "1.0.0")).toBe(true);
  });
});

describe("pairing codes", () => {
  it("format and what people type", () => {
    expect(formatPairCode("ABCD2345")).toBe("CB-ABCD-2345");
    expect(normalisePairCode("CB-ABCD-2345")).toBe("ABCD2345");
    expect(normalisePairCode("cb abcd 2345")).toBe("ABCD2345");
    expect(normalisePairCode("abcd-2345")).toBe("ABCD2345");
    expect(normalisePairCode("CBCD2345")).toBe("CBCD2345"); // a code starting with C B, typed without the prefix
    expect(normalisePairCode("CB-CBCD-2345")).toBe("CBCD2345");
    expect(normalisePairCode("ABCD-234O")).toBeNull(); // O and 0, I and 1 are never used
    expect(normalisePairCode("ABC")).toBeNull();
  });
});

describe("route rules", () => {
  it("the workspace's setting, else the server default; only plug-ins that declare the browser route", () => {
    expect(routeOf(null, "api")).toBe("api");
    expect(routeOf(undefined, "browser")).toBe("browser");
    expect(routeOf("browser", "api")).toBe("browser");
    expect(routeOf("nonsense", "api")).toBe("api");
    for (const m of registry.list()) {
      const declared = (m.routes ?? []).includes("browser") && (m.status === "enabled" || m.status === "beta");
      expect(browserPlatforms().includes(m.id), m.id).toBe(declared);
      expect(platformRoute(m.id, "browser")).toBe((m.routes ?? []).includes("browser") ? "browser" : "api");
      // (LI1) a plug-in without the workspace's route keeps its own (never a made-up official connection)
      expect(platformRoute(m.id, "api")).toBe((m.routes ?? ["api"]).includes("api") ? "api" : "browser");
    }
    expect(platformRoute("facebook", "api")).toBe("api");
  });

  it("error outcomes: after the post button it's unknown (look first); page changes are permanent; busy is transient", () => {
    const o = { platform: "facebook", account: "Test Page" };
    expect(errorOutcome("timeout", "after_submit", o).cls).toBe("unknown");
    expect(errorOutcome("ui_changed", "after_submit", o).cls).toBe("unknown");
    expect(errorOutcome("ui_changed", "before_submit", o)).toMatchObject({ cls: "permanent" });
    expect(errorOutcome("ui_changed", "before_submit", o).reason).toMatch(/Facebook's page looked different/);
    expect(errorOutcome("wrong_account", null, o).reason).toContain("Test Page");
    expect(errorOutcome("busy", null, o).cls).toBe("transient");
    expect(errorOutcome("upload_failed", null, o).cls).toBe("transient");
    expect(isWaitCode("browser_offline")).toBe(true);
    expect(isWaitCode("ui_changed")).toBe(false);
    expect(waitText("account_not_in_browser", o)).toMatch(/Test Page on Facebook/);
  });

  it("every error code has a sentence, in plain words, with the platform from the registry", () => {
    const t = browserTexts("en");
    for (const [k, v] of Object.entries(t.errors)) {
      expect(v.length, k).toBeGreaterThan(10);
      expect(fill(v, { platform: "X", account: "Y" })).not.toMatch(/\{\w+\}/);
    }
    expect(browserTexts("xx-YY")).toBe(t); // unknown languages fall back to English
  });

  it("tells people about the browser's debugging bar (debugger mode, 2026-12-22)", () => {
    expect(browserTexts("en").debuggerNotice).toMatch(/started debugging this browser/);
    expect(browserTexts("en").debuggerNotice).toMatch(/normal/);
  });

  it("presence: connected and seen within a minute", () => {
    const now = Date.parse("2026-04-06T15:00:00Z");
    expect(deviceOnline({ connected: true, lastSeenAt: "2026-04-06T14:59:30Z" }, now)).toBe(true);
    expect(deviceOnline({ connected: true, lastSeenAt: "2026-04-06T14:58:00Z" }, now)).toBe(false);
    expect(deviceOnline({ connected: false, lastSeenAt: "2026-04-06T14:59:59Z" }, now)).toBe(false);
    expect(deviceOnline({ connected: true, lastSeenAt: "2026-04-06T14:59:59Z", revokedAt: "2026-04-06T14:00:00Z" }, now)).toBe(false);
  });

  it("the page's numbers: views stand in for reach; missing numbers are 0", () => {
    expect(metricsFromPage({ views: 120, likes: 9 })).toEqual({ reach: 120, likes: 9, comments: 0, shares: 0, saves: 0 });
    expect(metricsFromPage({ reach: 50, views: 120 })).toMatchObject({ reach: 50 });
  });
});
