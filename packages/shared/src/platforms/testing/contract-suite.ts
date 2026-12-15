/* The shared plug-in contract suite (specs/platforms/plugin-contract.md). Every adapter (the mock for all manifests,
   and each real one with recorded responses) runs these same tests. Test-only: imported by *.test.ts files. */
import { describe, expect, it } from "vitest";
import { OAUTH_DENIED_CODE } from "../errors";
import type { ConnectedAccount, Format, MediaRef, PlatformAdapter, PlatformManifest, PlatformPost, PublishResult, UploadRef } from "../types";
import { FORMATS } from "../types";

export type ContractSetup = {
  manifest: PlatformManifest;
  /** A fresh adapter (its platform fake reset). */
  make: () => PlatformAdapter;
  /** A login code the platform accepts. */
  okCode: string;
  /** A connected account with its token; "expired" = a token the platform refuses. */
  account: (state?: "ok" | "expired") => ConnectedAccount;
  /** Makes the platform fail the next publish with a transient error. */
  failNext: (adapter: PlatformAdapter) => void;
  /** The adapter itself refuses a login state used twice (the mock). Real adapters leave that to the engine. */
  checksState?: boolean;
};

const HEX = /^#[0-9a-f]{6}$/i;

/** A valid post in one format: media from the manifest's own limits, each with a public link. */
export function samplePost(m: PlatformManifest, format: Format = m.formats.includes("image") ? "image" : m.formats[0], caption = "Hello from the contract suite #test"): PlatformPost {
  const img = (i: number): MediaRef => ({ kind: "image", ratio: m.media.image?.ratios[0] ?? "1:1", sizeMB: 1, type: m.media.image?.types[0] ?? "jpeg", mediaId: `img-${i}`, url: `https://media.example/img-${i}.jpg` });
  const vid = (): MediaRef => {
    const v = m.media.video;
    return { kind: "video", ratio: v?.ratios[0] ?? "9:16", sizeMB: 1, type: "mp4", durationSec: Math.max(v?.minSec ?? 3, 5), mediaId: "vid-1", url: "https://media.example/vid-1.mp4" };
  };
  const media: MediaRef[] =
    format === "text" ? [] : format === "carousel" ? Array.from({ length: m.media.carousel?.min ?? 2 }, (_, i) => img(i + 1)) : format === "video" || format === "reel" ? [vid()] : [img(1)];
  return { id: `post-${format}`, platform: m.id, format, caption: `${caption} (${format})`, media };
}

/** The engine's path through an adapter (jobs.md §4.2 steps 2–6), for tests. */
export async function runPublishFlow(a: PlatformAdapter, post: PlatformPost, acct: ConnectedAccount, jobKey: string): Promise<{ result: PublishResult; upload?: UploadRef; calledAt: string }> {
  const prepared = await a.prepareMedia(post);
  let upload: UploadRef | undefined;
  if (a.upload) {
    const u = await a.upload(post, prepared, acct, jobKey);
    if (!u.ok) return { result: u, calledAt: new Date().toISOString() };
    upload = u.upload;
    if (a.uploadStatus) {
      for (let i = 0; ; i++) {
        const st = await a.uploadStatus(upload, acct);
        if (st.state === "ready") break;
        if (st.state === "failed" || st.state === "expired") throw new Error(`upload ${st.state}: ${st.reason}`);
        if (i > 20) throw new Error("upload never became ready");
      }
    }
  }
  const calledAt = new Date().toISOString();
  const result = await a.publish(post, acct, jobKey, { prepared, ...(upload ? { upload } : {}) });
  if (result.ok) {
    for (let i = 0; ; i++) {
      const st = await a.status(result.publishId, acct);
      if (st === "published") break;
      if (st === "failed") throw new Error("the platform says the post failed");
      if (i > 20) throw new Error("the post never finished processing");
    }
  }
  return { result, upload, calledAt };
}

export function pluginContract(s: ContractSetup) {
  const m = s.manifest;
  describe(`plug-in contract: ${m.id}`, () => {
    it("has a complete manifest", () => {
      expect(m.name).toBeTruthy();
      expect(m.color).toMatch(HEX);
      expect(m.icon.length).toBeGreaterThan(5);
      expect(["enabled", "beta", "coming_soon", "off"]).toContain(m.status);
      expect(m.formats.length).toBeGreaterThan(0);
      for (const f of m.formats) expect(FORMATS).toContain(f);
      expect(m.accountTypes.length).toBeGreaterThan(0);
      expect(m.text.maxCaption).toBeGreaterThan(0);
      expect(m.oauth.scopes.length).toBeGreaterThan(0);
    });

    it("has a media spec for every media format it lists", () => {
      if (m.formats.some((f) => f === "image" || f === "carousel")) expect(m.media.image).toBeDefined();
      if (m.formats.includes("carousel")) expect(m.media.carousel).toBeDefined();
      if (m.formats.some((f) => f === "video" || f === "reel")) expect(m.media.video).toBeDefined();
    });

    it("records when an enabled platform's limits were checked in the official docs", () => {
      if (m.status === "enabled" && m.id !== "mock") expect(m.docsCheckedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("validates a good post and rejects a too-long caption", () => {
      const a = s.make();
      const post = samplePost(m);
      expect(a.validate(post).issues.filter((i) => i.severity === "error")).toEqual([]);
      expect(a.validate({ ...post, caption: "x".repeat(m.text.maxCaption + 1) }).ok).toBe(false);
    });

    it("connects with an OAuth state, returns the token only in `secret`, and reports a refused permission", async () => {
      const a = s.make();
      const { state, redirectUrl } = await a.connect("ws1");
      expect(state).toBeTruthy();
      expect(redirectUrl).toContain(encodeURIComponent(state));
      const accounts = await a.handleCallback(s.okCode, state);
      expect(accounts.length).toBeGreaterThan(0);
      for (const acc of accounts) {
        expect(acc.platform).toBe(m.id);
        expect(acc.secret?.access).toBeTruthy();
        const { secret, ...rest } = acc;
        expect(JSON.stringify(rest)).not.toContain(secret!.access);
      }
      if (s.checksState) await expect(a.handleCallback(s.okCode, state)).rejects.toThrow(/expired/);
      const second = await a.connect("ws1");
      await expect(a.handleCallback(OAUTH_DENIED_CODE, second.state)).rejects.toMatchObject({ name: "PermissionDeniedError" });
    });

    it.each(m.formats.map((f) => [f]))("publishes a %s post once per job key", async (format) => {
      const a = s.make();
      const post = samplePost(m, format as Format);
      const first = await runPublishFlow(a, post, s.account(), `job-${format}`);
      expect(first.result).toMatchObject({ ok: true, idempotent: false });
      if (!first.result.ok) return;
      expect(first.result.publishId).toBeTruthy();
      // The same job again: the platform's key (or findExisting after a crash) gives back the same post.
      const again = a.findExisting
        ? await a.findExisting(post, s.account(), `job-${format}`, { upload: first.upload, calledAt: first.calledAt })
        : await a.publish(post, s.account(), `job-${format}`, { upload: first.upload });
      expect(again).toMatchObject({ ok: true, idempotent: true, publishId: first.result.publishId });
    });

    it("finds nothing for a job that never published", async () => {
      const a = s.make();
      if (!a.findExisting) return;
      const post = samplePost(m, m.formats.includes("text") ? "text" : m.formats[0], "Never sent");
      expect(await a.findExisting(post, s.account(), "job-never", { calledAt: new Date().toISOString() })).toBeNull();
    });

    it("fails as `auth` for an ended login, and clearly for a transient failure that a retry then fixes", async () => {
      const a = s.make();
      const post = samplePost(m);
      const ended = await runPublishFlow(a, post, s.account("expired"), "job-x");
      expect(ended.result).toMatchObject({ ok: false, errorClass: "auth", retryable: false });
      s.failNext(a);
      const failed = await runPublishFlow(a, post, s.account(), "job-2");
      expect(failed.result).toMatchObject({ ok: false, retryable: true });
      if (!failed.result.ok) {
        expect(failed.result.errorClass ?? "transient").toBe("transient");
        expect(failed.result.reason).toMatch(/Nothing was posted/);
      }
      expect((await runPublishFlow(a, post, s.account(), "job-2")).result.ok).toBe(true);
    });

    it("returns metrics", async () => {
      const a = s.make();
      const { result } = await runPublishFlow(a, samplePost(m), s.account(), "job-m");
      expect(result.ok).toBe(true);
      if (result.ok) expect((await a.metrics(result.publishId, s.account())).reach).toBeGreaterThan(0);
    });

    it("returns a day of account metrics when it has them", async () => {
      const a = s.make();
      if (!a.accountMetrics) return;
      const from = new Date("2026-12-01T00:00:00Z");
      const m = await a.accountMetrics(s.account(), from, new Date(from.getTime() + 864e5));
      for (const k of ["followers", "reach", "engagement", "linkClicks"] as const) expect(m[k]).toBeGreaterThanOrEqual(0);
    });
  });
}
