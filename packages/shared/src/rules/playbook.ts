/* (R4, owner decision 2026-12-22 "Research 2") The reach playbook: what the strategy and text agents do to give each
   post its best chance of being seen, chosen by code from evidence and always explained. Never a promise: every reason
   says why it is worth trying, and code refuses any text that promises reach, sales or "going viral".

   - Format by evidence: the business's own results (B10 insights, VERIFIED at 5+ posts a side), the page's own insights
     read in its browser (R2, ESTIMATED) and the niche's platform signals (R1, ESTIMATED). Reels made from the owner's
     OWN uploaded videos come first when there are some (the video maker is off: ContentBee never films).
   - First-line hooks: the first line says something concrete within the platform's fold (`text.hookChars`), never
     clickbait or a promise (registry `reach.clickbait` / `reach.promises`), checked by code.
   - Carousels for saves where they fit (a product with 3+ photos of its own), at most one a week from the playbook.
   - A hashtag mix: niche + medium + local, sized against the platform signals when there are some (the hashtags seen on
     top posts and the hashtag pages' numbers); local tags from the workspace's city/country and the market pack, never
     hard-coded; the registry's `broadTags` never.
   - Posting at the audience's online hours: the best-time grid already blends own results with the R2 audience hours;
     the playbook says so in the post's reason.
   - One A/B experiment a week: A9's experiment (rules/learning.ts pickExperiment) is the playbook's experiment; the
     playbook never changes the experiment post.
   - A warning when the posting rhythm drops (app + Telegram, once a week).
   Labels: VERIFIED only from the business's own results with a VERIFIED insight; anything read in the browser is
   ESTIMATED at most; a choice without evidence is a DEFAULT (a sensible starting point). Pure: no I/O. */
import { languageFacts } from "../markets/language-facts";
import { registry } from "../platforms/registry";
import { FORMAT_LABEL, type Format, type PlatformId } from "../platforms/types";
import type { SignalGroup, TrendSignalRow } from "./trends";
import { normalizeHashtag } from "./trend-page";

export type PlaybookLabel = "verified" | "estimated" | "default";
export type PlaybookKind = "format" | "hook" | "carousel" | "hashtags" | "time" | "experiment";
/** One choice the playbook made for a post: what, why (short, with its evidence) and how sure. */
export type PlaybookChoice = { kind: PlaybookKind; what: string; why: string; label: PlaybookLabel };
export type PostPlaybook = { choices: PlaybookChoice[] };

/** Never a promise: reasons end with this when they are about reach. */
export const NOT_PROMISED = "Worth trying; reach isn't promised.";

const fold = (t: string) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const words = (t: string) => fold(t).split(/[^\p{L}\p{N}#%]+/u).filter(Boolean);

/** A phrase of the list found in the text (whole words), or null. */
export function phraseIn(text: string, list: readonly string[] | undefined): string | null {
  if (!list?.length || !text) return null;
  const hay = ` ${words(text).join(" ")} `;
  for (const p of list) {
    const w = words(p).join(" ");
    if (w && hay.includes(` ${w} `)) return p;
  }
  return null;
}

const reach = (lang: string | null | undefined) => (lang ? (languageFacts(lang)?.reach ?? null) : null);

/** A promise nobody can back ("guaranteed", "go viral", "more sales"), or null. Checked in every reason, hook and reply. */
export const promiseIn = (text: string, lang: string | null | undefined) => phraseIn(text, reach(lang)?.promises);
/** Clickbait in a first line ("you won't believe"), or null. */
export const clickbaitIn = (text: string, lang: string | null | undefined) => phraseIn(text, reach(lang)?.clickbait);

/* ---------- labels ---------- */

/** The label of a choice from what backs it: an own VERIFIED result → verified; any browser-read or estimated evidence
 *  → estimated (browser data caps it, R3); nothing → default. */
export function choiceLabel(evidence: readonly { label: "verified" | "estimated" | "ai" | "default"; browser?: boolean }[]): PlaybookLabel {
  if (!evidence.length) return "default";
  if (evidence.some((e) => e.browser)) return "estimated";
  if (evidence.some((e) => e.label === "verified")) return "verified";
  if (evidence.some((e) => e.label === "estimated")) return "estimated";
  return "default";
}

/** A choice as kept: its reason without a promise (that sentence goes; nothing left → code's own default sentence). */
export function cleanChoice(c: PlaybookChoice, lang = "en"): PlaybookChoice {
  const kept = c.why
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim() && !promiseIn(s, lang))
    .join(" ")
    .trim();
  return { ...c, why: (kept || "A sensible starting point until there are numbers to go by.").slice(0, 280) };
}

/* ---------- first-line hooks ---------- */

/** About how many characters show before the platform folds a caption. */
export const hookCharsOf = (platform: string) => (registry.has(platform) ? (registry.manifest(platform as PlatformId).text.hookChars ?? 90) : 90);

/** The caption's first line, hashtags left out. */
export function firstLine(caption: string): string {
  const line = (caption ?? "").split(/\r?\n/).map((l) => l.trim()).find((l) => l.replace(/(^|\s)#[\p{L}\p{M}\p{N}_]+/gu, "").trim()) ?? "";
  return line.replace(/(^|\s)#[\p{L}\p{M}\p{N}_]+/gu, " ").replace(/\s+/g, " ").trim();
}

export type HookProblem = { code: "empty" | "long" | "clickbait" | "promise" | "shouting"; note: string };

/** Code's check of a first line: short enough to show before the fold, and never clickbait, a promise or shouting.
 *  null = a good hook. */
export function hookProblem(caption: string, o: { lang?: string | null; max: number }): HookProblem | null {
  const line = firstLine(caption);
  if (!line) return { code: "empty", note: "The caption has no first line" };
  const bait = clickbaitIn(line, o.lang);
  if (bait) return { code: "clickbait", note: `“${bait}” reads like clickbait` };
  const promise = promiseIn(line, o.lang);
  if (promise) return { code: "promise", note: `“${promise}” promises something nobody can back` };
  const caps = (line.match(/\b\p{Lu}{4,}\b/gu) ?? []).length;
  if (caps >= 2 || /!{2,}/.test(line)) return { code: "shouting", note: "The first line shouts (capitals or “!!”)" };
  if (line.length > o.max) return { code: "long", note: `The first line has ${line.length} characters; about ${o.max} show before “more”` };
  return null;
}

/** The writer's instruction for the first line (prompt `caption-8`). */
export const hookRule = (max: number) =>
  `The first line (the hook) says the most interesting true thing about the post within about ${max} characters: a concrete benefit, a question to the reader or a scene of use. Never clickbait ("you won't believe"), never a promise of reach, sales or results, never capitals or "!!".`;

/* ---------- hashtags: niche + medium + local ---------- */

export type TagSize = "niche" | "medium" | "broad" | "local";
export type TagStats = { posts: number; pageLikes: number | null };

/** What the signals say about each hashtag: on how many top posts it was seen, and its own hashtag page's median likes. */
export function tagStats(rows: readonly Pick<TrendSignalRow, "hashtags">[], groups: readonly Pick<SignalGroup, "kind" | "target" | "medianLikes">[]): Map<string, TagStats> {
  const out = new Map<string, TagStats>();
  for (const r of rows) for (const raw of r.hashtags ?? []) {
    const t = normalizeHashtag(raw);
    if (!t) continue;
    const cur = out.get(t) ?? { posts: 0, pageLikes: null };
    out.set(t, { ...cur, posts: cur.posts + 1 });
  }
  for (const g of groups) {
    if (g.kind !== "hashtag") continue;
    const t = normalizeHashtag(g.target);
    if (!t) continue;
    const cur = out.get(t) ?? { posts: 0, pageLikes: null };
    out.set(t, { ...cur, pageLikes: g.medianLikes });
  }
  return out;
}

/** Thresholds of the size guess (seen on this many top posts, or a hashtag page this busy, makes a tag "medium"). */
export const TAG_SIZE = { mediumPosts: 3, mediumPageLikes: 200 } as const;

/** Local words: the workspace's city and country (and a market pack's own local tags), folded and without spaces. */
export function localWords(region: { city?: string | null; country?: string | null; localTags?: readonly string[] }): string[] {
  const one = (s: string | null | undefined) => fold(s ?? "").replace(/[^\p{L}\p{N}]+/gu, "");
  return [one(region.city), one(region.country), ...(region.localTags ?? []).map(one)].filter((w) => w.length >= 3);
}

/** The local tags a post may use: the city's own tag and the city + the business's kind (#portobakery). */
export function localTags(region: { city?: string | null; country?: string | null; localTags?: readonly string[] }, category = ""): string[] {
  const city = fold(region.city ?? "").replace(/[^\p{L}\p{N}]+/gu, "");
  const kind = fold(category).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)[0] ?? "";
  const out = [city, city && kind ? `${city}${kind}` : "", ...(region.localTags ?? []).map((t) => normalizeHashtag(t))].filter((t) => t && t.length >= 3 && t.length <= 40);
  return [...new Set(out)];
}

/** A tag's size: broad (registry list), local (city/country words), else from the signals (seen on 3+ top posts or a
 *  busy hashtag page → medium; seen less → niche); without signals the owner's picked hashtags are niche, a tag of two
 *  or more words (or 12+ letters) is niche, the rest medium. */
export function tagSize(tag: string, o: { lang?: string | null; local: readonly string[]; stats: ReadonlyMap<string, TagStats>; picks: readonly string[] }): TagSize {
  const t = normalizeHashtag(tag);
  const broad = (reach(o.lang)?.broadTags ?? []).map((x) => normalizeHashtag(x));
  if (!t || broad.includes(t)) return "broad";
  const f = fold(t);
  if (o.local.some((w) => f.includes(w))) return "local";
  const st = o.stats.get(t);
  if (st && (st.posts >= TAG_SIZE.mediumPosts || (st.pageLikes ?? 0) >= TAG_SIZE.mediumPageLikes)) return "medium";
  if (st) return "niche";
  if (o.picks.map((x) => normalizeHashtag(x)).includes(t)) return "niche";
  const parts = tag.replace(/^#+/, "").split(/(?=\p{Lu})|_/u).filter(Boolean).length;
  return parts >= 2 || t.length >= 12 ? "niche" : "medium";
}

export type HashtagMix = { tags: string[]; sizes: Record<string, TagSize>; problems: string[]; choice: PlaybookChoice };

/** The mix for one platform version: the brand's own tags first (at most one when there are 3 slots or fewer, two
 *  otherwise), then one local, one niche and one medium tag, then the rest niche before medium; never a broad tag;
 *  `max` slots (the platform's advised count). Candidates: the AI's tags (already season- and product-checked), the
 *  owner's picked niche hashtags and the local tags. */
export function mixHashtags(i: {
  brand: readonly string[];
  candidates: readonly string[];
  picks: readonly string[];
  local: readonly string[];
  localWords: readonly string[];
  stats: ReadonlyMap<string, TagStats>;
  max: number;
  lang?: string | null;
  /** Whether the signals had data (the label: ESTIMATED with signals, DEFAULT without). */
  signals: boolean;
}): HashtagMix {
  const seen = new Set<string>();
  const out: string[] = [];
  const sizes: Record<string, TagSize> = {};
  const add = (raw: string, size: TagSize) => {
    const word = raw.replace(/^#+/, "").replace(/[^\p{L}\p{M}\p{N}_]/gu, "");
    const k = word.toLowerCase();
    if (!word || seen.has(k) || out.length >= i.max) return false;
    seen.add(k);
    out.push(`#${word}`);
    sizes[`#${word}`] = size;
    return true;
  };
  const size = (t: string) => tagSize(t, { lang: i.lang, local: i.localWords, stats: i.stats, picks: i.picks });
  const brandRoom = i.max <= 3 ? 1 : 2;
  for (const b of i.brand.slice(0, brandRoom)) add(b, "niche");
  const pool = [...i.candidates, ...i.picks, ...i.local].map((t) => ({ t, s: size(t) })).filter((x) => x.s !== "broad");
  const first = (s: TagSize) => pool.find((x) => x.s === s && !seen.has(x.t.replace(/^#+/, "").toLowerCase()));
  for (const s of ["local", "niche", "medium"] as const) {
    const x = first(s);
    if (x) add(x.t, s);
  }
  for (const s of ["niche", "medium", "local"] as const) for (const x of pool.filter((y) => y.s === s)) add(x.t, s);
  const tags = out;
  const problems = checkMix(tags, sizes, { localAvailable: pool.some((x) => x.s === "local") });
  const names = (s: TagSize) => tags.filter((t) => sizes[t] === s && !i.brand.some((b) => b.replace(/^#+/, "").toLowerCase() === t.slice(1).toLowerCase()));
  const parts = [names("niche").length ? `niche ${names("niche").join(" ")}` : "", names("medium").length ? `medium ${names("medium").join(" ")}` : "", names("local").length ? `local ${names("local").join(" ")}` : ""].filter(Boolean);
  const why = i.signals
    ? `A mix of ${parts.join(", ") || "your own tags"}, sized by the hashtags your browser saw on top posts this week. ${NOT_PROMISED}`
    : `A mix of ${parts.join(", ") || "your own tags"}: small niche tags are easier to show up in than huge ones. A sensible default until trend reading has data.`;
  return { tags, sizes, problems, choice: { kind: "hashtags", what: tags.join(" "), why, label: i.signals ? "estimated" : "default" } };
}

/** Code's check of a mix: at least one niche tag, a local one when one was available, no broad tag, not too many. */
export function checkMix(tags: readonly string[], sizes: Readonly<Record<string, TagSize>>, o: { localAvailable: boolean; max?: number }): string[] {
  const p: string[] = [];
  const of = (s: TagSize) => tags.filter((t) => sizes[t] === s).length;
  if (tags.length && !of("niche")) p.push("no_niche");
  if (o.localAvailable && !of("local")) p.push("no_local");
  if (of("broad")) p.push("broad");
  if (o.max !== undefined && tags.length > o.max) p.push("too_many");
  return p;
}

/* ---------- format by evidence ---------- */

export type FormatEvidence = {
  /** Active insights (own results and the browser-read audience): key, label, title, evidence. */
  insights: readonly { key: string; label: "verified" | "estimated" | "ai"; title: string; evidence: string }[];
  /** This week's platform signals (R1). */
  signals: readonly Pick<SignalGroup, "platform" | "title" | "posts" | "formats" | "readAt">[];
  /** The owner's own ready videos not used by any post yet (V1). */
  ownVideos: number;
};

const PLURAL: Record<string, string> = { image: "photos", carousel: "carousels", video: "videos", reel: "Reels", text: "text posts", story: "stories" };

/** The format the evidence favours for these platforms, with its reason, or null when nothing points anywhere.
 *  Order: own results (`format:<f>`), then the browser-read audience (`audience:format:<p>:<f>`), then the niche's
 *  platform signals (a format with 60 %+ of a page's 3+ top posts). */
export function evidenceFormat(platforms: readonly string[], e: FormatEvidence): { format: Format; why: string; label: PlaybookLabel } | null {
  const own = e.insights.find((i) => /^format:/.test(i.key));
  if (own) {
    const f = own.key.split(":")[1] as Format;
    return { format: f, why: `${own.title} (${own.evidence}).`, label: own.label === "verified" ? "verified" : "estimated" };
  }
  const aud = e.insights.find((i) => i.key.startsWith("audience:format:") && platforms.includes(i.key.split(":")[2]));
  if (aud) return { format: aud.key.split(":")[3] as Format, why: `${aud.title} (${aud.evidence}).`, label: "estimated" };
  for (const g of e.signals) {
    if (!platforms.includes(g.platform) || g.posts < 3) continue;
    const top = [...g.formats].sort((a, b) => b.count - a.count)[0];
    if (top && top.count / g.posts >= 0.6) return { format: top.format as Format, why: `${top.count} of the ${g.posts} top posts on ${g.title} were ${PLURAL[top.format] ?? top.format} (from your browser).`, label: "estimated" };
  }
  return null;
}

export type PlaybookSpec = { title: string; at: string; format: Format; platforms?: PlatformId[]; productId: string | null; campaignId?: string | null; plan?: { why: string; experiment?: unknown; trend?: unknown; playbook?: PostPlaybook | null } | null };

export type PlaybookCtx = FormatEvidence & {
  /** The workspace's platforms (a spec without its own uses these). */
  platforms: readonly PlatformId[];
  /** Whether every platform of a spec takes a format (manifest formats, and the browser drivers' on that route). */
  accepts: (platforms: readonly PlatformId[], f: Format) => boolean;
  /** Photos per product (a carousel needs 3+ of the product's own). */
  photos: Readonly<Record<string, number>>;
  /** Whether the grid's hours come from the audience's online hours (R2) for a platform: its insight's title + evidence. */
  audienceHours: Readonly<Partial<Record<string, { title: string; evidence: string }>>>;
  /** The time note when the grid is still the starting guess. */
  timeNote?: string | null;
  fmt: { hour: (h: number) => string };
  lang?: string;
};

/** How many posts of a week the playbook may turn into Reels (own videos) and carousels, and switch by evidence. */
export const PLAYBOOK_LIMITS = { reels: 2, carousels: 1, switches: 2 } as const;

/** The playbook applied to a week's planned posts: formats by evidence (Reels from the owner's own videos first,
 *  a carousel for saves where a product has 3+ photos), and every post's choices with their reasons (hook, time,
 *  format). Campaign posts, the experiment and trend posts keep their format; nothing moves in time (the grid already
 *  holds the audience's hours). Returns the posts and the ids of the own videos to attach (index → media index). */
export function applyPlaybook<T extends PlaybookSpec>(specs: readonly T[], c: PlaybookCtx): { posts: T[]; reelFromVideo: number[] } {
  let reels = 0;
  let carousels = 0;
  let switches = 0;
  const reelFromVideo: number[] = [];
  const posts = specs.map((spec, idx) => {
    const platforms = (spec.platforms?.length ? spec.platforms : c.platforms) as PlatformId[];
    const locked = !!spec.campaignId || !!spec.plan?.experiment || !!spec.plan?.trend;
    const choices: PlaybookChoice[] = [];
    let format = spec.format;
    const ev = evidenceFormat(platforms, c);
    if (!locked && c.ownVideos > reels && reels < PLAYBOOK_LIMITS.reels && format !== "reel" && c.accepts(platforms, "reel") && (!ev || ev.format === "reel" || ev.format === "video")) {
      format = "reel";
      reels++;
      reelFromVideo.push(idx);
      choices.push({ kind: "format", what: "reel", why: `A Reel made from your own video (you have ${c.ownVideos} not used yet).${ev ? ` ${ev.why}` : ""}`, label: ev ? ev.label : "default" });
    } else if (!locked && ev && ev.format !== format && switches < PLAYBOOK_LIMITS.switches && ev.format !== "reel" && ev.format !== "video" && ev.format !== "story" && c.accepts(platforms, ev.format) && !(ev.format === "carousel" && (c.photos[spec.productId ?? ""] ?? 0) < 2)) {
      format = ev.format;
      switches++;
      choices.push({ kind: "format", what: format, why: `${FORMAT_LABEL[format]}: ${ev.why}`, label: ev.label });
    } else if (!locked && format === "image" && carousels < PLAYBOOK_LIMITS.carousels && (c.photos[spec.productId ?? ""] ?? 0) >= 3 && c.accepts(platforms, "carousel")) {
      format = "carousel";
      carousels++;
      choices.push({ kind: "carousel", what: "carousel", why: `A carousel of the product's ${c.photos[spec.productId ?? ""]} photos gives people a reason to swipe and save it for later. A sensible default to try.`, label: "default" });
    } else if (ev && ev.format === format) {
      choices.push({ kind: "format", what: format, why: `${FORMAT_LABEL[format]}: ${ev.why}`, label: ev.label });
    }
    const hour = Number(spec.at.slice(11, 13));
    const aud = platforms.map((p) => ({ p, a: c.audienceHours[p] })).find((x) => x.a);
    if (aud?.a) choices.push({ kind: "time", what: c.fmt.hour(hour), why: `Set for ${c.fmt.hour(hour)}: ${aud.a.title.charAt(0).toLowerCase()}${aud.a.title.slice(1)} (${aud.a.evidence}).`, label: "estimated" });
    else if (c.timeNote) choices.push({ kind: "time", what: c.fmt.hour(hour), why: c.timeNote, label: "default" });
    const max = Math.min(...platforms.map(hookCharsOf));
    choices.push({ kind: "hook", what: `${max}`, why: `The first line says what matters within about ${max} characters, before the “more” fold. No clickbait, no promises.`, label: "default" });
    const kept = choices.map((x) => cleanChoice(x, c.lang));
    return { ...spec, format, plan: { ...(spec.plan ?? { why: "", by: "rules" }), playbook: { choices: kept } } } as T;
  });
  return { posts, reelFromVideo };
}

/** Adds (or replaces) one kind of choice on a post's playbook (the writer adds the hashtag mix and the hook it got). */
export function withChoice(p: PostPlaybook | null | undefined, c: PlaybookChoice): PostPlaybook {
  return { choices: [...(p?.choices ?? []).filter((x) => x.kind !== c.kind), c] };
}

/** The playbook line the app and Telegram show ("Reach playbook: Reel from your video · hashtag mix · first line"). */
export function playbookSummary(p: PostPlaybook | null | undefined): string | null {
  if (!p?.choices.length) return null;
  const name: Record<PlaybookKind, string> = { format: "format by evidence", hook: "a strong first line", carousel: "a carousel for saves", hashtags: "a niche + medium + local hashtag mix", time: "your audience's hours", experiment: "this week's experiment" };
  return `Reach playbook: ${[...new Set(p.choices.map((c) => (c.kind === "format" && c.what === "reel" ? "a Reel from your own video" : c.kind === "time" && c.label === "default" ? "a common good time" : name[c.kind])))].join(" · ")}`;
}

/* ---------- the posting rhythm ---------- */

export type RhythmInput = {
  now: number;
  /** When each of the last 35 days' posts went out (ms). */
  published: readonly number[];
  /** Posts waiting to go out in the next 7 days (approved, scheduled, in review). */
  upcoming: number;
};
export type Rhythm = { drop: boolean; last7: number; usual: number; upcoming: number };

/** The usual weekly count is the average of the four weeks before the last one; a drop is a last week at half of it or
 *  less while the coming week isn't making up for it either. Needs a usual of 2+ a week (a new or rare poster gets no
 *  warning). */
export function rhythmCheck(i: RhythmInput): Rhythm {
  const day = 864e5;
  const last7 = i.published.filter((t) => t > i.now - 7 * day && t <= i.now).length;
  const before = i.published.filter((t) => t <= i.now - 7 * day && t > i.now - 35 * day).length;
  const usual = Math.round((before / 4) * 10) / 10;
  const drop = usual >= 2 && last7 <= usual / 2 && i.upcoming < usual / 2;
  return { drop, last7, usual, upcoming: i.upcoming };
}

/** The warning (app + Telegram). Facts only, a way out, no promise. */
export function rhythmText(r: Rhythm, num: (n: number) => string = String): string {
  const posts = (n: number) => `${num(n)} ${n === 1 ? "post" : "posts"}`;
  return `Your posting slowed down: ${posts(r.last7)} went out in the last 7 days, and you usually post about ${num(Math.round(r.usual))} a week. ${r.upcoming ? `Only ${posts(r.upcoming)} ${r.upcoming === 1 ? "is" : "are"} lined up for the next 7 days.` : "Nothing is lined up for the next 7 days."} Posting steadily helps people keep seeing you (never a promise): plan the week or approve the posts that are waiting.`;
}

/** The audit action that keeps the warning to once a week. */
export const RHYTHM_ACTION = "playbook.rhythm";
