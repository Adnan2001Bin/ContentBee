/* BT1, software and online services: the business type's data, plans and features as products, the campaign types per
   kind of business, the shop-word and free-trial checks, and what the rule planners, the simple captions and setup make
   for a software business. A shop's results stay exactly as they were. */
import { describe, expect, it } from "vitest";
import * as F from "../../fixtures";
import { holidaysBetween } from "../../markets/holidays";
import { languages } from "../../markets/languages";
import { registry } from "../../platforms/registry";
import type { PlatformId } from "../../platforms/types";
import type { DraftProduct, OnboardingDraft, Product } from "../../types";
import { productError } from "../brand-kit";
import { businessKind, campaignTypeProblem, campaignTypesFor, captionPrice, isSoftware, kindFields, linkProblem, normalizeLink, pillarTitle, planMoney, priceText, productFields, productKindOf, productSaveProblem, shownPrice } from "../business-kind";
import { CAMPAIGN_TYPES, proposeSequence, stepsFor, type CampaignType } from "../campaign-plan";
import { aiCta, checkCaption, ctasFor, ctasForLink, editWords, fitCta, linkText, SHOP_FIX, simplePostAi, softwareCta, softwareCtas, takeLink, withLink } from "../captions";
import { replyProblem } from "../comments";
import { CTA_LABEL, ctaAsks, factChecks, factContext, factProblems, ideaOfferProblem, linkCta, plannable, removeFactSentences, saysTrial, shopWordIn, SHOP_WORDS_LABEL, softwareFacts, trialAskIn, trialProblemIn, withoutAddresses, type BusinessWords } from "../facts";
import { parseRejectReason, ruleLessons, type LearnSignal } from "../learning";
import { finishFromDraft, firstPlanFor, recognisePhotoGroups, resolveStarters, starterById, toneSamplesFor } from "../onboarding-content";
import { campaignProblem, fillSlotIdeas, gateFor, planWeek, softwareStandIn, studioStart, type CampaignInput } from "../posts";
import { photoTipsFor } from "../photo-tips";
import { fileError, fileTypes, missingText, photoError, productStatus } from "../product-ai";
import { cleanIdeas, standInResearch } from "../research";
import { scriptCheck } from "../review";
import { normalizePillar, productFitsTopic } from "../strategy";
import { rewrite } from "../studio";
import { reasonButtons, rejectReasons } from "../telegram";
import { ruleTrendIdea } from "../trend-check";

const region = { ...F.workspace.region, currency: "USD", locale: "en-US" };
const starters = resolveStarters(F.onboarding);
const software = starterById("software")!;
const BUSINESS = { category: "software", name: "Plainboard", about: "Planning app for small teams: tasks, reminders and a shared calendar.", ctas: ["Start your free trial"] };
const plan = (over: Partial<Product> = {}): Product => ({
  id: "p-team", name: "Team plan", category: "Plans", price: 39, sizes: "", stock: null, color: "#4F46E5", shape: "app", tags: ["teams"], description: "Shared calendar and roles for up to ten people.",
  url: "https://plainboard.example/trial", priceKnown: true, billingPeriod: "month", linkKind: "trial", ...over,
});
/** Every text of a value (nested), with where it is. */
const textsOf = (v: unknown, at = ""): [string, string][] => (typeof v === "string" ? [[at, v]] : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => textsOf(x, `${at}.${k}`)) : []);

describe("the business type's data", () => {
  it("is one more business type whose data says it sells software; every other type still sells goods", () => {
    expect(F.onboarding.starters.map((s) => s.id)).toEqual(["fashion", "food", "beauty", "fitness", "electronics", "software", "other"]);
    expect(starters.filter((s) => s.productKind === "software").map((s) => s.id)).toEqual(["software"]);
    for (const s of starters) expect(productKindOf(s.id), s.id).toBe(s.id === "software" ? "software" : "goods");
    expect(productKindOf(null)).toBe("goods");
    expect(productKindOf("a type nobody made")).toBe("goods");
    expect(isSoftware("software")).toBe(true);
  });

  it("has its own choices, audiences, example plans, post ideas and texts in the languages the other types have", () => {
    expect(software.special).toEqual(expect.arrayContaining(["Free trial", "Integrations", "Friendly support", "Secure data", "Works on phone"]));
    expect(software.buyers).toEqual(expect.arrayContaining(["Small business owners", "Freelancers", "Agencies", "Teams", "Students"]));
    const food = starterById("food")!;
    expect(software.special).toHaveLength(food.special.length);
    expect(software.buyers).toHaveLength(food.buyers.length);
    expect(Object.keys(software.hook!)).toEqual(Object.keys(food.hook!));
    expect(Object.keys(software.facts!)).toEqual(Object.keys(food.facts!));
    expect(software.posts).toHaveLength(7);
    expect(software.products).toHaveLength(3);
    // what is picked for the owner is in the lists, and never a claim only the owner can make
    for (const i of software.pick.special) expect(software.special[i]).toBeTruthy();
    for (const i of software.pick.buyers) expect(software.buyers[i]).toBeTruthy();
    expect(software.pick.special.map((i) => software.special[i]).some(saysTrial)).toBe(false);
  });

  it("has every post idea the roadmap names: feature spotlight, how-to, customer story, comparison, product update, tip of the week, behind the scenes", () => {
    const { planner } = businessKind("software");
    expect(planner.pillars).toEqual(expect.arrayContaining(["Feature spotlight", "How-to", "Customer story", "Comparison", "Product update", "Tips", "Behind the scenes"]));
    expect(new Set(planner.week)).toEqual(new Set(["Feature spotlight", "How-to", "Behind the scenes", "Customer story", "Product update", "Tips", "Comparison"]));
    // each ready idea knows its pillar
    for (const t of [...software.posts!, ...planner.ideas, ...planner.spareIdeas]) expect(planner.pillars, t).toContain(planner.ideaPillars[t]);
  });

  it("holds no shop wording, anywhere", () => {
    for (const [at, t] of [...textsOf(software), ...textsOf(businessKind("software"))]) expect(shopWordIn(t), `${at}: ${t}`).toBeNull();
    for (const [at, t] of textsOf(businessKind("software").words)) expect(/\b(product|products|shop|store|stock|sell|buys)\b/i.test(t), `${at}: ${t}`).toBe(false);
  });

  it("the shop's words are the ones the screens always had", () => {
    const { words, product, planner, campaigns } = businessKind("fashion");
    expect([words.setup.where, words.setup.special, words.setup.buyers, words.setup.website]).toEqual(["Where do you sell?", "What makes your shop special?", "Who buys from you?", "yourshop.com"]);
    expect(words.step.title).toBe("Let's get to know your products");
    expect(product).toMatchObject({ price: "required", stock: true, sizes: true, video: false, billing: [], links: [] });
    expect(planner.week).toEqual(["Product", "Styling", "Behind the scenes", "Customer", "Product", "Tips", "Product"]);
    expect(campaigns.goals[0]).toBe("Sell more of these products");
    expect(businessKind("food")).toBe(businessKind("other"));
    expect([words.step.footNote, words.step.waiting, words.step.reading, words.setup.nameEmpty]).toEqual(["Products are optional. Add more later", "Unnamed product", "Reading the photo…", "Your shop name"]);
    expect(Object.values(words.plan)).toEqual(["What shoppers in {country} want this week", "Images from your product photos", "Checking stock and campaigns"]);
    expect([words.item.edit, words.item.add, words.item.saved, words.item.promote]).toEqual(["Edit product", "Add product", "Product saved. Planned posts use the new details.", "Promote this product"]);
    expect([words.campaign.pickNone, words.campaign.inIt, words.campaign.inItHint, words.campaign.reading]).toEqual(["Out-of-stock products can't be picked.", "Products in this campaign", "Out-of-stock items are swapped out", "Reading your products"]);
    expect([words.post.start, words.post.startText, words.research.title, words.hours]).toEqual(["Start from a product", "Price and sizes fill in for you.", "What's working for shops like yours this week", "Hours, delivery and orders"]);
    expect(campaigns.hints).toEqual({});
  });

  it("the tip by a plan's upload is about screens, in every language the products' tip has", () => {
    for (const l of languages.list().filter((x) => languages.facts(x.code)?.photoTips)) {
      const own = photoTipsFor(l.code, "software");
      expect(own, l.code).toBe(languages.facts(l.code)!.software!.tips);
      expect(own.items, l.code).toHaveLength(4);
      expect([own.title, ...own.items].every((t) => t.trim() && !shopWordIn(t)), l.code).toBe(true);
      expect(photoTipsFor(l.code), l.code).toBe(languages.facts(l.code)!.photoTips);
    }
    expect(photoTipsFor("pt-BR", "software")).toBe(photoTipsFor("pt", "software"));
    expect(photoTipsFor("xx", "software").items).toContain("Example data, never a customer's");
  });

  it("a post sent back for the wrong plan or feature teaches the same kind of lesson", () => {
    expect(rejectReasons("software")).toEqual(["Wrong plan or feature", "Tone", "Image", "Timing", "Price or offer", "Other"]);
    expect(rejectReasons("fashion")).toEqual(["Wrong product", "Tone", "Image", "Timing", "Price or offer", "Other"]);
    expect(reasonButtons("software")[0]).toEqual({ label: "• Wrong plan or feature", action: "reason", value: "Wrong plan or feature" });
    expect(parseRejectReason("Wrong plan or feature, Tone: too loud")).toEqual({ reasons: ["Wrong plan or feature", "Tone"], note: "too loud" });
    const signals = ["2026-04-01T09:00", "2026-04-02T09:00"].map((at, i): LearnSignal => ({ kind: "reject", id: `s${i}`, postId: `p${i}`, at, detail: { title: "Team plan", reasons: ["Wrong plan or feature"], note: "", hour: 9, format: "image", pillar: "Feature spotlight", platforms: [] } }));
    const [lesson] = ruleLessons(signals, "2026-04-06T09:00", { hour: (h) => `${h}:00` });
    expect(lesson).toMatchObject({ key: "reject:plan", area: "product" });
    expect(lesson.text).toContain("Pick the plan or feature that fits");
  });
});

describe("a plan or feature (product validation)", () => {
  it("needs a name, no price, and a link that is a web address", () => {
    expect(productError({ name: "Shared calendar", price: null, stock: null, url: "" }, "software")).toBeNull();
    expect(productError({ name: "Team plan", price: 39, stock: null, url: "https://plainboard.example/trial" }, "software")).toBeNull();
    expect(productError({ name: "Free plan", price: 0, stock: null }, "software")).toBeNull();
    expect(productError({ name: " ", price: null, stock: null }, "software")).toBe("Give the plan or feature a name.");
    expect(productError({ name: "Team plan", price: -1, stock: null }, "software")).toMatch(/0 or more/);
    expect(productError({ name: "Team plan", price: 39, stock: null, url: "sign up here" }, "software")).toMatch(/web address/);
  });
  it("a shop's product still needs its price, and its link stays free text", () => {
    expect(productError({ name: "Tunic", price: null, stock: null })).toMatch(/type the price/);
    expect(productError({ name: "", price: 5, stock: null })).toBe("Give the product a name.");
    expect(productError({ name: "Tunic", price: 5, stock: -1 })).toMatch(/Stock must be/);
    expect(productError({ name: "Tunic", price: 5, stock: 3, url: "ask us" })).toBeNull();
  });
  it("in setup: a plan without a price is ready, a shop's product without one needs attention", () => {
    const p = { name: "Shared calendar", price: null, source: "ai" as const };
    expect(productStatus(p, "software")).toBe("ready");
    expect(missingText(p, "software")).toBe("");
    expect(productStatus(p)).toBe("attention");
    expect(missingText(p)).toBe("Add a price");
    expect(missingText({ name: "", price: null }, "software")).toBe("Add a name");
    // a link that can't be saved is said on the card, before finishing
    expect(productStatus({ ...p, url: "sign up here" }, "software")).toBe("attention");
    expect(missingText({ ...p, url: "sign up here" }, "software")).toBe("Check the link");
    expect(productStatus({ ...p, price: 9, url: "ask us" })).toBe("ready");
  });
  it("its files: a picture or a short video; a shop's product takes pictures only", () => {
    const file = (type: string, mb = 1) => ({ type, size: mb * 1024 * 1024 });
    expect(fileTypes("software")).toEqual(expect.arrayContaining(["image/png", "video/mp4", "video/quicktime", "video/webm"]));
    expect(fileTypes().some((t) => t.startsWith("video/"))).toBe(false);
    expect(fileError(file("video/mp4", 20), "software")).toBeNull();
    expect(fileError(file("image/png"), "software")).toBeNull();
    expect(fileError(file("video/mp4", 5000), "software")).toBeTruthy();
    expect(fileError(file("application/pdf"), "software")).toBe("Use a JPG, PNG or WebP picture, or an MP4, MOV or WebM video.");
    for (const f of [file("video/mp4"), file("image/png"), file("image/png", 500), file("application/pdf")]) expect(fileError(f)).toBe(photoError(f));
  });
  it("links get their scheme; anything else than a web address is refused", () => {
    expect(normalizeLink("plainboard.example/trial")).toBe("https://plainboard.example/trial");
    expect(normalizeLink(" https://plainboard.example/trial?plan=team ")).toBe("https://plainboard.example/trial?plan=team");
    for (const bad of ["", "sign up", "javascript:alert(1)", "ftp://plainboard.example", "mailto:hi@plainboard.example", "plainboard"]) expect(normalizeLink(bad), bad).toBeNull();
    expect(linkProblem("")).toBeNull();
    expect(linkProblem("javascript:alert(1)")).toBeTruthy();
  });
  it("the billing period needs a price, and a shop's product has neither field", () => {
    expect(kindFields({ price: 12, billingPeriod: "month", linkKind: "trial" }, "software")).toEqual({ billingPeriod: "month", linkKind: "trial" });
    expect(kindFields({ price: 0, priceKnown: false, billingPeriod: "month", linkKind: "demo" }, "software")).toEqual({ billingPeriod: null, linkKind: "demo" });
    expect(kindFields({ price: 12, billingPeriod: "month", linkKind: "trial" }, "goods")).toEqual({ billingPeriod: null, linkKind: null });
  });
  it("saving (the API and the mock): a shop's product takes no billing period or sign-up link; a plan keeps no stock, sizes or code", () => {
    expect(productSaveProblem({ name: "  " }, "goods")).toMatchObject({ field: "name", message: "Give the product a name." });
    expect(productSaveProblem({ price: -1 }, "software")).toMatchObject({ field: "price" });
    expect(productSaveProblem({ billingPeriod: "month" }, "goods")).toMatchObject({ field: "billingPeriod", code: "kind" });
    expect(productSaveProblem({ linkKind: "trial" }, "goods")).toMatchObject({ field: "linkKind", code: "kind" });
    expect(productSaveProblem({ billingPeriod: null, linkKind: null, url: "any text" }, "goods")).toBeNull();
    expect(productSaveProblem({ url: "not a link" }, "software")).toMatchObject({ field: "url" });
    expect(productSaveProblem({ name: "Team plan", price: 39, billingPeriod: "month", linkKind: "trial", url: "plainboard.example/trial" }, "software")).toBeNull();

    const shop = { name: "Dress", price: 54, stock: 3, sizes: "S, M", sku: "D-1", url: "any text" };
    expect(productFields(shop, "goods")).toBe(shop);
    expect(productFields({ name: "Team plan", price: 39, priceKnown: true, stock: 3, sizes: "S", sku: "T-1", url: "plainboard.example/trial", billingPeriod: "month" as const, linkKind: "trial" as const }, "software"))
      .toEqual({ name: "Team plan", price: 39, priceKnown: true, stock: null, sizes: "", sku: "", url: "https://plainboard.example/trial", billingPeriod: "month", linkKind: "trial" });
    // a change is read with the plan it changes: without a price the billing period goes, the link kind stays
    expect(productFields({ price: 0, priceKnown: false }, "software", plan())).toMatchObject({ billingPeriod: null, linkKind: "trial" });
    expect(productFields({ promote: false }, "software", plan())).toMatchObject({ promote: false, billingPeriod: "month", linkKind: "trial" });
    expect(productFields({ promote: false }, "software", plan())).not.toHaveProperty("url");
    // a price typed later is a known one, and may have its period
    expect(productFields({ price: 12, billingPeriod: "month" as const }, "software", plan({ price: 0, priceKnown: false }))).toMatchObject({ price: 12, priceKnown: true, billingPeriod: "month" });
  });
  it("the price an edit may add to a caption: a shop's as before; a plan's with its period in the caption's language, a free plan none", () => {
    expect(captionPrice({ price: 54 }, region, "fashion", "en")).toBe("$54");
    expect(captionPrice({ price: 0, priceKnown: true }, region, "fashion", "en")).toBe("$0");
    expect(captionPrice({ price: 0, priceKnown: false }, region, "fashion", "en")).toBeNull();
    expect(captionPrice(plan(), region, "software", "en")).toBe("$39 per month");
    expect(captionPrice(plan({ billingPeriod: "year" }), region, "software", "es")).toBe("$39 al año");
    expect(captionPrice(plan({ billingPeriod: null }), region, "software", "en")).toBe("$39");
    expect(captionPrice(plan({ price: 0 }), region, "software", "en")).toBeNull();
    expect(captionPrice({ price: null }, region, "software", "en")).toBeNull();
  });
  it("prices read with their period; a plan at 0 is free; one without a price shows none", () => {
    expect(priceText(plan(), region, "software")).toBe("$39 / month");
    expect(priceText(plan({ price: 390, billingPeriod: "year" }), region, "software")).toBe("$390 / year");
    expect(priceText(plan({ price: 0, billingPeriod: null }), region, "software")).toBe("Free");
    expect(priceText(plan({ price: 0, priceKnown: false }), region, "software")).toBe("");
    expect(priceText({ price: 54 }, region)).toBe("$54");
    // what the lists and previews show: a shop's amount as before, a plan's only when it has one
    expect(shownPrice(plan(), region, "software")).toBe("$39 / month");
    expect(shownPrice(plan({ price: 0, priceKnown: false }), region, "software")).toBe("");
    expect(shownPrice({ price: 54, priceKnown: false }, region, "goods")).toBe("$54");
    expect(planMoney(plan(), region)).toBe("$39");
    expect(planMoney(plan({ price: 0 }), region)).toBeNull();
  });
});

describe("campaign types per kind of business", () => {
  const input = (over: Partial<CampaignInput>): CampaignInput => ({ type: "New feature", name: "Shared calendar", goal: "Show what's new", start: "2026-04-10", end: "2026-04-20", productIds: ["p-team"], platforms: ["facebook" as PlatformId], ...over });
  const check = (over: Partial<CampaignInput>, business: Parameters<typeof campaignProblem>[3]) => campaignProblem(input(over), "2026-04-06", ["facebook", "instagram"], business);
  const shop = { category: "fashion" };
  const app = { ...BUSINESS, products: [plan()] };

  it("a shop keeps its list; software has its own, and both start with their usual one", () => {
    expect(campaignTypesFor("fashion")).toEqual(["Sale", "New arrivals", "Holiday", "Giveaway", "Restock", "Something else"]);
    expect(campaignTypesFor(undefined)).toEqual(campaignTypesFor("fashion"));
    expect(campaignTypesFor("software")).toEqual(["Launch", "New feature", "Free trial", "Discount", "Webinar or event", "Holiday", "Giveaway", "Something else"]);
    for (const t of [...campaignTypesFor("fashion"), ...campaignTypesFor("software")]) expect(CAMPAIGN_TYPES).toContain(t);
  });
  it("a type of the other kind is refused in plain words", () => {
    for (const t of ["Sale", "New arrivals", "Restock"] as CampaignType[]) expect(check({ type: t }, app), t).toMatch(/isn't a campaign type for your kind of business/);
    for (const t of ["Launch", "New feature", "Free trial", "Discount", "Webinar or event"] as CampaignType[]) expect(check({ type: t }, shop), t).toMatch(/isn't a campaign type/);
    expect(campaignTypeProblem("New feature", "software")).toBeNull();
    expect(check({}, app)).toBeNull();
    expect(check({ type: "Sale" }, shop)).toBeNull();
    // without the business (older callers) the shop's list counts
    expect(campaignProblem(input({ type: "Sale" }), "2026-04-06", ["facebook"])).toBeNull();
  });
  it("asks for a plan or feature, and a free-trial campaign needs a trial to send people to", () => {
    expect(check({ productIds: [] }, app)).toBe("Pick at least one plan or feature.");
    expect(check({ type: "Sale", productIds: [] }, shop)).toBe("Pick at least one product.");
    expect(check({ type: "Free trial" }, app)).toBeNull();
    const noTrial = { category: "software", name: "Plainboard", about: "Planning app", ctas: [], products: [plan({ linkKind: "signup" })] };
    expect(check({ type: "Free trial" }, noTrial)).toMatch(/needs a plan people can try/);
    expect(check({ type: "Free trial" }, { ...noTrial, about: "Planning app · Free trial" })).toBeNull();
  });
  it("every type has a sequence that opens and reads well, with the kind's own showcase title", () => {
    for (const t of CAMPAIGN_TYPES) expect(stepsFor(t, 14).length, t).toBeGreaterThanOrEqual(3);
    const slots = (type: CampaignType, businessType?: string) => proposeSequence({ type, name: "Shared calendar", start: "2026-04-10", end: "2026-04-20", products: [{ id: "p-team", name: "Team plan" }], today: "2026-04-06", businessType });
    expect(slots("New feature", "software").map((s) => s.title)).toEqual(["Something new is coming: Shared calendar", "New: Shared calendar", "Feature spotlight: Team plan", "Feature spotlight: Team plan", "Don’t miss Shared calendar"]);
    expect(slots("New arrivals", "fashion").find((s) => s.step === "Showcase")!.title).toBe("Look of the day: Team plan");
    // a free trial has no last day anybody set
    expect(stepsFor("Free trial", 30)).not.toContain("Last chance");
    for (const t of campaignTypesFor("software")) for (const s of slots(t, "software")) expect(shopWordIn(s.title), s.title).toBeNull();
  });
  it("fill empty slots uses the kind's showcase title too", () => {
    const c = { id: "c1", name: "Shared calendar", start: "2026-04-10", end: "2026-04-20", sequence: stepsFor("New feature", 11), platforms: ["facebook" as PlatformId], productIds: ["p-team"] };
    const made = fillSlotIdeas(c, [], [plan()], "2026-04-06", undefined, null, { business: BUSINESS });
    expect(made.filter((x) => x.step === "Showcase").map((x) => x.title)).toContain("Feature spotlight: Team plan");
    expect(fillSlotIdeas(c, [], [plan()], "2026-04-06").find((x) => x.step === "Showcase")!.title).toBe("Look of the day: Team plan");
  });
});

/* The words are data per language: shop phrases are found, ordinary sentences about software are not. */
const SHOP_LINES: Record<string, string[]> = {
  en: ["The Team plan is back in stock.", "Free delivery on every plan.", "Visit our shop this weekend.", "Pickup from Friday.", "Order yours today.", "Available in all sizes.", "Shop the link in bio", "DM us to order", "Free shipping over $75", "Order on our website"],
  es: ["El plan Team está en stock.", "Envío gratis esta semana.", "Visita nuestra tienda.", "Entrega a domicilio en 24 horas."],
  fr: ["Le plan Team est en stock.", "Livraison offerte.", "Retrait en magasin dès demain.", "Visitez notre boutique."],
  de: ["Wieder auf Lager.", "Lieferung in zwei Tagen.", "Besuche unseren Laden.", "Abholung ab Freitag."],
  pt: ["Disponível em stock.", "Entrega ao domicílio.", "Visite a nossa loja."],
  it: ["Disponibile in magazzino.", "Consegna gratuita.", "Vieni in negozio.", "Ritiro in negozio da domani."],
  nl: ["Weer op voorraad.", "Gratis bezorging.", "Bezoek onze winkel.", "Afhalen kan vanaf vrijdag."],
  bn: ["স্টকে আছে, আজই নিন।", "সারা দেশে ডেলিভারি।", "আমাদের দোকানে আসুন।"],
};
const PLAIN_LINES: Record<string, string[]> = {
  en: [
    "Plan the whole week in ten minutes.", "Try it on your phone.", "Built for teams of all sizes.", "See what's in store for next month.", "Get it from the App Store.",
    "Free up your Friday afternoon.", "Find a free slot for everyone.", "Your sales team will thank you.", "Pick up where you left off.", "In order to share a board, press Share.",
  ],
  es: ["Planifica la semana en diez minutos.", "¿Agotado de tantas hojas de cálculo?", "Pruébalo en tu móvil.", "Para empresas de todos los tamaños.", "Descárgala en la tienda de aplicaciones."],
  fr: ["Planifiez la semaine en dix minutes.", "Pour les équipes de toutes les tailles.", "Essayez-le sur votre téléphone."],
  de: ["Plane die Woche in zehn Minuten.", "Sieh Plainboard in Aktion.", "Für Teams aller Größen.", "Seit zehn Jahren im Geschäft."],
  pt: ["Planeie a semana em dez minutos.", "Está esgotado de tantas folhas de cálculo?", "Cumpra os prazos de entrega do projeto.", "Para empresas de todos os tamanhos."],
  it: ["Pianifica la settimana in dieci minuti.", "Rispetta tutte le consegne del progetto.", "Provalo sul telefono."],
  nl: ["Plan de week in tien minuten.", "Bezorgd over je planning?", "Zie Plainboard in actie."],
  bn: ["দশ মিনিটে পুরো সপ্তাহের পরিকল্পনা।", "ফোনে ব্যবহার করে দেখুন।"],
};

describe("shop-only words in a software business's posts", () => {
  it("are found in every caption language", () => {
    expect(Object.keys(SHOP_LINES).sort()).toEqual(languages.list().filter((l) => languages.facts(l.code)).map((l) => l.code).sort());
    for (const [lang, lines] of Object.entries(SHOP_LINES)) for (const l of lines) expect(shopWordIn(l), `${lang}: ${l}`).not.toBeNull();
  });
  it("are not found in ordinary sentences about software", () => {
    for (const [lang, lines] of Object.entries(PLAIN_LINES)) for (const l of lines) expect(shopWordIn(l), `${lang}: ${l}`).toBeNull();
  });
  it("a word the software is about is fine; an invitation to a shop is not", () => {
    const own = "Dropline · Route planning for delivery teams · stock counts for small warehouses";
    expect(shopWordIn("Plan every delivery on one map.", own)).toBeNull();
    expect(shopWordIn("See what's in stock at a glance.", own)).toBeNull();
    expect(shopWordIn("Visit our shop.", own)).toBe("Visit our shop");
    expect(shopWordIn("Free pickup today.", own)).toBe("pickup");
  });

  const ctx = factContext(plan(), { name: "Shared calendar", goal: "Show what's new" }, "Launch", null, BUSINESS);
  it("fail the gate with a one-tap fix that removes the sentence", () => {
    const line = factChecks({ en: "Plan your week in minutes. Now back in stock!" }, ctx).find((c) => c.label === SHOP_WORDS_LABEL)!;
    expect(line).toMatchObject({ status: "fail", fix: "shop", fixLabel: "Remove it" });
    expect(line.note).toContain("“back in stock”");
    expect(removeFactSentences("Plan your week in minutes. Now back in stock!\n\nStart your free trial.", "en", ctx, "shop")).toBe("Plan your week in minutes.\n\nStart your free trial.");
    expect(factChecks({ en: "Plan your week in minutes." }, ctx).find((c) => c.label === SHOP_WORDS_LABEL)).toEqual({ label: SHOP_WORDS_LABEL, status: "pass" });
  });
  it("leave a shop's gate as it was: no such line, and its sizes and colours still count", () => {
    const labels = factChecks({ en: "The tunic is back in stock. Free pickup." }, factContext(F.products[0], null, null, null, { category: "fashion", name: "Sample", about: "", ctas: [] })).map((c) => c.label);
    expect(labels).toEqual(["Only offers you set", "Sizes match the product"]);
    expect(factChecks({ en: "Plan it." }, ctx).map((c) => c.label)).toEqual(["Only offers you set", SHOP_WORDS_LABEL, CTA_LABEL]);
  });
  it("are taken out of an AI caption by code, sentence by sentence", () => {
    const facts = { price: 39, region, banned: [], sizes: "", languages: ["en"], software: softwareFacts(BUSINESS, [plan()]) };
    const r = checkCaption("Your week on one board.\n\nFree delivery this week. $39 per month.\n\nStart your free trial.", facts, { max: 2200, money: "$39" });
    expect(r.text).toBe("Your week on one board.\n\n$39 per month.\n\nStart your free trial.");
    expect(r.fixes).toEqual([SHOP_FIX]);
    // an amount that isn't the plan's goes with its sentence (a yearly total corrected to $39 would be false), and a
    // letter is no clothes size here
    expect(checkCaption("Plan M covers it. That is $468 a year.", facts, { max: 2200, money: "$39" })).toEqual({ text: "Plan M covers it.", fixes: ["An amount that isn't the product's price was removed."] });
    expect(checkCaption("Only $49.", { ...facts, software: null }, { max: 2200, money: "$39" }).text).toBe("Only $39.");
  });
  it("stay out of comment replies too", () => {
    const c = { lang: "en", banned: [], price: null, region, offerSet: false, software: softwareFacts(BUSINESS, [plan()]) };
    expect(replyProblem("Thanks! You can start a free trial from our page.", c)).toBeNull();
    expect(replyProblem("Thanks! Delivery takes two days.", c)).toBe("shop");
    expect(replyProblem("Thanks! You can start a free trial from our page.", { ...c, software: null })).toBe("offer");
  });
});

describe("a free trial is a fact of the plan, not an offer", () => {
  const with14 = factContext(plan({ description: "14-day free trial, then $39 a month." }), null, null, null, { ...BUSINESS, ctas: [] });
  const none = factContext(plan({ linkKind: "signup" }), null, null, null, { ...BUSINESS, ctas: [] });
  const kinds = (t: string, c = with14, lang = "en") => factProblems(t, lang, c).map((p) => p.kind);

  it("passes when the plan's link opens one or the business says it has one", () => {
    for (const t of ["Start your free trial.", "Try it free for 14 days.", "14-day free trial, no card."]) expect(kinds(t), t).toEqual([]);
    expect(kinds("Empieza tu prueba gratis.", with14, "es")).toEqual([]);
    expect(kinds("ফ্রি ট্রায়াল শুরু করুন।", with14, "bn")).toEqual([]);
    // said by the business (its own calls to action here), it is a fact of every plan
    expect(factProblems("Every plan has a free trial.", "en", factContext(plan({ linkKind: "signup" }), null, null, null, BUSINESS))).toEqual([]);
  });
  it("fails when it has none, or for a length nobody gave (digits of any script)", () => {
    expect(factProblems("With a free trial.", "en", none)).toEqual([{ kind: "offer", text: "free trial", trial: true }]);
    // asking people to start it is wrong twice: there is none, and the link doesn't open one
    expect(factProblems("Start your free trial.", "en", none)).toEqual([{ kind: "offer", text: "free trial", trial: true }, { kind: "cta", text: "Start your free trial" }]);
    expect(kinds("Start your 30-day free trial.")).toEqual(["offer"]);
    expect(kinds("৩০ দিনের ফ্রি ট্রায়াল।", with14, "bn")).toEqual(["offer"]);
    expect(kinds("১৪ দিনের ফ্রি ট্রায়াল।", with14, "bn")).toEqual([]);
    const note = (t: string, c: typeof none) => factChecks({ en: t }, c)[0].note;
    expect(note("Start your free trial.", none)).toMatch(/has no free trial set/);
    expect(note("Start your 30-day free trial.", with14)).toMatch(/doesn't give that trial length/);
  });
  it("backs no other offer: a discount still needs its campaign", () => {
    expect(kinds("Start your free trial. 50% off today.")).toEqual(["offer"]);
    expect(kinds("Free onboarding for everyone.", none)).toEqual(["offer"]);
    const sale = factContext(plan({ linkKind: "signup" }), { name: "Spring discount: 20% off", goal: "Get more sign-ups" }, null, null, { ...BUSINESS, ctas: [] });
    expect(factProblems("20% off this week.", "en", sale)).toEqual([]);
    // …and that campaign doesn't back a trial the business doesn't have
    expect(factProblems("With a free trial.", "en", sale).map((p) => p.trial)).toEqual([true]);
  });
  it("words that only look like an offer are fine; a free plan may say free", () => {
    for (const t of ["Free up your week.", "Your sales team will love it.", "Find a free slot."]) expect(kinds(t, none), t).toEqual([]);
    expect(kinds("The Free plan is free.", factContext(plan({ name: "Free plan", price: 0, linkKind: "signup" }), null, null, null, { ...BUSINESS, ctas: [] }))).toEqual([]);
  });
  it("a shop's rule hasn't moved: its free trial is an offer somebody must set", () => {
    expect(factProblems("Start your free trial.", "en", factContext(F.products[0], null))).toEqual([{ kind: "offer", text: "free" }]);
    expect(plannable("Free trial week")).toBe(false);
  });
  it("ideas: a trial the business has can be planned, one it doesn't have says what to do", () => {
    const sw = softwareFacts(BUSINESS, [plan()]);
    expect(plannable("How the free trial works", { offers: "", software: sw })).toBe(true);
    expect(plannable("Free delivery day", { offers: "", software: sw })).toBe(false);
    expect(ideaOfferProblem("How the free trial works", { offers: "", software: softwareFacts({ ...BUSINESS, ctas: [] }, [plan({ linkKind: "demo" })]) })).toMatch(/free trial you haven't set/);
    expect(trialProblemIn("Plan your week.", sw!)).toBeNull();
    expect(cleanIdeas(["How the free trial works", "Restock day", "Three planning habits"], 4, null, [], sw)).toEqual(["How the free trial works", "Three planning habits"]);
    expect(cleanIdeas(["How the free trial works", "Restock day"])).toEqual(["Restock day"]);
  });
});

/* Asking people to start a trial, and only saying that there is one, in every caption language. */
const TRIAL_ASKS: Record<string, string[]> = {
  en: ["Start your free trial.", "Start your 14-day free trial today!", "Sign up and start a free trial.", "Try Plainboard free for 14 days.", "Try it free.", "Start planning for free.", "👉 Get your free trial", "Ready? Start your trial now."],
  es: ["Empieza tu prueba gratis.", "Comienza hoy tu prueba gratuita de 14 días.", "Prueba Plainboard gratis durante 14 días.", "Pruébalo gratis.", "✨ Prueba gratis hoy"],
  fr: ["Commencez votre essai gratuit.", "Profitez d'un essai gratuit de 14 jours.", "Commencez l’essai gratuit.", "Essayez Plainboard gratuitement pendant 14 jours.", "Testez-le gratuitement."],
  de: ["Starte deine kostenlose Testphase.", "Starten Sie Ihre kostenlose Testphase.", "Jetzt kostenlos testen.", "Jetzt 14 Tage kostenlos testen!", "Teste Plainboard 14 Tage kostenlos."],
  pt: ["Comece o seu teste gratuito.", "Experimente grátis.", "Experimente o Plainboard grátis durante 14 dias.", "Teste grátis hoje."],
  it: ["Inizia la prova gratuita.", "Inizia oggi la tua prova gratuita di 14 giorni.", "Provalo gratis.", "Prova Plainboard gratis per 14 giorni."],
  nl: ["Start je gratis proefperiode.", "Probeer het gratis.", "Probeer Plainboard 14 dagen gratis.", "Nu 14 dagen gratis proberen."],
  bn: ["ফ্রি ট্রায়াল শুরু করুন।", "ফ্রি ট্রায়াল আজই শুরু করুন।", "ফ্রিতে ব্যবহার করে দেখুন।"],
};
const NO_TRIAL_ASKS: Record<string, string[]> = {
  en: ["Every plan comes with a 14-day free trial.", "There is a free trial on the Team plan.", "Every plan starts with a free trial.", "Plan your week without trial and error.", "Start your week with a clear plan.", "Start your Friday free of meetings.", "Get your evenings back.", "Try it on your phone.", "Sign up to get started."],
  es: ["Todos los planes incluyen una prueba gratis de 14 días.", "Empieza la semana con un plan claro.", "Empieza hoy y prueba otra forma de planificar.", "Regístrate para empezar."],
  fr: ["Un essai gratuit de 14 jours est inclus.", "Commencez la semaine avec un plan clair.", "Essayez-le sur votre téléphone.", "Inscrivez-vous pour commencer."],
  de: ["Jeder Plan hat eine kostenlose Testphase.", "Starte klar in die Woche.", "Registriere dich und leg los."],
  pt: ["Todos os planos têm um teste gratuito de 14 dias.", "Comece a semana com um plano claro.", "Registe-se para começar."],
  it: ["Ogni piano ha una prova gratuita di 14 giorni.", "Inizia oggi e prova la vista settimanale.", "Inizia la settimana con un piano chiaro.", "Registrati per iniziare."],
  nl: ["Elk abonnement heeft een gratis proefperiode van 14 dagen.", "Begin de week met een helder plan.", "Meld je aan om te beginnen."],
  bn: ["সব প্ল্যানে ১৪ দিনের ফ্রি ট্রায়াল আছে।", "পুরো সপ্তাহ এক বোর্ডে শুরু করুন।", "শুরু করতে সাইন আপ করুন।"],
};

describe("the call to action follows what the plan's link opens (BT1 fix)", () => {
  const withWords = languages.list().filter((l) => languages.facts(l.code)?.software).map((l) => l.code);
  /** The business has a trial (its calls to action say so), and the post's plan has this link. */
  const over = (linkKind: Product["linkKind"], price = 39) => factContext(plan({ linkKind, price }), null, null, null, { ...BUSINESS, ctas: ["Start your free trial", "Sign up today"] });
  const line = (t: string, c: ReturnType<typeof over>, lang = "en") => factChecks({ [lang]: t }, c).find((x) => x.label === CTA_LABEL)!;

  it("finds the ask for a trial in every caption language, and leaves a sentence that only says there is one", () => {
    expect(Object.keys(TRIAL_ASKS).sort()).toEqual([...withWords].sort());
    for (const [lang, asks] of Object.entries(TRIAL_ASKS)) for (const t of asks) expect(trialAskIn(t), `${lang}: ${t}`).not.toBeNull();
    for (const [lang, says] of Object.entries(NO_TRIAL_ASKS)) for (const t of says) expect(trialAskIn(t), `${lang}: ${t}`).toBeNull();
    expect(trialAskIn("Ready? Start your 14-day free trial today.")).toBe("Start your 14-day free trial");
    // one sentence never lends its verb to the next
    expect(trialAskIn("Start now. Every plan has a free trial.")).toBeNull();
  });
  it("reads the registry's own calls to action as what they are, in every language", () => {
    for (const lang of withWords) for (const kind of ["signup", "trial", "demo"] as const) expect(ctaAsks(linkCta(kind, lang)), `${lang}: ${linkCta(kind, lang)}`).toBe(kind);
    expect(ctaAsks("See how it works")).toBeNull();
    expect(linkCta(null, "en")).toBe("Sign up to get started.");
    expect(linkCta("demo", "a language nobody speaks")).toBe("");
  });

  it("the gate fails a trial over a sign-up page, a demo or a link nobody described; over a trial it passes", () => {
    for (const kind of ["signup", "demo", null] as const) expect(line("Plan your week. Start your free trial.", over(kind)), String(kind)).toMatchObject({ status: "fail", fix: "cta", fixLabel: "Change it" });
    expect(line("Plan your week. Start your free trial.", over("trial"))).toEqual({ label: CTA_LABEL, status: "pass" });
    expect(line("Plan your week. Sign up today.", over("signup"))).toEqual({ label: CTA_LABEL, status: "pass" });
    // a fact of the business may still be said
    expect(line("Every plan has a free trial. Sign up today.", over("signup")).status).toBe("pass");
    // the note says what the link opens, what to write instead in the caption's language, and where to change it
    expect(line("Start your free trial.", over("signup")).note).toBe("“Start your free trial”: this post's link opens the sign-up page, not a free trial. Use “Sign up to get started.”, or set the plan's link to open a free trial.");
    expect(line("Empieza tu prueba gratis.", over("demo"), "es").note).toContain("opens the demo booking, not a free trial. Use “Reserva una demo.”");
    expect(line("Start your free trial.", over(null)).note).toContain("isn't set to open a free trial. Use “Sign up to get started.”");
  });
  it("a post without a plan follows the same rule; with a plan that costs nothing “start for free” isn't a trial to start", () => {
    expect(line("Start your free trial.", factContext(null, null, null, null, BUSINESS)).status).toBe("fail");
    expect(line("Start for free.", over("signup", 0)).status).toBe("pass");
    expect(line("Start for free.", over("signup")).status).toBe("fail");
    expect(line("Start your free trial.", over("signup", 0)).status).toBe("fail");
  });
  it("the plan's own link is not read as words, and a shop's gate has no such line", () => {
    expect(line("Plan your week.\n\nhttps://plainboard.example/start-free-trial", over("signup")).status).toBe("pass");
    expect(factChecks({ en: "Start your free trial." }, factContext(F.products[0], null, null, null, { category: "fashion", name: "Sample", about: "", ctas: [] })).map((c) => c.label)).not.toContain(CTA_LABEL);
    expect(factProblems("Start your free trial.", "en", factContext(F.products[0], null)).map((p) => p.kind)).toEqual(["offer"]);
  });
  it("one tap changes the call to action to the one the link opens, in the caption's language", () => {
    const fix = (t: string, kind: Product["linkKind"] = "signup", lang = "en") => fitCta(t, lang, over(kind));
    expect(fix("Plan the week in one place. $39 per month. Start your free trial.\n\nhttps://plainboard.example/start")).toBe("Plan the week in one place. $39 per month. Sign up to get started.\n\nhttps://plainboard.example/start");
    expect(fix("Planifica la semana.\n\nEmpieza tu prueba gratis.", "signup", "es")).toBe("Planifica la semana.\n\nRegístrate para empezar.");
    expect(fix("Plan the week. Start your free trial.", "demo")).toBe("Plan the week. Book a demo.");
    expect(fix("Plan the week. Start your free trial.", null)).toBe("Plan the week. Sign up to get started.");
    // what the link itself spells is no call to action
    expect(fix("Plan the week. Start your free trial.\n\nplainboard.example/signup")).toBe("Plan the week. Sign up to get started.\n\nplainboard.example/signup");
    // the right call to action is already there: the other one just goes; asked twice, it is said once
    expect(fix("Start your free trial.\n\nPlan the week.\n\nSign up today.")).toBe("Plan the week.\n\nSign up today.");
    expect(fix("Try it free! Plan the week. Start your free trial.")).toBe("Plan the week. Sign up to get started.");
    // every other caption stays exactly as it is
    for (const t of ["Plan the week.  Sign up today.", "Every plan has a free trial.", ""]) expect(fix(t)).toBe(t);
    expect(fix("Start your free trial.", "trial")).toBe("Start your free trial.");
    for (const [lang, asks] of Object.entries(TRIAL_ASKS)) for (const t of asks) expect(factProblems(fix(t, "signup", lang), lang, over("signup")), `${lang}: ${t}`).toEqual([]);
  });

  it("the brand's calls to action that fit: the ones that ask for what the link opens, neutral ones without a plan's link", () => {
    const brand = ["Start your free trial", "Sign up today", "Book a demo", "See how it works"];
    expect(ctasForLink(brand, "trial")).toEqual(["Start your free trial"]);
    expect(ctasForLink(brand, "signup")).toEqual(["Sign up today"]);
    expect(ctasForLink(brand, "demo")).toEqual(["Book a demo"]);
    expect(ctasForLink(brand, null)).toEqual(["Sign up today", "See how it works"]);
    expect(softwareCta(["Start your free trial"], "signup", "en")).toBe("Sign up to get started.");
    expect(softwareCta(["Start your free trial"], null, "en")).toBe("Sign up to get started.");
    expect(softwareCta(["Start your free trial"], "trial", "en")).toBe("Start your free trial");
    expect(softwareCta(["Start your free trial"], "demo", "es")).toBe("Reserva una demo.");
  });
  it("the AI's own call to action is changed only when it asks for something else than what the link opens", () => {
    expect(aiCta("Your free trial is waiting.", "en", "signup")).toBe("Sign up to get started.");
    expect(aiCta("Book a demo today", "en", "trial")).toBe("Start your free trial.");
    expect(aiCta("Sign up today", "en", "trial")).toBe("Start your free trial.");
    expect(aiCta("Sign up today", "en", "demo")).toBe("Book a demo.");
    expect(aiCta("Reserva tu demo", "es", null)).toBe("Regístrate para empezar.");
    for (const [cta, kind] of [["Sign up in two minutes", "signup"], ["Sign up today", null], ["Sign up and start your free trial", "trial"], ["Start your free trial today", "trial"], ["Schedule your demo", "demo"], ["Save your seat", "trial"], ["See how it works", null]] as const) expect(aiCta(cta, "en", kind)).toBe(cta);
  });
});

describe("the quality gate of a software post", () => {
  const ws = { region, category: "software", name: "Plainboard", about: BUSINESS.about, brand: { ...F.workspace.brand, tone: "Friendly", banned: [], hashtags: ["#planning", "#smallteams", "#productivity"], ctas: BUSINESS.ctas } };
  const post = (en: string) => ({ platforms: ["facebook" as PlatformId], captions: { en }, versions: undefined, media: undefined, format: "image" as const });
  const gate = (en: string, product: Product | null = plan()) => gateFor(post(en), { manifest: registry.manifest, product, workspace: ws, ownImages: true })[0].checks;
  const priceLine = (en: string, product?: Product) => gate(en, product)[0];

  it("reads the price with its period and never asks for one in the caption", () => {
    expect(priceLine("$39 per month. Start your free trial.")).toEqual({ label: "Price matches the plan ($39 / month)", status: "pass" });
    expect(priceLine("Plan your week in minutes.")).toEqual({ label: "Price matches the plan ($39 / month)", status: "pass" });
    expect(priceLine("Only $49 per month.")).toMatchObject({ status: "fail", fix: "price", fixLabel: "Use $39" });
  });
  it("a feature without a price: any amount fails, with nothing made up to replace it", () => {
    const feature = plan({ price: 0, priceKnown: false, billingPeriod: null });
    expect(priceLine("Everyone sees the same calendar.", feature)).toEqual({ label: "Only prices you set", status: "pass" });
    const bad = priceLine("Yours for $5.", feature);
    expect(bad).toMatchObject({ label: "Only prices you set", status: "fail" });
    expect(bad.fix).toBeUndefined();
  });
  it("has the shop-word line and no sizes; a shop's gate keeps its own lines", () => {
    const labels = gate("Plan your week in minutes.").map((c) => c.label);
    expect(labels).toContain(SHOP_WORDS_LABEL);
    expect(labels).not.toContain("Sizes match the product");
    expect(gate("Visit our store for a demo.").find((c) => c.label === SHOP_WORDS_LABEL)).toMatchObject({ status: "fail", fix: "shop" });
    const shop = gateFor(post("Breezy tunic, $54."), { manifest: registry.manifest, product: F.products[0], workspace: { region, brand: ws.brand, category: "fashion", name: "Sample", about: "" }, ownImages: true })[0].checks.map((c) => c.label);
    expect(shop).toEqual(gateFor(post("Breezy tunic, $54."), { manifest: registry.manifest, product: F.products[0], workspace: { region, brand: ws.brand }, ownImages: true })[0].checks.map((c) => c.label));
    expect(shop).not.toContain(SHOP_WORDS_LABEL);
  });
});

describe("the simple captions (the AI off or over budget)", () => {
  const fb = registry.manifest("facebook");
  const ig = registry.manifest("instagram");
  const ai = (over: Partial<Product> = {}, business: Partial<BusinessWords> = {}) =>
    simplePostAi({ ...softwareStandIn({ ...BUSINESS, ...business }, "Feature spotlight: Team plan", plan(over), region), platforms: ["facebook", "instagram"], defaultLanguage: "en", languages: ["en", "es", "bn"], brandHashtags: [] }, region, registry.manifest, { at: "2026-04-06T10:00:00Z", fallback: "off" });
  const first = (a: ReturnType<typeof ai>, p: "facebook" | "instagram", lang: string) => a.versions[p]!.captions[lang].options[0].text;

  it("say what the plan does, its price with the period, the trial and the plan's own link", () => {
    expect(first(ai(), "facebook", "en")).toBe("Team plan ✨ Shared calendar and roles for up to ten people. $39 per month. Start your free trial\n\nhttps://plainboard.example/trial");
    // where links can't be clicked, the short address people can type
    expect(ig.text.linksClickable).toBe(false);
    expect(first(ai(), "instagram", "en")).toMatch(/\n\nplainboard\.example\/trial$/);
  });
  it("send people to the website when the plan has no link of its own, and to nowhere made up", () => {
    expect(first(ai({ url: "" }, { website: "plainboard.example" }), "facebook", "en")).toMatch(/\n\nplainboard\.example$/);
    expect(first(ai({ url: "" }), "facebook", "en")).not.toContain("plainboard.example");
  });
  it("write the period and the call to action in the caption's language", () => {
    expect(first(ai(), "facebook", "es")).toBe("Team plan ✨ $39 al mes. Empieza tu prueba gratis.\n\nhttps://plainboard.example/trial");
    expect(first(ai(), "facebook", "bn")).toContain("$39 প্রতি মাসে. ফ্রি ট্রায়াল শুরু করুন।");
  });
  it("the call to action follows what the link opens, never a message, an order or a visit", () => {
    expect(first(ai({ linkKind: "demo" }, { ctas: [] }), "facebook", "en")).toContain("Book a demo.");
    expect(first(ai({ linkKind: "signup" }, { ctas: [] }), "facebook", "en")).toContain("Sign up to get started.");
    // (BT1 fix) the brand's trial call to action stays out of a post whose link opens a sign-up page, or nothing known
    for (const linkKind of ["signup", null] as const) expect(first(ai({ linkKind }), "facebook", "en"), String(linkKind)).toMatch(/Sign up to get started\.\n\nhttps:/);
    expect(first(ai({ linkKind: "signup" }, { ctas: ["Start your free trial", "Sign up today"] }), "facebook", "en")).toContain("$39 per month. Sign up today\n\n");
    expect(first(ai({ linkKind: null }, { ctas: ["Visit our shop", "DM us to order", "See how it works"] }), "facebook", "en")).toContain("See how it works");
    for (const p of ["facebook", "instagram"] as const) for (const l of ["en", "es", "bn"]) for (const o of ai({ linkKind: null }, { ctas: [] }).versions[p]!.captions[l].options) {
      expect(shopWordIn(o.text), o.text).toBeNull();
      expect(o.text).not.toMatch(/message us|escríbenos|মেসেজ|sizes/i);
    }
  });
  it("a feature without a price says none, and every option passes the software gate", () => {
    const a = ai({ price: 0, priceKnown: false, billingPeriod: null });
    expect(first(a, "facebook", "en")).not.toMatch(/\$|0/);
    const ctx = factContext(plan({ price: 0, priceKnown: false }), null, null, null, BUSINESS);
    for (const [lang, set] of Object.entries(a.versions.facebook!.captions)) for (const o of set.options) expect(factProblems(o.text, lang, ctx), o.text).toEqual([]);
  });
  it("the link is added once, only when it fits, and comes off for an edit", () => {
    const url = "https://www.plainboard.example/trial?plan=team";
    expect(linkText(url, fb)).toBe(url);
    expect(linkText(url, ig)).toBe("plainboard.example/trial");
    const t = withLink("Plan your week.", url, fb);
    expect(t).toBe(`Plan your week.\n\n${url}`);
    expect(withLink(t, url, fb)).toBe(t);
    expect(withLink("Plan at plainboard.example/trial today.", url, fb)).toBe("Plan at plainboard.example/trial today.");
    expect(withLink("Plan your week.", "", fb)).toBe("Plan your week.");
    expect(withLink("x".repeat(2195), url, ig)).toBe("x".repeat(2195));
    expect(takeLink(t, url)).toEqual({ text: "Plan your week.", line: url });
    expect(takeLink("Plan your week.\n\nplainboard.example/trial", url)).toEqual({ text: "Plan your week.", line: "plainboard.example/trial" });
    expect(takeLink("Plan your week.\n\n\nToday.", url)).toEqual({ text: "Plan your week.\n\n\nToday.", line: "" });
  });
  it("an edit by code changes the words and leaves the link line; a shop's caption is edited as it is", () => {
    const cap = "Plan the week in one place. It takes two minutes. $39 per month.\n\nhttps://plainboard.example/trial";
    const shorter = (t: string) => rewrite(t, "shorter", { price: null, region });
    expect(editWords(cap, "software", shorter)).toBe("Plan the week in one place. $39 per month.\n\nhttps://plainboard.example/trial");
    expect(editWords("Plan the week.\n\nplainboard.example/trial", "software", (t) => `${t} Added.`)).toBe("Plan the week. Added.\n\nplainboard.example/trial");
    expect(editWords("Plan the week.\n\nSee you there", "software", (t) => `${t}!`)).toBe("Plan the week.\n\nSee you there!");
    expect(editWords("https://plainboard.example", "software", (t) => `${t}!`)).toBe("https://plainboard.example!");
    expect(editWords(cap, "fashion", shorter)).toBe(shorter(cap));
  });
  it("what the plan's own link spells is not read as words", () => {
    const ctx = factContext(plan({ linkKind: "signup" }), null, null, null, { ...BUSINESS, ctas: [] });
    for (const link of ["https://plainboard.example/free-trial", "plainboard.example/shop", "https://plainboard.example/pickup?sale=free"]) expect(factProblems(`Plan the week.\n\n${link}`, "en", ctx), link).toEqual([]);
    expect(factProblems("Start your free trial today.\n\nhttps://plainboard.example", "en", ctx)).toMatchObject([{ kind: "offer", trial: true }, { kind: "cta" }]);
    expect(removeFactSentences("Visit our shop today. Plan the week.\n\nplainboard.example/shop", "en", ctx, "shop")).toBe("Plan the week.\n\nplainboard.example/shop");
    expect(withoutAddresses("Try plainboard.example/trial today, e.g. now.").replace(/\s+/g, " ")).toBe("Try today, e.g. now.");
    // a long address doesn't make a caption another language's
    expect(scriptCheck("সপ্তাহের পরিকল্পনা এক জায়গায়।\n\nhttps://www.plainboard.example/en/signup/small-teams-and-agencies?plan=team", "bn").ok).toBe(true);
    expect(scriptCheck("Plan the week in one place.", "bn").ok).toBe(false);
  });
  it("brand calls to action: a shop's never fit software; a shop keeps its own", () => {
    const shop = F.workspace.brand.ctas;
    expect(ctasFor(shop, ig, softwareFacts(BUSINESS, []))).toEqual([]);
    expect(ctasFor(shop, ig)).toEqual(["Shop the link in bio", "DM us to order", "Order on our website"]);
    expect(ctasFor(["Start your free trial"], fb, softwareFacts(BUSINESS, []))).toEqual(["Start your free trial"]);
    expect(ctasFor(["Start your free trial"], fb)).toEqual([]);
    expect(softwareCtas(["signup", "trial"], "en")).toEqual(["Start your free trial", "Sign up to get started"]);
    expect(softwareCtas([null], "es")).toEqual(["Regístrate para empezar"]);
  });
});

describe("the rule planners", () => {
  it("next week: the kind's pillars and titles, and no shop words", () => {
    const base = { date: "2026-04-06", weekStart: "monday" as const, now: "2026-04-05T10:00", posts: [], products: [plan(), plan({ id: "p-cal", name: "Shared calendar", price: 0, priceKnown: false })] };
    const week = planWeek({ ...base, business: BUSINESS });
    expect(week.map((w) => w.pillar)).toEqual([...businessKind("software").planner.week]);
    expect(week[0].title).toBe("Feature spotlight: Team plan");
    for (const w of week) expect(shopWordIn(`${w.title} ${w.plan!.why}`), w.title).toBeNull();
    const shop = planWeek({ ...base, products: F.products });
    expect(shop.map((w) => w.pillar)).toEqual(["Product", "Styling", "Behind the scenes", "Customer", "Product", "Tips", "Product"]);
    expect(planWeek({ ...base, products: F.products, business: { category: "fashion" } })).toEqual(shop);
  });
  it("pillars and links to products follow the kind", () => {
    expect(normalizePillar("feature spotlight", [], "software")).toBe("Feature spotlight");
    expect(normalizePillar("", [], "software")).toBe("Feature spotlight");
    expect(normalizePillar("")).toBe("Product");
    expect(productFitsTopic("Plan a week in ten minutes", "How-to", { name: "Team plan" }, "software")).toBe(true);
    expect(productFitsTopic("Meet the people behind it", "Behind the scenes", { name: "Shared calendar" }, "software")).toBe(false);
    expect(pillarTitle("fashion", "Styling", "Tunic")).toBe("3 ways to wear the Tunic");
  });
  it("the research's simple version talks about what the software does", () => {
    const input = { country: "United States", today: "2026-04-06", holidays: [], insights: [], products: ["Team plan"], fmtDate: (d: string) => d };
    const r = standInResearch({ ...input, businessType: "software", software: softwareFacts(BUSINESS, [plan()]) });
    expect(r.top.title).toBe("Show what your software does this week.");
    expect(r.top.ideas).toEqual(["How Team plan works", "Questions people ask about Team plan", "Behind the scenes: how we build it"]);
    expect(r.findings[0].title).toBe("Show what Team plan does");
    expect(r.mix.map((m) => m.pillar)).toContain("How-to");
    const shop = standInResearch(input);
    expect(shop.top).toMatchObject({ title: "Show your products in use this week.", ideas: ["Team plan up close", "Questions people ask about the Team plan", "Behind the scenes of the business"] });
  });
  it("holidays and trend ideas have words for software", () => {
    const from = "2026-11-01", to = "2026-12-31";
    const app = holidaysBetween(region, from, to, "software");
    const shop = holidaysBetween(region, from, to);
    expect(app.map((h) => h.name)).toEqual(shop.map((h) => h.name));
    expect(shop.map((h) => h.idea)).toEqual(["Your biggest sale of the year", "Holiday gift guide"]);
    for (const h of holidaysBetween(region, "2026-01-01", "2026-12-31", "software")) expect([shopWordIn(h.idea), plannable(h.idea), /gift|sale|look|shop/i.test(h.idea)], h.idea).toEqual([null, true, false]);
    expect(ruleTrendIdea({ format: "reel" }, [{ id: "p-team", name: "Team plan" }], [], "software").title).toBe("How Team plan works");
    expect(ruleTrendIdea({ format: "reel" }, [{ id: "p1", name: "Tunic" }], []).title).toBe("Tunic up close");
  });
  it("a post started from a plan in the studio has no sizes and the plan's call to action", () => {
    const ws = { region, category: "software", name: "Plainboard", about: BUSINESS.about, brand: { ...F.workspace.brand, ctas: [] as string[] }, languages: F.workspace.languages };
    const s = studioStart({ start: "product", productId: "p-team" }, { product: plan(), workspace: ws, now: "2026-04-06T10:00", posts: [] });
    if ("problem" in s) throw new Error(s.problem);
    expect(s.captions.en).toBe("Team plan ✨ Shared calendar and roles for up to ten people. $39 per month. Start your free trial.");
    expect(s.pillar).toBe("Feature spotlight");
    const shop = studioStart({ start: "product", productId: F.products[0].id }, { product: F.products[0], workspace: F.workspace, now: "2026-04-06T10:00", posts: [] });
    expect("captions" in shop && shop.captions.en).toMatch(/Sizes .*\. \$/);
  });
});

describe("setup as a software business", () => {
  const dp = (over: Partial<DraftProduct>): DraftProduct => ({ key: "k1", name: "Team plan", category: "Plans", price: 39, detail: "", color: "#4F46E5", shape: "app", tags: ["teams"], confirmed: [], images: [], source: "manual", ai: null, description: "", sizes: "", colors: "", availability: "", url: "plainboard.example/trial", sku: "", billingPeriod: "month", linkKind: "trial", ...over });
  const draft = (over: Partial<OnboardingDraft> = {}): OnboardingDraft => ({ step: 7, starterId: "software", name: "Plainboard", city: "", country: "United States", captions: ["en", "es"], special: ["Easy to set up"], who: "Everyone", ages: [], buyers: [], palette: [], suggested: [], logoAuto: false, tone: "Friendly", products: [dp({}), dp({ key: "k2", name: "Shared calendar", category: "Features", price: null, billingPeriod: "month", linkKind: "signup" })], accounts: {}, telegram: false, modes: {}, ...over });
  const finish = (d: OnboardingDraft, brand = { ...F.workspace.brand, ctas: [] as string[] }) => finishFromDraft(d, { name: "", color: "#000000", logoOnPosts: "never", brand }, { ages: [], regionFor: () => null });

  it("finishing writes plans and features: link, period, no stock, sizes or code", () => {
    const r = finish(draft({ products: [dp({ sizes: "S, M", availability: "out", sku: "X-1" }), dp({ key: "k2", name: "Shared calendar", price: null, linkKind: "signup" })] }));
    expect(r.workspace.category).toBe("software");
    expect(r.products[0]).toMatchObject({ name: "Team plan", price: 39, priceKnown: true, billingPeriod: "month", linkKind: "trial", url: "https://plainboard.example/trial", sizes: "", stock: null, sku: "" });
    expect(r.products[1]).toMatchObject({ price: 0, priceKnown: false, billingPeriod: null, linkKind: "signup" });
  });
  it("starts with calls to action from the links, in the first caption language, and drops a shop's", () => {
    expect(finish(draft()).brand.ctas).toEqual(["Start your free trial", "Sign up to get started"]);
    expect(finish(draft({ captions: ["es"] })).brand.ctas).toEqual(["Empieza tu prueba gratis", "Regístrate para empezar"]);
    expect(finish(draft(), F.workspace.brand).brand.ctas).toEqual(["Start your free trial", "Sign up to get started"]);
    expect(finish(draft(), { ...F.workspace.brand, ctas: ["See how it works", "Visit our shop"] }).brand.ctas).toEqual(["See how it works"]);
  });
  it("a shop's finish has none of it", () => {
    const r = finish(draft({ starterId: "food", products: [dp({ sizes: "S, M", availability: "out", sku: "X-1" })] }), F.workspace.brand);
    expect(r.brand).not.toHaveProperty("ctas");
    expect(r.products[0]).toMatchObject({ sizes: "S, M", stock: 0, sku: "X-1", url: "plainboard.example/trial" });
    expect(r.products[0]).not.toHaveProperty("billingPeriod");
  });

  const catalogue = { posts: [], products: [] };
  it("the first week mixes the software pillars, links the plans and says nothing a shop would", () => {
    const week = firstPlanFor(draft(), software, "2026-04-06", catalogue);
    expect(week).toHaveLength(7);
    expect(new Set(week.map((p) => p.title.toLowerCase())).size).toBe(7);
    expect(week[0]).toMatchObject({ title: "Feature spotlight: Team plan", pillar: "Feature spotlight", productKey: "k1" });
    for (const p of week) {
      expect(businessKind("software").planner.pillars, p.title).toContain(p.pillar);
      expect(shopWordIn(`${p.title} ${p.why}`), p.title).toBeNull();
      expect(p.title).not.toMatch(/up close|look of the day|wear/i);
      expect(p.why).toContain("software businesses");
    }
  });
  it("still plans a week without any plan or feature yet", () => {
    const week = firstPlanFor(draft({ products: [] }), software, "2026-04-06", catalogue);
    expect(week).toHaveLength(7);
    expect(new Set(week.map((p) => p.title)).size).toBe(7);
  });
  it("tone samples end with a sign-up or trial call to action and write the period", () => {
    const tones = F.onboarding.tones;
    const own = toneSamplesFor(software, tones, region, { name: "Team plan", price: 39, billingPeriod: "month", linkKind: "trial" });
    const pro = own.find((s) => s.key === "Professional")!.samples;
    expect(pro).toEqual({ en: "Team plan. $39 per month. Start your free trial.", es: "Team plan. $39 al mes. Empieza tu prueba gratis.", bn: "Team plan। $39 প্রতি মাসে। ফ্রি ট্রায়াল শুরু করুন।" });
    const bare = toneSamplesFor(software, tones, region);
    for (const s of [...own, ...bare]) for (const t of Object.values(s.samples)) expect(shopWordIn(t) ?? /message us|just landed|escríbenos|মেসেজ/i.test(t), t).toBe(false);
    expect(bare.find((s) => s.key === "Professional")!.samples.en).toBe("Our newest feature. Sign up to get started.");
    // the shop's samples are the ones it always had
    expect(toneSamplesFor(starterById("fashion")!, tones, region, { name: "Tunic", price: 54 }).find((s) => s.key === "Professional")!.samples.en).toBe("Tunic. $54. Message us for details.");
  });
  it("reading a screenshot suggests a name and what it does, never a price, a period, a link, a colour or a material", () => {
    const [r] = recognisePhotoGroups(software, [{ key: "g1", color: "#112233" }], 0);
    expect(r).toMatchObject({ name: "Starter plan", category: "Plans", ai: { type: "Plans", colorName: "", material: null } });
    expect(r.description).toBe(software.products[0].description);
    for (const k of ["price", "billingPeriod", "linkKind", "url"]) expect(r).not.toHaveProperty(k);
  });
});
