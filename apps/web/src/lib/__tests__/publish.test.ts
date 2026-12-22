import { beforeEach, describe, expect, it } from "vitest";
import { mockApi as api } from "@/mocks/api";
import { expireToken, failNextPublish, resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";

/* F10 (testing.md): mock connect/disconnect; expired token → reconnect; publish succeeds, fails and retries. */

const acc = (p: string) => getDb().accounts.find((a) => a.platform === p);
const post = (id: string) => getDb().posts.find((p) => p.id === id)!;
const firstScheduled = () => getDb().posts.filter((p) => p.status === "scheduled").sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0];

async function connect(platform: "facebook" | "instagram") {
  const { state } = await api.accounts.connect(platform);
  const [a] = await api.accounts.completeConnect(platform, state, "ok");
  return api.accounts.add({ platform, name: a.name, handle: a.handle, accountType: "Page", followers: a.followers, tokenExpiresAt: a.token.expiresAt ?? "" });
}

describe("accounts", () => {
  beforeEach(() => resetDemo());

  it("connects and disconnects through the official-login mock", async () => {
    await api.accounts.disconnect("acc-facebook");
    expect(acc("facebook")).toBeUndefined();
    expect(getDb().audit[0].what).toBe("Disconnected Facebook");
    const added = await connect("facebook");
    expect(added.health).toBe("connected");
    expect(acc("facebook")?.health).toBe("connected");
  });

  it("refusing access connects nothing", async () => {
    const { state } = await api.accounts.connect("instagram");
    await expect(api.accounts.completeConnect("instagram", state, "denied")).rejects.toMatchObject({ code: "permission_denied" });
    expect(acc("instagram")?.health).toBe("expiring");
  });

  it("an expired token puts posts on hold; reconnecting puts them back", async () => {
    const p = firstScheduled();
    const platform = p.platforms[0] as "facebook" | "instagram";
    expireToken(platform);
    expect(acc(platform)?.health).toBe("needs_reconnect");
    expect(post(p.id).status).toBe("reconnect");
    const res = await connect(platform);
    expect(res.back).toContain(p.title);
    expect(post(p.id).status).toBe("scheduled");
    expect(acc(platform)?.health).toBe("connected");
  });

  it("the demo switch shows the token after it ends, and back", async () => {
    await api.accounts.setDemo(true);
    expect(acc("instagram")?.health).toBe("needs_reconnect");
    expect((await api.accounts.demo()).after).toBe(true);
    await api.accounts.setDemo(false);
    expect(acc("instagram")?.health).toBe("expiring");
  });

  it("reconnecting Instagram releases the on-hold lookbook", async () => {
    expect(post("c15").status).toBe("reconnect");
    await connect("instagram");
    expect(post("c15").status).toBe("scheduled");
    expect(getDb().jobs.find((j) => j.id === "job-c15-instagram")?.state).toBe("queued");
  });
});

describe("publishing queue", () => {
  beforeEach(() => resetDemo());

  it("publish now runs and succeeds", async () => {
    const p = firstScheduled();
    await api.publishing.start(p.id);
    expect(post(p.id).status).toBe("publishing");
    expect(getDb().jobs.filter((j) => j.postId === p.id).every((j) => j.state === "publishing" && j.step === 0)).toBe(true);
    expect((await api.publishing.publishNow(p.id)).status).toBe("published");
    expect(getDb().jobs.filter((j) => j.postId === p.id).every((j) => j.state === "published" && j.url)).toBe(true);
  });

  it("a failed publish can be retried", async () => {
    const p = firstScheduled();
    failNextPublish("*");
    expect((await api.publishing.publishNow(p.id)).status).toBe("failed");
    const job = getDb().jobs.find((j) => j.postId === p.id && j.state === "failed")!;
    const res = await api.publishing.retry(job.id, { smallerImage: true });
    expect(res.state).toBe("published");
    expect(res.attempts.length).toBe(2);
    expect(post(p.id).status).toBe("published");
    expect(getDb().audit.some((a) => a.what.startsWith("Made the image for"))).toBe(true);
  });

  it("the demo's failed post retries, and a failed retry stays failed", async () => {
    failNextPublish("*");
    const job = getDb().jobs.find((j) => j.id === "job-c04-instagram")!;
    expect((await api.publishing.retry(job.id)).state).toBe("failed");
    expect(post("c04").status).toBe("failed");
    expect((await api.publishing.retry(job.id)).state).toBe("published");
    expect(post("c04").status).toBe("published");
    await expect(api.publishing.retry(job.id)).rejects.toMatchObject({ code: "conflict" });
  });

  it("(X1 round 9) a post we couldn't confirm needs “It's there” or “Post again”, never a plain retry", async () => {
    const job = getDb().jobs.find((j) => j.id === "job-c04-instagram")!;
    job.needsCheck = true;
    await expect(api.publishing.retry(job.id)).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/couldn't confirm the post/) });
    const there = await api.publishing.confirm(job.id, "https://www.instagram.com/p/abc/");
    expect(there).toMatchObject({ state: "published", url: "https://www.instagram.com/p/abc/" });
    expect(there.needsCheck).toBeUndefined();
    await expect(api.publishing.confirm(job.id)).rejects.toMatchObject({ code: "conflict" });
    expect(getDb().audit[0].what).toMatch(/^Confirmed “.*” is on Instagram: https:\/\/www\.instagram\.com\/p\/abc\/$/);
  });

  it("(X1 round 9) “Post again” posts a post we couldn't confirm once more", async () => {
    const job = getDb().jobs.find((j) => j.id === "job-c04-instagram")!;
    job.needsCheck = true;
    const res = await api.publishing.retry(job.id, { repost: true });
    expect(res.state).toBe("published");
    expect(res.needsCheck).toBeUndefined();
  });

  it("publish now refuses while paused or for posts not scheduled", async () => {
    await expect(api.publishing.start("c08")).rejects.toMatchObject({ code: "conflict" });
    await api.workspace.pause("forever");
    await expect(api.publishing.start(firstScheduled().id)).rejects.toThrow(/paused/);
  });
});
