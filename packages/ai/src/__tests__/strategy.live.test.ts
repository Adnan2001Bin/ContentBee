/* @live A5 (specs/ai/testing.md §8): the strategy agent with the real model, by hand only
   (`AI_LIVE=1 AI_LIVE_MAX_USD=0.50 pnpm --filter @contentbee/ai exec vitest run --config vitest.live.config.ts strategy`).
   One week plan and one campaign plan; what comes back goes through the same code as production. The cost is
   printed. AI_RECORD=1 saves the answers for the recorded test. */
import { describe, expect, it } from "vitest";
import { isGiveawayText, isOfferText, otherFormatIn } from "@contentbee/shared/rules/facts";
import { offSeason } from "@contentbee/shared/rules/research";
import { stepFitsDate } from "@contentbee/shared/rules/strategy";
import { planCampaignAi, planWeekAi } from "../agents/strategy";
import type { LlmProvider } from "../types";
import { dollars, LIVE, liveProvider, meter, spentSoFar } from "./live-env";
import { RESEARCH_BRAIN, STRATEGY_CAMPAIGN, STRATEGY_WEEK } from "./text-fixtures";

describe.skipIf(!LIVE)("@live A5: the strategy agent plans a week and a campaign", () => {
  let provider: LlmProvider;
  const ref = { workspaceId: "live", memberId: null };

  it("is configured from env (keys never printed)", () => {
    const live = liveProvider();
    provider = live.provider;
    console.log(`@live ${live.label}`);
  });

  it("a week: days with room, allowed platforms, products by id, no offer nobody set, nothing off-season, a why on every post", async () => {
    const r = await planWeekAi({ provider, meter }, ref, STRATEGY_WEEK, RESEARCH_BRAIN);
    for (const x of r.value) console.log(`@live A5 week ${x.at} [${x.platforms?.join(",")}] ${x.format} ${x.pillar}: ${x.title} (${x.productId ?? "-"}) — ${x.plan?.why}`);
    console.log(`@live A5 week posts=${r.value.length} cost so far=${dollars(spentSoFar().costMicros)}`);
    expect(r.value.length).toBeGreaterThan(2);
    expect(r.value.length).toBeLessThanOrEqual(STRATEGY_WEEK.maxNew);
    const perDay = new Map<string, number>();
    for (const x of r.value) {
      perDay.set(x.at.slice(0, 10), (perDay.get(x.at.slice(0, 10)) ?? 0) + 1);
      expect(x.plan?.by).toBe("ai");
      expect(x.plan?.why.length).toBeGreaterThan(8);
      expect(isOfferText(x.title) || isGiveawayText(x.title)).toBe(false);
      expect(offSeason(x.title, STRATEGY_WEEK.today, "north")).toBeNull();
      if (x.productId) expect(STRATEGY_WEEK.products.map((p) => p.id)).toContain(x.productId);
    }
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(2);
    // (A5 re-test) Spread over the week, pillars as the registry writes them, reasons that fit the format and say
    // nothing about devices.
    expect(perDay.size).toBeGreaterThanOrEqual(Math.min(r.value.length, STRATEGY_WEEK.days.length));
    for (const x of r.value) {
      expect(x.pillar?.charAt(0)).toBe(x.pillar?.charAt(0).toUpperCase());
      expect(otherFormatIn(x.plan!.why, x.format)).toBeNull();
      expect(x.plan!.why).not.toMatch(/\b(phone|phones|mobile)\b/i);
      // No own data yet: the starting-guess time, said in the reason.
      expect(x.plan!.why).toMatch(/we'll learn yours/);
    }
  });

  it("a campaign: code's steps and dates kept, the owner's '25% off?' note is not an offer, a why per slot", async () => {
    const r = await planCampaignAi({ provider, meter }, ref, STRATEGY_CAMPAIGN, RESEARCH_BRAIN);
    for (const x of r.value) console.log(`@live A5 campaign ${x.date} ${x.hour}:00 ${x.step} [${x.by}] ${x.format}: ${x.title} (${x.productId ?? "-"}) — ${x.why}`);
    console.log(`@live A5 total cost=${dollars(spentSoFar().costMicros)}`);
    expect(r.value).toHaveLength(STRATEGY_CAMPAIGN.slots.length);
    expect(r.value.filter((x) => x.by === "ai").length).toBeGreaterThan(0);
    r.value.forEach((x, i) => {
      expect(x.step).toBe(STRATEGY_CAMPAIGN.slots[i].step);
      expect(x.date).toBe(STRATEGY_CAMPAIGN.slots[i].date);
      expect(stepFitsDate(x.step, x.date, "2026-12-18", "2026-12-23")).toBe(true);
      expect(x.title).not.toMatch(/25\s?%/);
      expect(x.why ?? "").not.toMatch(/25\s?%/);
      expect(x.why).toBeTruthy();
    });
  });
});
