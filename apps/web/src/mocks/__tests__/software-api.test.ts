/* BT1: the mock API for a software business gives the same answers as the real one (apps/api software.int.test.ts):
   setup, plans and features, the campaign types, the week, the captions, replies and Telegram edits. */
import { beforeEach, describe, expect, it } from "vitest";
import { newDraft, type ObData } from "@/components/onboarding/context";
import { brainRows, workspaceBrain } from "@/lib/brain";
import { kindOf } from "@/lib/kind";
import { productArt, stillOf } from "@/lib/product-art";
import { softwareWorkspace, TEAM_LINK } from "@/test/software";
import { businessKind, isSoftware } from "@contentbee/shared/rules/business-kind";
import { shopWordIn } from "@contentbee/shared/rules/facts";
import { addDays } from "@contentbee/shared/rules/region";
import type { Product } from "@contentbee/shared/types";
import { mockApi as api } from "../api";
import { resetDemo } from "../scenario";
import { getDb, nowWall } from "../state";

const { planner, words } = businessKind("software");
const team = () => getDb().products.find((p) => p.id === "p-team")!;
const input = (over: Partial<Product> = {}) => ({ name: "Team plan", category: "Plans", price: 39, sizes: "", stock: null, color: "#0F9B8E", shape: "team", tags: ["teams"], ...over });
const campaign = (over = {}) => {
  const today = nowWall().slice(0, 10);
  return { type: "Launch" as const, name: "Shared calendar launch", goal: "Get more sign-ups", start: addDays(today, 2), end: addDays(today, 9), productIds: ["p-team"], platforms: ["facebook" as const], notes: "", ...over };
};

beforeEach(() => resetDemo());

describe("what the screens read from the business type", () => {
  it("a software business has plans and features; every other type, and none, has products", () => {
    expect(kindOf("software")).toMatchObject({ id: "software", words: { name: "Plans & features" }, product: { stock: false, video: true } });
    for (const s of getDb().onboarding.starters.filter((x) => !isSoftware(x.id))) expect(kindOf(s.id).id, s.id).toBe("goods");
    expect(kindOf(undefined).words.name).toBe("Products");
    expect(brainRows("software").map((r) => [r.label, r.add])).toEqual([["Tone and voice", "Add your tone of voice"], ["Plans & features", "Add plans and features"], ["Accounts", "Add an account"], ["Approvals", "Add Telegram"]]);
    expect(brainRows("fashion")[1]).toMatchObject({ label: "Products", add: "Add products" });
    expect(workspaceBrain({ ...softwareWorkspace([]).workspace }, [], [], []).missing[0]).toMatchObject({ label: "Plans & features" });
  });

  it("a plan without a file shows its drawing; a video shows its cover, never the file itself", () => {
    softwareWorkspace();
    expect(productArt(team())).toMatch(/^data:image\/svg/);
    const clip = { id: "v1", src: "https://files.example/tour.mp4", name: "tour.mp4", kind: "video" as const };
    expect(stillOf(clip)).toBeFalsy();
    expect(productArt({ ...team(), images: [clip] })).toMatch(/^data:image\/svg/);
    expect(productArt({ ...team(), images: [{ ...clip, thumb: "https://files.example/tour.jpg" }] })).toBe("https://files.example/tour.jpg");
    for (const shape of ["app", "team", "calendar"]) expect(productArt({ ...team(), shape }), shape).not.toBe(productArt({ ...team(), shape: "box" }));
  });
});

describe("setup", () => {
  it("tone samples name the plan with its price and period", async () => {
    const own = await api.onboarding.toneSamples("software", "United States", { name: "Team plan", price: 39, billingPeriod: "month", linkKind: "trial" });
    expect(own.find((t) => t.key === "Friendly")!.samples.en).toMatch(/Team plan[\s\S]*\$39 per month[\s\S]*free trial/);
    for (const t of own) for (const s of Object.values(t.samples)) expect(shopWordIn(s), s).toBeNull();
  });

  it("the first plan has the software pillars, and finishing drops what a shop had", async () => {
    const data = (await api.onboarding.get()) as ObData;
    const d = { ...newDraft(data, await api.workspace.get()), starterId: "software", name: "Plainboard", captions: ["en" as const], step: 7, products: [] };
    const week = await api.onboarding.firstPlan(d);
    for (const i of week) {
      expect(planner.pillars, i.title).toContain(i.pillar);
      expect(shopWordIn(`${i.title} ${i.why}`), i.title).toBeNull();
    }
    await api.onboarding.finish(d);
    expect((await api.workspace.get()).category).toBe("software");
    expect((await api.workspace.get()).brand.ctas.every((c) => !shopWordIn(c))).toBe(true);
  });
});

describe("plans and features", () => {
  it("keep a link and a billing period, need no price, and drop stock, sizes and codes", async () => {
    softwareWorkspace([]);
    const made = await api.products.create(input({ billingPeriod: "month", linkKind: "trial", url: "plainboard.example/trial", stock: 3, sizes: "S", sku: "X" }));
    expect(made).toMatchObject({ price: 39, priceKnown: true, billingPeriod: "month", linkKind: "trial", url: TEAM_LINK, stock: null, sizes: "", sku: "" });
    expect(await api.products.update(made.id, { price: 0, priceKnown: false })).toMatchObject({ price: 0, priceKnown: false, billingPeriod: null, linkKind: "trial" });
    await expect(api.products.update(made.id, { url: "ask us" })).rejects.toThrow(/web address/);
    await expect(api.products.create(input({ name: " " }))).rejects.toThrow("Give the plan or feature a name.");
  });

  it("a shop's product takes neither field", async () => {
    await expect(api.products.create(input({ billingPeriod: "month" }))).rejects.toThrow();
    await expect(api.products.create(input({ linkKind: "trial" }))).rejects.toThrow();
    const made = await api.products.create(input({ stock: 3, sizes: "S, M", url: "ask us" }));
    expect(made).toMatchObject({ stock: 3, sizes: "S, M", url: "ask us" });
    expect(made).not.toHaveProperty("billingPeriod");
  });
});

describe("campaigns and the week", () => {
  it("a software type is planned with its own titles; a shop's type is refused, and the other way round", async () => {
    softwareWorkspace();
    const plan = await api.campaigns.propose(campaign());
    expect(plan[0].step).toBe("Teaser");
    for (const p of plan) expect(shopWordIn(p.title), p.title).toBeNull();
    const made = await api.campaigns.create(campaign(), plan);
    expect(made).toMatchObject({ name: "Shared calendar launch", status: "draft", slots: plan.length });
    for (const type of ["Sale", "New arrivals", "Restock"] as const) await expect(api.campaigns.propose(campaign({ type })), type).rejects.toThrow();
    await expect(api.campaigns.create(campaign({ type: "Restock" }))).rejects.toThrow();
    resetDemo();
    const id = getDb().products.find((p) => (p.stock ?? 1) > 0)!.id;
    await expect(api.campaigns.propose(campaign({ type: "Free trial", productIds: [id] }))).rejects.toThrow();
    expect((await api.campaigns.propose(campaign({ type: "Restock", productIds: [id] }))).length).toBeGreaterThan(0);
  });

  it("next week follows the software pillars and never speaks of a shop", async () => {
    softwareWorkspace();
    const { posts } = await api.posts.generateWeek(addDays(nowWall().slice(0, 10), 7));
    expect(posts.length).toBeGreaterThan(4);
    for (const p of posts) {
      expect(planner.pillars, p.title).toContain(p.pillar);
      expect(shopWordIn([p.title, ...Object.values(p.captions)].join(" ")), p.title).toBeNull();
    }
  });
});

describe("captions, replies and Telegram", () => {
  const post = async (caption: string, productId = "p-team") => {
    softwareWorkspace();
    const p = await api.posts.create({ start: "product", productId });
    const mine = getDb().posts.find((x) => x.id === p.id)!;
    mine.captions = { en: caption };
    mine.status = "review";
    return mine;
  };

  it("“Write it” ends with the trial and the plan's own link", async () => {
    const p = await post("");
    const item = await api.posts.generate(p.id);
    for (const v of Object.values(item.versions!)) expect(v!.captions.en).toMatch(/free trial[\s\S]*plainboard\.example\/trial$/i);
  });

  it("a caption with a shop's words can't be sent; the trial the plan has can", async () => {
    const p = await post("");
    const draft = (en: string) => ({ title: p.title, platforms: p.platforms, versions: Object.fromEntries(p.platforms.map((id) => [id, { captions: { en }, hashtags: ["#Plainboard"], ratio: "4:5" }])), scheduledAt: p.scheduledAt });
    await expect(api.posts.submit(p.id, draft("Visit our shop today. Plan the week with your team."))).rejects.toThrow(/No shop words/);
    expect((await api.posts.submit(p.id, draft("Plan the week with your team. Start your free trial today."))).status).toBe("review");
  });

  it("a plan whose link opens the sign-up page: “Write it” asks people to sign up, and a trial to start can't be sent", async () => {
    const p = await post("", "p-free");
    for (const v of Object.values((await api.posts.generate(p.id)).versions!)) {
      expect(v!.captions.en).toMatch(/Sign up to get started\.[\s\S]*plainboard\.example\/signup$/);
      expect(v!.captions.en).not.toMatch(/trial/i);
    }
    const draft = (en: string) => ({ title: p.title, platforms: p.platforms, versions: Object.fromEntries(p.platforms.map((id) => [id, { captions: { en }, hashtags: ["#Plainboard"], ratio: "4:5" }])), scheduledAt: p.scheduledAt });
    await expect(api.posts.submit(p.id, draft("Tasks and reminders for one person. Start your free trial."))).rejects.toThrow(/Call to action fits the link/);
    expect((await api.posts.submit(p.id, draft("Tasks and reminders for one person. Sign up today."))).status).toBe("review");
  });

  it("a reply asking for something shorter, or more, leaves the link where it is", async () => {
    const p = await post(`Plan the week in one place. It takes two minutes. $39 per month.\n\n${TEAM_LINK}`);
    getDb().telegramActive = p.id;
    await api.telegram.reply("make it shorter");
    expect(p.captions.en).toMatch(/^Plan the week in one place\.[\s\S]*\n\nhttps:\/\/plainboard\.example\/trial$/);
    expect(p.captions.en).not.toContain("two minutes");
    await api.telegram.reply("say that it works on phones");
    expect(p.captions.en).toMatch(/phones/);
    expect(p.captions.en!.endsWith(`\n\n${TEAM_LINK}`)).toBe(true);
  });

  it("asking why a post is sent back names a plan or feature", async () => {
    expect(words.post.wrong).toBe("Wrong plan or feature");
    const p = await post("Plan the week.");
    getDb().telegram.push({ id: "t1", kind: "preview", postId: p.id, at: nowWall(), text: "New post", buttons: [{ label: "Reject", action: "reject" }] });
    const after = await api.telegram.press("t1", 0);
    const labels = after.flatMap((m) => m.buttons ?? []).map((b) => b.label).join(" ");
    expect(labels).toContain("Wrong plan or feature");
    expect(labels).not.toContain("Wrong product");
  });
});
