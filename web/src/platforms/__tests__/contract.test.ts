/* The plug-in contract suite (specs/platforms/plugin-contract.md): every platform, including mock, must pass. */
import { describe, expect, it } from "vitest";
import { createMockAdapter, mockControls, PermissionDeniedError } from "../mock/adapter";
import { registry } from "../registry";
import type { ConnectedAccount, MediaRef, PlatformManifest, PlatformPost } from "../types";
import { FORMATS } from "../types";

const HEX = /^#[0-9a-f]{6}$/i;

function samplePost(m: PlatformManifest): PlatformPost {
  const format = m.formats.includes("image") ? "image" : m.formats[0];
  const media: MediaRef[] = [];
  if (format === "video" || format === "reel") {
    const v = m.media.video;
    media.push({ kind: "video", ratio: v?.ratios[0] ?? "9:16", sizeMB: 1, type: "mp4", durationSec: Math.max(v?.minSec ?? 3, 5) });
  } else if (format !== "text") {
    const i = m.media.image;
    media.push({ kind: "image", ratio: i?.ratios[0] ?? "1:1", sizeMB: 1, type: i?.types[0] ?? "jpeg" });
  }
  return { id: "post-1", platform: m.id, format, caption: "Hello from the contract suite #test", media };
}

function account(m: PlatformManifest, state: "ok" | "expired" = "ok"): ConnectedAccount {
  return { id: "a1", platform: m.id, name: "Test", handle: "@test", accountType: m.accountTypes[0], followers: 1, token: { state, expiresAt: null } };
}

describe.each(registry.all().map((m) => [m.id, m] as const))("plug-in contract: %s", (_id, m) => {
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
    const adapter = createMockAdapter(m);
    const post = samplePost(m);
    expect(adapter.validate(post).issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(adapter.validate({ ...post, caption: "x".repeat(m.text.maxCaption + 1) }).ok).toBe(false);
  });

  it("connects with an OAuth state and reports a refused permission", async () => {
    const adapter = createMockAdapter(m);
    const { state, redirectUrl } = await adapter.connect("ws1");
    expect(redirectUrl).toContain(encodeURIComponent(state));
    const accounts = await adapter.handleCallback("ok", state);
    expect(accounts[0].platform).toBe(m.id);
    await expect(adapter.handleCallback("ok", state)).rejects.toThrow(/expired/);
    const second = await adapter.connect("ws1");
    await expect(adapter.handleCallback(mockControls.deniedCode, second.state)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("publishes once per job key (idempotent)", async () => {
    const adapter = createMockAdapter(m);
    const post = samplePost(m);
    const first = await adapter.publish(post, account(m), "job-1");
    expect(first.ok).toBe(true);
    const again = await adapter.publish(post, account(m), "job-1");
    expect(again).toMatchObject({ ok: true, idempotent: true, publishId: first.publishId });
    expect(await adapter.status(first.publishId)).toBe("published");
  });

  it("fails clearly for an ended login and for a forced failure, then retries", async () => {
    const adapter = createMockAdapter(m);
    const post = samplePost(m);
    expect(await adapter.publish(post, account(m, "expired"), "job-x")).toMatchObject({ ok: false, retryable: false });
    mockControls.failNext.push(m.id);
    const failed = await adapter.publish(post, account(m), "job-2");
    expect(failed).toMatchObject({ ok: false, retryable: true });
    if (!failed.ok) expect(failed.reason).toMatch(/Nothing was posted/);
    expect((await adapter.publish(post, account(m), "job-2")).ok).toBe(true);
  });

  it("returns metrics", async () => {
    expect((await createMockAdapter(m).metrics("ref-1")).reach).toBeGreaterThan(0);
  });
});
