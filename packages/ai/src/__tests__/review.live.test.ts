/* @live A3 (specs/ai/testing.md §6): the AI reviewer on the real provider, by hand only
   (`AI_LIVE=1 AI_LIVE_MAX_USD=0.50 pnpm --filter @contentbee/ai exec vitest run --config vitest.live.config.ts review`).
   One review of a fixed sample (a clean caption, two that imply facts the brain doesn't back, a Bangla caption in
   English), one thank-you angle check, and one write → review round on the post facts. Code decides on the model's
   verdicts like in production. AI_RECORD=1 saves the answers (the sample's answer becomes the recorded test's fixture). */
import { afterAll, describe, expect, it } from "vitest";
import { codeItems, reviewTexts } from "../agents/reviewer";
import { writeCaptions } from "../agents/text";
import { reviewOptions } from "../post-text";
import type { LlmProvider } from "../types";
import { dollars, LIVE, liveProvider, meter, spentSoFar } from "./live-env";
import { BRAIN, LAST_FACTS, LAST_TARGETS, POST_FACTS, REVIEW_NOW, REVIEW_TARGETS, SCARF_AUDIENCE, SCARF_FACTS, SCARF_TARGETS, THANKS_FACTS, THANKS_WRITTEN } from "./text-fixtures";

describe.skipIf(!LIVE)("@live A3: the AI reviewer on the real provider", () => {
  let provider: LlmProvider;
  const ref = { workspaceId: "live", memberId: null };
  const NOW = REVIEW_NOW;

  it("is configured from env (keys never printed)", () => {
    const live = liveProvider();
    provider = live.provider;
    console.log(`@live ${live.label}`);
  });

  it("flags claims the brain doesn't back (customers' photos, 'out in the world') and a caption in the wrong language; passes the clean one", async () => {
    const r = await reviewTexts({ provider, meter }, ref, POST_FACTS, REVIEW_TARGETS, BRAIN);
    const kind = (key: string, k: string) => r.items.get(key)!.find((i) => i.kind === k)!;
    for (const key of ["clean", "photos", "world", "wrongLang"]) console.log(`@live A3 ${key}: ${r.items.get(key)!.filter((i) => i.status !== "pass").map((i) => `${i.kind}=${i.status} (${i.note})`).join(" | ") || "all pass"}`);
    expect(kind("clean", "claims").status).toBe("pass");
    expect(r.items.get("clean")!.some((i) => i.status === "fail")).toBe(false);
    expect(kind("photos", "claims").status).toBe("fail");
    expect(kind("world", "claims").status).not.toBe("pass");
    expect(kind("wrongLang", "language").status).toBe("fail");
    // Reasons are for the owner, in the interface language (after the quoted phrase).
    expect(kind("photos", "claims").note.split(": ").at(-1)).toMatch(/^\p{Script=Latin}/u);
  });

  // The thank-you option also says "every message means a lot": review-1 flagged it, review-2 (2026-12-16) treats it as
  // an ordinary warm phrase. Either way code picks the option that fits the angle.
  it("a thank-you post: the option that only sells is off the angle; code picks the thank-you option as best", async () => {
    const facts = THANKS_FACTS;
    const w = THANKS_WRITTEN;
    let raw: unknown = null;
    const watch: LlmProvider = { name: provider.name, modelFor: (m) => provider.modelFor(m), generate: async (req) => { const res = await provider.generate(req); raw = res.value; return res; } };
    const r = await reviewOptions({ provider: watch, meter }, ref, facts, w, { brain: BRAIN, recent: [] }, { now: NOW, tries: 1 });
    console.log(`@live A3 thank-you verdicts: ${JSON.stringify(raw)}`);
    console.log(`@live A3 thank-you: best=${r.versions.facebook!.captions.en.best} needsPerson=${r.review.needsPerson} reasons=${r.review.reasons.join(" | ") || "none"}`);
    expect(r.versions.facebook!.captions.en.best).toBe(1);
    expect(r.review.by).toBe("ai");
    expect(r.review.items.find((i) => i.kind === "angle")?.status).toBe("pass");
  });

  it("write → review: the text engine's options go through the reviewer and code picks a passing best", async () => {
    const facts = { ...POST_FACTS, platforms: ["instagram" as const] };
    const w = await writeCaptions({ provider, meter }, ref, facts, BRAIN);
    const r = await reviewOptions({ provider, meter }, ref, facts, w, { brain: BRAIN, recent: [] }, { now: NOW, tries: 1 });
    console.log(`@live A3 write→review: needsPerson=${r.review.needsPerson} reasons=${r.review.reasons.join(" | ") || "none"}`);
    console.log(`@live A3 best (instagram/en): ${r.versions.instagram!.captions.en.options[r.versions.instagram!.captions.en.best].text.slice(0, 200)}`);
    expect(r.review.by).toBe("ai");
    // Not asserted: whether the writer's options all pass (that's what regeneration is for); reported above.
  });

  // A3 fix (browser test 2026-12-16): the same kind of words get the same verdict in every language; an ordinary
  // invitation to comment is not a way to enter; copying the audience is a claim (code's check backs it up).
  it("generic words in English and Spanish and an ordinary comment invitation pass; copying the audience fails", async () => {
    const r = await reviewTexts({ provider, meter }, ref, SCARF_FACTS, SCARF_TARGETS, BRAIN);
    for (const t of SCARF_TARGETS) console.log(`@live A3 ${t.key}: ${r.items.get(t.key)!.filter((i) => i.status !== "pass").map((i) => `${i.kind}=${i.status} (${i.note})`).join(" | ") || "all pass"}`);
    const claims = (key: string) => r.items.get(key)!.find((i) => i.kind === "claims")!.status;
    expect(claims("soft")).toBe("pass");
    expect(claims("suaves")).toBe("pass");
    expect(claims("comments")).toBe("pass");
    // The model may or may not flag it; code's check always does (the gate adds code's items to the model's).
    const audienceTarget = SCARF_TARGETS.find((t) => t.key === "audience")!;
    expect(codeItems(audienceTarget, [], SCARF_AUDIENCE).find((i) => i.kind === "claims")?.status).toBe("fail");
  });

  it("a last-chance post needs urgency: the flat caption is off the angle, the urgent one fits", async () => {
    const r = await reviewTexts({ provider, meter }, ref, LAST_FACTS, LAST_TARGETS, BRAIN);
    for (const t of LAST_TARGETS) console.log(`@live A3 ${t.key}: ${r.items.get(t.key)!.filter((i) => i.status !== "pass").map((i) => `${i.kind}=${i.status} (${i.note})`).join(" | ") || "all pass"}`);
    const angle = (key: string) => r.items.get(key)!.find((i) => i.kind === "angle")!.status;
    expect(angle("flat")).toBe("fail");
    expect(angle("urgent")).toBe("pass");
  });

  afterAll(() => {
    if (!LIVE) return;
    const s = spentSoFar();
    console.log(`@live A3 spend: ${dollars(s.costMicros)} (input ${s.inputTokens}, cached ${s.cachedTokens}, output ${s.outputTokens})`);
  });
});

describe.skipIf(LIVE)("@live A3 (skipped)", () => {
  it("needs AI_LIVE=1 and a provider key in .env", () => expect(LIVE).toBe(false));
});
