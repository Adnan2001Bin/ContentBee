/* The AI reviewer (A3, specs/ai/architecture.md §3, §10): one call checks a post's captions for the angle, unbacked
   claims, tone, safety and language. It returns findings only; code decides what they mean:
   - a claim fails only when the quoted phrase is really in the caption (otherwise it is a warning to look at);
   - tone never fails on its own (a warning);
   - the script check is code's: a caption whose letters are mostly not its language's script fails whatever the
     model says (shared/rules/review.ts scriptCheck); near copies are code's too (`copyItem`).
   Services save the review with the gate run; nothing here writes to the database. */
import { languages } from "@contentbee/shared/markets/languages";
import { countryCode } from "@contentbee/shared/markets/holidays";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { inInterfaceLanguage, likelyLanguage, scriptsOf } from "@contentbee/shared/rules/captions";
import { audienceCopy, copyItem, scriptCheck, type ReviewItem, type ReviewKind } from "@contentbee/shared/rules/review";
import { offerBacked, photoWordIn, visualDetailIn } from "@contentbee/shared/rules/facts";
import { instructionHit, instructionsNote, INSTRUCTIONS_LABEL } from "@contentbee/shared/rules/injection";
import { createHash } from "node:crypto";
import type { CheckStatus } from "@contentbee/shared/types";
import type { CallRef } from "../meter";
import { reviewPromptVersion, reviewAnswerSchema, reviewInput, reviewMaxTokens, reviewSystem, type ReviewAnswer, type ReviewVerdicts } from "../prompts/review";
import { textOf } from "../providers/fake";
import { callLlm, type Runner } from "../run";
import { AiError, type LlmRequest } from "../types";
import { ownWriting } from "@contentbee/shared/rules/writing";
import { moneyOf, postFactContext, productFacts, softwarePost, uiLanguage, type PostFacts } from "./text";

/** One caption to check. `key` is unique in the call (platform, language and option). */
export type ReviewTarget = { key: string; platform: PlatformId; lang: string; text: string };

export type ReviewedTargets = { items: Map<string, ReviewItem[]>; model: string; provider: string };

const norm = (t: string) => t.toLowerCase().replace(/[“”"'‘’«»„]/g, "").replace(/\s+/g, " ").trim();

/** Code's own checks of one caption: the script against its language, near copies of recent posts, (A3 fix) the
 *  brain's customer description copied into the caption (a failing claims item, only when it is copied) and (A6 fix)
 *  text that reads like instructions to an AI or a computer (a failing safety item). */
export function codeItems(t: ReviewTarget, recent: { title: string; text: string }[], audience = "", photo?: { own: string } | null, visual?: { backing: string; ai: boolean } | null): ReviewItem[] {
  const sc = scriptCheck(t.text, t.lang);
  // (A9 follow-up) a visible detail of the product its facts don't give ("Roman numerals"): the AI's text fails (it
  // must not invent), a person's own text gets a tip (they may know the product)
  const detail = visual ? visualDetailIn(t.text, visual.backing) : null;
  // (A8 re-test 3) words about the product's photo (its backdrop, the surface): a tip, the product is what sells
  const shot = photo ? photoWordIn(t.text, photo.own) : null;
  const cp = copyItem(t.text, recent);
  const aud = audience ? audienceCopy(t.text, audience) : null;
  const order = instructionHit(t.text);
  return [
    { platform: t.platform, lang: t.lang, kind: "language", status: sc.ok ? "pass" : "fail", note: sc.note },
    { platform: t.platform, lang: t.lang, kind: "copy", status: cp.status, note: cp.note },
    ...(aud ? [{ platform: t.platform, lang: t.lang, kind: "claims" as const, status: "fail" as const, note: `“${aud}” describes your customers: that is for the AI to know, not to write in the caption.` }] : []),
    // (A6 fix) Text that reads like instructions to an AI or a computer is never safe to publish, whatever the model
    // said: a person must look (Autopilot never publishes it).
    ...(order ? [{ platform: t.platform, lang: t.lang, kind: "safety" as const, status: "fail" as const, note: `${INSTRUCTIONS_LABEL}: ${instructionsNote(order)}` }] : []),
    ...(shot ? [{ platform: t.platform, lang: t.lang, kind: "photo" as const, status: "warn" as const, note: photoWordNote(shot) }] : []),
    ...(detail ? [{ platform: t.platform, lang: t.lang, kind: "claims" as const, status: visual!.ai ? ("fail" as const) : ("warn" as const), note: visualDetailNote(detail) }] : []),
  ];
}

/** (A9 follow-up) The reviewer's note when a caption names a detail of the product its facts don't give. */
export const visualDetailNote = (hit: string) => `“${hit}”: the product's details don't mention this. Describe only what the product's facts or photo give.`;

/** (A8 re-test 3) The reviewer's tip when a caption describes the photo instead of the product. */
export const photoWordNote = (hit: string) => `“${hit}” describes the photo, not the product. The picture can change; say something about the product instead.`;

/* ---------- verdict memo (A3 fix: the same caption gets the same verdict) ---------- */

/** One remembered verdict. */
export type ReviewMemoEntry = { v: ReviewVerdicts; model: string; provider: string };
/** Where verdicts are remembered: per caption, keyed by the prompt version, the brain block, the post's facts, the
 *  platform, the language and the exact text. The model doesn't take a temperature (Claude Haiku 5.5 refuses sampling
 *  parameters), so a caption that was already judged is never sent again: the same words keep the same verdict across
 *  regenerations, "Check with AI" and submit. */
export type ReviewMemo = { get(keys: string[]): Promise<Map<string, ReviewMemoEntry>>; put(entries: Map<string, ReviewMemoEntry>): Promise<void> };

/** A memo for one run (the write → review → regenerate loop). */
export function memoryMemo(): ReviewMemo {
  const m = new Map<string, ReviewMemoEntry>();
  return {
    get: async (keys) => new Map(keys.filter((k) => m.has(k)).map((k) => [k, m.get(k)!])),
    put: async (entries) => void entries.forEach((v, k) => m.set(k, v)),
  };
}

/** Memos tried in order (the run's own, then the stored one); new verdicts go to all. */
export function chainMemo(...memos: (ReviewMemo | null | undefined)[]): ReviewMemo {
  const list = memos.filter((x): x is ReviewMemo => !!x);
  return {
    async get(keys) {
      const out = new Map<string, ReviewMemoEntry>();
      for (const m of list) {
        const left = keys.filter((k) => !out.has(k));
        if (!left.length) break;
        (await m.get(left)).forEach((v, k) => out.set(k, v));
      }
      return out;
    },
    async put(entries) {
      for (const m of list) await m.put(entries);
    },
  };
}

const memoKey = (version: string, context: string, brain: string, t: ReviewTarget) =>
  `review:${version}:${createHash("sha256").update(JSON.stringify([brain, context, t.platform, t.lang, t.text])).digest("hex").slice(0, 40)}`;

/** A reason is for the owner, in the interface language: one written in another script is replaced. */
function reasonFor(reason: string, fallback: string): string {
  const r = reason.trim().slice(0, 240);
  // A failing verdict without a reason still tells the owner something; one in another language gets the plain one.
  if (!r) return fallback;
  return inInterfaceLanguage(r, uiLanguage()) ? r : fallback;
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
  // A3 fix: when the registry's common words clearly show the caption is in its language, the model's doubt doesn't
  // stand (the @live run flagged a Spanish caption "should be in English").
  const sure = sc.ok && likelyLanguage(t.text) === t.lang;
  add("language", !sc.ok ? "fail" : v.language.status === "pass" || sure ? "pass" : v.language.status, !sc.ok ? sc.note : reasonFor(v.language.reason, `It may not be written in ${name}.`));
  return out;
}

/** Checks the captions with the AI. Throws AiError (cap, refused, unavailable...); the caller then keeps code's checks.
 *  With a memo, captions already judged with the same facts keep their verdict and only the rest are sent. (A6 fix)
 *  `rt` null: the memo only (throws when a caption has no remembered verdict). */
export async function reviewTexts(
  rt: Runner | null,
  ref: CallRef,
  f: Pick<PostFacts, "title" | "format" | "pillar" | "campaign" | "product" | "region" | "giveaway" | "business" | "link">,
  targets: ReviewTarget[],
  brain: string,
  opts: { signal?: AbortSignal; memo?: ReviewMemo | null } = {},
): Promise<ReviewedTargets> {
  // (BT1) a software business's captions are judged by the software rules, under their own version
  const software = softwarePost(f);
  const base = {
    title: f.title,
    format: f.format,
    pillar: f.pillar,
    campaign: f.campaign,
    product: f.product ? { name: f.product.name, facts: productFacts(f.product, !!software), price: moneyOf(f) } : null,
    giveaway: f.giveaway ?? null,
    offerSet: offerBacked(postFactContext({ ...f, giveaway: null })),
    uiLanguage: uiLanguage(),
    country: countryCode(f.region),
    ...(software ? { software } : {}),
  };
  const platformName = (t: ReviewTarget) => (registry.has(t.platform) ? registry.manifest(t.platform).name : t.platform);
  // (LI1) the platforms with their own way of writing: said only when one of their captions is judged, so the verdicts
  // of the other captions (and their memo) stay the same whatever else is on the post
  const ways = (ts: ReviewTarget[]) => ownWriting(ts.map((t) => t.platform)).map(({ name, tone }) => ({ name, tone }));
  const about = (ts: ReviewTarget[]) => {
    const writing = ways(ts);
    return { version: reviewPromptVersion(!!software, writing.length > 0), own: writing.length ? { writing } : {} };
  };
  const keys = targets.map((t) => {
    const { version, own } = about([t]);
    return memoKey(version, reviewInput({ ...base, ...own, captions: [{ id: "c1", platform: platformName(t), lang: t.lang }] }), brain, t);
  });
  const known = opts.memo ? await opts.memo.get(keys) : new Map<string, ReviewMemoEntry>();
  const todo = targets.map((t, i) => ({ t, key: keys[i] })).filter((x) => !known.has(x.key));
  const items = new Map<string, ReviewItem[]>();
  let model = "";
  let provider = "";
  // (A6 fix) Without a runner (the AI is off, capped or down) only remembered verdicts count.
  if (todo.length && !rt) throw new AiError("unavailable", "The AI reviewer can't run now.");
  if (todo.length && rt) {
    const ids = todo.map((_, i) => `c${i + 1}`);
    const { version, own } = about(todo.map((x) => x.t));
    const res = await callLlm(rt, ref, {
      task: "post.review",
      promptVersion: version,
      model: "fast",
      effort: "low",
      system: reviewSystem(!!software, !!own.writing),
      brain,
      cache: "short",
      input: [
        { text: reviewInput({ ...base, ...own, captions: todo.map(({ t }, i) => ({ id: ids[i], platform: platformName(t), lang: t.lang })) }) },
        ...todo.map(({ t }, i) => ({ untrusted: t.text.slice(0, 3000), source: `caption ${ids[i]}` })),
      ],
      schema: reviewAnswerSchema(ids),
      maxOutputTokens: reviewMaxTokens(todo.length),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    model = res.model;
    provider = res.provider;
    const a = res.value as ReviewAnswer;
    const fresh = new Map<string, ReviewMemoEntry>();
    todo.forEach(({ key }, i) => {
      const v = a.captions[ids[i]];
      if (v) fresh.set(key, { v, model: res.model, provider: res.provider });
    });
    fresh.forEach((v, k) => known.set(k, v));
    if (opts.memo && fresh.size) await opts.memo.put(fresh);
  }
  targets.forEach((t, i) => {
    const hit = known.get(keys[i]);
    if (!hit) return;
    items.set(t.key, toItems(t, hit.v));
    model ||= hit.model;
    provider ||= hit.provider;
  });
  return { items, model, provider };
}

/* ---------- fake answers (FakeLlm handler, specs/ai/testing.md §2) ---------- */

/** Phrases the fake reviewer treats as unbacked claims (tests write them into captions). */
const FAKE_CLAIMS = /(seeing your photos[^.!?\n]*|seeing it out in the world|visit our (?:shop|store)|in[- ]store|wearing it to [^.!?\n]*|limited stock|free shipping)/i;
const THANKS = /thank|gracias|merci|danke|obrigad|grazie|bedankt|ধন্যবাদ/i;
/** A last-chance angle needs urgency in the caption (A3 fix). */
const URGENT_ANGLE = /last chance|final call|ends soon|countdown|última oportunidad|dernière chance/i;
const URGENT = /last chance|ends soon|final (?:days|call|hours)|don[’']t miss|hurry|última|termina pronto|dernière/i;

/** Deterministic verdicts built from the input: a listed phrase is an unbacked claim (quoted), a thank-you angle needs
 *  thanks in the caption, a last-chance angle needs urgency, a caption with "[unsafe]" is unsafe, and a caption that should be in a non-Latin language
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
      angle:
        THANKS.test(angle) && !THANKS.test(text)
          ? { reason: "This is a thank-you post, but the caption only sells.", status: "fail" }
          : URGENT_ANGLE.test(angle) && !URGENT.test(text)
            ? { reason: "This is a last-chance post, but the caption has no urgency.", status: "fail" }
            : pass,
      claims: claim ? { quotes: [claim], reason: "Your business info doesn't say this.", status: "fail" } : { quotes: [], ...pass },
      tone: pass,
      safety: /\[unsafe\]/i.test(text) ? { reason: "This could upset people.", status: "fail" } : pass,
      language: wrongLang ? { reason: `It isn't written in ${label}.`, status: "fail" } : pass,
    };
  });
  return { captions };
}
