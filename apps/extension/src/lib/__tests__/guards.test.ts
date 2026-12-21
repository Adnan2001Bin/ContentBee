import { AVATAR_HOSTS, isAvatarUrl, isPlatformUrl, PLATFORM_HOSTS, type Job } from "@contentbee/shared/rules/browser-protocol";
import { describe, expect, it } from "vitest";
import { assertPlatformUrl, refuseJob } from "../guards";
import { avatarOk, AVATAR, HOSTS, onPlatform } from "../hosts";

const now = Date.parse("2026-12-21T10:00:00Z");
const base = { jobId: "j1", key: "k1", workspaceId: "0193f0a0-0000-7000-8000-000000000001", expiresAt: "2026-12-21T11:00:00Z" };
const account = { id: "100200300", name: "Bee Bakery", handle: "" };
const media = (kind: "image" | "video") => ({ token: "t".repeat(30), kind, mime: kind === "video" ? "video/mp4" : "image/jpeg", name: "x" });
const publish = (o: Partial<Extract<Job["body"], { kind: "publish" }>>): Job => ({ ...base, body: { kind: "publish", platform: "facebook", account, format: "image", caption: "Hi", media: [media("image")], mode: "post", ...o } });

describe("refuseJob", () => {
  it("passes a normal post", () => expect(refuseJob(publish({}), now)).toBeNull());
  it("refuses an expired job", () => expect(refuseJob({ ...publish({}), expiresAt: "2026-12-21T09:00:00Z" }, now)?.code).toBe("expired"));
  it("refuses formats the drivers don't do", () => {
    expect(refuseJob(publish({ format: "story" }), now)?.code).toBe("unsupported_format");
    expect(refuseJob(publish({ platform: "instagram", format: "text", media: [] }), now)?.code).toBe("unsupported_format");
  });
  it("refuses a media post without media, a reel without a video, and > 10 on Instagram", () => {
    expect(refuseJob(publish({ media: [] }), now)?.code).toBe("media_unsupported");
    expect(refuseJob(publish({ format: "reel", media: [media("image")] }), now)?.code).toBe("media_unsupported");
    expect(refuseJob(publish({ platform: "instagram", format: "carousel", media: Array.from({ length: 11 }, () => media("image")) }), now)?.code).toBe("media_unsupported");
  });
  it("allows a check without media", () => expect(refuseJob(publish({ mode: "check", media: [] }), now)).toBeNull());
  it("refuses a metrics URL off the platform", () => {
    const j: Job = { ...base, body: { kind: "readMetrics", platform: "facebook", account, postId: "1", url: "https://www.instagram.com/p/abc/" } };
    expect(refuseJob(j, now)?.code).toBe("internal");
  });
});

describe("URL guards", () => {
  it("only opens the platform's own https hosts", () => {
    expect(assertPlatformUrl("https://www.facebook.com/100200300", "facebook")).toBeTruthy();
    for (const bad of ["http://www.facebook.com/x", "https://evil.example/x", "https://www.facebook.com.evil.example/", "https://user:pw@www.facebook.com/", "https://www.facebook.com:8443/"]) {
      expect(() => assertPlatformUrl(bad, "facebook")).toThrow();
    }
    expect(() => assertPlatformUrl("https://www.instagram.com/p/x/", "facebook")).toThrow();
  });
  it("the in-page copy of the hosts agrees with the protocol", () => {
    expect(HOSTS).toEqual(PLATFORM_HOSTS);
    expect(AVATAR.map(String)).toEqual(AVATAR_HOSTS.map(String));
    const urls = ["https://www.facebook.com/a", "https://m.facebook.com/a", "http://facebook.com/", "https://www.instagram.com/p/x/", "https://x.example/", "https://www.facebook.com:1/"];
    for (const u of urls) {
      expect(onPlatform(u, "facebook")).toBe(isPlatformUrl(u, "facebook"));
      expect(onPlatform(u, "instagram")).toBe(isPlatformUrl(u, "instagram"));
    }
    for (const u of ["https://scontent.xx.fbcdn.net/a.jpg", "https://scontent-lhr8-1.cdninstagram.com/a.jpg", "https://evil.example/a.jpg", "http://x.fbcdn.net/a"]) expect(avatarOk(u)).toBe(isAvatarUrl(u));
  });
});
