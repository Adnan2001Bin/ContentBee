import { describe, expect, it } from "vitest";
import { ApiError, mockApi as api } from "../api";
import { DEMO_NOW } from "@contentbee/shared/fixtures";
import { enabledPlatformNames } from "@contentbee/shared/rules/registry-text";
import { advanceToNextPublish, expireToken, failNextPublish, resetDemo, useScenario } from "../scenario";
import { getDb, nowWall } from "../state";

describe("mock API: data", () => {
  it("returns the demo workspace, region and clock", async () => {
    const ws = await api.workspace.get();
    expect(ws.name).toBe("Fashion Store");
    expect(ws.region.timezone).toBeTruthy();
    expect((await api.clock.now()).wall).toBe(DEMO_NOW);
  });

  it("returns posts sorted by time and filters them", async () => {
    const all = await api.posts.list();
    expect(all.length).toBeGreaterThan(5);
    expect([...all].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))).toEqual(all);
    const review = await api.posts.list({ status: ["review"] });
    expect(review.length).toBeGreaterThan(0);
    expect(review.every((p) => p.status === "review")).toBe(true);
  });

  it("returns copies, so callers cannot change the store by accident", async () => {
    const ws = await api.workspace.get();
    ws.name = "changed";
    expect((await api.workspace.get()).name).toBe("Fashion Store");
  });

  it("fills platform names into plan and FAQ text from the registry", async () => {
    const billing = await api.billing.get();
    const text = JSON.stringify(billing.plans) + JSON.stringify(await api.faq.list());
    expect(text).not.toMatch(/\{enabledPlatforms\}|\{comingSoonPlatforms\}/);
    expect(text).toContain(enabledPlatformNames());
  });

  it("counts posts for the app shell", async () => {
    const c = await api.posts.counts();
    // A3 fix: the same definition as the approvals page (in review, no changes asked for).
    expect(c.waiting).toBe(getDb().posts.filter((p) => p.status === "review" && !p.changesRequested).length);
    expect(c.waiting).toBeLessThan(getDb().posts.filter((p) => p.status === "review").length);
  });
});

describe("mock API: errors and forced states", () => {
  it("throws a plain-words ApiError for a missing post", async () => {
    await expect(api.posts.get("nope")).rejects.toBeInstanceOf(ApiError);
    await expect(api.posts.get("nope")).rejects.toThrow(/no longer exists/);
  });

  it("forces an error on page data but not on the shell", async () => {
    useScenario.setState({ forced: "error" });
    await expect(api.products.list()).rejects.toThrow(/couldn't load/);
    await expect(api.workspace.get()).resolves.toBeTruthy();
  });

  it("forces empty page data", async () => {
    useScenario.setState({ forced: "empty" });
    expect(await api.products.list()).toEqual([]);
    expect(await api.posts.list()).toEqual([]);
  });

  it("forces a loading state that never resolves", async () => {
    useScenario.setState({ forced: "loading" });
    const settled = await Promise.race([api.campaigns.list().then(() => "settled"), new Promise((r) => setTimeout(() => r("pending"), 30))]);
    expect(settled).toBe("pending");
  });

  it("refuses to approve a post that is not waiting", async () => {
    const published = getDb().posts.find((p) => p.status === "published")!;
    await expect(api.posts.approve(published.id)).rejects.toMatchObject({ code: "conflict" });
  });

  it("reports a refused platform permission in plain words", async () => {
    const { state } = await api.accounts.connect("facebook");
    await expect(api.accounts.completeConnect("facebook", state, "denied")).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("does not connect a coming-soon platform", async () => {
    await expect(api.accounts.connect("tiktok")).rejects.toThrow(/coming soon/);
  });
});

describe("mock API: changes", () => {
  it("approves a post, writes the audit log and survives in the store", async () => {
    const waiting = getDb().posts.find((p) => p.status === "review" && !p.issues?.length)!;
    const before = getDb().audit.length;
    const p = await api.posts.approve(waiting.id);
    expect(p.status).toBe("scheduled");
    expect((await api.posts.get(waiting.id)).status).toBe("scheduled");
    expect(getDb().audit.length).toBe(before + 1);
  });

  it("sends a post back with changes requested", async () => {
    const waiting = getDb().posts.find((p) => p.status === "review")!;
    const p = await api.posts.reject(waiting.id, "Use the blue dress");
    expect(p).toMatchObject({ status: "draft", changesRequested: true });
  });

  it("creates, updates and removes a product", async () => {
    const p = await api.products.create({ name: "Linen shirt", category: "Tops", price: 39, sizes: "S–XL", stock: 12, color: "#cccccc", shape: "tunic", tags: [] });
    expect((await api.products.list())[0].id).toBe(p.id);
    await api.products.update(p.id, { price: 35 });
    expect((await api.products.get(p.id)).price).toBe(35);
    await api.products.remove(p.id);
    await expect(api.products.get(p.id)).rejects.toThrow(/no longer exists/);
    await expect(api.products.create({ name: " ", category: "", price: 1, sizes: "", stock: 0, color: "#000000", shape: "x", tags: [] })).rejects.toMatchObject({ code: "invalid" });
  });

  it("pauses and resumes posting", async () => {
    expect((await api.workspace.pause("forever")).pausedUntil).toBe("forever");
    expect((await api.workspace.resume()).pausedUntil).toBeNull();
  });

  it("resets the demo back to the fixtures", async () => {
    const waiting = getDb().posts.find((p) => p.status === "review" && !p.issues?.length)!;
    await api.posts.approve(waiting.id);
    resetDemo();
    expect((await api.posts.get(waiting.id)).status).toBe("review");
  });
});

describe("scenario controls", () => {
  it("advances the clock to the next publish and publishes it", async () => {
    const start = nowWall();
    const r = await advanceToNextPublish();
    expect(r.message).toBeTruthy();
    // The first call may only finish a post that is already publishing; the next one moves the clock.
    const r2 = await advanceToNextPublish();
    expect(r2.ok).toBe(true);
    expect(nowWall() > start).toBe(true);
    expect(getDb().posts.some((p) => p.status === "published")).toBe(true);
  });

  it("makes the next publish fail with a retryable reason", async () => {
    await advanceToNextPublish(); // finish anything already publishing
    failNextPublish();
    const r = await advanceToNextPublish();
    expect(r.ok).toBe(false);
    const failedJob = getDb().jobs.find((j) => j.state === "failed");
    expect(failedJob).toBeTruthy();
    const retried = await api.publishing.retry(failedJob!.id);
    expect(retried.state).toBe("published");
  });

  it("expires a login: the account needs reconnecting and its upcoming posts wait", async () => {
    const r = expireToken("instagram");
    expect(r.ok).toBe(true);
    const acc = (await api.accounts.list()).find((a) => a.platform === "instagram")!;
    expect(acc.health).toBe("needs_reconnect");
    expect(getDb().posts.some((p) => p.status === "reconnect" && p.platforms.includes("instagram"))).toBe(true);
    await api.accounts.reconnect(acc.id);
    expect((await api.accounts.list()).find((a) => a.id === acc.id)!.health).toBe("connected");
  });
});
