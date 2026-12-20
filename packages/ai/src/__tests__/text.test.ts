/* The text agent on fakes (A2, specs/ai/testing.md §1): captions per platform and caption language (one non-Latin),
   three options with the best pre-selected, code checks on every option (an invented discount and a wrong price never
   survive), the recovery rules (schema repair, refusal, cap), caption edits, and prompts that read the registries and
   stay valid for both providers' strict JSON modes. No network. */
import { describe, expect, it } from "vitest";
import { registry } from "@contentbee/shared/platforms/registry";
import { markets } from "@contentbee/shared/markets/registry";
import { languages } from "@contentbee/shared/markets/languages";
import { ctasFor } from "@contentbee/shared/rules/captions";
import { checkAnswer, editCaption, fakeCaptionAnswer, OWN_VIDEO_NOTE, writeCaptions, type PostFacts } from "../agents/text";
import type { Meter } from "../meter";
import { captionAnswerSchema, captionInput, captionSystem, fromKeyed } from "../prompts/caption";
import { RewriteAnswerSchema, rewriteInput, rewriteSystem } from "../prompts/rewrite";
import { FakeLlm, textOf } from "../providers/fake";
import { fakeHandlers } from "../runtime";
import { strictJsonSchema } from "../structured";
import { AiError } from "../types";
import { POST_FACTS, BRAIN } from "./text-fixtures";

/** A meter that records what was reserved and recorded (no database). */
function memMeter(o: { refuse?: boolean } = {}) {
  const log = { reserved: 0, recorded: 0, released: 0 };
  const meter = {
    reserve: async () => {
      if (o.refuse) throw new AiError("cap", "This month's AI budget for this workspace is used up.", { retryable: false });
      log.reserved++;
      return `r${log.reserved}`;
    },
    record: async () => void log.recorded++,
    release: async () => void log.released++,
  } as unknown as Meter;
  return { meter, log };
}
const ref = { workspaceId: "w", memberId: "m" };

describe("writeCaptions on FakeLlm", () => {
  it("writes every platform version in every caption language (one non-Latin), facts only from the product", async () => {
    const fake = new FakeLlm(fakeHandlers());
    const { meter, log } = memMeter();
    const r = await writeCaptions({ provider: fake, meter }, ref, POST_FACTS, BRAIN);
    expect(Object.keys(r.versions)).toEqual(["facebook", "instagram"]);
    for (const id of ["facebook", "instagram"] as const) {
      const v = r.versions[id]!;
      expect(v.hashtags[0]).toBe("#FashionStore");
      expect(v.hashtags.length).toBeLessThanOrEqual(registry.manifest(id).text.hashtagsAdvised ?? 3);
      for (const lang of ["en", "bn"]) {
        const set = v.captions[lang];
        // The fake's third option invents "20% off": code removes that sentence; the option stays only if it is still distinct.
        expect(set.options.length).toBeGreaterThanOrEqual(2);
        expect(set.best).toBeGreaterThanOrEqual(0);
        expect(set.best).toBeLessThan(set.options.length);
        for (const o of set.options) {
          expect(o.text).not.toMatch(/%/);
          for (const m of o.text.matchAll(/\$\s?(\d+)/g)) expect(m[1]).toBe("54");
        }
      }
      expect(v.captions.bn.options[0].text).toMatch(/\p{Script=Bengali}/u);
      expect(v.captions.bn.options[0].text).toContain("ব্রিজি কটন টিউনিক"); // the product's own name in that language
    }
    expect(r.fixes).toContain("A discount the business didn't set was removed.");
    expect(log).toEqual({ reserved: 1, recorded: 1, released: 0 });
    // One call, on the writer model, with the brain block as the cached part.
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ task: "post.generate", model: "fake-writer" });
    expect(fake.calls[0].req.brain).toBe(BRAIN);
    expect(fake.calls[0].req.cache).toBe("short");
  });

  it("an invented price is replaced by the product's price; a missing platform or language gets the simple version", () => {
    const a = fromKeyed(fakeCaptionAnswer({ task: "post.generate", model: "writer", system: "", input: [{ text: captionInput({ title: "T", format: "image", pillar: "", brief: "", campaign: null, product: { name: "Tunic", names: {}, facts: [], price: "$54" }, platforms: [{ manifest: registry.manifest("facebook"), hashtags: 2 }], languages: ["en"], uiLanguage: "en" }) }], schema: captionAnswerSchema(["facebook"], ["en"]), maxOutputTokens: 100 }));
    a.versions[0].languages[0].options[0].body = "Only $19 today.";
    const r = checkAnswer(a, POST_FACTS);
    expect(r.versions.facebook!.captions.en.options[0].text).toContain("$54");
    expect(r.versions.facebook!.captions.en.options[0].text).not.toContain("$19");
    expect(r.fixes).toContain("A wrong price was corrected.");
    // The answer had only Facebook in English: Instagram reuses its options (checked against Instagram's limits) and
    // Bangla, missing, gets the simple version in Bangla (A3 fix: no caption language is left empty), never a
    // word-for-word copy of the English.
    expect(r.versions.instagram!.captions.en.options.length).toBeGreaterThan(0);
    const bn = r.versions.facebook!.captions.bn.options;
    expect(bn.length).toBeGreaterThan(0);
    expect(bn.map((o) => o.text)).not.toContain(r.versions.facebook!.captions.en.options[0].text);
    expect(r.fixes.some((f) => /Bangla|Bengali/.test(f))).toBe(true);
  });

  it("an empty answer for the default language falls back to the simple caption from the facts", () => {
    const r = checkAnswer({ versions: [] }, POST_FACTS);
    expect(r.versions.facebook!.captions.en.options[0].text).toContain("$54");
    expect(r.versions.facebook!.captions.en.options[0].text).toContain("Breezy Cotton Tunic");
  });

  it("a schema failure gets one repair try (both attempts metered)", async () => {
    const fake = new FakeLlm(fakeHandlers()).failNext("schema");
    const { meter, log } = memMeter();
    const r = await writeCaptions({ provider: fake, meter }, ref, POST_FACTS, BRAIN);
    expect(r.versions.facebook).toBeDefined();
    expect(fake.calls).toHaveLength(2);
    expect(log.recorded).toBe(2);
  });

  it("a refusal and a reached cap surface as AiError (the caller uses the simple version); the cap never calls the model", async () => {
    const fake = new FakeLlm(fakeHandlers()).failNext("refused");
    await expect(writeCaptions({ provider: fake, meter: memMeter().meter }, ref, POST_FACTS, BRAIN)).rejects.toMatchObject({ kind: "refused" });
    const fake2 = new FakeLlm(fakeHandlers());
    await expect(writeCaptions({ provider: fake2, meter: memMeter({ refuse: true }).meter }, ref, POST_FACTS, BRAIN)).rejects.toMatchObject({ kind: "cap" });
    expect(fake2.calls).toHaveLength(0);
  });

  it("unknown stock (null) is not out of stock: the post is written, and the prompt never calls it out of stock", async () => {
    const fake = new FakeLlm(fakeHandlers());
    const r = await writeCaptions({ provider: fake, meter: memMeter().meter }, ref, { ...POST_FACTS, product: { ...POST_FACTS.product!, stock: null } }, BRAIN);
    expect(r.versions.facebook!.captions.en.options.length).toBeGreaterThan(0);
    expect(textOf(fake.calls[0].req)).not.toMatch(/out of stock/);
  });

  it("reasons are for the owner in the interface language: one in the caption's language is replaced by a short code-made one, the option stays", () => {
    const a = fromKeyed(fakeCaptionAnswer({ task: "post.generate", model: "writer", system: "", input: [{ text: captionInput({ title: "T", format: "image", pillar: "", brief: "", campaign: null, product: { name: "Tunic", names: {}, facts: [], price: "$54" }, platforms: [{ manifest: registry.manifest("facebook"), hashtags: 2 }], languages: ["en", "bn"], uiLanguage: "en" }) }], schema: captionAnswerSchema(["facebook"], ["en", "bn"]), maxOutputTokens: 100 }));
    const bn = a.versions[0].languages.find((l) => l.language === "bn")!;
    bn.options[0].reason = "প্রশ্ন দিয়ে শুরু করে পাঠককে যুক্ত করে।";
    bn.options[1].reason = "Opens with a question.";
    const r = checkAnswer(a, POST_FACTS);
    expect(r.versions.facebook!.captions.bn.options[0].text).toMatch(/\p{Script=Bengali}/u);
    expect(r.versions.facebook!.captions.bn.options[0].reason).not.toMatch(/\p{Script=Bengali}/u);
    expect(r.versions.facebook!.captions.bn.options[0].reason.length).toBeGreaterThan(10);
    expect(r.versions.facebook!.captions.bn.options[1].reason).toBe("Opens with a question.");
  });

  it("(A4 fix) a Spanish reason for a Spanish option is replaced by a code-made one in the interface language; never none", () => {
    const facts = { ...POST_FACTS, languages: ["en", "es"] };
    const a = fromKeyed(fakeCaptionAnswer({ task: "post.generate", model: "writer", system: "", input: [{ text: captionInput({ title: "T", format: "image", pillar: "", brief: "", campaign: null, product: { name: "Tunic", names: {}, facts: [], price: "$54" }, platforms: [{ manifest: registry.manifest("facebook"), hashtags: 2 }], languages: ["en", "es"], uiLanguage: "en" }) }], schema: captionAnswerSchema(["facebook"], ["en", "es"]), maxOutputTokens: 100 }));
    const es = a.versions[0].languages.find((l) => l.language === "es")!;
    for (const o of es.options) o.reason = "Empieza con una pregunta para que la gente comente y se anime a escribirnos.";
    const r = checkAnswer(a, facts);
    for (const o of r.versions.facebook!.captions.es.options) {
      expect(o.reason).not.toMatch(/pregunta|gente/);
      expect(o.reason.trim()).not.toBe("");
    }
  });

  it("(A4 fix) each language's regional variant comes from the registry and the region (Spanish for a US shop is Latin American)", () => {
    const base = { title: "T", format: "image" as const, pillar: "", brief: "", campaign: null, product: null, platforms: [{ manifest: registry.manifest("facebook"), hashtags: 2 }], languages: ["en", "es"], uiLanguage: "en" };
    const us = captionInput({ ...base, country: "US" });
    expect(us).toMatch(/- "es": Spanish \(Español\); regional variant: Latin American Spanish.*never "vosotros/);
    expect(us).toMatch(/- "en": English \(English\); regional variant: American English/);
    expect(captionInput({ ...base, country: "ES" })).toMatch(/regional variant: Spanish as written in Spain/);
    expect(captionInput({ ...base, languages: ["bn"] })).not.toMatch(/regional variant/);
  });

  it("(A4 fix) a giveaway's last day is written by code per caption language and region, never as an ISO date", () => {
    const t = captionInput({ title: "Scarf giveaway", format: "image", pillar: "", brief: "", campaign: null, product: null, giveaway: { prize: "a scarf", howToEnter: "comment", endsOn: "2026-12-20" }, platforms: [{ manifest: registry.manifest("facebook"), hashtags: 2 }], languages: ["en", "es"], uiLanguage: "en", country: "US" });
    expect(t).toContain('"December 20" in English');
    expect(t).toContain('"20 de diciembre" in Spanish');
    expect(t).not.toContain("2026-12-20");
  });

  it("an out-of-stock product is refused by code before any call", async () => {
    const fake = new FakeLlm(fakeHandlers());
    await expect(writeCaptions({ provider: fake, meter: memMeter().meter }, ref, { ...POST_FACTS, product: { ...POST_FACTS.product!, stock: 0 } }, BRAIN)).rejects.toThrow(/out of stock/);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("editCaption on FakeLlm", () => {
  const facts: Pick<PostFacts, "product" | "region" | "banned" | "languages"> = POST_FACTS;
  const run = (kind: Parameters<typeof editCaption>[2]["kind"], o: Partial<Parameters<typeof editCaption>[2]> = {}) =>
    editCaption({ provider: new FakeLlm(fakeHandlers()), meter: memMeter().meter }, ref, { kind, text: "Breezy Cotton Tunic ✨ Light and soft. Shop now!", lang: "en", max: 2200, facts, ...o }, BRAIN);
  it("shorter, more professional, emoji, price, translate and a typed change", async () => {
    expect((await run("shorter")).text).toBe("Breezy Cotton Tunic ✨ Light and soft.");
    expect((await run("pro")).text).not.toMatch(/✨|!/);
    expect((await run("emoji")).text).toMatch(/✨$/);
    expect((await run("price", { text: "Breezy Cotton Tunic. Shop now." })).text).toContain("$54");
    const bn = await run("translate", { text: "", source: "Breezy Cotton Tunic. Shop now.", lang: "bn" });
    expect(bn.text).toMatch(/^বাংলা: /);
    expect((await run("instruction", { instruction: "mention it is breathable" })).text).toContain("(mention it is breathable)");
  });
  it("the result is checked like a generated caption (a wrong price is corrected, the limit applies)", async () => {
    expect((await run("instruction", { text: "Tunic. Only $10.", instruction: "keep it" })).text).toBe("Tunic. Only $54. (keep it)");
    const short = await run("emoji", { max: 25 });
    expect([...short.text].length).toBeLessThanOrEqual(25);
  });
  it("nothing to change → invalid, before any call", async () => {
    await expect(run("shorter", { text: " " })).rejects.toMatchObject({ kind: "invalid" });
  });
});

describe("prompts: registries only, valid for strict JSON modes", () => {
  const input = captionInput({ title: "T", format: "image", pillar: "Product", brief: "", campaign: null, product: null, platforms: registry.enabled().map((m) => ({ manifest: m, hashtags: 2 })), languages: ["en", "bn"], uiLanguage: "en" });
  const rules = [captionSystem(), rewriteSystem()].join("\n");
  it("the rules name no platform, country, currency or language; the input names them from the registries", () => {
    for (const p of registry.list({ includeMock: true })) expect(rules).not.toMatch(new RegExp(`\\b${p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"));
    for (const r of markets.regions()) {
      expect(rules).not.toContain(r.country);
      expect(rules).not.toMatch(new RegExp(`\\b${r.currency}\\b`));
    }
    for (const l of languages.list()) expect(rules).not.toContain(l.native);
    for (const m of registry.enabled()) expect(input).toContain(`id "${m.id}": ${m.name}`);
    expect(input).toContain(`"bn": ${languages.get("bn").name} (${languages.get("bn").native})`);
    expect(rewriteInput({ kind: "translate", lang: "bn", max: 100, price: null, product: null })).toContain(languages.get("bn").native);
  });
  it("the post's angle (title and campaign step) is given as what every option is about", () => {
    const t = captionInput({ title: "Thank you", format: "image", pillar: "Customer", brief: "", campaign: { name: "Spring", goal: "", step: "Teaser" }, product: null, platforms: [{ manifest: registry.enabled()[0], hashtags: 2 }], languages: ["en"], uiLanguage: "en" });
    expect(t).toContain('Angle (every option is about this): Thank you; campaign step "Teaser"');
  });
  it("the rules forbid invented stories, events and shop or pickup claims, and ask for reasons in the interface language", () => {
    const sys = captionSystem();
    expect(sys).toMatch(/Never invent a story or an experience/);
    expect(sys).toMatch(/no event/);
    expect(sys).toMatch(/Never invite people to visit a shop, try something on in person, or pick something up unless the business brain says/);
    expect(sys).toMatch(/always written in the interface language named in the input, never in the caption.s language/);
    // A3 fix: urgency without invented dates, audience is context, offers and giveaways only when set.
    expect(sys).toMatch(/creates urgency/);
    expect(sys).toMatch(/never an invented date, deadline, stock level or offer/);
    expect(sys).toMatch(/audience in the business brain is who you write for, not text for the caption/);
    expect(sys).toMatch(/Giveaways: never mention a giveaway/);
    expect(sys).toMatch(/If the angle names an offer.*without inventing a discount/);
    expect(rewriteSystem()).toMatch(/Never add a story.*Never add an invitation to visit a shop/);
  });
  it("answer schemas use only what both providers' strict modes accept (no numeric, length or item-count limits)", () => {
    for (const s of [captionAnswerSchema(["facebook", "instagram"], ["en", "bn"]), RewriteAnswerSchema]) {
      const js = JSON.stringify(strictJsonSchema(s));
      for (const k of ["minimum", "maximum", "minLength", "maxLength", "maxItems", "oneOf", "multipleOf"]) expect(js).not.toContain(`"${k}"`);
      expect(js).not.toMatch(/"minItems":\s*[2-9]/);
    }
  });
});

/* A3 browser-test fixes (2026-12-16): the writer gets the giveaway and offer state as facts, the calls to action that fit
   each platform, and reasons in the interface language whatever the caption's language. */
describe("caption input after the A3 browser test", () => {
  const base = { title: "Scarf giveaway", format: "image" as const, pillar: "Community", brief: "", campaign: null, product: null, languages: ["en", "es"], uiLanguage: "en" };
  it("a set giveaway is given as facts; without one, the writer is told none is set", () => {
    const m = registry.enabled()[0];
    const set = captionInput({ ...base, giveaway: { prize: "a scarf", howToEnter: "tag a friend", endsOn: "2026-12-24" }, platforms: [{ manifest: m, hashtags: 2 }] });
    expect(set).toContain('Giveaway set by the business (facts): prize: a scarf; how to enter: tag a friend; last day to enter: "December 24" in English, "24 de diciembre" in Spanish.');
    const unset = captionInput({ ...base, platforms: [{ manifest: m, hashtags: 2 }] });
    expect(unset).toContain("No giveaway is set");
    expect(unset).toContain("No offer is set");
  });
  it("each platform lists only the calls to action that fit it", () => {
    for (const m of registry.enabled()) {
      const t = captionInput({ ...base, platforms: [{ manifest: m, hashtags: 2, ctas: ctasFor(["Shop the link in bio", "Message us to order"], m) }] });
      if (m.text.linksClickable) expect(t).not.toContain("link in bio");
      expect(t).toContain('"Message us to order"');
    }
  });
  it("the answer schema asks for reasons in the interface language", () => {
    const js = JSON.stringify(strictJsonSchema(captionAnswerSchema(["facebook"], ["es"], "en")));
    expect(js).toContain(`written in ${languages.get("en").name} (${languages.get("en").native}) whatever the caption`);
  });
});

describe("(V1) a caption for the owner's own video", () => {
  it("sends the video's cover frame and length as context, with the rule not to describe it; no frames, no image part", async () => {
    const fake = new FakeLlm(fakeHandlers());
    const cover = { mime: "image/webp" as const, data: Buffer.from("cover-frame") };
    const r = await writeCaptions({ provider: fake, meter: memMeter().meter }, ref, { ...POST_FACTS, ownVideo: { seconds: 14.6, frames: [cover] } }, BRAIN);
    expect(r.versions.instagram).toBeTruthy();
    const req = fake.calls.find((c) => c.task === "post.generate")!.req;
    const images = req.input.filter((p) => "image" in p);
    expect(images).toEqual([{ image: cover }]);
    expect(textOf(req)).toContain(OWN_VIDEO_NOTE);
    expect(textOf(req)).toContain("The video is 15 seconds long.");

    const plain = new FakeLlm(fakeHandlers());
    await writeCaptions({ provider: plain, meter: memMeter().meter }, ref, { ...POST_FACTS, ownVideo: { seconds: 10, frames: [] } }, BRAIN);
    const req2 = plain.calls.find((c) => c.task === "post.generate")!.req;
    expect(req2.input.some((p) => "image" in p)).toBe(false);
    expect(textOf(req2)).not.toContain(OWN_VIDEO_NOTE);
  });

  it("at most three frames go to the writer", async () => {
    const fake = new FakeLlm(fakeHandlers());
    const f = (n: number) => ({ mime: "image/jpeg" as const, data: Buffer.from(`f${n}`) });
    await writeCaptions({ provider: fake, meter: memMeter().meter }, ref, { ...POST_FACTS, ownVideo: { seconds: null, frames: [f(1), f(2), f(3), f(4)] } }, BRAIN);
    expect(fake.calls.find((c) => c.task === "post.generate")!.req.input.filter((p) => "image" in p)).toHaveLength(3);
  });
});
