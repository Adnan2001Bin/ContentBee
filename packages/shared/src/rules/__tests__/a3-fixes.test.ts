/* A3 browser-test fixes (2026-12-16): giveaways are offers the owner sets, the planner never invents them, the reviewer's
   code checks (copied audience), the editor's wording (header, tries, submit toast), the approvals "waiting" definition,
   the simple version's per-platform call to action and localized templates, "more professional" by code, and reasons
   in the interface language. */
import { describe, expect, it } from "vitest";
import { registry } from "../../platforms/registry";
import { ctasFor, inInterfaceLanguage, likelyLanguage, simpleCaption, simpleOptions, simplePostAi } from "../captions";
import { factChecks, factContext, factProblems, GIVEAWAY_MISSING, giveawayProblem, ideaOfferProblem, isGiveawayText, needsGiveawayDetails, plannable } from "../facts";
import { approvalTimePassed, campaignIdeas, campaignProblem, fillSlotIdeas, submitOutcome, waitingForApproval } from "../posts";
import { audienceCopy, gateHeadline, triesText } from "../review";
import { calmer, rewrite } from "../studio";

const GIVE = { prize: "one Tie-dye Scarf", howToEnter: "follow us and tag a friend in the comments", endsOn: "2026-12-24" };
const fb = registry.manifest("facebook");
const ig = registry.manifest("instagram");

describe("giveaways are offers the owner sets", () => {
  it("giveaway words are found in every registry language, and a giveaway needs prize, entry and last day", () => {
    expect(isGiveawayText("Tie-dye scarf giveaway")).toBe(true);
    expect(isGiveawayText("Sorteo de pañuelos")).toBe(true);
    expect(isGiveawayText("New scarf colours")).toBe(false);
    expect(giveawayProblem(null)).toBe("Add the prize.");
    expect(giveawayProblem({ prize: "x" })).toBe("Say how people enter.");
    expect(giveawayProblem({ prize: "x", howToEnter: "y" })).toBe("Pick the last day to enter.");
    expect(giveawayProblem(GIVE, "2026-12-25")).toBe("The last day to enter has passed. Pick a new one.");
    expect(giveawayProblem(GIVE, "2026-12-16")).toBeNull();
  });
  it("without a giveaway set, giveaway words fail the offer rule; with one, its words and details pass", () => {
    const caption = "Giveaway! Win one Tie-dye Scarf: follow us and tag a friend in the comments. Enter by Dec 24. Free shipping to the lucky winner? No, just the prize.";
    const unset = factProblems("Giveaway time: win a free Tie-dye Scarf!", "en", factContext(null, null));
    expect(unset.some((p) => p.kind === "offer" && p.giveaway)).toBe(true);
    const set = factProblems("Giveaway time! Win one Tie-dye Scarf: follow us and tag a friend in the comments. The lucky winner gets it for free.", "en", factContext(null, null, null, GIVE));
    expect(set).toEqual([]);
    // Another offer next to the giveaway still needs a set offer.
    expect(factProblems("Giveaway time! Plus 20% off everything.", "en", factContext(null, null, null, GIVE)).some((p) => p.kind === "offer")).toBe(true);
    const checks = factChecks({ en: caption }, factContext(null, null));
    expect(checks.find((c) => c.status === "fail")?.note).toMatch(/no giveaway set/);
  });
  it("Write it is refused for a giveaway post without details", () => {
    expect(needsGiveawayDetails({ title: "Tie-dye scarf giveaway" })).toBe(true);
    expect(needsGiveawayDetails({ title: "Look of the day", campaignName: "Winter giveaway" })).toBe(true);
    expect(needsGiveawayDetails({ title: "Tie-dye scarf giveaway", giveaway: GIVE })).toBe(false);
    expect(needsGiveawayDetails({ title: "Look of the day" })).toBe(false);
    expect(GIVEAWAY_MISSING).toMatch(/Add the giveaway details first/);
  });
  it("the planner never plans an offer or giveaway nobody set", () => {
    expect(plannable("Weekend sale")).toBe(false);
    expect(plannable("Lunch deal")).toBe(false);
    expect(plannable("Tie-dye scarf giveaway")).toBe(false);
    expect(plannable("Behind the scenes")).toBe(true);
    expect(plannable("Weekend sale", { offers: "Spring sale" })).toBe(true);
    expect(plannable("Tie-dye scarf giveaway", { offers: "", giveaway: GIVE })).toBe(true);
    expect(ideaOfferProblem("Tie-dye scarf giveaway")).toMatch(/Giveaway campaign with the prize and how to enter/);
    expect(ideaOfferProblem("Half price Friday")).toMatch(/Set the offer in a campaign or on the product first/);
  });
  it("a Giveaway campaign needs its prize and how to enter, and its posts carry them (ending on its last day)", () => {
    const base = { type: "Giveaway" as const, name: "Scarf giveaway", goal: "", start: "2026-12-18", end: "2026-12-24", productIds: ["p"], platforms: ["facebook" as const] };
    expect(campaignProblem(base, "2026-12-16", ["facebook"])).toBe("A giveaway needs its details: add the prize.");
    expect(campaignProblem({ ...base, giveaway: { prize: "a scarf", howToEnter: " " } }, "2026-12-16", ["facebook"])).toBe("A giveaway needs its details: say how people enter.");
    const ok = { ...base, giveaway: { prize: "a scarf", howToEnter: "tag a friend" } };
    expect(campaignProblem(ok, "2026-12-16", ["facebook"])).toBeNull();
    const ideas = campaignIdeas(ok, "c1", [{ title: "Scarf giveaway", date: "2026-12-18", hour: 10, productId: "p", format: "image", step: "Teaser" }]);
    expect(ideas[0].giveaway).toEqual({ prize: "a scarf", howToEnter: "tag a friend", endsOn: "2026-12-24" });
  });
  it("filling a giveaway campaign's empty slots copies its giveaway; without one the giveaway slots stay empty", () => {
    const c = { id: "c1", name: "Scarf giveaway", start: "2026-12-18", end: "2026-12-24", sequence: ["Teaser", "Launch"] as never, platforms: ["facebook" as const], productIds: ["p"] };
    const products = [{ id: "p", name: "Tie-dye Scarf", stock: 5 }];
    expect(fillSlotIdeas(c, [], products, "2026-12-16")).toEqual([]);
    const made = fillSlotIdeas(c, [], products, "2026-12-16", undefined, GIVE);
    expect(made.length).toBe(2);
    expect(made.every((m) => m.giveaway?.prize === GIVE.prize)).toBe(true);
  });
});

describe("the reviewer's code check: the audience is context, not caption text", () => {
  const audience = "Women 25–40 who like simple, comfortable style";
  it("flags a caption that copies the brain's customer description, in any language's words", () => {
    expect(audienceCopy("For women 25–40 who like simple, comfortable style: the Tie-dye Scarf. $24.", audience)).toMatch(/women 25 40 who like simple comfortable style/);
    expect(audienceCopy("Simple, comfortable style for every day: the Tie-dye Scarf.", audience)).toBeNull();
    expect(audienceCopy("anything", "short one")).toBeNull();
  });
});

describe("the editor says what the review says", () => {
  it("the header is never 'All good' while the AI review needs a person", () => {
    expect(gateHeadline({ fails: 0, warns: 0, review: { needsPerson: true } }).short).toBe("Needs a person");
    expect(gateHeadline({ fails: 0, warns: 0, review: { needsPerson: true } }).long).not.toMatch(/^Ready to send/);
    expect(gateHeadline({ fails: 2, warns: 0, review: { needsPerson: true } }).short).toBe("2 to fix");
    expect(gateHeadline({ fails: 0, warns: 1, review: null }).short).toBe("1 tip");
    expect(gateHeadline({ fails: 0, warns: 0, review: { needsPerson: false } })).toMatchObject({ short: "All good", long: "Ready to send", tone: "ok" });
  });
  it("'Written N times to pass' only when it passed", () => {
    expect(triesText({ tries: 3, needsPerson: true, by: "ai" })).toBe("Written 3 times, still needs a person");
    expect(triesText({ tries: 3, needsPerson: false, by: "ai" })).toBe("Written 3 times to pass");
    expect(triesText({ tries: 2, needsPerson: false, by: "rules" })).toBe("Written 2 times");
    expect(triesText({ tries: 1, needsPerson: false, by: "ai" })).toBeNull();
  });
  it("the toast after sending says what happened", () => {
    const when = (at: string) => `on ${at}`;
    expect(submitOutcome({ status: "scheduled", scheduledAt: "2026-12-18T10:00" }, when)).toMatchObject({ title: "Scheduled by Autopilot", scheduled: true });
    expect(submitOutcome({ status: "approved", scheduledAt: "2026-12-18T10:00" }, when).scheduled).toBe(true);
    expect(submitOutcome({ status: "review", scheduledAt: "2026-12-18T10:00" }, when)).toMatchObject({ title: "Sent for approval", scheduled: false });
  });
});

describe("approvals: one definition of waiting", () => {
  it("waiting = in review without changes asked; a past time asks for a new time", () => {
    expect(waitingForApproval({ status: "review", changesRequested: false })).toBe(true);
    expect(waitingForApproval({ status: "review", changesRequested: true })).toBe(false);
    expect(waitingForApproval({ status: "approved", changesRequested: false })).toBe(false);
    expect(approvalTimePassed({ status: "review", scheduledAt: "2026-12-15T10:00" }, "2026-12-16T09:00")).toBe(true);
    expect(approvalTimePassed({ status: "review", scheduledAt: "2026-12-17T10:00" }, "2026-12-16T09:00")).toBe(false);
    expect(approvalTimePassed({ status: "scheduled", scheduledAt: "2026-12-15T10:00" }, "2026-12-16T09:00")).toBe(false);
  });
});

describe("the simple version: per-platform calls to action and localized templates", () => {
  const scarf = { title: "Scarf", product: { name: "Tie-dye Scarf", names: { es: "Pañuelo tie-dye" }, sizes: "One size" }, money: "$24", cta: "Shop the link in bio", ctas: ["Shop the link in bio", "Message us to order"] };
  it("links-in-bio calls to action only where links can't be clicked; never an offer", () => {
    const clickable = registry.enabled().find((m) => m.text.linksClickable);
    const notClickable = registry.enabled().find((m) => !m.text.linksClickable);
    if (clickable) expect(ctasFor(scarf.ctas, clickable)).toEqual(["Message us to order"]);
    if (notClickable) expect(ctasFor(scarf.ctas, notClickable)).toEqual(scarf.ctas);
    expect(ctasFor(["20% off today", "Message us"], fb)).toEqual(["Message us"]);
  });
  it("one size reads naturally, other languages get their template's words and call to action", () => {
    const en = simpleCaption(scarf, "en", "en", fb.text.linksClickable ? fb : ig);
    expect(en).not.toMatch(/Sizes One size/);
    expect(en).toMatch(/One size\./);
    const es = simpleCaption(scarf, "es", "en", fb);
    expect(es).toBe("Pañuelo tie-dye ✨ Talla única. $24. Escríbenos para más detalles.");
    expect(simpleCaption({ ...scarf, product: { ...scarf.product, sizes: "S, M" } }, "es", "en", fb)).toMatch(/^Pañuelo tie-dye ✨ Tallas S, M\. \$24\./);
    // A language without a template leaves the parts out instead of writing English.
    const hi = simpleCaption(scarf, "hi", "en", fb);
    expect(hi).not.toMatch(/One size|Message us|Shop/);
  });
  it("each platform version gets the call to action that fits it", () => {
    const ai = simplePostAi({ ...scarf, platforms: ["facebook", "instagram"], defaultLanguage: "en", brandHashtags: [] }, { currency: "USD", locale: "en-US" } as never, (id) => registry.manifest(id), { at: "2026-12-16T10:00:00Z", fallback: "cap" });
    for (const id of ["facebook", "instagram"] as const) {
      const text = ai.versions[id]!.captions.en.options[0].text;
      if (registry.manifest(id).text.linksClickable) expect(text).not.toMatch(/link in bio/);
    }
  });
});

describe("more professional, by code", () => {
  it("drops emoji and exclamation marks, keeps the paragraphs", () => {
    expect(calmer("New in! 🌸✨\n\nThe Tie-dye Scarf 🧣 is here!!! ¡Hola!")).toBe("New in.\n\nThe Tie-dye Scarf is here. Hola.");
    // A3 re-test: an emoji that ended a sentence becomes a period, so sentences never merge.
    expect(calmer("Perfect for the season 🌸 Available in S to XL.")).toBe("Perfect for the season. Available in S to XL.");
    expect(calmer("Soft linen 🌿\nShop now ✨")).toBe("Soft linen.\nShop now.");
    expect(calmer("Made for you 👩🏽‍🎨 Order today")).toBe("Made for you. Order today");
    expect(calmer("Wear it to brunch 🥂 or to work.")).toBe("Wear it to brunch or to work.");
    expect(calmer("Hello! 🌸 Welcome")).toBe("Hello. Welcome");
    expect(rewrite("Love it! 😍", "pro", { price: null, region: { currency: "USD", locale: "en-US" } as never })).toBe("Love it.");
  });
});

describe("reasons in the interface language", () => {
  it("a Spanish reason is not in an English interface; an English one is", () => {
    expect(likelyLanguage("Este pie de foto es para los clientes que buscan un look fácil")).toBe("es");
    expect(inInterfaceLanguage("Este pie de foto es para los clientes que buscan un look fácil", "en")).toBe(false);
    expect(inInterfaceLanguage("This one leads with the product and keeps it short.", "en")).toBe(true);
    expect(inInterfaceLanguage("এটি ছোট এবং পরিষ্কার", "en")).toBe(false);
  });
});

describe("(A4 re-test) the simple version's calmer option never joins two sentences", () => {
  const region = { currency: "USD", locale: "en-US" } as never;
  const fbm = registry.manifest("facebook");
  const opts = (p: Parameters<typeof simpleOptions>[0], lang = "en") => simpleOptions(p, region, lang, "en", fbm).options.map((o) => o.text);
  it("the name ends its own sentence whatever follows (a capital, a price, a lowercase size, another script)", () => {
    const scarf = { title: "Scarf", product: { name: "Chiffon Wrap Scarf", sizes: "One size" }, money: "$25", cta: "Message us to order" };
    expect(opts(scarf)[1]).toBe("Chiffon Wrap Scarf. One size. $25. Message us to order");
    expect(opts({ ...scarf, product: { ...scarf.product, sizes: "" } })[1]).toBe("Chiffon Wrap Scarf. $25. Message us to order");
    expect(opts({ ...scarf, product: { name: "Chiffon Wrap Scarf", sizes: "one size fits most" } })[1]).toMatch(/^Chiffon Wrap Scarf\. One size fits most\./);
    const bn = opts({ ...scarf, product: { name: "শিফন স্কার্ফ", sizes: "One size" } }, "bn")[1];
    expect(bn).toMatch(/^শিফন স্কার্ফ। ফ্রি সাইজ।/);
    for (const t of opts(scarf)) expect(t).not.toMatch(/Scarf One size/);
  });
});
