import { beforeEach, describe, expect, it } from "vitest";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";
import { inInbox, needsPerson, sendButton, timePassed } from "@/lib/approvals";
import { registry } from "@contentbee/shared/platforms/registry";
import { autopilotDecision, projectWeek, topicHit, RECOMMENDED_RULES } from "@contentbee/shared/rules/automation";

/* F9 (testing.md): approving in Telegram changes the app state; bulk approve; Autopilot rules saved. */

const ig = { id: "instagram" as const, name: "Instagram" };
const rules = { ...RECOMMENDED_RULES };
const post = { format: "image" as const, score: 94, title: "Behind the scenes", captions: { en: "Packing your orders with love." } as never, step: null };

describe("Autopilot rules", () => {
  it("posts by itself only when every rule passes", () => {
    expect(autopilotDecision(post, ig, "autopilot", rules)).toEqual({ auto: true, reason: "Passes your rules" });
    expect(autopilotDecision(post, ig, "approval", rules)).toEqual({ auto: false, reason: "Instagram is on Approval" });
    expect(autopilotDecision({ ...post, format: "reel" }, ig, "autopilot", rules).reason).toBe("Reels always come to you");
    expect(autopilotDecision({ ...post, score: 85 }, ig, "autopilot", rules).reason).toBe("Quality 85 is below your minimum (90)");
    expect(autopilotDecision({ ...post, captions: { en: "20% off this weekend" } as never }, ig, "autopilot", rules).reason).toBe("About “Price or discount claims”");
    expect(autopilotDecision({ ...post, title: "New linen dress just landed" }, ig, "autopilot", rules).reason).toBe("About “New products”");
  });

  it("custom topics match their own words", () => {
    expect(topicHit("Our charity bake sale", ["Charity events"])).toBe("Charity events");
    expect(topicHit("Plain post", ["Charity events"])).toBeNull();
  });

  it("projects the week with the daily cap", () => {
    const ps = Array.from({ length: 5 }, (_, i) => ({ ...post, id: `x${i}`, platforms: ["instagram" as const], scheduledAt: `2026-04-08T${10 + i}:00`, status: "scheduled" as const }));
    expect(projectWeek(ps, [ig], { instagram: "autopilot" }, { ...rules, maxPerDay: 3, quietHours: ["23:00", "08:00"], report: "", projected: { auto: 0, ask: 0, total: 0 } })).toEqual({ auto: 3, ask: 2, total: 5 });
    expect(projectWeek(ps, [ig], { instagram: "approval" }, { ...rules, quietHours: ["23:00", "08:00"], report: "", projected: { auto: 0, ask: 0, total: 0 } })).toEqual({ auto: 0, ask: 5, total: 5 });
  });
});

describe("approvals API", () => {
  beforeEach(() => resetDemo());

  it("bulk approve approves what it can and skips the rest", async () => {
    const res = await api.posts.approveMany(["c08", "c09", "c11"]);
    expect(res.approved).toBe(2);
    expect(res.skipped).toEqual(["Linen dress, three colours"]);
    expect(getDb().posts.filter((p) => ["c08", "c09"].includes(p.id)).every((p) => p.status === "scheduled")).toBe(true);
    expect(getDb().audit.filter((a) => a.what.startsWith("Approved")).length).toBeGreaterThanOrEqual(2);
  });

  it("undo approval puts it back in review", async () => {
    await api.posts.approve("c08");
    expect((await api.posts.unapprove("c08")).status).toBe("review");
    await expect(api.posts.unapprove("c06")).rejects.toMatchObject({ code: "conflict" });
  });

  it("Autopilot rules are saved and can be reset", async () => {
    await api.automation.update({ minScore: 80, maxPerDay: 2, alwaysAsk: ["Giveaways"] });
    expect(getDb().automation).toMatchObject({ minScore: 80, maxPerDay: 2, alwaysAsk: ["Giveaways"] });
    await api.automation.resetRules();
    expect(getDb().automation).toMatchObject(RECOMMENDED_RULES);
  });
});

describe("past posts in the approvals inbox (A3 re-test)", () => {
  const today = "2026-04-06";
  const now = "2026-04-06T10:00";
  const past = "2026-04-04T09:00";
  it("a past post with changes requested stays in the inbox, marked Time passed", () => {
    const changes = { status: "review" as const, changesRequested: true, scheduledAt: past };
    expect(inInbox(changes, today)).toBe(true);
    expect(timePassed(changes, now)).toBe(true);
    const draft = { status: "draft" as const, changesRequested: true, scheduledAt: past };
    expect(inInbox(draft, today)).toBe(true);
    expect(timePassed(draft, now)).toBe(true);
  });
  it("a past post waiting stays; a past published or plain draft post leaves", () => {
    expect(inInbox({ status: "review", changesRequested: false, scheduledAt: past }, today)).toBe(true);
    expect(inInbox({ status: "published", changesRequested: false, scheduledAt: past }, today)).toBe(false);
    expect(inInbox({ status: "draft", changesRequested: false, scheduledAt: past }, today)).toBe(false);
    expect(needsPerson({ status: "scheduled", changesRequested: false, scheduledAt: past })).toBe(false);
  });
  it("a future post is not Time passed", () => {
    expect(timePassed({ status: "review", changesRequested: true, scheduledAt: "2026-04-08T09:00" }, now)).toBe(false);
  });
});

describe("the editor's send button (A3 re-test)", () => {
  it("a post Autopilot scheduled says Scheduled and can't be sent again until it changes", () => {
    expect(sendButton({ status: "scheduled", changesRequested: false }, false)).toEqual({ label: "Scheduled", short: "Scheduled", disabled: true, scheduled: true });
    expect(sendButton({ status: "approved", changesRequested: false }, false).disabled).toBe(true);
    expect(sendButton({ status: "scheduled", changesRequested: false }, true)).toMatchObject({ label: "Send for approval", disabled: false });
  });
  it("review waits; changes asked or a draft can be sent", () => {
    expect(sendButton({ status: "review", changesRequested: false }, false)).toMatchObject({ label: "Waiting for approval", short: "Waiting", disabled: true });
    expect(sendButton({ status: "review", changesRequested: true }, false).disabled).toBe(false);
    expect(sendButton({ status: "draft", changesRequested: false }, false).label).toBe("Send for approval");
  });
});

describe("Telegram simulator", () => {
  beforeEach(() => resetDemo());
  const tg = () => getDb().telegram;
  const btn = (msgId: string, action: string) => tg().find((m) => m.id === msgId)!.buttons!.findIndex((b) => b.action === action);

  it("approving in Telegram changes the post in the app", async () => {
    const m = tg().find((x) => x.kind === "preview" && x.postId === "c08")!;
    await api.telegram.press(m.id, btn(m.id, "approve"));
    expect(getDb().posts.find((p) => p.id === "c08")!.status).toBe("scheduled");
    expect(getDb().audit[0]).toMatchObject({ via: "telegram", what: "Approved “New cotton tunic just landed”" });
    expect(tg().find((x) => x.id === m.id)!.done?.text).toBe("✅ Approved by you");
    expect(tg().at(-1)!.text).toMatch(/^👍 Done\./);
    await expect(api.telegram.press(m.id, 0)).rejects.toMatchObject({ code: "conflict" });
  });

  it("approving in the app shows in the chat", async () => {
    await api.posts.approve("c09");
    const msgs = await api.telegram.messages();
    expect(msgs.find((x) => x.kind === "preview" && x.postId === "c09")!.done?.text).toBe("✅ Approved");
  });

  it("reject asks why, then sends the post back", async () => {
    const m = tg().find((x) => x.kind === "preview" && x.postId === "c09")!;
    await api.telegram.press(m.id, btn(m.id, "reject"));
    const ask = tg().at(-1)!;
    expect(ask.buttons!.map((b) => b.value)).toContain("Tone");
    await api.telegram.press(ask.id, ask.buttons!.findIndex((b) => b.value === "Tone"));
    expect(getDb().posts.find((p) => p.id === "c09")).toMatchObject({ status: "draft", changesRequested: true });
    expect(getDb().audit[0].what).toBe("Sent back “3 ways to style a cotton scarf”: Tone");
  });

  it("typed changes rewrite the caption and can be undone; times move the post", async () => {
    getDb().telegramActive = "c08";
    const before = getDb().posts.find((p) => p.id === "c08")!.captions.en;
    await api.telegram.reply("make it shorter");
    const bot = tg().at(-1)!;
    expect(bot.text).toMatch(/^✏️ Here is a shorter version:/);
    expect(getDb().posts.find((p) => p.id === "c08")!.captions.en).not.toBe(before);
    await api.telegram.press(bot.id, btn(bot.id, "undo"));
    expect(getDb().posts.find((p) => p.id === "c08")!.captions.en).toBe(before);
    await api.telegram.reply("post it at 9 pm instead");
    expect(getDb().posts.find((p) => p.id === "c08")!.scheduledAt).toBe("2026-04-06T21:00");
  });

  it("(LI1) a platform's own text is changed as itself, shown in the reply, and put back by Undo", async () => {
    const own = registry.enabled().find((m) => m.writing)!;
    const p = getDb().posts.find((x) => x.id === "c08")!;
    const longer = "Warm rooms make long days longer.\n\nA light tunic lets the air through. It gets softer with every wash.\n\nWhat do you wear to work in summer?";
    p.platforms = [...p.platforms, own.id];
    p.versions = { ...p.versions, [own.id]: { captions: { en: longer }, hashtags: [], ratio: "4:5" } };
    getDb().telegramActive = p.id;
    const usual = p.captions.en;
    await api.telegram.reply("make it shorter");
    const bot = tg().at(-1)!;
    const now = getDb().posts.find((x) => x.id === "c08")!;
    expect(now.captions.en).not.toBe(usual);
    expect(now.versions![own.id]!.captions.en.length).toBeLessThan(longer.length);
    expect(now.versions![own.id]!.captions.en).toMatch(/^Warm rooms make long days longer\./);
    expect(bot.text).toContain(`The text for ${own.name}:\n“${now.versions![own.id]!.captions.en}”`);
    await api.telegram.press(bot.id, btn(bot.id, "undo"));
    const back = getDb().posts.find((x) => x.id === "c08")!;
    expect([back.captions.en, back.versions![own.id]!.captions.en]).toEqual([usual, longer]);
  });

  it("try-it messages, retry and reset", async () => {
    await api.telegram.trigger("failed");
    const f = tg().at(-1)!;
    expect(f.postId).toBe("c04");
    await api.telegram.press(f.id, btn(f.id, "retry"));
    expect(["published", "failed"]).toContain(getDb().posts.find((p) => p.id === "c04")!.status);
    await api.telegram.trigger("report");
    expect(tg().at(-1)!.text).toMatch(/^🌙 Today in short/);
    const n = (await api.telegram.reset()).length;
    expect(n).toBe(getDb().telegram.length);
    expect(getDb().telegram.some((m) => m.done)).toBe(false);
  });
});
