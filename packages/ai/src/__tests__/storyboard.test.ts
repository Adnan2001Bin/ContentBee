/* The storyboard agent (A8): code checks every AI line like a caption (no price, amount, discount, size or banned
   word gets through; hashtags and emoji go), keeps the slots, lengths and price scene that code planned, and falls back
   to the simple storyboard (with the reason) when the AI is off, over budget or failing. */
import { describe, expect, it } from "vitest";
import { SCENE_SEC } from "@contentbee/shared/rules/video";
import { fakeStoryboardAnswer, simpleStoryboard, storyboardFacts, toStoryboard, writeStoryboard, type StoryInput } from "../agents/storyboard";
import { storyboardInput } from "../prompts/storyboard";
import { FakeLlm } from "../providers/fake";
import { fakeHandlers } from "../runtime";
import { AiError, type LlmRequest } from "../types";
import { withoutPrice } from "../videos";

const input: StoryInput = {
  template: "Showcase",
  title: "Meet our rose perfume",
  items: [{ productId: "p1", name: "Rose Eau de Parfum", price: "$54", priceValue: 54, description: "A soft rose scent.", tags: ["perfume"] }],
  lengthSec: 15,
  language: "en",
  region: { currency: "USD", locale: "en-US" },
  banned: ["cheap"],
  sizes: "",
};

describe("storyboard agent", () => {
  it("lists the scenes code planned, with the price scene marked, for the model", () => {
    const text = storyboardInput(storyboardFacts(input));
    expect(text).toMatch(/^Template: Showcase/m);
    expect(text).toMatch(/^6\. closing line .*: Rose Eau de Parfum \(code shows the price here\)$/m);
    expect(text).toMatch(/^Motions: push_in \| zoom_in \| zoom_out/m);
    // (A8 fix) the ways to order the business has, and none when it set none
    expect(text).toMatch(/^Ways to order: none given$/m);
    expect(storyboardInput(storyboardFacts({ ...input, backing: { channels: new Set(["website", "link"]), ownCtas: ["Order at rose.example"], facts: "" } }))).toMatch(/^Ways to order: link, website$\n^The business's own calls to action: Order at rose.example$/m);
  });

  it("code checks every line: prices, discounts, banned words, hashtags and emoji never get through", () => {
    const b = toStoryboard(
      {
        scenes: [
          { text: "Only $19 today 🌹 #rose", sub: "Save 30% now.", seconds: 4, motion: "zoom_in" },
          { text: "Not cheap at all", sub: "Soft rose, all day.", seconds: 3, motion: "pan_left" },
          { text: "Close-up of the bottle", sub: "Close-up of the bottle", seconds: 99, motion: "still" },
          { text: "Rose, all day", sub: "", seconds: 2.5, motion: "zoom_in" },
          { text: "", sub: "", seconds: 2.5, motion: "pan_right" },
          { text: "Shop it today", sub: "Take a closer look.", seconds: 0.2, motion: "zoom_out" },
        ],
        mood: "elegant",
        style: "luxurious",
      },
      input,
      "m",
    );
    expect(b.info).toEqual({ by: "ai", mood: "elegant", model: "m" });
    // line 1 had a price: the simple line instead; its subtitle had a discount: no subtitle
    expect(b.scenes[0]).toMatchObject({ text: "Meet our rose perfume" });
    expect(b.scenes[0].sub).toBeUndefined();
    expect(b.scenes[1].text).not.toMatch(/cheap/i);
    // a subtitle equal to the words on screen isn't repeated
    expect(b.scenes[2].sub).toBeUndefined();
    expect(b.scenes[5]).toMatchObject({ text: "Shop it today", sub: "Take a closer look.", price: true, motion: "zoom_out" });
    // (A8 fix) a still in Showcase becomes the template's move; an empty close-up keeps no words
    expect(b.scenes[2].motion).not.toBe("still");
    expect(b.scenes[4].text).toBe("");
    for (const s of b.scenes) {
      expect(s.to - s.from).toBeGreaterThanOrEqual(SCENE_SEC.min);
      expect(s.to - s.from).toBeLessThanOrEqual(SCENE_SEC.max);
      expect(s.text).not.toMatch(/#|\p{Extended_Pictographic}/u);
    }
    expect(b.scenes.at(-1)!.to).toBe(15);
    expect(b.fixes.length).toBeGreaterThan(0);
  });

  it("a short answer keeps every planned scene (the simple line fills in)", () => {
    const b = toStoryboard({ scenes: [{ text: "Hello", sub: "", seconds: 3, motion: "zoom_in" }], mood: "calm", style: "soft" as const }, input, "m");
    expect(b.scenes).toHaveLength(6);
    expect(b.scenes[1].text).toBe("Rose Eau de Parfum");
    expect(b.fixes.join(" ")).toMatch(/scene count/);
  });

  it("with the fake AI; and the simple one when the AI is off, capped or failing", async () => {
    const fake = new FakeLlm(fakeHandlers());
    const meter = { reserve: async () => "r", record: async () => {}, release: async () => {} } as never;
    const ok = await writeStoryboard({ provider: fake, meter }, { workspaceId: "w", memberId: null }, input);
    expect(ok.info.by).toBe("ai");
    expect(ok.scenes.map((s) => s.text)[0]).toBe("New this week");

    expect((await writeStoryboard(null, { workspaceId: "w", memberId: null }, input)).info).toMatchObject({ by: "simple", fallback: "off" });
    const capped = { provider: fake, meter: { reserve: async () => { throw new AiError("cap", "Over budget", { retryable: false, detail: "month" }); }, record: async () => {}, release: async () => {} } as never };
    expect((await writeStoryboard(capped, { workspaceId: "w", memberId: null }, input)).info).toMatchObject({ by: "simple", fallback: "cap", capScope: "month" });
    const broken = new FakeLlm({ "video.storyboard": () => ({ nope: true }) });
    expect((await writeStoryboard({ provider: broken, meter }, { workspaceId: "w", memberId: null }, input)).info).toMatchObject({ by: "simple", fallback: "failed" });
    expect(simpleStoryboard(input).info).toEqual({ by: "simple", mood: "elegant" });
  });

  it("the price shows once: a closing line that ends with it loses it (the renderer has its own price label)", () => {
    expect(withoutPrice("Steel Watch · $199", "$199")).toBe("Steel Watch");
    expect(withoutPrice("Find yours today", "$199")).toBe("Find yours today");
    expect(withoutPrice("$199", "$199")).toBe("$199");
    expect(withoutPrice("Steel Watch · $199", null)).toBe("Steel Watch · $199");
  });

  it("the fake answers one entry per scene with lengths that add up", () => {
    const req = { input: [{ text: storyboardInput(storyboardFacts({ ...input, template: "Tips", items: [input.items[0], { ...input.items[0], productId: "p2", name: "Rose candle" }, { ...input.items[0], productId: "p3", name: "Rose soap" }] })) }] } as unknown as LlmRequest<unknown>;
    const a = fakeStoryboardAnswer(req);
    expect(a.scenes).toHaveLength(5);
    expect(a.scenes.reduce((n, s) => n + s.seconds, 0)).toBe(15);
  });

  it("(A8 fix) invented ways to order, purposes and occasions never get through; one way to order per video", () => {
    const answer = (lines: string[]) => ({ scenes: lines.map((text, i) => ({ text, sub: "", seconds: 2.5, motion: (["push_in", "pan_left", "zoom_in", "pan_right", "zoom_in", "zoom_out"] as const)[i] })), mood: "elegant" as const, style: "luxurious" as const });
    const b = toStoryboard(answer(["Made for slow evening moments", "Made for the holiday season", "Made to be noticed", "A soft rose scent", "Tap the link", "Shop the link in bio"]), input, "m");
    expect(b.scenes.map((s) => s.text).join(" | ")).not.toMatch(/made for|made to|holiday|link/i);
    expect(b.fixes.join(" ")).toMatch(/hasn't set that way to order/);
    expect(b.fixes.join(" ")).toMatch(/made for/i);
    // with a website: the link is fine, but only one way to order in the whole video
    const web = { ...input, backing: { channels: new Set(["website", "link"] as const), ownCtas: [], facts: "Rose Eau de Parfum A soft rose scent" } };
    const c = toStoryboard(answer(["New this week", "Rose Eau de Parfum", "A soft rose scent", "Order on our website", "Up close", "DM us to order"]), web as never, "m");
    expect(c.scenes[3].text).toBe("Order on our website");
    expect(c.scenes[5].text).not.toMatch(/DM us/);
    // the owner's own call to action closes when the AI's can't
    const own = { ...input, backing: { channels: new Set(), ownCtas: ["Message us for details"], facts: "" } };
    expect(toStoryboard(answer(["New", "Rose", "Soft", "Rose", "", "Tap the link"]), own as never, "m").scenes[5].text).toBe("Message us for details");
    // the simple storyboard's opening (the post's title) gets the same check
    expect(simpleStoryboard({ ...input, title: "Made for the holiday season" }).scenes[0].text).toBe("Rose Eau de Parfum");
  });

  it("(A8 re-test 2) words never describe the photo; descriptions lose the photo's words before the model reads them", () => {
    const answer = (lines: string[]) => ({ scenes: lines.map((text, i) => ({ text, sub: "", seconds: 2.5, motion: (["push_in", "pan_left", "zoom_in", "pan_right", "zoom_in", "zoom_out"] as const)[i] })), mood: "elegant" as const, style: "luxurious" as const });
    const b = toStoryboard(answer(["Light surface, soft backdrop", "Against a blurred outdoor background", "Small beige label", "Rose and warm amber", "", "Lasts all day"]), input, "m");
    expect(b.scenes.map((s) => s.text).join(" | ")).not.toMatch(/surface|backdrop|background|label/i);
    expect(b.scenes[3].text).toBe("Rose and warm amber");
    expect(b.fixes.join(" ")).toMatch(/describe the photo/);
    const photo = { ...input, items: [{ ...input.items[0], description: "A rose perfume in a glass bottle, standing on a wet reflective surface against a soft backdrop. Notes of rose and amber." }] };
    const text = storyboardInput(storyboardFacts(photo));
    expect(text).toMatch(/Notes of rose and amber/);
    expect(text).not.toMatch(/surface|backdrop/);
    // the prompt asks for selling lines, with examples, and the letter limit
    expect(text).toMatch(/^Words on screen: at most 22 letters each \(one line\)$/m);
  });

  it("(A8 re-test 2) headlines are one short line (registry letters), else the product's name", () => {
    const answer = { scenes: Array.from({ length: 6 }, (_, i) => ({ text: i === 1 ? "A soft rose scent that lasts from morning to night" : i === 2 ? "Rose and amber" : `Note ${i}`, sub: "", seconds: 2.5, motion: "zoom_in" as const })), mood: "elegant" as const, style: "luxurious" as const };
    const b = toStoryboard(answer, input, "m");
    for (const s of b.scenes) expect([...s.text].length, s.text).toBeLessThanOrEqual(22);
    // no comma to cut at: the product's name, never a phrase cut in the middle ("A soft rose scent that")
    expect(b.scenes[1].text).toBe(input.items[0].name);
    const clause = toStoryboard({ ...answer, scenes: answer.scenes.map((x, i) => (i === 2 ? { ...x, text: "Rose and amber, all day long" } : x)) }, input, "m");
    expect(clause.scenes[2].text).toBe("Rose and amber");
    // (A8.5) a middle scene that repeats earlier words becomes a wordless close-up; the closing scene keeps its words
    const repeated = toStoryboard({ ...answer, scenes: answer.scenes.map((x, i) => ({ ...x, text: i === 1 ? "Rose and amber" : i === 3 || i === 5 ? "Rose and amber" : x.text })) }, input, "m");
    expect(repeated.scenes.map((x) => x.text)).toEqual(["Note 0", "Rose and amber", "", "", "Note 4", "Rose and amber"]);
    expect(repeated.fixes).toContain("Repeated words on a scene removed.");
    // the simple storyboard's long title is shortened too
    expect([...simpleStoryboard({ ...input, title: "Meet our new rose perfume for every single day" }).scenes[0].text].length).toBeLessThanOrEqual(22);
  });

  it("(A8 re-test 2) the mood is one that fits the business and its voice (registry); without the AI it turns by product", () => {
    const fit = { ...input, moods: ["upbeat", "calm"] as const };
    expect(toStoryboard({ scenes: [], mood: "elegant", style: "soft" }, fit as never, "m").info.mood).not.toBe("elegant");
    expect(toStoryboard({ scenes: [], mood: "calm", style: "soft" }, fit as never, "m").info.mood).toBe("calm");
    expect(storyboardInput(storyboardFacts(fit as never))).toMatch(/^Moods: upbeat \| calm$/m);
    const moods = new Set(["a", "b", "c", "d", "e", "f"].map((id) => simpleStoryboard({ ...fit, items: [{ ...input.items[0], productId: id }] } as never).info.mood));
    expect([...moods].every((m) => m === "upbeat" || m === "calm")).toBe(true);
    expect(moods.size).toBe(2);
  });
});
