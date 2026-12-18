/* A3 rules (pure): the fact rules (offers, sizes, colours) in every caption language from the language registry, the
   review's checks, reasons and score, script and near-copy checks, Autopilot reading the real review, the stand-in
   filling every caption language, and "Shorter" keeping paragraph breaks. */
import { describe, expect, it } from "vitest";
import { languages } from "../../markets/languages";
import { registry } from "../../platforms/registry";
import type { PlatformId } from "../../platforms/types";
import { autopilotDecision, RECOMMENDED_RULES } from "../automation";
import { simplePostAi } from "../captions";
import { factChecks, factContext, factProblems, removeFactSentences } from "../facts";
import { gateFor } from "../posts";
import { PostReviewSchema } from "../../contract/schemas";
import { captionsHash, copyItem, gateScore, REVIEW_LABEL, needsPersonText, reviewChecks, reviewFresh, reviewReasons, scriptCheck, similarity, type PostReview, type ReviewItem } from "../review";
import { keepParagraphs, rewrite } from "../studio";

const TUNIC = { name: "Breezy Cotton Tunic", sizes: "S, M, L", color: "#FFFFFF", colorName: "white", tags: ["cotton"], description: "A light cotton tunic." };
const ctx = factContext(TUNIC, null, null);
const name = (id: PlatformId) => registry.manifest(id).name;

describe("fact rules", () => {
  it("an offer the business never set fails in any caption language; a percentage too", () => {
    expect(factProblems("Breezy Cotton Tunic, 20% off today.", "en", ctx)).toContainEqual({ kind: "offer", text: "20%" });
    expect(factProblems("Túnica Breezy con descuento hoy.", "es", ctx).map((p) => p.kind)).toContain("offer");
    expect(factProblems("Light cotton for warm days.", "en", ctx)).toEqual([]);
  });

  it("an offer the campaign or step sets is backed", () => {
    const sale = factContext(TUNIC, { name: "Summer sale", goal: "20% off tunics" }, "Launch");
    expect(factProblems("Breezy Cotton Tunic, 20% off today.", "en", sale)).toEqual([]);
  });

  it("sizes must be the product's; a colour the product doesn't have is only a warning", () => {
    expect(factProblems("Now in XXL.", "en", ctx)).toContainEqual({ kind: "size", text: "XXL" });
    expect(factProblems("In S, M and L.", "en", ctx)).toEqual([]);
    const checks = factChecks({ en: "The red tunic is back." }, ctx);
    expect(checks.find((c) => c.label === "Colours match the product")?.status).toBe("warn");
    expect(factChecks({ en: "The white tunic is back." }, ctx).every((c) => c.status === "pass")).toBe(true);
  });

  it("the one-tap fix removes only the offending sentence and keeps the paragraphs", () => {
    const t = "Breezy Cotton Tunic. 30% off today!\n\nLight cotton for warm days. Shop now.";
    expect(removeFactSentences(t, "en", ctx, "offer")).toBe("Breezy Cotton Tunic.\n\nLight cotton for warm days. Shop now.");
  });

  it("the gate runs the fact rules with the hard rules (offer → fail with a fix)", () => {
    const p = { platforms: ["facebook" as PlatformId], captions: { en: "Breezy Cotton Tunic, 30% off. Shop now." }, versions: { facebook: { captions: { en: "Breezy Cotton Tunic, 30% off. Shop now." }, hashtags: ["#a"], ratio: "4:5" } }, media: undefined, productId: "p" };
    const ws = { region: { currency: "USD", locale: "en-US" }, brand: { banned: [], tone: "Friendly", hashtags: [] }, languages: { default: "en", captions: ["en"] } };
    const [g] = gateFor(p as never, { manifest: (id) => registry.manifest(id), product: { ...TUNIC, id: "p", category: "Tops", price: 54, stock: 3, shape: "tunic", confirmedTags: [] } as never, workspace: ws as never });
    expect(g.checks.find((c) => c.label === "Only offers you set")).toMatchObject({ status: "fail", fix: "offer" });
  });

  it("every caption language in the registry has fact words", () => {
    for (const l of languages.captionLanguages()) expect(languages.facts(l.code), l.code).toBeTruthy();
  });
});

describe("review rules", () => {
  const item = (o: Partial<ReviewItem>): ReviewItem => ({ platform: "facebook", lang: "en", kind: "claims", status: "pass", note: "", ...o });

  it("checks are one per kind (the worst across platforms and languages), reasons name the platform and language", () => {
    const items = [item({}), item({ platform: "instagram", status: "fail", note: "Your business info doesn't say this." }), item({ kind: "tone", status: "warn", note: "A bit formal." })];
    const checks = reviewChecks(items, name);
    expect(checks.find((c) => c.label === "Only claims your business info backs")?.status).toBe("fail");
    expect(reviewReasons(items, name)[0]).toContain(name("instagram"));
  });

  it("(A8 re-test 3) the photo tip is its own row, a warning under its own label, never under the claims row", () => {
    const checks = reviewChecks([item({}), item({ kind: "photo", status: "warn", note: "“backdrop” describes the photo, not the product." })], name);
    expect(REVIEW_LABEL.photo).toBe("About the product, not its photo");
    expect(checks.find((c) => c.label === REVIEW_LABEL.photo)).toMatchObject({ status: "warn", note: expect.stringContaining("backdrop") });
    expect(checks.find((c) => c.label === REVIEW_LABEL.claims)).toMatchObject({ status: "pass" });
    expect(checks.find((c) => c.label === REVIEW_LABEL.claims)?.note).toBeUndefined();
    // a stored review with the new kind passes the API contract
    expect(PostReviewSchema.shape.items.element.shape.kind.options).toContain("photo");
  });

  it("the score counts the review: a failing reviewer check lowers it below a clean one", () => {
    const clean = gateScore([], { checks: reviewChecks([item({})], name) });
    const failing = gateScore([], { checks: reviewChecks([item({ status: "fail", note: "x" })], name) });
    expect(failing).toBeLessThan(clean);
  });

  it("a review is fresh only for the captions it checked", () => {
    const v = { facebook: { en: "Hello" } };
    const r = { textHash: captionsHash(v) };
    expect(reviewFresh(r, v)).toBe(true);
    expect(reviewFresh(r, { facebook: { en: "Hello!" } })).toBe(false);
  });

  it("the script check reads the language registry (a non-Latin language written in Latin letters fails)", () => {
    expect(scriptCheck("ব্রিজি কটন টিউনিক", "bn").ok).toBe(true);
    expect(scriptCheck("Breezy Cotton Tunic, light and easy", "bn").ok).toBe(false);
    expect(scriptCheck("Breezy Cotton Tunic", "en").ok).toBe(true);
  });

  it("near copies: the same caption with a changed word is a copy; short texts never are", () => {
    const a = "Meet the Breezy Cotton Tunic, light cotton for warm days and easy weekends.";
    expect(similarity(a, a.replace("easy", "lazy"))).toBeGreaterThan(0.6);
    expect(copyItem(a, [{ title: "Old", text: a }]).status).toBe("fail");
    expect(similarity("Shop now", "Shop now")).toBe(0);
  });

  it("needs-a-person wording comes from the reasons", () => {
    expect(needsPersonText({ needsPerson: true, reasons: ["Facebook (English): Your business info doesn't say this."] })).toMatch(/^Needs a person/);
    expect(needsPersonText({ needsPerson: false, reasons: [] })).toBeNull();
  });
});

describe("Autopilot reads the real review", () => {
  const post = { platforms: ["facebook" as PlatformId], format: "image" as const, score: 95, title: "Hello", captions: { en: "Hello" }, step: null };
  const review = (o: Partial<PostReview>): PostReview => ({ by: "ai", at: "", checks: [], items: [], needsPerson: false, reasons: [], tries: 1, textHash: "", ...o });
  const pl = { id: "facebook" as PlatformId, name: "Facebook" };

  it("a review that needs a person holds the post, with the reason", () => {
    const d = autopilotDecision({ ...post, review: review({ needsPerson: true, reasons: ["Unbacked claim."] }) }, pl, "autopilot", RECOMMENDED_RULES);
    expect(d).toMatchObject({ auto: false });
    expect(d.reason).toMatch(/Needs a person/);
  });

  it("AI text without the AI reviewer's check waits; the simple version (fallback) and a person's text don't need it", () => {
    expect(autopilotDecision({ ...post, ai: { fallback: null }, review: review({ by: "rules" }) }, pl, "autopilot", RECOMMENDED_RULES).auto).toBe(false);
    expect(autopilotDecision({ ...post, ai: { fallback: null }, review: review({}) }, pl, "autopilot", RECOMMENDED_RULES).auto).toBe(true);
    expect(autopilotDecision({ ...post, ai: { fallback: "cap" }, review: review({ by: "rules" }) }, pl, "autopilot", RECOMMENDED_RULES).auto).toBe(true);
    expect(autopilotDecision({ ...post }, pl, "autopilot", RECOMMENDED_RULES).auto).toBe(true);
  });
});

describe("stand-ins", () => {
  it("the simple version fills every platform × caption language, with hashtags from the product and brand", () => {
    const ai = simplePostAi(
      { title: "Hello", product: { name: "Breezy Cotton Tunic", sizes: "S, M, L", names: { es: "Túnica Breezy" }, tags: ["cotton"], category: "Tops" }, money: "$54", cta: "Shop now", platforms: ["facebook", "instagram"], defaultLanguage: "en", languages: ["en", "es", "bn"], brandHashtags: ["#FashionStore"] },
      { currency: "USD", locale: "en-US" },
      (id) => registry.manifest(id),
      { at: "2026-04-06T15:00:00Z", fallback: "cap", capScope: null, runId: null },
    );
    for (const p of ["facebook", "instagram"] as const) {
      const v = ai.versions[p]!;
      for (const l of ["en", "es", "bn"]) expect(v.captions[l]?.options.length, `${p} ${l}`).toBeGreaterThan(0);
      expect(v.hashtags.length).toBeGreaterThan(0);
      expect(v.hashtags).toContain("#FashionStore");
    }
    expect(ai.versions.facebook!.captions.es.options[0].text).toContain("Túnica Breezy");
  });

  it("Shorter keeps paragraph breaks (the model's answer and the stand-in)", () => {
    const original = "Breezy Cotton Tunic is here.\n\nLight cotton for warm days, in S, M and L.\n\nShop now.";
    expect(keepParagraphs(original, "Breezy Cotton Tunic is here. Light cotton. Shop now.")).toBe("Breezy Cotton Tunic is here.\n\nLight cotton.\n\nShop now.");
    expect(keepParagraphs(original, "Already\n\nsplit.")).toBe("Already\n\nsplit.");
    expect(keepParagraphs("One paragraph. Two sentences.", "One paragraph.")).toBe("One paragraph.");
    const withPrice = "Breezy Cotton Tunic is here.\n\nOnly $54 this week. Shop now.";
    expect(rewrite(withPrice, "shorter", { price: "$54", region: { currency: "USD", locale: "en-US" } })).toContain("\n\n");
  });
});
