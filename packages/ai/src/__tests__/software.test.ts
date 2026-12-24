/* BT1, a business that sells software, on FakeLlm (specs/ai/architecture.md §31): the software prompts have versions of
   their own and no shop instruction, the writer gets the link, the billing period and the trial as facts, code takes a
   shop's words out and adds the plan's link, and the reviewer, the planner, the research, the trend check, the comment
   helper and the screenshot reader follow the same rules. A shop's requests stay as they were (recorded.test.ts replays
   them byte for byte). */
import { describe, expect, it } from "vitest";
import { registry } from "@contentbee/shared/platforms/registry";
import { factProblems, linkCta, shopWordIn, softwareFacts, type BusinessWords } from "@contentbee/shared/rules/facts";
import { checkCaption, CTA_FIX } from "@contentbee/shared/rules/captions";
import { proposeSequence } from "@contentbee/shared/rules/campaign-plan";
import type { Meter } from "../meter";
import { toScreenSuggestion, readProductPhoto } from "../agents/brain";
import { fakeResearchAnswer, runResearch, toDraft, type ResearchFacts } from "../agents/research";
import { reviewTexts } from "../agents/reviewer";
import { videoCtas } from "../agents/storyboard";
import { planCampaignAi, planWeekAi, toWeekPlan, type CampaignFacts, type StrategyFacts, type WeekFacts } from "../agents/strategy";
import { captionFacts, checkAnswer, editCaption, moneyOf, postFactContext, writeCaptions, type PostFacts } from "../agents/text";
import { trendCheckAi, type TrendCheckFacts } from "../agents/trend-check";
import { renderBrain, type BrainData } from "../brain";
import { commentReplyAi } from "../comments-run";
import { firstWeekFacts, type FirstWeekInput } from "../plan-run";
import { captionPromptVersion, captionSystem } from "../prompts/caption";
import { commentReplySystem } from "../prompts/comment-reply";
import { photoPromptVersion, screenSystem } from "../prompts/photo";
import { ResearchAnswerSchema, researchInput, researchPromptVersion, researchSystem, searchBrief } from "../prompts/research";
import { reviewPromptVersion, reviewSystem } from "../prompts/review";
import { rewritePromptVersion, rewriteSystem } from "../prompts/rewrite";
import { strategyPromptVersion, strategySystem } from "../prompts/strategy";
import { trendCheckPromptVersion, trendCheckSystem } from "../prompts/trend-check";
import { FakeLlm, textOf } from "../providers/fake";
import { fakeHandlers } from "../runtime";
import { FakeSearch } from "../search";
import { BRAIN, POST_FACTS } from "./text-fixtures";

const meter = { reserve: async () => "r", record: async () => {}, release: async () => {} } as unknown as Meter;
const ref = { workspaceId: "w", memberId: "m" };
const fake = () => new FakeLlm(fakeHandlers());

const BUSINESS: BusinessWords = { category: "software", name: "Plainboard", about: "Planning app for small teams: tasks, reminders and a shared calendar.", ctas: ["Start your free trial", "Sign up today"], website: "https://plainboard.example" };
const POST: PostFacts = {
  ...POST_FACTS,
  title: "Feature spotlight: Team plan",
  pillar: "Feature spotlight",
  product: { name: "Team plan", names: {}, category: "Plans", price: 39, sizes: "", color: "", tags: ["teams"], description: "Shared calendar and roles for up to ten people.", stock: null, billingPeriod: "month", linkKind: "trial" },
  brandHashtags: ["#Plainboard"],
  cta: "Start your free trial",
  ctas: ["Start your free trial", "Sign up today"],
  languages: ["en", "bn"],
  business: BUSINESS,
  link: "https://plainboard.example/trial",
};
const FACTS = softwareFacts(BUSINESS, [POST.product!])!;

describe("prompt versions", () => {
  it("a software business has its own versions of every changed prompt; a shop keeps the ones that were recorded", () => {
    expect([captionPromptVersion({ playbook: false, software: false }), captionPromptVersion({ playbook: true, software: false }), rewritePromptVersion(false), reviewPromptVersion(false), strategyPromptVersion(false), researchPromptVersion(false), researchPromptVersion(true), trendCheckPromptVersion(false), photoPromptVersion(false)]).toEqual([
      "caption-7", "caption-8", "rewrite-4", "review-3", "strategy-2", "research-4", "research-6", "trend-check-1", "photo-1",
    ]);
    expect([captionPromptVersion({ playbook: false, software: true }), captionPromptVersion({ playbook: true, software: true }), rewritePromptVersion(true), reviewPromptVersion(true), strategyPromptVersion(true), researchPromptVersion(false, true), researchPromptVersion(true, true), trendCheckPromptVersion(true), photoPromptVersion(true)]).toEqual([
      "caption-11", "caption-12", "rewrite-6", "review-4", "strategy-3", "research-7", "research-8", "trend-check-2", "photo-2",
    ]);
  });

  it("the software rules never tell the model to do a shop's things, name no platform, and ask for sign-ups, trials or demos", () => {
    const all = { caption: captionSystem(true), rewrite: rewriteSystem(true), review: reviewSystem(true), strategy: strategySystem(true), research: researchSystem(false, true), signals: researchSystem(true, true), trend: trendCheckSystem(true), comment: commentReplySystem(true), screen: screenSystem("en") };
    for (const [name, text] of Object.entries(all)) {
      expect(text, name).toMatch(/software/);
      expect(text, name).not.toMatch(/Sizes only from|How customers buy|materials, notes|clothing shop|its materials/);
      for (const m of registry.list({ includeMock: true })) expect(text, `${name}: ${m.id}`).not.toMatch(new RegExp(`\\b${m.name}\\b`));
    }
    expect(all.caption).toMatch(/sign up, to start the free trial or to book a demo/);
    expect(all.caption).toMatch(/never write about stock, delivery, shipping, pickup/);
    expect(all.strategy).toMatch(/feature spotlight.*how-to.*customer story.*comparison.*product update.*tip of the week.*behind the scenes/s);
    expect(all.research).toMatch(/problems, questions and tasks.*news and changes in its field.*what similar tools have added/s);
    // the shop's prompts say none of it
    expect([captionSystem(), rewriteSystem(), reviewSystem(), strategySystem(), researchSystem(), researchSystem(true), trendCheckSystem(), commentReplySystem()].join("\n")).not.toMatch(/makes software|free trial/i);
  });
});

describe("the captions of a software post", () => {
  it("the writer gets the plan's facts, its price with the period, what the link opens and the matching call to action", async () => {
    const llm = fake();
    await writeCaptions({ provider: llm, meter }, ref, POST, BRAIN);
    const { req } = llm.calls[0];
    expect(req.promptVersion).toBe("caption-11");
    expect(req.system).toBe(captionSystem(true));
    const t = textOf(req);
    expect(t).toMatch(/^Price to use, exactly as written: \$39$/m);
    expect(t).toMatch(/^Its billing period, said right after the price: "per month" in English, ".+" in Bangla/m);
    expect(t).toMatch(/^What the post's link opens: a free trial\.$/m);
    expect(t).toMatch(/^The business has a free trial: a fact, not an offer/m);
    expect(t).toMatch(/^- what it does: Shared calendar and roles for up to ten people\.$/m);
    expect(t).toMatch(/calls to action that fit: "Start your free trial"$/m);
    expect(t).toMatch(/^The call to action asks people to start the free trial, like "Start your free trial\." in English, ".+" in Bangla; never to book a demo\.$/m);
    expect(t).not.toMatch(/sizes|stock|colour:/i);
    expect(t).not.toContain("plainboard.example/trial");
  });

  it("code takes the shop's words out of an option, and puts the plan's link under every caption", async () => {
    const r = await writeCaptions({ provider: fake(), meter }, ref, POST, BRAIN);
    for (const id of POST.platforms) {
      const m = registry.manifest(id);
      for (const lang of POST.languages) {
        const { options } = r.versions[id]!.captions[lang];
        expect(options.length).toBeGreaterThanOrEqual(2);
        for (const o of options) {
          expect(shopWordIn(o.text), `${id} ${lang}: ${o.text}`).toBeNull();
          expect(o.text.trimEnd()).toMatch(m.text.linksClickable ? /https:\/\/plainboard\.example\/trial$/ : /plainboard\.example\/trial$/);
        }
      }
    }
    expect(r.fixes.join(" ")).toMatch(/shop/i);
  });

  it("the simple version stands in for an answer nothing is left of, with the same call to action and link", () => {
    const bad = { hook: "Now in stock!", body: "Free delivery today.", cta: "Visit our shop.", reason: "" };
    const { versions, fixes } = checkAnswer({ versions: [{ platform: "facebook", hashtags: [], languages: [{ language: "en", options: [bad, bad, bad], best: 0 }] }] }, { ...POST, platforms: ["facebook"], languages: ["en"] });
    const [first] = versions.facebook!.captions.en.options;
    expect(first.text).toContain("Team plan");
    expect(first.text).toMatch(/free trial/i);
    expect(first.text).toContain("https://plainboard.example/trial");
    expect(shopWordIn(first.text)).toBeNull();
    expect(fixes.join(" ")).toMatch(/simple version/);
  });

  it("a plan without a price never gets one, a free one is a fact, and a webinar's day comes from its campaign", async () => {
    const llm = fake();
    const noPrice = { ...POST, product: { ...POST.product!, price: null, billingPeriod: null, linkKind: "signup" as const }, business: { ...BUSINESS, ctas: [] }, ctas: [] };
    await writeCaptions({ provider: llm, meter }, ref, noPrice, BRAIN);
    const t = textOf(llm.calls[0].req);
    expect(t).toMatch(/^No price: never mention a price\.$/m);
    expect(t).toMatch(/^No free trial is set: never mention one\.$/m);
    expect(t).toMatch(/invite people to sign up/);
    expect(moneyOf({ ...POST, product: { ...POST.product!, price: 0 } })).toBeNull();
    await writeCaptions({ provider: llm, meter }, ref, { ...POST, product: { ...POST.product!, price: 0 }, campaign: { name: "Plan your week, live", goal: "Fill the webinar", step: "Teaser", endsOn: "2026-12-30" }, languages: ["en"] }, BRAIN);
    const w = textOf(llm.calls[1].req);
    expect(w).toMatch(/^It is free: say so in a word, and never write an amount\.$/m);
    expect(w).toMatch(/^Something is free here/m);
    expect(w).toMatch(/^The campaign's last day \(for a webinar or an event, the day it takes place\): "December 30" in English\.$/m);
  });

  it("an edit keeps the link line under the caption, under the software version of the prompt", async () => {
    const llm = fake();
    const text = "Your week, on one board. Everyone sees the same plan. Start your free trial.\n\nhttps://plainboard.example/trial";
    const facts = { product: POST.product, region: POST.region, banned: [], languages: ["en"], business: BUSINESS, link: POST.link };
    const r = await editCaption({ provider: llm, meter }, ref, { kind: "shorter", text, lang: "en", max: 2000, facts }, BRAIN);
    expect(r.text).toBe("Your week, on one board.\n\nhttps://plainboard.example/trial");
    expect(llm.calls[0].req.promptVersion).toBe("rewrite-6");
    expect(textOf(llm.calls[0].req)).not.toContain("https://plainboard.example");
    // a shop's word the edit brings in is taken out again
    const typed = await editCaption({ provider: fake().on("post.rewrite", () => ({ text: "Your week, on one board. Order now for free delivery." })), meter }, ref, { kind: "instruction", instruction: "say it better", text, lang: "en", max: 2000, facts }, BRAIN);
    expect(typed.text).toBe("Your week, on one board.\n\nhttps://plainboard.example/trial");
  });

  describe("the call to action follows what the plan's link opens (BT1 fix)", () => {
    /** The same business (it has a trial, and says so in its own calls to action), the plan's link opens something else. */
    const over = (linkKind: "signup" | "trial" | "demo" | null, more: Partial<PostFacts> = {}): PostFacts => ({ ...POST, product: { ...POST.product!, linkKind }, link: "https://plainboard.example/start", ...more });
    const inputOf = async (f: PostFacts) => {
      const llm = fake();
      const r = await writeCaptions({ provider: llm, meter }, ref, f, BRAIN);
      return { t: textOf(llm.calls[0].req), r };
    };
    const problems = (r: { versions: ReturnType<typeof checkAnswer>["versions"] }, f: PostFacts) =>
      Object.values(r.versions).flatMap((v) => Object.entries(v!.captions).flatMap(([lang, set]) => set.options.flatMap((o) => factProblems(o.text, lang, postFactContext(f)))));

    it("a sign-up page: the writer is offered no trial, told what to ask for in each language, and why not the trial", async () => {
      const { t, r } = await inputOf(over("signup"));
      expect(t).toMatch(/^What the post's link opens: the sign-up page\.$/m);
      expect(t).toMatch(/calls to action that fit: "Sign up today"$/m);
      expect(t).toMatch(/^The call to action asks people to sign up, like "Sign up to get started\." in English, ".+" in Bangla; never to start a free trial or to book a demo\.$/m);
      expect(t).toMatch(/^The business has a free trial, but this post's link doesn't open it: never ask people to start or try one/m);
      expect(t).not.toContain("Start your free trial");
      expect(r.versions.facebook!.captions.en.options[0].text).toMatch(/Sign up today\n\nhttps:\/\/plainboard\.example\/start$/);
    });
    it("a demo, and a post without a plan: their own wording; a brand with nothing that fits falls back to the language's", async () => {
      const demo = await inputOf(over("demo"));
      expect(demo.t).toMatch(/^The call to action asks people to book a demo, like "Book a demo\." in English/m);
      expect(demo.t).toMatch(/no brand call to action fits: invite people to book a demo$/m);
      expect(demo.r.versions.facebook!.captions.en.options[0].text).toContain("Book a demo.");
      const general = await inputOf({ ...over(null), product: null });
      expect(general.t).toMatch(/^The call to action asks people to sign up, like "Sign up to get started\." in English/m);
      expect(general.t).toMatch(/calls to action that fit: "Sign up today"$/m);
      expect(general.t).not.toContain("Start your free trial");
    });
    it("code changes what the model asks for anyway: in the call to action, in the hook, in every language", () => {
      const f = over("signup", { platforms: ["facebook"] });
      const option = (hook: string, body: string, cta: string) => ({ hook, body, cta, reason: "" });
      const written = (f: PostFacts, en: ReturnType<typeof option>[], bn: ReturnType<typeof option>[]) =>
        checkAnswer({ versions: [{ platform: "facebook", hashtags: [], languages: [{ language: "en", options: en, best: 0 }, { language: "bn", options: bn, best: 0 }] }] }, f);
      const en = [option("The whole week on one board.", "Team plan, $39 per month.", "Start your free trial."), option("Try it free!", "Everyone sees the same plan.", "Get your 14-day free trial."), option("Your team, one calendar.", "Every plan has a free trial.", "Sign up in two minutes.")];
      const bn = [option("পুরো সপ্তাহ এক বোর্ডে।", "সবার জন্য এক ক্যালেন্ডার।", "ফ্রি ট্রায়াল শুরু করুন।")];
      const r = written(f, en, bn);
      expect(r.versions.facebook!.captions.en.options.map((o) => o.text)).toEqual([
        "The whole week on one board.\n\nTeam plan, $39 per month.\n\nSign up to get started.\n\nhttps://plainboard.example/start",
        "Everyone sees the same plan.\n\nSign up to get started.\n\nhttps://plainboard.example/start",
        // its own words ask for the right thing, and the trial is only told
        "Your team, one calendar.\n\nEvery plan has a free trial.\n\nSign up in two minutes.\n\nhttps://plainboard.example/start",
      ]);
      expect(r.versions.facebook!.captions.bn.options[0].text).toBe(`পুরো সপ্তাহ এক বোর্ডে।\n\nসবার জন্য এক ক্যালেন্ডার।\n\n${linkCta("signup", "bn")}\n\nhttps://plainboard.example/start`);
      expect(r.fixes).toContain(CTA_FIX);
      expect(problems(r, f)).toEqual([]);
      // over a link that opens the trial the model's words stay
      const same = written(over("trial", { platforms: ["facebook"] }), en.slice(0, 1), bn);
      expect(same.versions.facebook!.captions.en.options[0].text).toContain("\n\nStart your free trial.\n\n");
      expect(same.versions.facebook!.captions.bn.options[0].text).toContain("ফ্রি ট্রায়াল শুরু করুন।");
      expect(same.fixes).not.toContain(CTA_FIX);
    });
    it("the simple version and an edit keep to it too", async () => {
      const f = over("signup", { platforms: ["facebook"], languages: ["en"] });
      const simple = checkAnswer({ versions: [] }, f);
      expect(simple.versions.facebook!.captions.en.options[0].text).toContain("Sign up today");
      expect(problems(simple, f)).toEqual([]);

      const llm = fake().on("post.rewrite", () => ({ text: "One board for the week. Start your free trial." }));
      const facts = { product: f.product, region: f.region, banned: [], languages: ["en"], business: BUSINESS, link: f.link };
      const r = await editCaption({ provider: llm, meter }, ref, { kind: "shorter", text: "Your week, on one board. Everyone sees the same plan. Sign up today.\n\nhttps://plainboard.example/start", lang: "en", max: 2000, facts }, BRAIN);
      expect(r.text).toBe("One board for the week. Sign up to get started.\n\nhttps://plainboard.example/start");
      expect(r.fixes).toContain(CTA_FIX);
      expect(textOf(llm.calls[0].req)).toMatch(/^A call to action asks people to sign up, like "Sign up to get started\." in English; never to start a free trial or to book a demo\.$/m);
    });
    it("a video closes with the same one; a shop's video keeps the owner's own", () => {
      const own = ["Start your free trial", "Sign up today"];
      expect(videoCtas({ category: "software", ctas: own }, "signup", "en")).toEqual(["Sign up today"]);
      expect(videoCtas({ category: "software", ctas: own }, "demo", "en")).toEqual(["Book a demo."]);
      expect(videoCtas({ category: "software", ctas: own }, null, "en")).toEqual(["Sign up today"]);
      expect(videoCtas({ category: "fashion", ctas: own }, null, "en")).toBe(own);
    });
    it("a shop's requests and captions have none of it", async () => {
      const llm = fake();
      await writeCaptions({ provider: llm, meter }, ref, POST_FACTS, BRAIN);
      expect(textOf(llm.calls[0].req)).not.toMatch(/The call to action asks people|link opens/);
      await editCaption({ provider: llm, meter }, ref, { kind: "shorter", text: "Light cotton. $54.", lang: "en", max: 2000, facts: { product: POST_FACTS.product, region: POST_FACTS.region, banned: [], languages: ["en"] } }, BRAIN);
      expect(textOf(llm.calls[1].req)).not.toMatch(/call to action asks/);
    });
  });

  it("a delivery app may talk about deliveries: its own words back them", () => {
    const own: PostFacts = { ...POST, business: { ...BUSINESS, about: "Delivery planning for small shops: routes and delivery times on one map." }, product: { ...POST.product!, name: "Route planner", description: "Plan every delivery of the day on one map." } };
    const c = checkCaption("Every delivery of the day on one map. In stock now.", captionFacts(own), { max: 500, hashtags: [], money: null });
    expect(c.text).toBe("Every delivery of the day on one map.");
  });
});

describe("the reviewer", () => {
  it("judges a software post by the software rules, knows the link is code's, and says nothing about photos", async () => {
    const llm = fake();
    const target = { key: "a", platform: "facebook" as const, lang: "en", text: "Your week on one board. Start your free trial.\n\nhttps://plainboard.example/trial" };
    await reviewTexts({ provider: llm, meter }, ref, POST, [target], BRAIN);
    const { req } = llm.calls[0];
    expect(req.promptVersion).toBe("review-4");
    expect(req.system).toBe(reviewSystem(true));
    const t = textOf(req);
    expect(t).toMatch(/added under each caption by the system \(a fact\): https:\/\/plainboard\.example\/trial \(it opens a free trial\)/);
    expect(t).toMatch(/The business has a free trial: a fact/);
    expect(t).toMatch(/^Price: \$39, paid every month$/m);
  });
});

describe("the brain block", () => {
  const D: BrainData = {
    name: "Plainboard", category: "software", about: "Planning app for small teams.", audience: "Owners of small businesses", city: "Austin", country: "United States", delivery: ["Home delivery"], ordersByInbox: true, website: "https://plainboard.example", hours: "Monday 09:00–17:00", currency: "USD", locale: "en-US", captionLanguages: ["en"], defaultLanguage: "en", tone: "Friendly", hashtags: [], ctas: ["Start your free trial"], banned: [],
    products: [
      { name: "Team plan", category: "Plans", price: 39, stock: null, sizes: "", tags: ["teams"], description: "For up to ten people.", promote: true, billingPeriod: "month", linkKind: "trial", url: "https://plainboard.example/trial" },
      { name: "Shared calendar", category: "Features", price: null, stock: null, sizes: "", tags: [], description: "One calendar for the team.", promote: true, linkKind: "signup" },
      { name: "Solo plan", category: "Plans", price: 0, stock: null, sizes: "", tags: [], description: "", promote: true },
    ],
  };
  it("lists plans and features with their price per period and what their link opens; nothing about stock, delivery or orders", () => {
    const b = renderBrain(D);
    expect(b).toMatch(/^Sells: software \(an app or an online service\)/m);
    expect(b).toMatch(/^- Team plan: type Plans; price \$39 per month; its link opens a free trial; tags teams\. For up to ten people\.$/m);
    expect(b).toMatch(/^- Shared calendar: type Features; no price of its own \(never mention a price\); its link opens the sign-up page\. One calendar for the team\.$/m);
    expect(b).toMatch(/^- Solo plan: type Plans; free$/m);
    expect(b).toMatch(/^How people start: online: sign up, or start the free trial/m);
    expect(b).not.toMatch(/in stock|out of stock|Home delivery|sizes|inbox/i);
    // a shop's block is written as before
    expect(renderBrain({ ...D, category: "fashion" })).toMatch(/Home delivery/);
  });
});

const STRATEGY: StrategyFacts = {
  today: "2026-12-16", nowWall: "2026-12-16T09:00", uiLanguage: "en", country: "US", seasons: "north", season: "winter", fmtDate: (d) => d,
  weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  platforms: ["facebook", "instagram"], grids: {}, mix: [],
  products: [{ id: "p-team", name: "Team plan", category: "Plans", words: "teams calendar roles" }, { id: "p-cal", name: "Shared calendar", category: "Features", words: "calendar planning" }] as StrategyFacts["products"],
  insights: [], findings: [{ id: "f1", label: "verified", title: "Small teams lose 5 hours a week to scattered plans", detail: "From a survey page we opened." }], ideas: ["Plan a week in ten minutes"],
  holidays: [], farHolidays: ["Black Friday"], campaigns: [], offers: [], businessType: "software", software: FACTS,
};
const WEEK: WeekFacts = { ...STRATEGY, days: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"].map((date) => ({ date, room: 2 })), existing: [], maxNew: 7 };

describe("the week's plan (strategy-3)", () => {
  it("asks for software posts and drops a shop's topic and a shop's reason", async () => {
    const llm = fake();
    const r = await planWeekAi({ provider: llm, meter }, ref, WEEK, "BRAIN");
    const { req } = llm.calls[0];
    expect(req.promptVersion).toBe("strategy-3");
    const t = textOf(req);
    expect(t).toMatch(/^Plans? .*may be promoted|^Products that may be promoted \(its plans and features\):/m);
    expect(t).toMatch(/^Free trial: the business has one \(a fact, not an offer\)\.$/m);
    expect(t).toMatch(/Content mix: none set \(vary these pillars, written like this: Feature spotlight, How-to, Behind the scenes, Customer story, Product update, Tips, Comparison\)/);
    const titles = r.value.map((x) => x.title);
    expect(titles).toEqual(expect.arrayContaining(["The whole week on one board", "How to plan a week in ten minutes", "One habit that saves your Monday", "How we choose what to build next", "Scattered notes or one shared plan"]));
    expect(titles).not.toContain("Back in stock this week");
    expect(r.value.every((x) => !shopWordIn(`${x.title} ${x.plan!.why}`))).toBe(true);
    expect(r.value.find((x) => x.title.startsWith("How to plan"))!).toMatchObject({ pillar: "How-to", productId: "p-cal", plan: { why: expect.stringMatching(/helps people start/) } });
    expect(new Set(r.value.map((x) => x.pillar))).toEqual(new Set(["Feature spotlight", "How-to", "Tips", "Behind the scenes", "Comparison"]));
  });

  it("a topic about its own free trial is fine; one it doesn't have, a trial's length nobody gave and a discount are not", () => {
    const slot = (day: string, topic: string) => ({ day, platforms: [], pillar: "Feature spotlight", format: "image", topic, product: "P1", why: "Shows what people get.", basis: [] });
    const topics = (software: StrategyFacts["software"]) => toWeekPlan({ slots: [slot("D1", "What you can do in your free trial"), slot("D2", "Your 60-day free trial"), slot("D3", "30% off the Team plan")] }, { ...WEEK, software }).map((x) => x.title);
    expect(topics(FACTS)).toEqual(["What you can do in your free trial"]);
    expect(topics({ ...FACTS, trial: false })).toEqual([]);
  });

  it("a campaign: the steps have the software titles, the brief says what the type is for, and a shop's title is refused", async () => {
    const input = { type: "New feature" as const, name: "Shared calendar launch", start: "2026-12-18", end: "2026-12-23", products: [{ id: "p-cal", name: "Shared calendar" }], today: "2026-12-16", businessType: "software" };
    const slots = proposeSequence(input);
    expect(slots.length).toBeGreaterThan(2);
    const facts: CampaignFacts = { ...STRATEGY, campaign: { id: null, name: input.name, type: input.type, goal: "Get more sign-ups", start: input.start, end: input.end, platforms: ["facebook"], offer: null, giveaway: null, notes: "" }, slots };
    const llm = fake();
    const r = await planCampaignAi({ provider: llm, meter }, ref, facts, "BRAIN");
    expect(llm.calls[0].req.promptVersion).toBe("strategy-3");
    expect(textOf(llm.calls[0].req)).toMatch(/A new feature: say what it does, whom it helps and how to start with it\./);
    const text = r.value.map((p) => p.title).join(" | ");
    expect(shopWordIn(text), text).toBeNull();
    expect(text).not.toMatch(/delivery/i);
  });

  it("the setup's first week reads the draft's plans: the trial of a plan's link, the software pillars", () => {
    const d: FirstWeekInput = {
      name: "Plainboard", category: "software", about: "Planning app for small teams.", audience: "Owners of small businesses", city: "Austin",
      region: { market: "global", country: "United States", timezone: "America/Chicago", currency: "USD", locale: "en-US", timeFormat: "12-hour", weekStart: "sunday" } as FirstWeekInput["region"],
      captionLanguages: ["en"], tone: "friendly", platforms: ["facebook"], nowWall: "2026-12-16T09:00",
      products: [{ key: "s1", name: "Starter plan", category: "Plans", tags: [], description: "For one person.", colorName: "", price: 12, billingPeriod: "month", linkKind: "trial" }],
    };
    const { facts, brain } = firstWeekFacts(d);
    expect(facts).toMatchObject({ businessType: "software", software: { trial: true } });
    expect(brain).toMatch(/price \$12 per month; its link opens a free trial/);
    // a shop's first week has none of it
    expect(firstWeekFacts({ ...d, category: "fashion" }).facts.software ?? null).toBeNull();
  });
});

const RESEARCH: ResearchFacts = {
  today: "2026-12-14", country: "United States", countryCode: "US", timezone: "America/Chicago", uiLanguage: "en", language: "en",
  business: "Planning app for small teams. Based in Austin.", insights: [], holidays: [], products: ["Team plan", "Shared calendar"], campaigns: [], offer: null, lastMix: [],
  seasons: "north", season: "winter", farHolidays: [], businessType: "software", software: FACTS, audience: "Owners of small businesses",
};

describe("the research (research-7, the same agent)", () => {
  it("searches for the audience's problems, the field's news and similar tools' features, never a season's trends", async () => {
    const search = new FakeSearch();
    const llm = fake();
    const r = await runResearch({ provider: llm, meter, search, researchMaxSearches: 3, checkPage: search.readPage }, ref, RESEARCH, "BRAIN");
    const { brief } = search.calls[0];
    expect(brief).toMatch(/makes software/);
    expect(brief).toMatch(/Its customers: Owners of small businesses\./);
    expect(brief).toMatch(/problems and questions these customers have.*news and changes in this field.*features similar tools have announced/);
    expect(brief).not.toMatch(/season|local businesses/);
    const { req } = llm.calls[0];
    expect(req.promptVersion).toBe("research-7");
    expect(textOf(req)).toMatch(/^Plans and features that can be promoted: Team plan; Shared calendar$/m);
    expect(textOf(req)).toMatch(/^Free trial: the business has one\.$/m);
    // the shop's idea ("Free delivery this week") is left out, and the mix has this kind's pillars
    expect(r.draft.top.ideas).toEqual(["How to plan a week in ten minutes", "The old way or one shared plan"]);
    expect(r.draft.mix.map((m) => m.pillar)).toEqual(["Feature spotlight", "How-to", "Tips"]);
    expect(r.draft.mix.reduce((n, m) => n + m.percent, 0)).toBe(100);
    // a shop's brief is the one it was
    expect(searchBrief({ business: "x", country: "US", products: [], holidays: [], today: "2026-12-14", season: "winter" })).toMatch(/it is winter there/);
  });

  it("without an idea left, code's own ideas are about the plans; with platform signals it is research-8", async () => {
    const a = fakeResearchAnswer({ task: "research.run", model: "writer", system: "", input: [{ text: researchInput({ ...RESEARCH, software: undefined, insights: [], holidays: [], sources: [] } as never) }], schema: ResearchAnswerSchema, maxOutputTokens: 1 });
    const d = toDraft({ ...a, top: { ...a.top, ideas: ["Free shipping weekend", "New arrivals"], title: "Flash sale: free shipping this weekend", evidence: [] }, findings: [] }, { results: [], insights: [], holidays: [], f: RESEARCH });
    expect(d.top.title).toBe("Show what your software does this week.");
    expect(d.top.ideas.every((i) => /^How (Team plan|Shared calendar) works$/.test(i))).toBe(true);
    expect(d.top.ideas.length).toBeGreaterThan(0);
    expect(researchSystem(true, true)).toMatch(/Platform signals \(P1…\)/);
  });
});

describe("the trend check, comments and screenshots", () => {
  it("trend-check-2 knows the plans and the trial", async () => {
    const llm = fake();
    const facts: TrendCheckFacts = {
      uiLanguage: "en", today: "2026-12-16", business: "Planning app for small teams.", products: [{ id: "p-team", name: "Team plan" }], offer: null, planned: [], name: (p) => p, fmtDate: (d) => d, software: FACTS,
      candidates: [{ key: "k", title: "Short videos lead", platform: "instagram", format: "reel", posts: 9, leadCount: 7, share: 0.8, pages: ["#planning"], readAt: "2026-12-15T10:00:00Z", support: { own: null, web: null, pages: 0 }, hooks: [], sounds: [], strength: 1, weak: false } as unknown as TrendCheckFacts["candidates"][number]],
    };
    const r = await trendCheckAi({ provider: llm, meter }, ref, facts, "BRAIN");
    expect(llm.calls[0].req.promptVersion).toBe("trend-check-2");
    expect(textOf(llm.calls[0].req)).toMatch(/^Plans and features:$/m);
    expect(r.idea).toMatchObject({ title: "How to get started with Team plan", productId: "p-team" });
  });

  it("comment-reply-2 gives the price with its period and says whether there is a trial", async () => {
    const llm = fake();
    const input = { languages: [{ code: "en", name: "English" }], main: "en", post: "Feature spotlight on a page", product: { name: "Team plan", price: "$39 per month", description: "For up to ten people." }, offer: null, author: "Mia", kind: "question", software: { trial: true } };
    const r = await commentReplyAi({ provider: llm, meter }, ref, input, "How much is it?", "BRAIN");
    expect(llm.calls[0].req.promptVersion).toBe("comment-reply-2");
    expect(textOf(llm.calls[0].req)).toMatch(/^The plan or feature in the post: Team plan, price \$39 per month\. For up to ten people\.$/m);
    expect(textOf(llm.calls[0].req)).toMatch(/^Free trial: the business has one/m);
    expect(r.answer).toMatchObject({ verdict: "reply", reply: "Hi Mia! The Team plan is $39 per month." });
    const shop = fake();
    await commentReplyAi({ provider: shop, meter }, ref, { ...input, software: undefined }, "How much is it?", "BRAIN");
    expect(shop.calls[0].req.promptVersion).toBe("comment-reply-1");
  });

  it("photo-2 reads a screenshot: a name and what it does; never a price, an address, a colour or a material", async () => {
    const llm = fake();
    const r = await readProductPhoto({ provider: llm, meter }, ref, { images: [{ mime: "image/png", data: Buffer.from("a screen") }], language: "en", categories: ["Plans"], software: true });
    expect(llm.calls[0].req.promptVersion).toBe("photo-2");
    expect(r.suggestion).toMatchObject({ shape: "app", colorName: "", material: null, isProduct: true });
    expect(r.suggestion.name).toBeTruthy();
    const s = toScreenSuggestion({ isScreen: true, name: "Week planner", category: "Feature", description: "Plan the week at www.plainboard.example from $9 a month. Ask mia@plainboard.example.", tags: ["planning", "$9"], unsure: false });
    expect(`${s.description} ${s.tags.join(" ")}`).not.toMatch(/\$|www|@/);
    expect(toScreenSuggestion({ isScreen: false, name: "", category: "", description: "", tags: [], unsure: false })).toMatchObject({ isProduct: false, unsure: true });
  });
});
