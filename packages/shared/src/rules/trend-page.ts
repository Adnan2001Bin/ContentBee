/* (R1) The page-side part of trend reading: what a page shows that means "stop now", and what is kept of a public post
   (mentions removed, short, hashtags normalised). No imports: the extension's driver bundle runs this inside the
   platform's page (a unit test checks PAGE_LIMITS against TREND_HARD in browser-protocol). */

/** The longest kept caption snippet, hashtags per post and sound name (same as TREND_HARD). */
export const PAGE_LIMITS = { snippet: 150, hashtags: 15, sound: 80 } as const;

/** A hashtag as stored: no "#", lower case, letters/digits/"_" only (any script), at most 50 characters. "" = not one. */
export function normalizeHashtag(raw: string): string {
  const s = raw.trim().replace(/^#+/, "").toLocaleLowerCase();
  if (!s || s.length > 50 || !/^[\p{L}\p{M}\p{N}_]+$/u.test(s)) return "";
  return s;
}

/** What a page shows that means "stop now" (checked by the extension's drivers before and after every page). Lower case,
 *  English platform UI (the drivers stop on other languages anyway). */
export const STOP_SIGNS = {
  urls: [/\/challenge\//, /\/checkpoint\//, /\/accounts\/suspended/, /\/accounts\/login/, /\/login\/?(\?|$)/, /\/login\.php/, /\/uas\/login/, /\/authwall/, /\/two_factor/, /\/disabled\//],
  texts: [
    "try again later",
    "we restrict certain activity",
    "we limit how often",
    "help us confirm it's you",
    "help us confirm it’s you",
    "confirm it's you",
    "confirm it’s you",
    "your account has been suspended",
    "your account has been disabled",
    "you're temporarily blocked",
    "you’re temporarily blocked",
    "temporarily blocked",
    "unusual activity",
    "suspicious activity",
    "we suspended your account",
    "action blocked",
    "log in to see photos and videos",
    "log in to continue",
    "you must log in to continue",
    // (LI1)
    "quick security check",
    "account has been restricted",
    "temporarily restricted your account",
    "access to your account has been",
  ],
} as const;

/** Which stop sign (if any) a page shows: from its URL and the text of its dialogs and headings (the drivers pass only
 *  those, so a post's caption that happens to say "try again later" doesn't stop anything). */
export function stopSign(url: string, text: string): string | null {
  for (const re of STOP_SIGNS.urls) if (re.test(url)) return `url:${re.source.replace(/\\/g, "").slice(0, 30)}`;
  const t = text.toLowerCase();
  for (const s of STOP_SIGNS.texts) if (t.includes(s)) return `text:${s}`;
  return null;
}

/** "@someone" anywhere in public text becomes "@…" (people's names are not kept). */
export const stripMentions = (s: string) => s.replace(/(^|[^\p{L}\p{M}\p{N}_])@[\p{L}\p{M}\p{N}_.]+/gu, "$1@…");
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The kept caption: mentions removed, one line, at most PAGE_LIMITS.snippet characters. */
export function cleanSnippet(raw: string): string {
  const s = oneLine(stripMentions(raw ?? ""));
  return s.length > PAGE_LIMITS.snippet ? `${s.slice(0, PAGE_LIMITS.snippet - 1).trimEnd()}…` : s;
}

/** The hook: the caption's opening (its first line or sentence), at most 80 characters. */
export function hookOf(caption: string): string {
  const first = (caption ?? "").split(/\n/).map((l) => l.trim()).find(Boolean) ?? "";
  const sentence = oneLine(stripMentions(first)).split(/(?<=[.!?])\s/)[0] ?? "";
  const words = sentence.replace(/(^|\s)#[\p{L}\p{M}\p{N}_]+/gu, " ").trim();
  return words.length > 80 ? `${words.slice(0, 79).trimEnd()}…` : words;
}

/** The sound's name only: "username · Original audio" becomes "Original audio" (a person's name isn't kept). */
export function cleanSound(raw: string | null | undefined): string | undefined {
  const s = oneLine(raw ?? "");
  if (!s) return undefined;
  if (/original (audio|sound)/i.test(s)) return "Original audio";
  return s.length > PAGE_LIMITS.sound ? s.slice(0, PAGE_LIMITS.sound) : s;
}

/** The hashtags of a caption (normalised, unique, at most PAGE_LIMITS.hashtags). */
export function hashtagsIn(caption: string): string[] {
  const out: string[] = [];
  for (const m of (caption ?? "").matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu)) {
    const h = normalizeHashtag(m[1]);
    if (h && !out.includes(h)) out.push(h);
    if (out.length >= PAGE_LIMITS.hashtags) break;
  }
  return out;
}

