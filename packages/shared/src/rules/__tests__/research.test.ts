/* A4: honest research labels set by code (labelFor), and the code-made simple version. */
import { describe, expect, it } from "vitest";
import { basisFor, cleanIdeas, confidenceFor, labelFor, normalizeMix, normalizeUrl, numbersIn, quoteFound, researchWeek, sourceLine, sourcesFor, standInResearch, type EvidenceContext } from "../research";

const ctx: EvidenceContext = {
  insights: [
    { id: "i-verified", label: "verified", title: "Reels get 2× the reach of your other posts" },
    { id: "i-estimated", label: "estimated", title: "Posts at 20:00 beat posts at 09:00" },
    { id: "i-undone", label: "verified", title: "Undone insight", undone: true },
  ],
  results: [
    { url: "https://www.example.com/trends/linen?utm_source=x", title: "Linen is back", date: "December 10, 2026", text: "Searches for linen shirts rose 40% in November, the report says. Cotton stays the top fabric." },
    { url: "https://shop.example.org/", title: "A competitor", date: null, text: "New arrivals every week" },
  ],
  holidays: [{ id: "h-mothers", name: "Mother's Day", date: "2027-05-09" }],
  // (A4 fix) The live page code opened itself (the search's copy alone never verifies).
  pages: [{ url: "https://example.com/trends/linen", text: "Linen is back. Searches for linen shirts rose 40% in November, the report says. Cotton stays the top fabric.", published: "2026-12-09" }],
};

describe("labelFor: code sets the label from the evidence", () => {
  it("no evidence is an AI suggestion", () => {
    expect(labelFor([], ctx)).toBe("ai");
  });
  it("own analytics keep B10's label (verified only with 5+ posts a side); an undone or unknown insight is no evidence", () => {
    expect(labelFor([{ kind: "own", insightId: "i-verified" }], ctx)).toBe("verified");
    expect(labelFor([{ kind: "own", insightId: "i-estimated" }], ctx)).toBe("estimated");
    expect(labelFor([{ kind: "own", insightId: "i-undone" }], ctx)).toBe("ai");
    expect(labelFor([{ kind: "own", insightId: "made-up" }], ctx)).toBe("ai");
  });
  it("a holiday of the market pack's calendar is verified; an invented one is not", () => {
    expect(labelFor([{ kind: "calendar", holidayId: "h-mothers" }], ctx)).toBe("verified");
    expect(labelFor([{ kind: "calendar", holidayId: "h-invented" }], ctx)).toBe("ai");
  });
  it("a web quote found in the result with the claim's number is verified (URL compared without scheme, www, tracking or slash)", () => {
    expect(labelFor([{ kind: "web", url: "http://example.com/trends/linen/", quote: "Searches for linen shirts rose 40% in November" }], ctx, { claim: "Linen shirt searches rose 40%" })).toBe("verified");
  });
  it("(A5 fix) a quote that isn't in the page is an AI suggestion; one that lacks the claim's number is only estimated", () => {
    expect(labelFor([{ kind: "web", url: "https://example.com/trends/linen", quote: "Searches for linen rose 90%" }], ctx, { claim: "Linen searches rose 90%" })).toBe("ai");
    expect(labelFor([{ kind: "web", url: "https://example.com/trends/linen", quote: "Cotton stays the top fabric" }], ctx, { claim: "Cotton is 3× more popular" })).toBe("estimated");
  });
  it("a URL that was never in the results is no evidence (an invented source)", () => {
    expect(labelFor([{ kind: "web", url: "https://invented.example/x", quote: "Searches for linen shirts rose 40%" }], ctx)).toBe("ai");
  });
  it("a competitor's public page is estimated at best", () => {
    expect(labelFor([{ kind: "competitor", url: "https://shop.example.org", posts: 6 }], ctx)).toBe("estimated");
    expect(labelFor([{ kind: "competitor", url: "https://not-in-results.example" }], ctx)).toBe("ai");
  });
  it("the model may propose a label: code may lower it, never raise it", () => {
    const strong = [{ kind: "calendar" as const, holidayId: "h-mothers" }];
    expect(labelFor(strong, ctx, { proposed: "estimated" })).toBe("estimated");
    expect(labelFor(strong, ctx, { proposed: "ai" })).toBe("ai");
    expect(labelFor([], ctx, { proposed: "verified" })).toBe("ai");
    expect(labelFor([{ kind: "competitor", url: "https://shop.example.org" }], ctx, { proposed: "verified" })).toBe("estimated");
  });
  it("several pieces of evidence: the best one counts", () => {
    expect(labelFor([{ kind: "own", insightId: "i-estimated" }, { kind: "calendar", holidayId: "h-mothers" }], ctx)).toBe("verified");
  });
});

describe("quotes, numbers and sources", () => {
  it("quote matching ignores case, spaces and curly quotes; '…' parts are checked one by one; tiny parts don't count", () => {
    expect(quoteFound("searches  for LINEN shirts", ctx.results[0].text)).toBe(true);
    expect(quoteFound("Searches for linen shirts … Cotton stays the top", ctx.results[0].text)).toBe(true);
    expect(quoteFound("Searches for linen shirts … Wool wins", ctx.results[0].text)).toBe(false);
    expect(quoteFound("rose", ctx.results[0].text)).toBe(false);
  });
  it("numbers of any script are read as ASCII", () => {
    expect(numbersIn("up 2.6× to 1,200 searches")).toEqual(["2.6", "1200"]);
    expect(numbersIn("৪০%")).toEqual(["40"]);
  });
  it("normalizeUrl", () => {
    expect(normalizeUrl("https://WWW.Example.com/a/?utm_medium=x#top")).toBe("example.com/a");
  });
  it("sources show only what code could read back, with URL, date and the quote it found", () => {
    const s = sourcesFor(
      [
        { kind: "web", url: "https://example.com/trends/linen", quote: "Searches for linen shirts rose 40% in November" },
        { kind: "web", url: "https://invented.example", quote: "x" },
        { kind: "own", insightId: "i-verified" },
      ],
      ctx,
    );
    expect(s).toEqual([
      { kind: "web", title: "Linen is back", url: ctx.results[0].url, date: "2026-12-09", quote: "Searches for linen shirts rose 40% in November", check: "found" },
      { kind: "own", title: "Your results: Reels get 2× the reach of your other posts" },
    ]);
    expect(sourceLine(s, "verified")).toBe("Linen is back · example.com · 2026-12-09 (+1 more)");
    expect(sourceLine([], "ai")).toBe("AI suggestion");
  });
  it("basis and confidence", () => {
    expect(basisFor([{ kind: "competitor", url: "https://shop.example.org", posts: 6 }], ctx, "estimated")).toBe("Based on 6 public posts on 1 page.");
    expect(basisFor([], ctx, "ai")).toMatch(/not a measured fact/);
    expect(confidenceFor("verified")).toBe("High");
    expect(confidenceFor("ai")).toBe("Try it");
  });
});

describe("report helpers", () => {
  it("the content mix adds up to 100 with whole numbers", () => {
    const m = normalizeMix([{ pillar: "Product", percent: 1 }, { pillar: "Tips", percent: 1 }, { pillar: "Brand", percent: 1 }, { pillar: "", percent: 5 }, { pillar: "Zero", percent: 0 }]);
    expect(m.reduce((n, x) => n + x.percent, 0)).toBe(100);
    expect(m.map((x) => x.pillar)).toEqual(["Product", "Tips", "Brand"]);
  });
  it("ideas never propose an offer or a giveaway nobody set, nor repeat", () => {
    expect(cleanIdeas(["Gift guide carousel", "20% off weekend", "Giveaway: win a scarf", "gift guide carousel", "Styling reel."])).toEqual(["Gift guide carousel", "Styling reel"]);
  });
  it("ISO week numbers", () => {
    expect(researchWeek("2026-04-06")).toBe(15);
    expect(researchWeek("2027-01-01")).toBe(53);
    expect(researchWeek("2026-12-16")).toBe(51);
  });
});

describe("the simple version (stand-in)", () => {
  const base = { country: "United States", today: "2026-12-16", fmtDate: (d: string) => d, products: ["Linen Shirt"] };
  it("holidays are verified from the calendar, own insights keep their labels, product ideas are AI suggestions; no competitors", () => {
    const r = standInResearch({ ...base, holidays: [{ id: "h1", name: "New Year's Day", date: "2027-01-01", idea: "New-year outfit ideas" }], insights: [{ id: "i1", label: "estimated", title: "Reels do well", evidence: "4 reels" }] });
    expect(r.top).toMatchObject({ label: "verified", title: expect.stringContaining("New Year's Day") });
    expect(r.top.ideas[0]).toBe("New-year outfit ideas");
    expect(r.findings.map((f) => [f.topic, f.label])).toEqual([["Seasonal", "verified"], ["Audience", "estimated"], ["Trends", "ai"]]);
    expect(r.findings[0].sources?.[0]).toMatchObject({ kind: "calendar", date: "2027-01-01" });
    expect(r.competitors).toEqual([]);
    expect(r.mix.reduce((n, x) => n + x.percent, 0)).toBe(100);
    expect(r.week).toBe(51);
  });
  it("with nothing to stand on, the top idea is an AI suggestion", () => {
    const r = standInResearch({ ...base, holidays: [], insights: [], products: [] });
    expect(r.top.label).toBe("ai");
    expect(r.findings).toEqual([]);
  });
});

describe("A4: offer rule on findings, registry variants, caption dates, code-made reasons", () => {
  it("a finding's figure is a statistic, not an offer; its offer and giveaway words still need one set", async () => {
    const { findingOfferProblem } = await import("../research");
    expect(findingOfferProblem("Searches for linen rose 40% in four weeks")).toBeNull();
    expect(findingOfferProblem("Run a 20% off sale this weekend")).not.toBeNull();
    expect(findingOfferProblem("Host a giveaway for your followers")).not.toBeNull();
    expect(findingOfferProblem("Run a 20% off sale this weekend", "Winter sale: 20% off")).toBeNull();
  });

  it("the regional variant comes from the registry and the region's country, with a default for every other country", async () => {
    const { languages } = await import("../../markets/languages");
    expect(languages.variantFor("es", "US")).toMatch(/Latin American Spanish.*never "vosotros\/vosotras"/);
    expect(languages.variantFor("es", "es")).toMatch(/Spain/);
    expect(languages.variantFor("es", undefined)).toMatch(/Latin American/);
    expect(languages.variantFor("pt", "PT")).toMatch(/European Portuguese/);
    expect(languages.variantFor("pt", "BR")).toBe("Brazilian Portuguese");
    expect(languages.variantFor("en", "GB")).toMatch(/British/);
    expect(languages.variantFor("bn", "BD")).toBeNull();
  });

  it("a caption date is written for the language and region through Intl, never as an ISO date", async () => {
    const { formatCaptionDate } = await import("../format");
    expect(formatCaptionDate("2026-12-20", "en", "US")).toBe("December 20");
    expect(formatCaptionDate("2026-12-20", "en", "GB")).toBe("20 December");
    expect(formatCaptionDate("2026-12-20", "es", "US")).toBe("20 de diciembre");
    expect(formatCaptionDate("2026-12-20", "de")).toBe("20. Dezember");
    expect(formatCaptionDate("not a date", "en")).toBe("not a date");
  });

  it("an option without a usable reason gets a short code-made one (never none)", async () => {
    const { optionReason } = await import("../captions");
    expect(optionReason({ text: "¿Lista para el invierno? Nuevo abrigo." }, 1, 0)).toMatch(/question/);
    expect(optionReason({ text: "New coat in. Shop now." }, 0, 0)).toMatch(/The AI's pick/);
    expect(optionReason({ text: "New coat in. Shop now." }, 0, 1)).toMatch(/Leads with the product/);
    expect(optionReason({ text: "Warm and light." }, 2, 0).length).toBeGreaterThan(10);
  });
});
