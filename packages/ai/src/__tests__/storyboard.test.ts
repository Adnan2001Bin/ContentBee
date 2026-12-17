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
    expect(text).toMatch(/^4\. closing line .*: Rose Eau de Parfum \(code shows the price here\)$/m);
    expect(text).toMatch(/^Motions: zoom_in \| zoom_out/m);
  });

  it("code checks every line: prices, discounts, banned words, hashtags and emoji never get through", () => {
    const b = toStoryboard(
      {
        scenes: [
          { text: "Only $19 today 🌹 #rose", sub: "Save 30% now.", seconds: 4, motion: "zoom_in" },
          { text: "Not cheap at all", sub: "Soft rose, all day.", seconds: 3, motion: "pan_left" },
          { text: "Close-up of the bottle", sub: "Close-up of the bottle", seconds: 99, motion: "still" },
          { text: "Shop it today", sub: "Order online.", seconds: 0.2, motion: "zoom_out" },
        ],
        mood: "elegant",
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
    expect(b.scenes[3]).toMatchObject({ text: "Shop it today", sub: "Order online.", price: true, motion: "zoom_out" });
    for (const s of b.scenes) {
      expect(s.to - s.from).toBeGreaterThanOrEqual(SCENE_SEC.min);
      expect(s.to - s.from).toBeLessThanOrEqual(SCENE_SEC.max);
      expect(s.text).not.toMatch(/#|\p{Extended_Pictographic}/u);
    }
    expect(b.scenes.at(-1)!.to).toBe(15);
    expect(b.fixes.length).toBeGreaterThan(0);
  });

  it("a short answer keeps every planned scene (the simple line fills in)", () => {
    const b = toStoryboard({ scenes: [{ text: "Hello", sub: "", seconds: 3, motion: "zoom_in" }], mood: "calm" }, input, "m");
    expect(b.scenes).toHaveLength(4);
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
});
