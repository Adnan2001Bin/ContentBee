/* A4 browser-test fixes: honest research labels. A web finding is VERIFIED only when code found the quote on the LIVE
   page it opened itself, the claim's figure is in the quote, and the figure is first-hand. The audit's cases, then
   relevance (season, far-away holidays), offers in ideas, the campaign status from its dates, the Why? wording and the
   Run again toast. */
import { describe, expect, it } from "vitest";
import {
  basisFor, campaignOffer, campaignStatusOn, cleanIdeas, creditedTo, farHoliday, howSure, labelFor, liveCampaigns, namesPublisher, offerIdeaFits, offSeason,
  rejectedOf, researchRunToast, seasonOn, sourcesFor, UNCONFIRMED_BASIS, webCheck, type EvidenceContext, type PageCheck,
} from "../research";
import { markets } from "../../markets/registry";

/** One web result + its live page (or none: the page wasn't opened; null text: it couldn't be). */
function web(url: string, searchText: string, page?: string | null, published: string | null = null): EvidenceContext {
  const pages: PageCheck[] = page === undefined ? [] : [{ url, text: page, published }];
  return { insights: [], holidays: [], results: [{ url, title: "A page", date: null, text: searchText }], pages };
}
const label = (ctx: EvidenceContext, quote: string, claim: string, attributedTo?: string) =>
  labelFor([{ kind: "web", url: ctx.results[0].url, quote, ...(attributedTo ? { attributedTo } : {}) }], ctx, { claim, proposed: "verified" });

describe("the audit's cases (labelFor)", () => {
  it("WWD 41%: the quote with the figure is on WWD's own live page → VERIFIED", () => {
    const q = "41% of shoppers plan to buy more holiday gifts in stores this year";
    const ctx = web("https://wwd.com/business-news/retail/holiday-shopping-survey-2026", q, `Holiday report. ${q}, up from last year.`, "2026-12-02");
    expect(label(ctx, q, "41% of shoppers plan to buy more gifts in stores")).toBe("verified");
    expect(sourcesFor([{ kind: "web", url: ctx.results[0].url, quote: q }], ctx)[0]).toMatchObject({ check: "found", quote: q, date: "2026-12-02" });
  });

  it("pwc 11%: the firm's own survey on its own site (\"PwC's survey found\") → VERIFIED", () => {
    const q = "According to PwC's Holiday Outlook, consumers expect to spend 11% less on gifts this season.";
    const ctx = web("https://www.pwc.com/us/en/industries/consumer-markets/library/holiday-outlook.html", q, `Holiday Outlook 2026. ${q}`);
    expect(label(ctx, q, "Shoppers expect to spend 11% less on gifts")).toBe("verified");
  });

  it("megafollowers quoting Ofcom: a second-hand figure → ESTIMATED, and the basis names who it is credited to", () => {
    const q = "According to Ofcom, 89% of adults in the UK use social media every week.";
    const ctx = web("https://megafollowers.com/blog/social-media-statistics-uk", q, `Stats. ${q} More below.`);
    const claim = "89% of UK adults use social media weekly";
    expect(label(ctx, q, claim)).toBe("estimated");
    expect(webCheck({ kind: "web", url: ctx.results[0].url, quote: q }, ctx, claim)).toMatchObject({ why: "second_hand", credited: "Ofcom" });
    expect(basisFor([{ kind: "web", url: ctx.results[0].url, quote: q }], ctx, "estimated", claim)).toBe("From megafollowers.com, which credits the figure to Ofcom. It isn't from their own page, so it isn't verified.");
    // On Ofcom's own page the same words are first-hand.
    const own = web("https://www.ofcom.org.uk/research/online-nation", q, q);
    expect(label(own, q, claim)).toBe("verified");
  });

  it("(A5 fix) phia: the quote was in the search engine's copy but not on the live page → AI SUGGESTION, no source shown, the quote kept for audit only", () => {
    const q = "Festive dressing is back in full force…";
    const ctx = web("https://phia.com/blog/holiday-outfits", "Festive dressing is back in full force this December.", "Holiday outfits we love. Sequins, velvet and more.");
    const ev = [{ kind: "web" as const, url: ctx.results[0].url, quote: q }];
    expect(label(ctx, q, "Festive dressing is back")).toBe("ai");
    expect(sourcesFor(ev, ctx)).toEqual([]);
    expect(rejectedOf(ev, ctx)).toEqual([{ url: ctx.results[0].url, quote: q }]);
    expect(basisFor(ev, ctx, "ai", "Festive dressing is back")).toBe(UNCONFIRMED_BASIS);
    expect(UNCONFIRMED_BASIS).toMatch(/couldn't confirm this on the cited page/);
  });

  it("Marie Claire: the claim's figure isn't in the quote → ESTIMATED", () => {
    const q = "Velvet is everywhere this season, from slip dresses to blazers.";
    const ctx = web("https://www.marieclaire.com/fashion/velvet-trend", q, `Trends. ${q}`);
    expect(label(ctx, q, "Velvet searches are up 60% this month")).toBe("estimated");
    expect(webCheck({ kind: "web", url: ctx.results[0].url, quote: q }, ctx, "Velvet searches are up 60% this month")?.why).toBe("figure_missing");
  });

  it("deftsoft: an opinion with no number → ESTIMATED (no figure to check)", () => {
    const q = "Short-form video is the most effective format for fashion brands on social media.";
    const ctx = web("https://www.deftsoft.com/blog/social-media-for-fashion-brands", q, `Blog. ${q}`);
    expect(label(ctx, q, "Short videos work best for fashion brands")).toBe("estimated");
    expect(basisFor([{ kind: "web", url: ctx.results[0].url, quote: q }], ctx, "estimated", "Short videos work best for fashion brands")).toMatch(/give no figure we could check/);
  });

  it("a school paper's vague claim → ESTIMATED", () => {
    const q = "Many students said they enjoy thrifting more than ever.";
    const ctx = web("https://thecampusvoice.example.edu/features/thrifting", q, `Features. ${q}`);
    expect(label(ctx, q, "Thrifting is more popular than ever")).toBe("estimated");
  });

  it("a page that couldn't be opened, or wasn't (over the run's page budget) → ESTIMATED, said so", () => {
    const q = "Searches for wool coats rose 30% this month.";
    const down = web("https://down.example/coats", q, null);
    expect(label(down, q, "Wool coat searches rose 30%")).toBe("estimated");
    expect(basisFor([{ kind: "web", url: down.results[0].url, quote: q }], down, "estimated", "Wool coat searches rose 30%")).toMatch(/couldn't open the page/);
    const notOpened = web("https://later.example/coats", q);
    expect(label(notOpened, q, "Wool coat searches rose 30%")).toBe("estimated");
    expect(sourcesFor([{ kind: "web", url: notOpened.results[0].url, quote: q }], notOpened)[0].check).toBe("not_checked");
  });

  it("the model's attributedTo lowers too (any language), never raises", () => {
    const q = "El 35% de los compradores prefiere comprar en tiendas locales.";
    const ctx = web("https://blog.tienda.example/estadisticas", q, q);
    expect(label(ctx, q, "El 35% prefiere tiendas locales")).toBe("verified");
    expect(label(ctx, q, "El 35% prefiere tiendas locales", "Statista")).toBe("estimated");
    expect(label(ctx, q, "El 35% prefiere tiendas locales", "Tienda")).toBe("verified");
  });
});

describe("first-hand or second-hand", () => {
  it("names the publisher by a word of the name, an acronym or the joined name", () => {
    expect(namesPublisher("the Office for National Statistics", "https://www.ons.gov.uk/x")).toBe(true);
    expect(namesPublisher("Marie Claire", "https://www.marieclaire.com/x")).toBe(true);
    expect(namesPublisher("Ofcom", "https://megafollowers.com/x")).toBe(false);
    expect(namesPublisher("a new survey", "https://megafollowers.com/x")).toBe(false);
  });
  it("reads credits from the registry's phrases in other languages; 'our survey' is the page's own", () => {
    expect(creditedTo("Laut Statista kaufen 40% online.", "https://shop.example.de/x")).toBe("Statista");
    expect(creditedTo("Einer Studie von Bitkom zufolge kaufen 40% online.", "https://www.bitkom.org/x")).toBeNull();
    expect(creditedTo("According to our survey, 40% of customers buy online.", "https://shop.example.com/x")).toBeNull();
    expect(creditedTo("According to a recent survey, 40% buy online.", "https://shop.example.com/x")).toBe("recent survey");
    expect(creditedTo("According to the Office for National Statistics, sales rose 3%.", "https://blog.example.com/x")).toBe("Office for National Statistics");
    expect(creditedTo("According to the Office for National Statistics, sales rose 3%.", "https://www.ons.gov.uk/x")).toBeNull();
    expect(creditedTo("40% of customers buy online.", "https://shop.example.com/x")).toBeNull();
  });
});

describe("relevance: the season where the market is, and the calendar", () => {
  const north = markets.seasonsFor("United States");
  const south = markets.seasonsFor("Australia");
  it("the market pack says which seasons a country has", () => {
    expect(north).toBe("north");
    expect(south).toBe("south");
    expect(markets.seasonsFor("Nowhere")).toBeNull();
    expect(seasonOn("2026-12-16", north)).toBe("winter");
    expect(seasonOn("2026-12-16", south)).toBe("summer");
    expect(seasonOn("2026-12-16", "none")).toBeNull();
  });
  it("a summer trend in a northern December is off-season; in Sydney it fits; product names don't count", () => {
    expect(offSeason("Summer linen dresses are trending", "2026-12-16", north)).toBe("summer");
    expect(offSeason("Summer linen dresses are trending", "2026-12-16", south)).toBeNull();
    expect(offSeason("Winter layers over summer dresses", "2026-12-16", north)).toBeNull();
    expect(offSeason("Style the Summer Linen Dress with a coat", "2026-12-16", north, ["Summer Linen Dress"])).toBeNull();
    // The next season counts from 6 weeks before it starts; other languages from the registry.
    expect(offSeason("Spring colours are coming", "2027-02-01", north)).toBeNull();
    expect(offSeason("La moda de verano vuelve", "2026-12-16", north)).toBe("summer");
    expect(offSeason("No season named", "2026-12-16", north)).toBeNull();
  });
  it("a holiday of the calendar that is months away is not this week's finding", () => {
    expect(farHoliday("Black Friday deals drive traffic", ["Christmas"], ["Black Friday", "Valentine’s Day"])).toBe("Black Friday");
    expect(farHoliday("Valentines Day gift ideas", [], ["Valentine’s Day"])).toBe("Valentine’s Day");
    expect(farHoliday("Christmas gift guides", ["Christmas"], ["Black Friday"])).toBeNull();
  });
});

describe("offers in research ideas", () => {
  it("with an offer set, ideas may use that offer (only it); without one, none", () => {
    const ideas = ["Winter sale lookbook", "Free shipping weekend", "20% off scarves", "Gift guide carousel"];
    expect(cleanIdeas(ideas)).toEqual(["Gift guide carousel"]);
    expect(cleanIdeas(ideas, 4, "Winter sale: 20% off everything")).toEqual(["Winter sale lookbook", "20% off scarves", "Gift guide carousel"]);
    expect(offerIdeaFits("30% off scarves", "Winter sale: 20% off")).toBe(false);
    expect(offerIdeaFits("Giveaway: win a scarf", "Winter sale: 20% off")).toBe(true); // not an offer word; plannable() drops giveaways
    expect(cleanIdeas(["Giveaway: win a scarf"], 4, "Winter sale: 20% off")).toEqual([]);
  });
});

describe("campaigns follow their dates", () => {
  const c = { status: "draft", start: "2026-12-20", end: "2026-12-31" };
  it("a draft until it starts, active while it runs, then finished; a stored finished stays finished", () => {
    expect(campaignStatusOn(c, "2026-12-16")).toBe("draft");
    expect(campaignStatusOn(c, "2026-12-20")).toBe("active");
    expect(campaignStatusOn(c, "2027-01-01")).toBe("finished");
    expect(campaignStatusOn({ ...c, status: "finished" }, "2026-12-21")).toBe("finished");
  });
  it("research and planning read campaigns running or starting soon, not paused; the offer comes from one of them", () => {
    const list = [
      { id: "a", name: "Winter sale", goal: "20% off coats", status: "draft", start: "2026-12-20", end: "2026-12-31" },
      { id: "b", name: "Spring drop", goal: "New arrivals", status: "draft", start: "2027-03-01", end: "2027-03-10" },
      { id: "c", name: "Old sale", goal: "10% off", status: "active", start: "2026-11-01", end: "2026-11-30" },
      { id: "d", name: "Paused sale", goal: "Half price", status: "active", start: "2026-12-01", end: "2026-12-31", paused: true },
    ];
    const live = liveCampaigns(list, "2026-12-16", "2026-12-30");
    expect(live.map((x) => x.id)).toEqual(["a"]);
    expect(campaignOffer(live)).toEqual({ text: "Winter sale: 20% off coats", campaignId: "a" });
    expect(campaignOffer([{ id: "b", name: "Spring drop", goal: "New arrivals" }])).toBeNull();
  });
});

describe("what the page says", () => {
  it("an own result the AI rated lower says so in the basis (never implies more than the label)", () => {
    const ctx: EvidenceContext = { insights: [{ id: "i1", label: "verified", title: "Reels reach 2× more" }], results: [], holidays: [] };
    expect(basisFor([{ kind: "own", insightId: "i1" }], ctx, "verified")).toBe("From your own results (5 or more posts on each side): Reels reach 2× more");
    expect(basisFor([{ kind: "own", insightId: "i1" }], ctx, "estimated")).toBe("From your own results (5 or more posts on each side), rated as an estimate to be careful: Reels reach 2× more");
  });
  it("\"we counted\" only for the business's own numbers; \"we found these words\" only for a quote found on the page", () => {
    expect(howSure("verified", [{ kind: "web", title: "x", url: "https://a.example", check: "found", quote: "q" }])).toMatch(/opened the page ourselves and found these exact words/);
    expect(howSure("verified", [{ kind: "own", title: "Your results" }])).toMatch(/counted your own posts/);
    expect(howSure("verified", [{ kind: "calendar", title: "Christmas" }])).toMatch(/holiday calendar/);
    expect(howSure("estimated", [{ kind: "web", title: "x", url: "https://a.example", check: "not_found" }])).not.toMatch(/counted/);
    expect(howSure("ai", [])).toMatch(/idea, not a measured fact/);
    expect(howSure("estimated", [{ kind: "own", title: "Your results" }])).toMatch(/isn't a checked fact yet/);
    for (const l of ["verified", "estimated"] as const) expect(howSure(l, [{ kind: "web", title: "x", check: "found" }])).not.toMatch(/counted real numbers/);
  });
  it("the Run again toast says what really happened", () => {
    const before = { findings: [{ title: "A" }, { title: "B" }] } as never;
    expect(researchRunToast(before, { findings: [{ title: "A" }, { title: "C" }], by: "ai", fallback: null } as never)).toEqual({ text: "Research updated · 1 finding changed", changed: 1 });
    expect(researchRunToast(before, { findings: [{ title: "A" }, { title: "B" }], by: "ai", fallback: null } as never).text).toBe("Research updated · same findings as before");
    expect(researchRunToast(before, { findings: [{ title: "A" }], by: "ai", fallback: "off" } as never)).toEqual({ text: "No new research: the AI is off, so this week’s report stays.", changed: 0 });
    expect(researchRunToast(before, { findings: [{ title: "X" }], by: "stand-in", fallback: "cap" } as never).text).toBe("Simple version made: the AI budget is used up.");
  });
});
