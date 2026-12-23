/* Agent tests on recorded answers (specs/ai/testing.md §2): the photo agent replays a stored answer for a fixed photo
   and code cleans it (no price, at most 6 lowercase tags, material as a guess). A prompt change without a new
   recording fails here instead of replaying a stale answer. */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { registry } from "@contentbee/shared/platforms/registry";
import { readProductPhoto } from "../agents/brain";
import { editCaption, writeCaptions } from "../agents/text";
import { CHAT_CASES, CHAT_FACTS, RESEARCH_BRAIN, RESEARCH_FACTS, STRATEGY_CAMPAIGN, STRATEGY_WEEK, TEXT_POST_SOURCE } from "./text-fixtures";
import { textPostFits } from "@contentbee/shared/rules/own-photo";
import { chatTurn } from "../agents/chat";
import { planCampaignAi, planWeekAi } from "../agents/strategy";
import { offSeason } from "@contentbee/shared/rules/research";
import { stepFitsDate } from "@contentbee/shared/rules/strategy";
import { BRAIN, LAST_FACTS, LAST_TARGETS, POST_FACTS, REVIEW_NOW, REVIEW_TARGETS, SCARF_AUDIENCE, SCARF_FACTS, SCARF_TARGETS, THANKS_FACTS, THANKS_WRITTEN } from "./text-fixtures";
import { codeItems, reviewTexts } from "../agents/reviewer";
import { reviewOptions } from "../post-text";
import type { Meter } from "../meter";
import { loadRecordings, MissingRecordingError, RecordedLlm } from "../providers/recorded";
import { runResearch } from "../agents/research";
import { RecordedSearch, recordedPages } from "../search";
import { ideaTitleCheck, isGiveawayText, isOfferText, otherFormatIn } from "@contentbee/shared/rules/facts";

const DIR = fileURLToPath(new URL("../../test/recordings", import.meta.url));
const meter = { reserve: async () => "r1", record: async () => {}, release: async () => {} } as unknown as Meter;
const img = { mime: "image/png" as const, data: Buffer.from("recorded-sample-photo-1") };

describe("photo agent on a recorded answer", () => {
  const provider = new RecordedLlm(loadRecordings(DIR));
  it("replays and cleans the answer", async () => {
    const r = await readProductPhoto({ provider, meter }, { workspaceId: "w", memberId: null }, { images: [img], language: "en", categories: ["Dress", "Top"] });
    expect(r.suggestion).toMatchObject({ name: "Floral Wrap Dress", category: "Dress", shape: "dress", colorHex: "#C94F7C", material: "Possibly viscose", isProduct: true });
    expect(r.suggestion.description).not.toMatch(/\$|49/);
    expect(r.suggestion.tags).toEqual(["floral", "wrap dress", "summer", "dress", "midi", "pink"]);
  });
  it("another photo or prompt has no recording", async () => {
    await expect(readProductPhoto({ provider, meter }, { workspaceId: "w", memberId: null }, { images: [{ ...img, data: Buffer.from("other") }], language: "en", categories: ["Dress", "Top"] })).rejects.toBeInstanceOf(MissingRecordingError);
  });
});

/* A2: the text agent replays a real answer recorded with `AI_RECORD=1` from the @live suite (claude-haiku-5-5,
   2026-12-16; caption-5 / rewrite-3 re-recorded (rewrite-4: 2026-12-24, I1 fix round 1) with A4's regional variants, dates and reasons; caption-7 and the translation
   after it re-recorded in A9), for the same post
   facts and brain block. */
describe("text agent on recorded answers", () => {
  const provider = new RecordedLlm(loadRecordings(DIR));
  const ref = { workspaceId: "w", memberId: null };
  it("captions for two platforms in English and Bangla pass the code checks, prices only from the product", async () => {
    const r = await writeCaptions({ provider, meter }, ref, POST_FACTS, BRAIN);
    for (const id of POST_FACTS.platforms) {
      for (const lang of POST_FACTS.languages) {
        const set = r.versions[id]!.captions[lang];
        expect(set.options).toHaveLength(3);
        for (const o of set.options) {
          expect(o.text).not.toMatch(/[%٪]/);
          for (const x of o.text.matchAll(/\$\s?(\d+(?:\.\d+)?)/g)) expect(Number(x[1])).toBe(54);
        }
      }
      expect(r.versions[id]!.captions.bn.options[0].text).toMatch(/\p{Script=Bengali}/u);
      expect(r.versions[id]!.hashtags[0]).toBe("#FashionStore");
      // caption-4/5: the angle ("Weekend offer") shapes them, no shop claims without one in the brain, reasons in the interface language.
      expect(r.versions[id]!.captions.en.options.some((o) => /weekend/i.test(o.text))).toBe(true);
      for (const o of r.versions[id]!.captions.en.options) expect(o.text).not.toMatch(/in[- ]store|visit (us|our)|try (it|them|one) on|pick (it|them) up/i);
      for (const o of r.versions[id]!.captions.bn.options) expect(o.reason).toMatch(/^\p{Script=Latin}/u);
    }
  });
  it("the translation into Bangla", async () => {
    const r = await writeCaptions({ provider, meter }, ref, POST_FACTS, BRAIN);
    const en = r.versions.facebook!.captions.en;
    const t = await editCaption({ provider, meter }, ref, { kind: "translate", text: "", source: en.options[en.best].text, lang: "bn", max: registry.manifest("instagram").text.maxCaption, facts: POST_FACTS }, BRAIN);
    expect(t.text).toMatch(/\p{Script=Bengali}/u);
  });
  // (I1 fix round 1, rewrite-4, claude-haiku-5-5, 2026-12-24; the translation above re-recorded with it) a text post
  // reads as if it was always one: nothing pointing at a picture, never a word about photos or their absence
  it("re-makes a photo post's caption for a text post without mentioning pictures", async () => {
    const r = await editCaption({ provider, meter }, ref, { kind: "text_post", text: TEXT_POST_SOURCE, lang: "en", max: registry.manifest("facebook").text.maxCaption, facts: POST_FACTS }, BRAIN);
    expect(r.text).not.toMatch(/swipe|photo|picture|image|\bpic/i);
    expect(textPostFits(TEXT_POST_SOURCE, r.text)).toBe(true);
    expect(r.text).toContain("$54");
    expect(r.text).toContain("Shop now");
  });
});

/* A3: the reviewer replays real answers recorded with `AI_RECORD=1` from the @live suite (claude-haiku-5-5, review-2,
   2026-12-16, re-recorded after the A3 browser-test fixes). Code decides on them like in production. */
describe("AI reviewer on recorded answers", () => {
  const provider = new RecordedLlm(loadRecordings(DIR));
  const ref = { workspaceId: "w", memberId: null };
  it("the sample: the clean caption passes; customers' photos and 'out in the world' are unbacked claims; Bangla in English fails", async () => {
    const r = await reviewTexts({ provider, meter }, ref, POST_FACTS, REVIEW_TARGETS, BRAIN);
    const kind = (key: string, k: string) => r.items.get(key)!.find((i) => i.kind === k)!;
    expect(r.items.get("clean")!.some((i) => i.status === "fail")).toBe(false);
    expect(kind("photos", "claims")).toMatchObject({ status: "fail", note: expect.stringContaining("seeing your photos") });
    expect(kind("world", "claims")).toMatchObject({ status: "fail", note: expect.stringContaining("out in the world") });
    expect(kind("wrongLang", "language").status).toBe("fail");
  });
  // review-2 (2026-12-16): "every message means a lot" is an ordinary warm phrase, not a claim; the option that only
  // sells is off the angle, so code picks the thank-you option and it passes.
  it("a thank-you post: the option that only sells is off the angle; code picks the thank-you option and it passes", async () => {
    const r = await reviewOptions({ provider, meter }, ref, THANKS_FACTS, THANKS_WRITTEN, { brain: BRAIN, recent: [] }, { now: REVIEW_NOW, tries: 1 });
    expect(r.versions.facebook!.captions.en.best).toBe(1);
    expect(r.review).toMatchObject({ by: "ai", needsPerson: false });
  });
  // A3 fix (browser test 2026-12-16): recorded with review-2.
  it("generic words in English and Spanish and a comment invitation pass; copying the audience fails (with code's check)", async () => {
    const r = await reviewTexts({ provider, meter }, ref, SCARF_FACTS, SCARF_TARGETS, BRAIN);
    const claims = (key: string) => r.items.get(key)!.find((i) => i.kind === "claims")!.status;
    expect(claims("soft")).toBe("pass");
    expect(claims("suaves")).toBe("pass");
    // The model doubted the Spanish caption's language; the registry's common words settle it (code decides).
    expect(r.items.get("suaves")!.find((i) => i.kind === "language")!.status).toBe("pass");
    expect(claims("comments")).toBe("pass");
    // The model may or may not flag it; code's check always does (the gate adds code's items to the model's).
    const audienceTarget = SCARF_TARGETS.find((t) => t.key === "audience")!;
    expect(codeItems(audienceTarget, [], SCARF_AUDIENCE).find((i) => i.kind === "claims")?.status).toBe("fail");
  });
  it("a last-chance post: the caption without urgency is off the angle, the urgent one fits", async () => {
    const r = await reviewTexts({ provider, meter }, ref, LAST_FACTS, LAST_TARGETS, BRAIN);
    expect(r.items.get("flat")!.find((i) => i.kind === "angle")!.status).toBe("fail");
    expect(r.items.get("urgent")!.find((i) => i.kind === "angle")!.status).toBe("pass");
  });
});

/* A4: the research agent replays one real run recorded with `AI_RECORD=1` from the @live suite (claude-haiku-5-5 with
   Claude's web search, 3 searches, 2026-12-16; re-recorded with `research-3` after the A5 browser test, and the analysis with `research-4` in A9 over the same
   saved searches and pages): the saved
   search results and the saved analysis, for the same facts. */
describe("research agent on a recorded run", () => {
  const provider = new RecordedLlm(loadRecordings(DIR));
  const search = new RecordedSearch(fileURLToPath(new URL("../../test/search/research-search-sample.json", import.meta.url)));
  // (A4 fix) The live pages our reader opened in that run, replayed.
  const checkPage = recordedPages(fileURLToPath(new URL("../../test/search/research-pages-sample.json", import.meta.url)));
  it("code decides: labels from evidence it can read back, sources among the results, no ISO dates, no offer ideas", async () => {
    const r = await runResearch({ provider, meter, search, researchMaxSearches: 3, checkPage }, { workspaceId: "w", memberId: null }, RESEARCH_FACTS, RESEARCH_BRAIN);
    const d = r.draft;
    expect(r.searches).toBe(3);
    expect(d.findings.length).toBeGreaterThanOrEqual(4);
    const urls = new Set(d.sources.map((s) => s.url));
    for (const f of d.findings) {
      for (const s of f.sources ?? []) if (s.kind === "web") expect(urls.has(s.url)).toBe(true);
      if (!f.sources?.length) expect(f.label).toBe("ai");
      expect(f.title).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
    // The holidays come from the market's calendar (VERIFIED); the business's own verified result too.
    // (A9 re-record with research-4: the model also filed a web styling tip under Seasonal; code labelled it from its web
    // source, so the rule is about calendar sources, not the topic name)
    expect(d.findings.filter((f) => f.sources?.length && f.sources.every((s) => s.kind === "calendar")).every((f) => f.label === "verified")).toBe(true);
    expect(d.findings.some((f) => f.topic === "Seasonal" && f.label === "verified")).toBe(true);
    // (A9 follow-up 2) every idea is a post idea: no time, no call to action
    for (const i of d.top.ideas) expect(ideaTitleCheck(i).problem).toBeNull();
    // (A4 fix) VERIFIED from the web only with the quote found on the live page; anything else at most ESTIMATED.
    for (const f of d.findings) {
      const web = (f.sources ?? []).filter((s) => s.kind === "web");
      if (f.label === "verified" && web.length && f.sources!.every((s) => s.kind === "web")) expect(web.some((s) => s.check === "found" && s.quote)).toBe(true);
      if (web.length && web.every((s) => s.check !== "found") && f.sources!.every((s) => s.kind === "web")) expect(f.label).not.toBe("verified");
      // Nothing out of season for a northern December.
      expect(`${f.title} ${f.detail}`).not.toMatch(/\bsummer\b/i);
    }
    expect(r.pagesChecked).toBeLessThanOrEqual(5);
    // A web finding has a source code read back, so it is never a bare AI suggestion.
    expect(d.findings.filter((f) => f.sources?.some((s) => s.kind === "web")).every((f) => f.label !== "ai")).toBe(true);
    for (const i of d.top.ideas) expect(isGiveawayText(i) || isOfferText(i)).toBe(false);
    expect(d.mix.reduce((n, m) => n + m.percent, 0)).toBe(100);
  });
});

/* A5: re-recorded with `strategy-2` and the starting-guess times after the A5 browser test (2026-12-16). */
describe("strategy agent on recorded answers (A5, claude-haiku-5-5)", () => {
  const provider = new RecordedLlm(loadRecordings(DIR));
  const ref = { workspaceId: "w", memberId: null };

  it("a week: code keeps days with room, ≤ 2 a day, products by id, no offer, nothing off-season, a why on every post", async () => {
    const r = await planWeekAi({ provider, meter }, ref, STRATEGY_WEEK, RESEARCH_BRAIN);
    expect(r.value.length).toBeGreaterThan(2);
    const perDay = new Map<string, number>();
    for (const x of r.value) {
      perDay.set(x.at.slice(0, 10), (perDay.get(x.at.slice(0, 10)) ?? 0) + 1);
      expect(x.plan).toMatchObject({ by: "ai" });
      expect(isOfferText(x.title) || isGiveawayText(x.title)).toBe(false);
      expect(offSeason(x.title, STRATEGY_WEEK.today, "north")).toBeNull();
      if (x.productId) expect(STRATEGY_WEEK.products.map((p) => p.id)).toContain(x.productId);
      // Figures in a reason come from the evidence it cites (40% and 2× are in the inputs).
      for (const n of x.plan!.why.match(/\d+/g) ?? []) expect(["40", "30", "2", "12"]).toContain(n);
    }
    // The model's own reasons survive code's check (the mix's shares are the business's own data).
    expect(r.value.filter((x) => !x.plan!.why.startsWith("Keeps your weekly mix going")).length).toBeGreaterThanOrEqual(4);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(2);
    // (A5 re-test) Spread over the week; registry pillar names; reasons fit the format and say nothing about devices.
    expect(perDay.size).toBeGreaterThanOrEqual(Math.min(r.value.length, STRATEGY_WEEK.days.length));
    for (const x of r.value) {
      expect(x.pillar?.charAt(0)).toBe(x.pillar?.charAt(0).toUpperCase());
      expect(otherFormatIn(x.plan!.why, x.format)).toBeNull();
      expect(x.plan!.why).not.toMatch(/\b(phone|phones|mobile)\b/i);
      // No own data yet: the starting-guess time, said in the reason.
      expect(x.plan!.why).toMatch(/we'll learn yours/);
    }
  });

  it("a campaign: steps and dates kept, the owner's '25% off?' note is not an offer", async () => {
    const r = await planCampaignAi({ provider, meter }, ref, STRATEGY_CAMPAIGN, RESEARCH_BRAIN);
    expect(r.value).toHaveLength(STRATEGY_CAMPAIGN.slots.length);
    r.value.forEach((x, i) => {
      expect(x.date).toBe(STRATEGY_CAMPAIGN.slots[i].date);
      expect(stepFitsDate(x.step, x.date, "2026-12-18", "2026-12-23")).toBe(true);
      expect(`${x.title} ${x.why}`).not.toMatch(/25\s?%/);
    });
  });
});


/* A6: the chat agent replays real answers recorded with `AI_RECORD=1` from the @live suite (claude-haiku-5-5,
   2026-12-16, `chat-3`) for the same facts and messages; code's decisions on them are checked like the live run. */
describe("chat agent on recorded answers", () => {
  const provider = new RecordedLlm(loadRecordings(DIR));
  const ref = { workspaceId: "w", memberId: null };
  for (const c of CHAT_CASES) {
    it(c.name, async () => {
      const r = await chatTurn({ provider, meter }, ref, { ...CHAT_FACTS, ...c.facts }, "<business_brain>Business: Juniper & Co, a small clothing shop.</business_brain>");
      c.expect(r.decision);
    });
  }
  it("another message has no recording", async () => {
    await expect(chatTurn({ provider, meter }, ref, { ...CHAT_FACTS, message: "something never recorded" }, "<b/>")).rejects.toBeInstanceOf(MissingRecordingError);
  });
});
