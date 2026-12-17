/* A6: the A5 browser-test follow-ups (specs/STATUS.md) and the chat's code rules: plural texts, "(in stock)" only with a
   stock, products of another season by their kind, the move note's real reason and count, hashtags that fit the post's
   own product, titles that fit their campaign step, one planning grid, and the per-chat message limit. */
import { describe, expect, it } from "vitest";
import { startingGrid } from "../../markets/best-times";
import { bestHour, placeNote, placeStep, type BusySlot } from "../campaign-plan";
import { otherProductWords, tagFitsProduct } from "../captions";
import { combinedGrid, planGrid, planWeek } from "../posts";
import { offSeasonProduct } from "../research";
import { filledText, plannedText, productFitsTopic, titleFitsStep, weekWhy } from "../strategy";
import { CHAT_LIMITS, chatAllowed, chatTexts } from "../telegram-chat";

describe("plural texts (Intl.PluralRules)", () => {
  it("one post is 'it', several are 'they'", () => {
    expect(filledText(1)).toBe("The AI drafted 1 post. It comes to you for approval.");
    expect(filledText(3)).toBe("The AI drafted 3 posts. They come to you for approval.");
    expect(filledText(0)).toBe("Every slot already has a post");
    expect(plannedText("ContentBee", 1, "for next week")).toMatch(/a new post for next week\. It's an idea for now: open it/);
    expect(plannedText("ContentBee", 4, "for next week")).toMatch(/4 new posts for next week\. They're ideas for now/);
  });
});

describe("the rule planner's why says '(in stock)' only with a stock above 0", () => {
  it("unknown stock is never claimed", () => {
    expect(weekWhy("Product", "Wool Scarf")).not.toMatch(/in stock/);
    expect(weekWhy("Product", "Wool Scarf", null)).not.toMatch(/in stock/);
    expect(weekWhy("Product", "Wool Scarf", 5)).toMatch(/\(in stock\)/);
  });
  it("planWeek reads the product's stock", () => {
    const made = planWeek({ date: "2026-12-14", weekStart: "monday", now: "2026-12-14T07:00", posts: [], products: [{ id: "a", name: "Wool Scarf", stock: null, promote: true }] });
    expect(made.length).toBeGreaterThan(0);
    for (const m of made) expect(m.plan?.why).not.toMatch(/in stock/);
    const withStock = planWeek({ date: "2026-12-14", weekStart: "monday", now: "2026-12-14T07:00", posts: [], products: [{ id: "a", name: "Wool Scarf", stock: 4, promote: true }] });
    expect(withStock.some((m) => /\(in stock\)/.test(m.plan?.why ?? ""))).toBe(true);
  });
});

describe("off season by the product's kind, not only season words", () => {
  it("Swim Shorts in a northern December, a Puffer Jacket in a northern July", () => {
    expect(offSeasonProduct({ name: "Swim Shorts" }, "2026-12-16", "north")).toBe(true);
    expect(offSeasonProduct({ name: "Board shorts", category: "Swimwear" }, "2026-12-16", "north")).toBe(true);
    expect(offSeasonProduct({ name: "Swim Shorts" }, "2026-12-16", "south")).toBe(false);
    expect(offSeasonProduct({ name: "Puffer Jacket" }, "2026-07-10", "north")).toBe(true);
    expect(offSeasonProduct({ name: "Bañador Rayas" }, "2026-12-16", "north")).toBe(true);
  });
  it("ordinary products and similar words are not off season", () => {
    expect(offSeasonProduct({ name: "Wool Scarf" }, "2026-07-10", "north")).toBe(false);
    expect(offSeasonProduct({ name: "Skin Care Set" }, "2026-07-10", "north")).toBe(false);
    expect(offSeasonProduct({ name: "Linen Shirt" }, "2026-12-16", "north")).toBe(false);
    expect(offSeasonProduct({ name: "Swim Shorts" }, "2026-12-16", null)).toBe(false);
  });
});

describe("the move note says the real reason and count", () => {
  const grid = startingGrid("fashion", "United States");
  it("a full day with 3 posts says 3", () => {
    const busy: BusySlot[] = [9, 10, 11].map((h) => ({ date: "2026-12-20", hour: h, platforms: [] }));
    const r = placeStep("Showcase", "2026-12-20", { start: "2026-12-18", end: "2026-12-24", today: "2026-12-16", grid, busy, platforms: [] })!;
    expect(r.date).not.toBe("2026-12-20");
    expect(placeNote(r)).toMatch(/already has 3 posts\./);
  });
  it("a day where every good hour is taken on the platform says so, not '2 posts'", () => {
    // A step wanted on a past day moves, and says why.
    const r = placeStep("Showcase", "2026-12-15", { start: "2026-12-14", end: "2026-12-24", today: "2026-12-16", grid, busy: [], platforms: [] })!;
    expect(r.date >= "2026-12-16").toBe(true);
    expect(placeNote(r)).toMatch(/is already past/);
    const all = placeNote({ date: "2026-12-21", hour: 19, from: { date: "2026-12-20", hour: 19, why: { kind: "no_hour" } }, over: null });
    expect(all).toMatch(/every good hour on 2026-12-20 already has a post/);
    expect(all).not.toMatch(/2 posts/);
    expect(placeNote({ date: "2026-12-21", hour: 19, from: { date: "2026-12-20", hour: 19, why: { kind: "past" } }, over: null })).toMatch(/is already past/);
    expect(placeNote({ date: "2026-12-21", hour: 19, from: { date: "2026-12-20", hour: 19, why: { kind: "full", count: 1 } }, over: null })).toMatch(/already has 1 post\./);
  });
});

describe("hashtags fit the post's own product", () => {
  const others = [{ name: "Cable Knit Sweater", tags: ["cable knit", "wool"] }, { name: "Silk Scarf", category: "Scarves" }];
  it("#cableknit is dropped on a jumper that isn't cable knit; its own words stay", () => {
    const words = otherProductWords({ name: "Chunky Wool Jumper", tags: ["wool", "chunky"], category: "Knitwear" }, others);
    expect(words).toContain("cable");
    expect(words).not.toContain("wool");
    expect(tagFitsProduct("#cableknit", words)).toBe(false);
    expect(tagFitsProduct("#CableKnitLove", words)).toBe(false);
    expect(tagFitsProduct("#woolweather", words)).toBe(true);
    expect(tagFitsProduct("#shoplocal", words)).toBe(true);
  });
  it("a post without a product keeps every tag", () => {
    expect(otherProductWords(null, others)).toEqual([]);
  });
});

describe("a campaign title fits its step's role", () => {
  it("no thanks on a last chance, no 'last chance' on a teaser, no launch words before the launch", () => {
    expect(titleFitsStep("Thank you for an amazing week", "Last chance")).toBe(false);
    expect(titleFitsStep("Last chance: the Winter sale ends tonight", "Last chance")).toBe(true);
    expect(titleFitsStep("Last chance for the coats", "Teaser")).toBe(false);
    expect(titleFitsStep("The coats are here", "Teaser")).toBe(false);
    expect(titleFitsStep("The coats are here", "Launch")).toBe(true);
    expect(titleFitsStep("Something new is coming soon", "Teaser")).toBe(true);
    expect(titleFitsStep("Coming soon: wool coats", "Showcase")).toBe(false);
    // (A6 browser test) last-chance wording on a Reminder ("Last reminder: …")
    expect(titleFitsStep("Last reminder: the Winter sale", "Reminder")).toBe(false);
    expect(titleFitsStep("Final call for the wool coats", "Reminder")).toBe(false);
    expect(titleFitsStep("Último recordatorio: rebajas de invierno", "Reminder")).toBe(false);
    expect(titleFitsStep("Last reminder: the Winter sale ends tonight", "Last chance")).toBe(true);
    expect(titleFitsStep("Don’t miss the wool coats", "Reminder")).toBe(true);
  });
  it("the campaign's own name is a name", () => {
    expect(titleFitsStep("Thank You Week: last day", "Last chance", "Thank You Week")).toBe(true);
  });
});

describe("one planning grid", () => {
  it("own data where a platform has it, else the starting guess; the calendar's best hour reads the same grid", () => {
    const own = { instagram: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h === 9 ? 100 : 1))) };
    const g = planGrid(own, ["instagram"], "fashion", "United States")!;
    expect(bestHour(g, "2026-12-16")).toBe(9);
    const guess = planGrid({}, ["instagram", "facebook"], "fashion", "United States")!;
    expect(guess).toEqual(combinedGrid({ instagram: startingGrid("fashion", "United States"), facebook: startingGrid("fashion", "United States") }));
    expect(bestHour(guess, "2026-12-16")).toBe(bestHour(startingGrid("fashion", "United States"), "2026-12-16"));
  });
});

describe("the chat's per-chat limit and texts", () => {
  it("allows a few messages a minute and a few dozen an hour", () => {
    const times: number[] = [];
    let ok = 0;
    for (let i = 0; i < 10; i++) if (chatAllowed(times, 1_000 + i)) ok++;
    expect(ok).toBe(CHAT_LIMITS.perMinute);
    expect(chatAllowed(times, 1_000 + 61_000)).toBe(true);
    const hour: number[] = [];
    let n = 0;
    for (let i = 0; i < 100; i++) if (chatAllowed(hour, i * 61_000 / CHAT_LIMITS.perMinute)) n++;
    expect(n).toBeLessThanOrEqual(CHAT_LIMITS.perHour);
  });
  it("texts come per interface language, English when a language has none", () => {
    // (A7) the new image is real now: the line says what was made, from the code's own label
    expect(chatTexts("en").newImageMade({ kind: "framed", fallback: "no_cutout", scene: { provider: "library", id: "x", label: "x" } }, "90")).toMatch(/frame.*Quality 90/);
    expect(chatTexts("bn").help).toBe(chatTexts("en").help);
  });
});

describe("(A6 browser test) a product fits a non-product post only when its topic is about it", () => {
  it("checks tips, behind-the-scenes and customer posts by the product's own words; product pillars always fit", () => {
    const beanie = { name: "Wool Beanie", category: "Accessories" };
    expect(productFitsTopic("Hair-care tips for dry winter days", "Tips", beanie)).toBe(false);
    expect(productFitsTopic("How to wash a wool beanie", "Tips", beanie)).toBe(true);
    expect(productFitsTopic("Caring for your beanies", "Tips", beanie)).toBe(true);
    expect(productFitsTopic("Three ways to tie a scarf", "Community", { name: "Knit Scarf", category: "Accessories" })).toBe(true);
    expect(productFitsTopic("Three ways to tie a scarf", "Tips", { name: "Knit Scarves" })).toBe(true);
    expect(productFitsTopic("Meet the team", "Behind the scenes", beanie)).toBe(false);
    expect(productFitsTopic("New in this week", "Product", beanie)).toBe(true);
    expect(productFitsTopic("Cómo lavar un gorro de lana", "Tips", { name: "Gorro de lana" })).toBe(true);
    expect(productFitsTopic("Consejos para el cabello", "Tips", { name: "Gorro de lana" })).toBe(false);
  });
});
