/* A8 re-test 3 in the text agent and the reviewer (no network): "Write it" never keeps a sentence about the product's
   photo (its backdrop, the surface), a product description read from the photo loses those words before the writer
   sees them, and the gate's code checks give a tip when a caption (say, typed by a person) describes the photo. */
import { describe, expect, it } from "vitest";
import { registry } from "@contentbee/shared/platforms/registry";
import { PHOTO_FIX } from "@contentbee/shared/rules/captions";
import { REVIEW_LABEL, reviewChecks } from "@contentbee/shared/rules/review";
import { checkAnswer, fakeCaptionAnswer, productFacts } from "../agents/text";
import { codeItems } from "../agents/reviewer";
import { captionAnswerSchema, captionInput, captionSystem, CAPTION_PROMPT_VERSION, fromKeyed } from "../prompts/caption";
import { POST_FACTS } from "./text-fixtures";

const answer = () =>
  fromKeyed(fakeCaptionAnswer({ task: "post.generate", model: "writer", system: "", input: [{ text: captionInput({ title: "T", format: "image", pillar: "", brief: "", campaign: null, product: { name: "Tunic", names: {}, facts: [], price: "$54" }, platforms: [{ manifest: registry.manifest("facebook"), hashtags: 2 }], languages: ["en"], uiLanguage: "en" }) }], schema: captionAnswerSchema(["facebook"], ["en"]), maxOutputTokens: 100 }));

describe("captions never describe the product's photo", () => {
  it("a sentence about the backdrop and the surface is removed from the option; the rest stays", () => {
    const a = answer();
    a.versions[0].languages[0].options[0].body = "Light cotton for warm days. The dark backdrop and wooden surface make the white shine.";
    const r = checkAnswer(a, POST_FACTS);
    const text = r.versions.facebook!.captions.en.options[0].text;
    expect(text).toContain("Light cotton for warm days.");
    expect(text).not.toMatch(/backdrop|surface/);
    expect(r.fixes).toContain(PHOTO_FIX);
  });

  it("a word of the post's own title or brief stays (the person chose it)", () => {
    const a = answer();
    a.versions[0].languages[0].options[0].body = "Our studio backdrop series is here.";
    const r = checkAnswer(a, { ...POST_FACTS, title: "Studio backdrop series" });
    expect(r.versions.facebook!.captions.en.options[0].text).toContain("Our studio backdrop series is here.");
  });

  it("the product's description loses what describes its photo before the writer sees it", () => {
    const facts = productFacts({ ...POST_FACTS.product!, description: "A gold link watch with a steel clasp, standing on a wooden surface against a dark backdrop." });
    const line = facts.find((f) => f.startsWith("description:"))!;
    expect(line).toMatch(/gold link watch with a steel clasp/);
    expect(line).not.toMatch(/surface|backdrop/);
    // a description that is only about the photo is left out
    expect(productFacts({ ...POST_FACTS.product!, description: "Photographed on a marble surface." }).some((f) => f.startsWith("description:"))).toBe(false);
  });

  it("the prompt says so (caption-7)", () => {
    expect(CAPTION_PROMPT_VERSION).toBe("caption-7");
    expect(captionSystem()).toMatch(/never about its photo/);
  });

  it("the gate's code checks: a tip (never a failure) when a caption describes the photo; the product's name is fine", () => {
    const t = { key: "x", platform: "facebook" as const, lang: "en", text: "Gold that shines against the dark backdrop." };
    const tip = codeItems(t, [], "", { own: "Gold Link Watch" }).find((i) => /describes the photo/.test(i.note));
    expect(tip).toMatchObject({ kind: "photo", status: "warn" });
    // its own row, never under "Only claims your business info backs" (and never a failure)
    const rows = reviewChecks(codeItems(t, [], "", { own: "Gold Link Watch" }), (id) => id);
    expect(rows.find((c) => c.label === REVIEW_LABEL.photo)).toMatchObject({ status: "warn", note: expect.stringContaining("describes the photo") });
    expect(rows.some((c) => c.label === REVIEW_LABEL.claims)).toBe(false);
    expect(tip!.note).toMatch(/“backdrop”/);
    expect(codeItems({ ...t, text: "The Label Tee is back." }, [], "", { own: "Label Tee" }).some((i) => /describes the photo/.test(i.note))).toBe(false);
    // without product facts (older callers): no photo check
    expect(codeItems(t, []).some((i) => /describes the photo/.test(i.note))).toBe(false);
  });
});
