import { beforeEach, describe, expect, it } from "vitest";
import { mockApi as api } from "@/mocks/api";
import { resetDemo } from "@/mocks/scenario";
import { getDb } from "@/mocks/state";
import { countryCode, holidaysBetween } from "@contentbee/shared/markets/holidays";
import { bestHour, daysBetween, proposeSequence, slotsFor } from "@contentbee/shared/rules/campaign-plan";

/* F7 (testing.md): labels render (e2e); drag to reschedule updates the slot; creating a campaign generates its slots. */

const US = { market: "global" as const, locale: "en-US" };

describe("holiday calendar (market pack)", () => {
  it("dates come from rules, not a fixed list", () => {
    const names = (r: typeof US, from: string, to: string) => holidaysBetween(r, from, to).map((h) => `${h.name} ${h.date}`);
    expect(names(US, "2026-04-06", "2026-06-05")).toEqual(["Earth Day 2026-04-22", "Mother’s Day 2026-05-10"]);
    expect(names(US, "2027-05-01", "2027-05-31")).toEqual(["Mother’s Day 2027-05-09"]);
    expect(names(US, "2026-11-01", "2026-11-30")).toEqual(["Black Friday 2026-11-27"]);
  });

  it("country-specific days follow the workspace region", () => {
    const uk = holidaysBetween({ market: "global", locale: "en-GB" }, "2026-04-06", "2026-06-05").map((h) => h.name);
    expect(uk).toContain("Earth Day");
    expect(uk).not.toContain("Mother’s Day");
    expect(countryCode({ locale: "es-MX" })).toBe("MX");
  });
});

describe("campaign planning rules", () => {
  const products = [{ id: "p1", name: "Floral Maxi Dress" }, { id: "p2", name: "Breezy Cotton Tunic" }];

  it("spreads the type's sequence over the dates at each day's best hour", () => {
    const grid = Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => (h === 19 + (d % 2) ? 90 : 10)));
    const plan = proposeSequence({ type: "Sale", name: "Weekend sale", start: "2026-05-14", end: "2026-05-25", products }, grid);
    expect(plan.map((p) => p.step)).toEqual(["Teaser", "Launch", "Showcase", "Reminder", "Showcase", "Reminder", "Last chance"]);
    // (A5 fix) The teaser the day before the start, the launch on the start date, the last chance on the end date.
    expect(plan[0].date).toBe("2026-05-13");
    expect(plan[1].date).toBe("2026-05-14");
    expect(plan.at(-1)!.date).toBe("2026-05-25");
    expect([...plan].map((p) => p.date)).toEqual([...plan].map((p) => p.date).sort());
    for (const p of plan) expect(p.hour).toBe(bestHour(grid, p.date));
    expect(plan.filter((p) => p.step === "Showcase").map((p) => p.title)).toEqual(["Look of the day: Floral Maxi Dress", "Look of the day: Breezy Cotton Tunic"]);
  });

  it("short campaigns keep the first and last step, one post a day", () => {
    const plan = proposeSequence({ type: "Sale", name: "Flash sale", start: "2026-05-14", end: "2026-05-16", products });
    expect(plan).toHaveLength(3);
    expect(plan[0].step).toBe("Teaser");
    expect(plan.at(-1)!.step).toBe("Last chance");
    expect(daysBetween("2026-05-14", "2026-05-16")).toBe(3);
  });

  it("matches posts to sequence slots in time order", () => {
    const slots = slotsFor(["Teaser", "Launch", "Showcase"], [
      { id: "b", step: "Launch" as const, scheduledAt: "2026-05-02T20:00" },
      { id: "a", step: "Teaser" as const, scheduledAt: "2026-05-01T20:00" },
    ]);
    expect(slots.map((s) => [s.step, s.post?.id ?? null])).toEqual([["Teaser", "a"], ["Launch", "b"], ["Showcase", null]]);
  });
});

describe("planning API", () => {
  beforeEach(() => resetDemo());

  it("creating a campaign generates its slots as idea posts", async () => {
    const before = getDb().posts.length;
    const input = { type: "New arrivals" as const, name: "Linen week", goal: "Launch something new", start: "2026-05-04", end: "2026-05-12", productIds: ["p2", "p5"], platforms: ["instagram" as const] };
    const plan = await api.campaigns.propose(input);
    const c = await api.campaigns.create(input, plan.slice(0, -1)); // the owner removed one
    const posts = getDb().posts.filter((p) => p.campaignId === c.id);
    expect(c.status).toBe("draft");
    expect(c.slots).toBe(plan.length - 1);
    expect(posts).toHaveLength(c.slots);
    expect(getDb().posts.length).toBe(before + c.slots);
    expect(posts.every((p) => p.status === "idea" && p.platforms.join() === "instagram")).toBe(true);
    expect(posts.map((p) => p.step)).toEqual(c.sequence);
    // (A5 fix) The teaser is the day before the start; every other post is inside the campaign.
    expect(posts.every((p) => (p.step === "Teaser" ? p.scheduledAt.startsWith("2026-05-03") : p.scheduledAt >= "2026-05-04" && p.scheduledAt < "2026-05-13"))).toBe(true);
    expect(posts.every((p) => p.plan?.why)).toBe(true);
  });

  it("refuses campaigns without a name, products, platforms or valid dates", async () => {
    const ok = { type: "Sale" as const, name: "X", goal: "", start: "2026-05-04", end: "2026-05-06", productIds: ["p1"], platforms: ["facebook" as const] };
    await expect(api.campaigns.create({ ...ok, name: " " })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.campaigns.create({ ...ok, productIds: [] })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.campaigns.create({ ...ok, platforms: [] })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.campaigns.create({ ...ok, end: "2026-05-01" })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.campaigns.create({ ...ok, start: "2026-03-01" })).rejects.toMatchObject({ code: "invalid" });
  });

  it("fills a draft's empty slots, duplicates and pauses", async () => {
    const n = await api.campaigns.fillSlots("mothers");
    const c = getDb().campaigns.find((x) => x.id === "mothers")!;
    expect(n).toBe(c.slots - 1);
    expect(getDb().posts.filter((p) => p.campaignId === "mothers")).toHaveLength(c.slots);
    expect(await api.campaigns.fillSlots("mothers")).toBe(0);
    const copy = await api.campaigns.duplicate("summer");
    expect(copy).toMatchObject({ status: "draft", published: 0 });
    expect((await api.campaigns.update("summer", { paused: true })).paused).toBe(true);
  });

  it("reschedules a post to a new slot; published and past times are refused", async () => {
    const p = await api.posts.reschedule("c14", "2026-04-08T21:00");
    expect(p.scheduledAt).toBe("2026-04-08T21:00");
    expect(getDb().posts.find((x) => x.id === "c14")!.scheduledAt).toBe("2026-04-08T21:00");
    await expect(api.posts.reschedule("c06", "2026-04-09T20:00")).rejects.toMatchObject({ code: "conflict" });
    await expect(api.posts.reschedule("c14", "2026-04-01T20:00")).rejects.toMatchObject({ code: "invalid" });
  });

  it("deletes and restores a post in place", async () => {
    const { post, index } = await api.posts.remove("c14");
    expect(getDb().posts.some((p) => p.id === "c14")).toBe(false);
    await api.posts.restore(post, index);
    expect(getDb().posts[index].id).toBe("c14");
  });

  it("generating a week adds idea posts inside that week only", async () => {
    const { posts: made, by } = await api.posts.generateWeek("2026-04-13");
    expect(by).toBe("rules");
    expect(made.length).toBeGreaterThan(0);
    // (A5) Every planned post says why it's there.
    expect(made.every((p) => p.plan?.why && p.plan.by === "rules")).toBe(true);
    expect(made.every((p) => p.status === "idea" && p.scheduledAt >= "2026-04-13" && p.scheduledAt < "2026-04-20")).toBe(true);
    const perDay = new Map<string, number>();
    getDb().posts.filter((p) => p.scheduledAt >= "2026-04-13" && p.scheduledAt < "2026-04-20").forEach((p) => perDay.set(p.scheduledAt.slice(0, 10), (perDay.get(p.scheduledAt.slice(0, 10)) ?? 0) + 1));
    expect(perDay.size).toBe(7); // every day of the week now has a post
  });

  it("research: Use in plan adds an idea post and takes it away again; events come from the holiday calendar", async () => {
    const before = getDb().posts.length;
    expect(await api.research.toggleFinding("r2")).toBe(true);
    expect(getDb().posts.length).toBe(before + 1);
    expect(getDb().posts.at(-1)).toMatchObject({ status: "idea", title: getDb().research.findings.find((f) => f.id === "r2")!.title });
    expect(await api.research.toggleFinding("r2")).toBe(false);
    expect(getDb().posts.length).toBe(before);
    expect(await api.research.addTopIdeas()).toBe(3);
    expect(await api.research.addTopIdeas()).toBe(0);
    const r = await api.research.get();
    expect(r.events.map((e) => e.name)).toEqual(["Earth Day", "Mother’s Day"]);
    expect(r.events.find((e) => e.name === "Mother’s Day")?.campaignId).toBe("mothers");
  });
});
