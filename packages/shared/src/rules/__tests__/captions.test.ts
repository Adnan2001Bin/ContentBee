/* The text engine's code checks (A2): what code fixes or removes in every caption the AI writes. Prices only from
   the product (in the workspace currency, in any script's digits), no invented offers or sizes, banned words, the
   platform's limit, hashtags from the manifest, and the rule-based stand-ins. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { asciiDigits, captionText, checkCaption, fallbackText, optionInUse, pickHashtags, scriptsOf, simpleCaption, simpleEditText, simpleOptions, simplePostAi, type CaptionFacts } from "../captions";
import { captionLength } from "../quality";

const usd = { currency: "USD", locale: "en-US" };
const facts = (o: Partial<CaptionFacts> = {}): CaptionFacts => ({ price: 54, region: usd, banned: [], sizes: "S, M, L", languages: ["en", "bn"], ...o });
const run = (text: string, f: CaptionFacts = facts(), max = 2200, money: string | null = "$54") => checkCaption(text, f, { max, money });

describe("checkCaption: prices come only from the product", () => {
  it("keeps the product's own price", () => {
    expect(run("New linen tunic. Only $54. Shop now!")).toEqual({ text: "New linen tunic. Only $54. Shop now!", fixes: [] });
  });
  it("replaces a wrong amount in the workspace currency with the product's price", () => {
    const r = run("New linen tunic. Only $49. Shop now!");
    expect(r.text).toBe("New linen tunic. Only $54. Shop now!");
    expect(r.fixes).toEqual(["A wrong price was corrected."]);
  });
  it("removes the sentence with a price when the product has none", () => {
    const r = run("New linen tunic. Only $49. Shop now!", facts({ price: null }), 2200, null);
    expect(r.text).toBe("New linen tunic. Shop now!");
    expect(r.fixes[0]).toMatch(/no price yet/);
  });
  it("removes an amount in another currency or written with a currency code", () => {
    expect(run("Linen tunic. Now €54 in store. Come by.").text).toBe("Linen tunic. Come by.");
    expect(run("Linen tunic. Now 54 USD. Come by.").text).toBe("Linen tunic. Come by.");
  });
  it("reads prices written in another script's digits (a wrong one is corrected)", () => {
    expect(asciiDigits("দাম $৪৯", ["bn"])).toBe("দাম $49");
    const r = run("নতুন টিউনিক। দাম $৪৯। আজই অর্ডার করুন।");
    expect(r.text).toContain("$54");
    expect(r.text).not.toMatch(/৪৯|49/);
  });
  it("works in another currency and locale from the region (nothing is fixed to one market)", () => {
    const eur = { currency: "EUR", locale: "de-DE" };
    const r = checkCaption("Neue Tunika. Nur 49 €. Jetzt shoppen.", facts({ region: eur }), { max: 2200, money: "54 €" });
    expect(r.text).toBe("Neue Tunika. Nur 54 €. Jetzt shoppen.");
  });
});

describe("checkCaption: no invented offers or sizes", () => {
  it("removes a percentage (the business set no discount), in any percent sign", () => {
    expect(run("Linen tunic. 20% off today only! Shop now.").text).toBe("Linen tunic. Shop now.");
    expect(run("Linen tunic. ٪20 today. Shop now.").text).toBe("Linen tunic. Shop now.");
  });
  it("removes a sentence with a size the product doesn't come in; a range allows the sizes in between", () => {
    expect(run("Linen tunic. Sizes S to XXL. Shop now.").text).toBe("Linen tunic. Shop now.");
    expect(run("Linen tunic. In S, M and L. Shop now.").text).toBe("Linen tunic. In S, M and L. Shop now.");
    expect(run("Linen tunic. Now in XL. Shop now.", facts({ sizes: "S–XL" })).text).toBe("Linen tunic. Now in XL. Shop now.");
    expect(run("Linen tunic. Now in M. Shop now.", facts({ sizes: "" })).text).toBe("Linen tunic. Shop now.");
  });
  it("an elision is not a size (L'été, l'atelier)", () => {
    expect(run("L'été est là. Tunique en lin.").text).toBe("L'été est là. Tunique en lin.");
  });
});

describe("checkCaption: brand words and platform limits", () => {
  it("removes banned words", () => {
    const r = run("Cheap linen tunic. Shop now.", facts({ banned: ["cheap"] }));
    expect(r.text).toBe("linen tunic. Shop now.");
    expect(r.fixes[0]).toMatch(/banned/);
  });
  it("shortens to the platform's limit (caption + hashtags), keeping the hook and the call to action", () => {
    const text = "Hook line.\n\nOne. Two. Three. Four. Five.\n\nShop now.";
    const r = checkCaption(text, facts(), { max: 40, hashtags: ["#a"], money: "$54" });
    expect(captionLength(r.text!, ["#a"])).toBeLessThanOrEqual(40);
    expect(r.text).toMatch(/^Hook line\./);
    expect(r.text).toMatch(/Shop now\.$/);
    expect(r.fixes).toContain("Shortened to fit the platform's limit.");
  });
  it("cuts a single long sentence at a word with an ellipsis", () => {
    const r = checkCaption("word ".repeat(50).trim(), facts(), { max: 30, money: "$54" });
    expect([...r.text!].length).toBeLessThanOrEqual(30);
    expect(r.text).toMatch(/…$/);
  });
  it("nothing usable left → null", () => {
    expect(run("20% off!").text).toBeNull();
  });
});

describe("hashtags, options and stand-ins", () => {
  const ig = registry.manifest("instagram");
  const fb = registry.manifest("facebook");
  it("the brand's hashtags first, then the AI's, as many as the manifest advises, no duplicates", () => {
    const tags = pickHashtags(["#Linen", "summer style", "linen", "#new"], ["#FashionStore"], ig);
    expect(tags[0]).toBe("#FashionStore");
    expect(tags).toContain("#Linen");
    expect(tags).toContain("#summerstyle");
    expect(tags.filter((t) => t.toLowerCase() === "#linen")).toHaveLength(1);
    expect(tags.length).toBeLessThanOrEqual(Math.min(ig.text.hashtagsAdvised ?? 3, ig.text.maxHashtags ?? Infinity));
    expect(pickHashtags(["a", "b", "c", "d", "e", "f", "g"], [], fb)).toHaveLength(fb.text.hashtagsAdvised ?? 3);
  });
  it("hashtags in a non-Latin script keep their letters and marks", () => {
    expect(pickHashtags(["নতুন পোশাক"], [], ig)).toEqual(["#নতুনপোশাক"]);
  });
  it("captionText joins hook, body and call to action as paragraphs", () => {
    expect(captionText({ hook: " Hi ", body: "Body.", cta: "" })).toBe("Hi\n\nBody.");
  });
  it("optionInUse finds the option in the caption box", () => {
    const set = { options: [{ text: "A", reason: "" }, { text: "B", reason: "" }], best: 0 };
    expect(optionInUse(set, "B ")).toBe(1);
    expect(optionInUse(set, "C")).toBe(-1);
  });
  it("the simple version: product facts with the price, three distinct options, other languages empty", () => {
    const p = { title: "Tunic", product: { name: "Breezy Cotton Tunic", sizes: "S, M" }, money: "$54", cta: "Shop now" };
    expect(simpleCaption(p)).toBe("Breezy Cotton Tunic ✨ Sizes S, M. $54. Shop now");
    expect(simpleCaption({ ...p, product: null })).toBe("Tunic ✨ Shop now");
    const set = simpleOptions(p, usd);
    expect(set.best).toBe(0);
    expect(new Set(set.options.map((o) => o.text)).size).toBe(set.options.length);
    const ai = simplePostAi({ ...p, platforms: ["facebook", "instagram"], defaultLanguage: "en", brandHashtags: ["#Shop"] }, usd, (id) => registry.manifest(id), { at: "2026-04-06T10:00:00Z", fallback: "cap" });
    expect(Object.keys(ai.versions)).toEqual(["facebook", "instagram"]);
    expect(ai.versions.facebook!.captions.en.options[0].text).toContain("$54");
    expect(ai.versions.facebook!.captions.bn).toBeUndefined();
    expect(ai.fallback).toBe("cap");
    expect(fallbackText("cap")).toMatch(/budget/);
    expect(simplePostAi({ ...p, platforms: ["facebook"], defaultLanguage: "en", brandHashtags: [] }, usd, (id) => registry.manifest(id), { at: "x", fallback: "cap", capScope: "day" }).capScope).toBe("day");
  });

  it("(LI1) a platform with its own way of writing: the calm option first, and no livelier one", () => {
    const own = registry.enabled().find((m) => m.writing)!;
    const p = { title: "Tunic", product: { name: "Breezy Cotton Tunic", sizes: "S, M" }, money: "$54", cta: "Shop now" };
    const set = simpleOptions(p, usd, "en", "en", own);
    expect(set.best).toBe(0);
    expect(set.options.map((o) => o.text)).toEqual(["Breezy Cotton Tunic. Sizes S, M. $54. Shop now", "Breezy Cotton Tunic ✨ Sizes S, M. $54. Shop now"]);
    // the other platforms of the same post keep theirs
    const ai = simplePostAi({ ...p, platforms: ["facebook", own.id], defaultLanguage: "en", brandHashtags: ["#Shop"] }, usd, (id) => registry.manifest(id), { at: "x", fallback: "off" });
    expect(ai.versions.facebook!.captions.en.options.map((o) => o.text)).toEqual(simpleOptions(p, usd, "en", "en", registry.manifest("facebook")).options.map((o) => o.text));
    expect(ai.versions.facebook!.captions.en.options).toHaveLength(3);
    expect(ai.versions[own.id]!.captions.en.options[0].text).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("the cap message names the budget that ran out and when it resets", () => {
    expect(fallbackText("cap", "day")).toMatch(/^Today's AI budget is used up \(it resets tomorrow\), so this is a simple version/);
    expect(fallbackText("cap", "month")).toMatch(/^This month's AI budget is used up \(it resets at the start of next month\)/);
    expect(fallbackText("cap", "global")).toMatch(/^ContentBee's AI is paused for now/);
    expect(fallbackText("cap", "day")).not.toMatch(/month/);
    expect(fallbackText("cap", "month")).not.toMatch(/today|tomorrow/i);
  });

  it("a rewrite chip on the simple version says so, and why", () => {
    expect(simpleEditText("Shorter", "cap", "day")).toBe("Simple version (shorter): today's AI budget is used up (it resets tomorrow).");
    expect(simpleEditText("More professional", "off")).toBe("Simple version (more professional): the AI is off.");
    expect(simpleEditText("Shorter", "unavailable")).not.toMatch(/AI rewrote/);
  });

  it("reads the writing systems of a text (letters only)", () => {
    expect([...scriptsOf("Hello, 54 $")]).toEqual(["Latin"]);
    expect([...scriptsOf("ব্রিজি কটন")]).toEqual(["Bengali"]);
    expect([...scriptsOf("Tunic টিউনিক")].sort()).toEqual(["Bengali", "Latin"]);
    expect(scriptsOf("123 !").size).toBe(0);
  });
});
