/* The AI half of the quality gate (A3, specs/ai/architecture.md §10.3–§10.4): what the AI reviewer found, how it joins
   the hard rules and the fact rules into one score with reasons, the "needs a person" flag, and the code-only checks
   the reviewer builds on (the caption's script against its language, near copies of recent posts). Pure, so the API,
   the worker, the mock and the editor agree. */
import type { PlatformId } from "../platforms/types";
import { languages } from "../markets/languages";
import type { CheckStatus, QualityCheck } from "../types";
import type { AiFallback } from "./captions";
import { scriptsOf } from "./captions";
import { withoutAddresses } from "./facts";
import { qualityScore } from "./quality";
import type { CapScope } from "./ai";

/** What one review check is about. `copy`, `photo` and the script part of `language` are decided by code (`photo`:
 *  (A8 re-test 3) a caption describing the product's photo, never the AI model's answer; a tip, never a failure). */
export type ReviewKind = "angle" | "claims" | "tone" | "safety" | "language" | "copy" | "photo";

/** One finding for one platform version and caption language. */
export type ReviewItem = { platform: PlatformId; lang: string; kind: ReviewKind; status: CheckStatus; note: string };

/** The review stored with a gate run (`quality_runs.review`) and shown on the post. */
export type PostReview = {
  /** "ai": the AI reviewer checked it; "rules": only code checked it (the AI was off, over budget or down). */
  by: "ai" | "rules";
  at: string;
  /** One line per kind, worst first, in the same shape as the hard checks (what the UI and Telegram show). */
  checks: QualityCheck[];
  items: ReviewItem[];
  /** A person must look before it goes out (a failed check after the regenerations, or an unsafe one). Autopilot never
   *  publishes it. */
  needsPerson: boolean;
  /** Why, in plain words (empty when it passed). */
  reasons: string[];
  /** How many times the text engine wrote it (1 = first try; at most 3: two regenerations). 0 = a person wrote it. */
  tries: number;
  /** The captions it checked (`captionsHash`): when they change, the review is run again. */
  textHash: string;
  model?: string;
  promptVersion?: string;
  /** With `by: "rules"`: why the AI reviewer didn't run. */
  unavailable?: AiFallback | null;
  capScope?: CapScope | null;
};

export const REVIEW_LABEL: Record<ReviewKind, string> = {
  angle: "Fits what the post is about",
  claims: "Only claims your business info backs",
  tone: "Tone matches your brand",
  safety: "Safe to post",
  language: "Written in the right language",
  copy: "Not a copy of a recent post",
  photo: "About the product, not its photo",
};
const ORDER: ReviewKind[] = ["safety", "claims", "angle", "language", "copy", "photo", "tone"];
const rank = (s: CheckStatus) => (s === "fail" ? 2 : s === "warn" ? 1 : 0);

/** The captions of every platform version as one stable fingerprint (sorted; whitespace at the ends ignored). */
export function captionsHash(versions: Partial<Record<string, Record<string, string>>>): string {
  const flat = Object.keys(versions)
    .sort()
    .flatMap((pid) =>
      Object.keys(versions[pid] ?? {})
        .sort()
        .filter((l) => (versions[pid]?.[l] ?? "").trim())
        .map((l) => `${pid}|${l}|${(versions[pid]![l] ?? "").trim()}`),
    )
    .join("\n");
  // FNV-1a, 2 × 32 bits: enough to notice a change, the same in Node and the browser.
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < flat.length; i++) {
    const c = flat.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

/** The items as one check per kind (the worst status; notes of the failing ones, with their platform and language).
 *  (A9) Tone is not listed here: it shows once, on the gate's tone line, where code decides (`toneCheck`, `aiToneFor`). */
export function reviewChecks(items: ReviewItem[], name: (id: PlatformId) => string): QualityCheck[] {
  const kinds = ORDER.filter((k) => k !== "tone" && items.some((i) => i.kind === k));
  const many = new Set(items.map((i) => `${i.platform}|${i.lang}`)).size > 1;
  return kinds
    .map((k) => {
      const of = items.filter((i) => i.kind === k);
      const worst = of.reduce<CheckStatus>((w, i) => (rank(i.status) > rank(w) ? i.status : w), "pass");
      const bad = of.filter((i) => i.status === worst && worst !== "pass" && i.note.trim());
      const notes = [...new Set(bad.map((i) => (many ? `${name(i.platform)} · ${langName(i.lang)}: ${i.note.trim()}` : i.note.trim())))];
      return { label: REVIEW_LABEL[k], status: worst, ...(notes.length ? { note: notes.slice(0, 3).join(" ") } : {}) };
    })
    .sort((x, y) => rank(y.status) - rank(x.status));
}

const langName = (l: string) => (languages.has(l) ? languages.get(l).name : l);

/** Why a person must look: the failed checks' notes (and every unsafe finding). */
export function reviewReasons(items: ReviewItem[], name: (id: PlatformId) => string): string[] {
  const bad = items.filter((i) => i.status === "fail");
  return [...new Set(bad.map((i) => `${REVIEW_LABEL[i.kind]}: ${i.note.trim() || "see the checks"}${new Set(items.map((x) => `${x.platform}|${x.lang}`)).size > 1 ? ` (${name(i.platform)}, ${langName(i.lang)})` : ""}`))].slice(0, 5);
}

/** The whole gate's score: the hard and fact checks of the worst platform plus the review's checks. */
export function gateScore(ruleChecks: QualityCheck[], review: Pick<PostReview, "checks"> | null): number {
  return qualityScore([...ruleChecks, ...(review?.checks ?? [])]);
}

/** The rows one gate run shows (stored as the run's checks): the worst platform's rule checks, then the review's.
 *  (I1 fix round 1) With the image engine off, Approvals' Details show a stored run with its rule rows made again on
 *  the post as it is now (so an older run's engine rows, a template card or a ratio, never show on a post that uses
 *  the owner's photos) and its stored review rows. */
export function gateRunChecks(rule: { checks: QualityCheck[] }[], review: Pick<PostReview, "checks"> | null): { score: number; checks: QualityCheck[] } {
  const scored = rule.map((g) => ({ ...g, total: gateScore(g.checks, review) }));
  const worst = scored.reduce<(typeof scored)[number] | null>((w, g) => (!w || g.total < w.total ? g : w), null);
  const plain = (c: QualityCheck): QualityCheck => ({ label: c.label, status: c.status, ...(c.note ? { note: c.note } : {}) });
  return { score: worst ? worst.total : gateScore([], review), checks: [...(worst?.checks ?? []).map(plain), ...(review?.checks ?? []).map(plain)] };
}

/** (A9) The AI reviewer's tone verdict for one platform version, for the gate's one tone line: its worst tone item
 *  and that item's note, only while the review still matches the captions (`versions`: every version's captions). */
export function aiToneFor(review: Pick<PostReview, "textHash" | "items"> | null | undefined, platform: string, versions: Partial<Record<string, Record<string, string>>>): { status: CheckStatus; note: string } | null {
  if (!review || !reviewFresh(review, versions)) return null;
  const tone = review.items.filter((i) => i.kind === "tone" && i.platform === platform);
  const bad = tone.find((i) => i.status !== "pass");
  return bad ? { status: bad.status === "fail" ? "warn" : bad.status, note: bad.note } : tone.length ? { status: "pass", note: "" } : null;
}

/** Whether the review still matches these captions (a person's edit after it makes it stale). */
export const reviewFresh = (review: Pick<PostReview, "textHash"> | null | undefined, versions: Partial<Record<string, Record<string, string>>>) => !!review && review.textHash === captionsHash(versions);

/* ---------- code-only checks ---------- */

/** Letters of the caption by script: the language's own script must be most of them (a brand name in another script is
 *  fine). Languages that share a script (English and Spanish) can't be told apart here; the AI reviewer does that. */
export function scriptCheck(text: string, lang: string): { ok: boolean; note: string } {
  if (!languages.has(lang)) return { ok: true, note: "" };
  const want = scriptsOf(languages.get(lang).native);
  if (!want.size) return { ok: true, note: "" };
  let mine = 0;
  let all = 0;
  for (const ch of withoutAddresses(text)) {
    if (!/\p{L}/u.test(ch)) continue;
    all++;
    if ([...scriptsOf(ch)].some((x) => want.has(x))) mine++;
  }
  if (all < 4 || mine / all >= 0.5) return { ok: true, note: "" };
  return { ok: false, note: `This caption isn't written in ${languages.get(lang).name}.` };
}

const words = (t: string) => t.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
function shingles(t: string, n = 3): Set<string> {
  const w = words(t);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}

/** Word-shingle similarity (Jaccard over 3-word runs), 0–1. Short texts (under 6 words) count as different. */
export function similarity(a: string, b: string): number {
  if (words(a).length < 6 || words(b).length < 6) return 0;
  const x = shingles(a);
  const y = shingles(b);
  let both = 0;
  for (const s of x) if (y.has(s)) both++;
  const any = x.size + y.size - both;
  return any ? both / any : 0;
}

/** Near-copy thresholds: at or above `fail` the caption is the same post again; above `warn` too close. */
export const NEAR_COPY = { fail: 0.6, warn: 0.4 } as const;

/** The most similar recent caption (the last 30 posts' captions), with how similar. */
export function nearCopy(text: string, recent: { title: string; text: string }[]): { title: string; score: number } | null {
  let best: { title: string; score: number } | null = null;
  for (const r of recent) {
    const sc = similarity(text, r.text);
    if (!best || sc > best.score) best = { title: r.title, score: sc };
  }
  return best && best.score > NEAR_COPY.warn ? best : null;
}

/** The copy check for one caption. */
export function copyItem(text: string, recent: { title: string; text: string }[]): { status: CheckStatus; note: string } {
  const hit = nearCopy(text, recent);
  if (!hit) return { status: "pass", note: "" };
  const pct = Math.round(hit.score * 100);
  return hit.score >= NEAR_COPY.fail ? { status: "fail", note: `Almost the same as “${hit.title}” (${pct}% alike). Say something new.` } : { status: "warn", note: `Close to “${hit.title}” (${pct}% alike).` };
}

/** The short line Telegram and the inbox show when a person must look. */
export function needsPersonText(review: Pick<PostReview, "needsPerson" | "reasons"> | null | undefined): string | null {
  if (!review?.needsPerson) return null;
  return `Needs a person: ${review.reasons[0] ?? "the AI reviewer found a problem"}`;
}

/** The sentence shown when only code checked the text. */
export function reviewUnavailableText(why: AiFallback | null | undefined): string {
  if (why === "cap") return "The AI reviewer didn't check this: the AI budget is used up. The rule checks still ran.";
  if (why === "off") return "The AI reviewer is off, so only the rule checks ran.";
  return "The AI reviewer couldn't be reached, so only the rule checks ran.";
}

/* ---------- what the editor says (A3 browser-test fixes) ---------- */

/** The editor's quality summary (header and "Ready to go"): the rule checks' failures and tips, and the AI review while
 *  it is fresh. A review that wants a person wins over "All good" (the header never says "Ready to send" while the
 *  review says "Needs a person"). */
export function gateHeadline(o: { fails: number; warns: number; review: Pick<PostReview, "needsPerson"> | null }): { short: string; long: string; tone: "ok" | "warn" | "danger" } {
  if (o.fails) return { short: `${o.fails} to fix`, long: `${o.fails === 1 ? "1 thing" : `${o.fails} things`} to fix before it can be sent`, tone: "danger" };
  if (o.review?.needsPerson) return { short: "Needs a person", long: "The AI reviewer wants a person to look before it goes out. You can still send it for approval.", tone: "warn" };
  if (o.warns) return { short: `${o.warns} tip${o.warns > 1 ? "s" : ""}`, long: "Ready to send. A few tips could help it do better.", tone: "warn" };
  return { short: "All good", long: "Ready to send", tone: "ok" };
}

/** How many writes it took, said truthfully: "Written 3 times to pass" only when it passed. */
export function triesText(review: Pick<PostReview, "tries" | "needsPerson" | "by"> | null | undefined): string | null {
  if (!review || review.tries < 2) return null;
  if (review.needsPerson) return `Written ${review.tries} times, still needs a person`;
  return review.by === "ai" ? `Written ${review.tries} times to pass` : `Written ${review.tries} times`;
}

/** (A3 fix) The caption copies the business brain's customer description ("every customer who shops with us from their
 *  phone in the evening"): the audience is context for the writer, never caption text. Returns the copied run of words
 *  (two or more shared 4-word runs), or null. Word-based, so it works in every language. */
export function audienceCopy(text: string, audience: string): string | null {
  const a = words(audience);
  if (a.length < 4) return null;
  const t = words(text);
  const runs = new Set<string>();
  for (let i = 0; i + 4 <= a.length; i++) runs.add(a.slice(i, i + 4).join(" "));
  let first = -1;
  let last = -1;
  let hits = 0;
  for (let i = 0; i + 4 <= t.length; i++) {
    if (!runs.has(t.slice(i, i + 4).join(" "))) continue;
    hits++;
    if (first < 0) first = i;
    last = i + 4;
  }
  return hits >= 2 ? t.slice(first, last).join(" ") : null;
}
