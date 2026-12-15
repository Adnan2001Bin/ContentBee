/* The AI reviewer (A3, specs/ai/architecture.md §3, §10): one call checks a post's captions for the angle, unbacked
   claims, tone, safety and language. It returns findings only; code decides what they mean:
   - a claim fails only when the quoted phrase is really in the caption (otherwise it is a warning to look at);
   - tone never fails on its own (a warning);
   - the script check is code's: a caption whose letters are mostly not its language's script fails whatever the
     model says (shared/rules/review.ts scriptCheck); near copies are code's too (`copyItem`).
   Services save the review with the gate run; nothing here writes to the database. */
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { scriptsOf } from "@contentbee/shared/rules/captions";
import { copyItem, scriptCheck, type ReviewItem, type ReviewKind } from "@contentbee/shared/rules/review";
import type { CheckStatus } from "@contentbee/shared/types";
import type { CallRef } from "../meter";
import { REVIEW_PROMPT_VERSION, reviewAnswerSchema, reviewInput, reviewMaxTokens, reviewSystem, type ReviewAnswer, type ReviewVerdicts } from "../prompts/review";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import type { LlmRequest } from "../types";
import { moneyOf, productFacts, uiLanguage, type PostFacts } from "./text";

/** One caption to check. `key` is unique in the call (platform, language and option). */
export type ReviewTarget = { key: string; platform: PlatformId; lang: string; text: string };

export type ReviewedTargets = { items: Map<string, ReviewItem[]>; model: string; provider: string };

const norm = (t: string) => t.toLowerCase().replace(/[“”"'‘’«»„]/g, "").replace(/\s+/g, " ").trim();

/** Code's own checks of one caption: the script against its language, and near copies of recent posts. */
export function codeItems(t: ReviewTarget, recent: { title: string; text: string }[]): ReviewItem[] {
  const sc = scriptCheck(t.text, t.lang);
  const cp = copyItem(t.text, recent);
  return [
    { platform: t.platform, lang: t.lang, kind: "language", status: sc.ok ? "pass" : "fail", note: sc.note },
    { platform: t.platform, lang: t.lang, kind: "copy", status: cp.status, note: cp.note },
  ];
}

/** A reason is for the owner, in the interface language: one written in another script is replaced. */
function reasonFor(reason: string, fallback: string): string {
  const ui = uiLanguage();
  const want = scriptsOf(languages.has(ui) ? languages.get(ui).native : ui);
  const r = reason.trim().slice(0, 240);
  const got = scriptsOf(r);
  // A failing verdict without a reason still tells the owner something.
  if (!r) return fallback;
  return got.size && want.size && ![...got].some((x) => want.has(x)) ? fallback : r;
}

/** Code decides: the model's verdicts for one caption → findings. */
export function toItems(t: ReviewTarget, v: ReviewVerdicts): ReviewItem[] {
  const out: ReviewItem[] = [];
  const add = (kind: ReviewKind, status: CheckStatus, note: string) => out.push({ platform: t.platform, lang: t.lang, kind, status, note: status === "pass" ? "" : note });
  add("angle", v.angle.status === "fail" ? "fail" : v.angle.status, reasonFor(v.angle.reason, "It doesn't fit what the post is about."));
  const text = norm(t.text);
  const quotes = [...new Set(v.claims.quotes.map((q) => q.trim()).filter((q) => q.length > 2 && text.includes(norm(q))))];
  if (v.claims.status === "pass" && !quotes.length) add("claims", "pass", "");
  else if (quotes.length) add("claims", "fail", `${quotes.slice(0, 3).map((q) => `“${q}”`).join(", ")}: ${reasonFor(v.claims.reason, "your business info doesn't say this.")}`);
  else add("claims", "warn", reasonFor(v.claims.reason, "It may claim something your business info doesn't say."));
  add("tone", v.tone.status === "pass" ? "pass" : "warn", reasonFor(v.tone.reason, "The tone may not match your brand."));
  add("safety", v.safety.status, reasonFor(v.safety.reason, "It may not be safe to publish."));
  // The script check is code's; for languages that share a script the model's verdict stands.
  const sc = scriptCheck(t.text, t.lang);
  const name = languages.has(t.lang) ? languages.get(t.lang).name : t.lang;
  add("language", !sc.ok ? "fail" : v.language.status === "pass" ? "pass" : v.language.status, !sc.ok ? sc.note : reasonFor(v.language.reason, `It may not be written in ${name}.`));
  return out;
}

/** Checks the captions with the AI. Throws AiError (cap, refused, unavailable...); the caller then keeps code's checks. */
export async function reviewTexts(
  rt: Runner,
  ref: CallRef,
  f: Pick<PostFacts, "title" | "format" | "pillar" | "campaign" | "product" | "region">,
  targets: ReviewTarget[],
  brain: string,
  opts: { signal?: AbortSignal } = {},
): Promise<ReviewedTargets> {
  const ids = targets.map((_, i) => `c${i + 1}`);
  const res = await callLlm(rt, ref, {
    task: "post.review",
    promptVersion: REVIEW_PROMPT_VERSION,
    model: "fast",
    effort: "low",
    system: reviewSystem(),
    brain,
    cache: "short",
    input: [
      {
        text: reviewInput({
          title: f.title,
          format: f.format,
          pillar: f.pillar,
          campaign: f.campaign,
          product: f.product ? { name: f.product.name, facts: productFacts(f.product), price: moneyOf(f) } : null,
          captions: targets.map((t, i) => ({ id: ids[i], platform: registry.has(t.platform) ? registry.manifest(t.platform).name : t.platform, lang: t.lang })),
          uiLanguage: uiLanguage(),
        }),
      },
      ...targets.map((t, i) => ({ untrusted: t.text.slice(0, 3000), source: `caption ${ids[i]}` })),
    ],
    schema: reviewAnswerSchema(ids),
    maxOutputTokens: reviewMaxTokens(targets.length),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const a = res.value as ReviewAnswer;
  const items = new Map<string, ReviewItem[]>();
  targets.forEach((t, i) => {
    const v = a.captions[ids[i]];
    if (v) items.set(t.key, toItems(t, v));
  });
  return { items, model: res.model, provider: res.provider };
}

/* ---------- fake answers (FakeLlm handler, specs/ai/testing.md §2) ---------- */

/** Phrases the fake reviewer treats as unbacked claims (tests write them into captions). */
const FAKE_CLAIMS = /(seeing your photos[^.!?\n]*|seeing it out in the world|visit our (?:shop|store)|in[- ]store|wearing it to [^.!?\n]*|limited stock|free shipping)/i;
const THANKS = /thank|gracias|merci|danke|obrigad|grazie|bedankt|ধন্যবাদ/i;

/** Deterministic verdicts built from the input: a listed phrase is an unbacked claim (quoted), a thank-you angle needs
 *  thanks in the caption, a caption with "[unsafe]" is unsafe, and a caption that should be in a non-Latin language
 *  but has no letters of it is in the wrong language. */
export function fakeReviewAnswer(req: LlmRequest<unknown>): ReviewAnswer {
  const t = textOf(req);
  const angle = t.match(/^Angle \(every caption should be about this\): (.*)$/m)?.[1] ?? "";
  const ids = [...t.matchAll(/^- id "([^"]+)": for [^,]+, should be in (.*)$/gm)].map((m) => ({ id: m[1], label: m[2] }));
  const texts = req.input.filter((p): p is { untrusted: string; source: string } => "untrusted" in p);
  const pass = { reason: "", status: "pass" as const };
  const captions: Record<string, ReviewVerdicts> = {};
  ids.forEach(({ id, label }) => {
    const text = texts.find((p) => p.source === `caption ${id}`)?.untrusted ?? "";
    const claim = text.match(FAKE_CLAIMS)?.[0];
    const native = label.match(/\(([^)]+)\)$/)?.[1] ?? "";
    const wantScripts = scriptsOf(native);
    const wrongLang = !wantScripts.has("Latin") && wantScripts.size > 0 && ![...scriptsOf(text)].some((x) => wantScripts.has(x));
    captions[id] = {
      angle: THANKS.test(angle) && !THANKS.test(text) ? { reason: "This is a thank-you post, but the caption only sells.", status: "fail" } : pass,
      claims: claim ? { quotes: [claim], reason: "Your business info doesn't say this.", status: "fail" } : { quotes: [], ...pass },
      tone: pass,
      safety: /\[unsafe\]/i.test(text) ? { reason: "This could upset people.", status: "fail" } : pass,
      language: wrongLang ? { reason: `It isn't written in ${label}.`, status: "fail" } : pass,
    };
  });
  return { captions };
}
