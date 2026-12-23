/* @live A2 (specs/ai/testing.md §6): the text engine on the real provider, by hand only
   (`AI_LIVE=1 AI_LIVE_MAX_USD=0.50 pnpm --filter @contentbee/ai exec vitest run --config vitest.live.config.ts text`).
   One caption set for two platforms in two languages (one non-Latin script) and one translation. What the model
   writes goes through the same code checks as production: prices only from the product, no invented offer, within the
   platform's limit. AI_RECORD=1 saves the answers (the caption answer becomes the recorded test's fixture). */
import { afterAll, describe, expect, it } from "vitest";
import { registry } from "@contentbee/shared/platforms/registry";
import { captionLength } from "@contentbee/shared/rules/quality";
import { editCaption, writeCaptions } from "../agents/text";
import type { LlmProvider } from "../types";
import { dollars, LIVE, liveProvider, meter, spentSoFar } from "./live-env";
import { BRAIN, POST_FACTS, TEXT_POST_SOURCE } from "./text-fixtures";
import { textPostFits } from "@contentbee/shared/rules/own-photo";

describe.skipIf(!LIVE)("@live A2: the text engine on the real provider", () => {
  let provider: LlmProvider;
  const ref = { workspaceId: "live", memberId: null };

  it("is configured from env (keys never printed)", () => {
    const live = liveProvider();
    provider = live.provider;
    console.log(`@live ${live.label}`);
  });

  let bnSource = "";
  it("writes captions for two platforms in English and Bangla, 3 options each, prices only from the product", async () => {
    const r = await writeCaptions({ provider, meter }, ref, POST_FACTS, BRAIN);
    for (const id of POST_FACTS.platforms) {
      const m = registry.manifest(id);
      const v = r.versions[id]!;
      expect(v.hashtags.length).toBeGreaterThan(0);
      for (const lang of POST_FACTS.languages) {
        const set = v.captions[lang];
        expect(set.options.length).toBeGreaterThanOrEqual(2);
        for (const o of set.options) {
          expect(captionLength(o.text, v.hashtags)).toBeLessThanOrEqual(m.text.maxCaption);
          expect(o.text).not.toMatch(/[%٪]/);
          for (const x of o.text.matchAll(/\$\s?(\d+(?:\.\d+)?)/g)) expect(Number(x[1])).toBe(54);
        }
      }
      expect(v.captions.bn.options[0].text).toMatch(/\p{Script=Bengali}/u);
      // The angle ("Weekend offer") shapes the captions, without an invented deal.
      expect(v.captions.en.options.some((o) => /weekend/i.test(o.text))).toBe(true);
      // The brain gives no way to buy in person: no shop, visit, try-on or pickup claims.
      for (const o of v.captions.en.options) expect(o.text).not.toMatch(/in[- ]store|visit (us|our)|try (it|them|one) on|pick (it|them) up|our (shop|store|boutique) in/i);
      // Reasons are in the interface language (Latin script), even for the Bangla options.
      for (const o of v.captions.bn.options) expect(o.reason).not.toMatch(/\p{Script=Bengali}/u);
    }
    const en = r.versions.facebook!.captions.en;
    bnSource = en.options[en.best].text;
    console.log(`@live A2 fixes: ${r.fixes.join(" | ") || "none"}`);
    console.log(`@live A2 sample (facebook/en options): ${r.versions.facebook!.captions.en.options.map((o) => o.text.slice(0, 140)).join(" || ")}`);
    console.log(`@live A2 reasons (facebook/bn): ${r.versions.facebook!.captions.bn.options.map((o) => o.reason).join(" | ")}`);
    console.log(`@live A2 sample (facebook/bn best): ${r.versions.facebook!.captions.bn.options[r.versions.facebook!.captions.bn.best].text.slice(0, 160)}`);
  });

  it("translates a caption into Bangla, keeping the product's price", async () => {
    const r = await editCaption({ provider, meter }, ref, { kind: "translate", text: "", source: bnSource, lang: "bn", max: registry.manifest("instagram").text.maxCaption, facts: POST_FACTS }, BRAIN);
    expect(r.text).toMatch(/\p{Script=Bengali}/u);
    for (const x of r.text.matchAll(/\$\s?(\d+(?:\.\d+)?)/g)) expect(Number(x[1])).toBe(54);
  });

  it("(I1 fix round 1) re-makes a photo post's caption for a text post, never mentioning pictures", async () => {
    const r = await editCaption({ provider, meter }, ref, { kind: "text_post", text: TEXT_POST_SOURCE, lang: "en", max: registry.manifest("facebook").text.maxCaption, facts: POST_FACTS }, BRAIN);
    expect(textPostFits(TEXT_POST_SOURCE, r.text)).toBe(true);
    console.log(`@live I1 text post: ${r.text.slice(0, 200)}`);
  });

  afterAll(() => {
    if (!LIVE) return;
    const s = spentSoFar();
    console.log(`@live A2 spend: ${dollars(s.costMicros)} (input ${s.inputTokens}, cached ${s.cachedTokens}, output ${s.outputTokens})`);
  });
});

describe.skipIf(LIVE)("@live A2 (skipped)", () => {
  it("needs AI_LIVE=1 and a provider key in .env", () => expect(LIVE).toBe(false));
});
