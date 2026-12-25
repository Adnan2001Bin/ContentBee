/* LI1, a platform with its own way of writing (the manifest's `writing`: longer texts in another tone), on FakeLlm
   (specs/ai/architecture.md §32): its captions come from the same call with their own length, layout and tone under
   prompt versions of their own, the reviewer and an edit follow the same way, and every request without such a
   platform stays as it was (recorded.test.ts replays them byte for byte). */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { registry } from "@contentbee/shared/platforms/registry";
import { captionLength } from "@contentbee/shared/rules/quality";
import { ownWriting } from "@contentbee/shared/rules/writing";
import type { Meter } from "../meter";
import { memoryMemo, reviewTexts, type ReviewTarget } from "../agents/reviewer";
import { checkAnswer, editCaption, writeCaptions, type PostFacts } from "../agents/text";
import { buildReview } from "../gate";
import { captionMaxTokens, captionPromptVersion, captionSystem, SOFT_MAX } from "../prompts/caption";
import { reviewPromptVersion, reviewSystem } from "../prompts/review";
import { rewritePromptVersion, rewriteSystem } from "../prompts/rewrite";
import { FakeLlm, textOf } from "../providers/fake";
import { loadRecordings, requestKey } from "../providers/recorded";
import { fakeHandlers } from "../runtime";
import { strictJsonSchema } from "../structured";
import { BRAIN, POST_FACTS } from "./text-fixtures";

const meter = { reserve: async () => "r", record: async () => {}, release: async () => {} } as unknown as Meter;
const ref = { workspaceId: "w", memberId: "m" };
const fake = () => new FakeLlm(fakeHandlers());

const OWN = registry.enabled().find((m) => m.writing)!;
const PLAIN = registry.enabled().filter((m) => !m.writing).map((m) => m.id);
const POST: PostFacts = { ...POST_FACTS, platforms: [PLAIN[0], OWN.id] };
const call = async (f: PostFacts) => {
  const llm = fake();
  const r = await writeCaptions({ provider: llm, meter }, ref, f, BRAIN);
  return { r, req: llm.calls[0].req, text: textOf(llm.calls[0].req) };
};

describe("prompt versions", () => {
  it("a post with such a platform uses versions of its own, a post without one the recorded ones", () => {
    const v = (playbook: boolean, software: boolean) => captionPromptVersion({ playbook, software, writing: true });
    expect([v(false, false), v(true, false), v(false, true), v(true, true)]).toEqual(["caption-13", "caption-14", "caption-15", "caption-16"]);
    expect([rewritePromptVersion(false, true), rewritePromptVersion(true, true), reviewPromptVersion(false, true), reviewPromptVersion(true, true)]).toEqual(["rewrite-7", "rewrite-8", "review-5", "review-6"]);
    expect([captionPromptVersion({ playbook: false, software: false }), rewritePromptVersion(false), reviewPromptVersion(false)]).toEqual(["caption-7", "rewrite-4", "review-3"]);
  });

  it("each prompt gets one rule more and names no platform", () => {
    for (const software of [false, true]) {
      for (const [plain, writing] of [[captionSystem(software), captionSystem(software, true)], [rewriteSystem(software), rewriteSystem(software, true)], [reviewSystem(software), reviewSystem(software, true)]]) {
        const extra = writing.split("\n").filter((l) => !plain.split("\n").includes(l));
        expect(extra).toHaveLength(1);
        expect(extra[0]).toMatch(/own way of writing/);
        expect(writing.split("\n").filter((l) => l !== extra[0]).join("\n")).toBe(plain);
        for (const m of registry.list({ includeMock: true })) expect(writing, m.id).not.toMatch(new RegExp(`\\b${m.name}\\b`));
      }
    }
    // a longer text is no reason to invent
    expect(captionSystem(false, true)).toMatch(/Never fill it with claims, numbers, examples or stories the facts don't give/);
  });

  it("the tone in the manifest is a sentence for the prompt: about the reader, naming nobody", () => {
    for (const m of registry.list({ includeMock: true }).filter((x) => x.writing)) {
      const { tone, chars } = m.writing!;
      for (const other of registry.list({ includeMock: true })) expect(tone).not.toMatch(new RegExp(`\\b${other.name}\\b`));
      expect(tone.trim()).toMatch(/\.$/);
      expect(chars.min).toBeLessThan(chars.max);
      // room for the hashtags and a software plan's link under the longest caption
      expect(chars.max).toBeLessThan(m.text.maxCaption - 300);
      expect(chars.min).toBeGreaterThan(m.text.hookChars ?? 90);
    }
  });
});

describe("the captions", () => {
  it("its line says the length, the paragraphs and the tone; the other platform's line stays as it was", async () => {
    const { req, text } = await call(POST);
    expect(req.promptVersion).toBe("caption-13");
    expect(req.system).toBe(captionSystem(false, true));
    const line = (id: string, t = text) => t.split("\n").find((l) => l.startsWith(`- id "${id}"`))!;
    const w = OWN.writing!;
    expect(line(OWN.id)).toContain(`at most ${w.chars.max} characters per caption`);
    expect(line(OWN.id)).toContain(`its own way of writing: ${w.chars.min} to ${w.chars.max} characters in all, the body in two to four short paragraphs`);
    expect(line(OWN.id)).toContain(w.tone);
    // few hashtags: the brand's own one counts
    expect(line(OWN.id)).toContain(`; ${OWN.text.hashtagsAdvised! - 1} hashtags`);
    const alone = await call({ ...POST, platforms: [PLAIN[0]] });
    expect(line(PLAIN[0])).toBe(line(PLAIN[0], alone.text));
    expect(line(PLAIN[0])).toContain(`at most ${SOFT_MAX} characters per caption`);
    expect(alone.req.promptVersion).toBe("caption-7");
  });

  it("the answer's shape asks for paragraphs only there, and there is room for them in any script", async () => {
    const { req } = await call(POST);
    const shape = JSON.stringify(strictJsonSchema(req.schema));
    expect(shape.match(/two to four short paragraphs/g)).toHaveLength(POST.languages.length);
    expect(shape.match(/one to three short sentences/g)).toHaveLength(POST.languages.length);
    const plain = registry.manifest(PLAIN[0]);
    // without such a platform: 250 tokens an option, as recorded
    expect(captionMaxTokens([plain, plain], 2)).toBe(5_000);
    // three options as long as they may be, at two characters a token
    expect(captionMaxTokens([OWN], 1) - 2_000).toBeGreaterThan((3 * OWN.writing!.chars.max) / 2);
    expect(req.maxOutputTokens).toBe(captionMaxTokens([plain, OWN], POST.languages.length));
  });

  it("a post without such a platform sends exactly the request it always sent", async () => {
    const { req } = await call(POST_FACTS);
    expect(ownWriting(POST_FACTS.platforms)).toEqual([]);
    const recorded = loadRecordings(fileURLToPath(new URL("../../test/recordings", import.meta.url))).map((x) => x.key);
    expect(recorded).toContain(requestKey(req));
  });

  it("paragraphs stay paragraphs, also when the model put one line break between them; code still checks every sentence", () => {
    const option = { hook: "Most weeks fall apart on Tuesday.", body: "The plan lives in three places.\nNobody knows which one is right.\n\nOne list fixes that. It costs $19 a month.", cta: "Shop now", reason: "" };
    const { versions, fixes } = checkAnswer({ versions: [{ platform: OWN.id, hashtags: ["planning", "teams", "work"], languages: [{ language: "en", options: [option, { ...option, hook: "Where is your plan?" }], best: 0 }] }] }, { ...POST, platforms: [OWN.id], languages: ["en"] });
    const { captions, hashtags } = versions[OWN.id]!;
    // the wrong amount became the product's price, as in every caption
    expect(captions.en.options[0].text).toBe("Most weeks fall apart on Tuesday.\n\nThe plan lives in three places.\n\nNobody knows which one is right.\n\nOne list fixes that. It costs $54 a month.\n\nShop now");
    expect(fixes.join(" ")).toMatch(/price was corrected/);
    expect(hashtags).toHaveLength(OWN.text.hashtagsAdvised!);
    expect(captionLength(captions.en.options[0].text, hashtags)).toBeLessThan(OWN.text.maxCaption);
  });
});

describe("the reviewer", () => {
  const target = (platform: ReviewTarget["platform"], text: string): ReviewTarget => ({ key: `${platform}|en`, platform, lang: "en", text });
  const usual = target(PLAIN[0], "Light cotton for the weekend.\n\nShop now");
  const own = target(OWN.id, "A light tunic keeps a long working day comfortable.\n\nShop now");

  it("judges its captions by its own way of writing, and says so only when one of them is checked", async () => {
    const llm = fake();
    const r = await reviewTexts({ provider: llm, meter }, ref, POST, [usual, own], BRAIN);
    expect([...r.items.keys()]).toEqual([usual.key, own.key]);
    const { req } = llm.calls[0];
    expect(req.promptVersion).toBe("review-5");
    expect(req.system).toBe(reviewSystem(false, true));
    expect(textOf(req)).toContain(`Captions for ${OWN.name} have their own way of writing: ${OWN.writing!.tone}`);
    const plain = fake();
    await reviewTexts({ provider: plain, meter }, ref, POST, [usual], BRAIN);
    expect(plain.calls[0].req.promptVersion).toBe("review-3");
    expect(plain.calls[0].req.system).toBe(reviewSystem(false));
    expect(textOf(plain.calls[0].req)).not.toMatch(/own way of writing/);
  });

  it("a caption keeps its verdict whatever else is on the post", async () => {
    const memo = memoryMemo();
    const llm = fake();
    await reviewTexts({ provider: llm, meter }, ref, POST, [usual], BRAIN, { memo });
    await reviewTexts({ provider: llm, meter }, ref, POST, [usual, own], BRAIN, { memo });
    expect(llm.calls).toHaveLength(2);
    // the second call asks only about the new one
    expect(llm.calls[1].req.input.filter((p) => "untrusted" in p)).toHaveLength(1);
    await reviewTexts({ provider: llm, meter }, ref, POST, [usual, own], BRAIN, { memo });
    expect(llm.calls).toHaveLength(2);
  });

  it("the stored review names the version that judged it", async () => {
    const { items } = await reviewTexts({ provider: fake(), meter }, ref, POST, [usual, own], BRAIN);
    const at = new Date("2026-04-06T09:00:00Z");
    const of = (key: string) => buildReview(items.get(key)!, { by: "ai", at, tries: 1, textHash: "x", model: "m" }).promptVersion;
    expect([of(usual.key), of(own.key)]).toEqual(["review-3", "review-5"]);
  });
});

describe("an edit", () => {
  const facts = { product: POST.product, region: POST.region, banned: POST.banned, languages: POST.languages };
  const text = "A long day needs light cotton.\n\nThe tunic has a relaxed fit.\n\nShop now";
  it("keeps to the platform's way when the caption is for it", async () => {
    const llm = fake();
    const [writing] = ownWriting([OWN.id]);
    await editCaption({ provider: llm, meter }, ref, { kind: "shorter", text, lang: "en", max: 3_000, writing, facts }, BRAIN);
    const { req } = llm.calls[0];
    expect(req.promptVersion).toBe("rewrite-7");
    expect(req.system).toBe(rewriteSystem(false, true));
    expect(textOf(req)).toContain(`The platform is ${OWN.name}. Its own way of writing: ${OWN.writing!.tone}`);
    const plain = fake();
    await editCaption({ provider: plain, meter }, ref, { kind: "shorter", text, lang: "en", max: 3_000, facts }, BRAIN);
    expect(plain.calls[0].req.promptVersion).toBe("rewrite-4");
    expect(textOf(plain.calls[0].req)).not.toMatch(/way of writing/);
  });
});
