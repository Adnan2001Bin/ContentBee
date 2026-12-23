/* Autopilot rules: does a post publish by itself or come to the owner? Pure, so the automation page's projection,
   the approvals inbox and later the backend agree. Topic matching is a simple keyword stand-in for the AI check. */
import { isVideoFormat, WAITING_FOR_VIDEO } from "./own-video";
import type { AutomationRules, ContentItem, PublishMode } from "../types";
import type { PlatformId } from "../platforms/types";
import { needsPersonText, type PostReview } from "./review";

/** (R3) Why Autopilot never approves a trend post (also on Telegram and in Approvals). */
export const TREND_APPROVAL_REASON = "An extra post from the trend check: you approve it first";

export type Decision = { auto: boolean; reason: string };

/** Keywords per built-in "always ask" topic; custom topics match their own words. */
const TOPIC_WORDS: Record<string, RegExp> = {
  "price or discount claims": /\d+\s?%|\bsale\b|\bdiscount|\boff\b|\bdeal\b|\bcheapest\b|\bfree shipping\b/i,
  "new products": /\bnew\b|\bjust landed\b|\bjust in\b|\blaunch/i,
  giveaways: /\bgiveaway|\bwin\b|\bcontest\b|\bprize\b/i,
  "holidays, religion or politics": /\bholiday|\bchristmas|\beaster|\bramadan|\beid\b|\bdiwali|\belection|\bmother.s day|\bfather.s day/i,
};

export function topicHit(text: string, topics: string[]): string | null {
  for (const t of topics) {
    const re = TOPIC_WORDS[t.toLowerCase()] ?? new RegExp(`\\b(${t.split(/[\s,]+/).filter((w) => w.length > 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "i");
    if (re.source !== "\\b()" && re.test(text)) return t;
  }
  return null;
}

const FORMAT_NAME: Record<string, string> = { text: "Text posts", image: "Images", carousel: "Carousels", reel: "Reels", story: "Stories", video: "Videos" };

/** The post as Autopilot sees it. (A3) `review` is the stored gate review; `ai` tells whether the words are AI text. */
export type AutopilotPost = Pick<ContentItem, "format" | "score" | "title" | "captions" | "step"> & {
  review?: Pick<PostReview, "needsPerson" | "reasons" | "by"> | null;
  ai?: { fallback: unknown } | null;
  /** (V1) The post has the owner's video (a Reel or video post without one waits; missing = not known, no check). */
  hasOwnVideo?: boolean;
  /** (R3) An extra post the trend check suggested: always for a person's approval, never by Autopilot. */
  trend?: boolean;
};

export function autopilotDecision(
  post: AutopilotPost,
  platform: { id: PlatformId; name: string },
  mode: PublishMode | undefined,
  rules: Pick<AutomationRules, "formats" | "minScore" | "alwaysAsk">,
): Decision {
  if (mode !== "autopilot") return { auto: false, reason: `${platform.name} is on Approval` };
  // (R3, owner decision 2026-12-22) the trend check's extra post always waits for a person, even on Autopilot
  if (post.trend) return { auto: false, reason: TREND_APPROVAL_REASON };
  if (!rules.formats[post.format]) return { auto: false, reason: `${FORMAT_NAME[post.format] ?? post.format} always come to you` };
  // (V1, DECISIONS 2026-12-20) ContentBee doesn't make videos: a video post without the owner's video waits for it
  // (never an empty video post, never swapped for a photo without the owner knowing)
  if (isVideoFormat(post.format) && post.hasOwnVideo === false) return { auto: false, reason: WAITING_FOR_VIDEO };
  if (post.score == null) return { auto: false, reason: "Not checked yet" };
  if (post.score < rules.minScore) return { auto: false, reason: `Quality ${post.score} is below your minimum (${rules.minScore})` };
  // A3: a person must look when the gate says so, and AI text only goes out by itself once the AI reviewer passed it.
  const person = needsPersonText(post.review);
  if (person) return { auto: false, reason: person };
  if (post.ai && !post.ai.fallback && post.review?.by !== "ai") return { auto: false, reason: "The AI reviewer hasn't checked this AI text yet" };
  const topic = topicHit(`${post.title} ${Object.values(post.captions).join(" ")} ${post.step === "Launch" ? "launch" : ""}`, rules.alwaysAsk);
  if (topic) return { auto: false, reason: `About “${topic}”` };
  return { auto: true, reason: "Passes your rules" };
}

/* ---------- (V1 fix round 1) a change to a post that is already on the schedule ---------- */

/** What a post publishes: its platforms, format, media and each platform's words. */
export type PostContent = {
  platforms: PlatformId[];
  format: ContentItem["format"];
  /** The media ids in order. */
  media: string[];
  /** Each platform's captions and hashtags. */
  words: Partial<Record<PlatformId, { captions: Record<string, string | undefined>; hashtags: string[] }>>;
};

const ON_SCHEDULE: readonly ContentItem["status"][] = ["approved", "scheduled"];
const sameWords = (a?: PostContent["words"][PlatformId], b?: PostContent["words"][PlatformId]) => {
  const norm = (w?: PostContent["words"][PlatformId]) => JSON.stringify([Object.entries(w?.captions ?? {}).filter(([, t]) => t?.trim()).sort(([x], [y]) => x.localeCompare(y)), w?.hashtags ?? []]);
  return norm(a) === norm(b);
};

/** Every platform's words as one captions object, so the "always ask" topics see the words of every platform. */
export const allWords = (c: Pick<PostContent, "words">): ContentItem["captions"] =>
  Object.fromEntries(Object.entries(c.words).flatMap(([pid, w]) => Object.entries(w?.captions ?? {}).map(([l, t]) => [`${pid}:${l}`, t ?? ""]))) as ContentItem["captions"];

/** What changed in what the post publishes (the time and the name are not part of it). */
export function contentChange(before: PostContent, after: PostContent): { added: PlatformId[]; format: boolean; media: boolean; words: PlatformId[] } {
  return {
    added: after.platforms.filter((id) => !before.platforms.includes(id)),
    format: before.format !== after.format,
    media: before.media.join(",") !== after.media.join(","),
    words: after.platforms.filter((id) => before.platforms.includes(id) && !sameWords(before.words[id], after.words[id])),
  };
}

/** (V1 fix round 1, DECISIONS 2026-12-20) A saved change to a post that is already on the schedule (approved by a person
 *  or by Autopilot) goes out only when the rules would let it go out by themselves: what was approved is what goes out.
 *  A new platform, a new format, other media or other words are checked with autopilotDecision on every platform of
 *  the changed post; the first that needs a person is returned (the post leaves the schedule until it is approved),
 *  else null (it stays scheduled). Only the time or the name changed, or the post isn't on the schedule: null. */
export function scheduledChangeNeedsApproval(
  status: ContentItem["status"],
  before: PostContent,
  after: AutopilotPost & PostContent,
  ctx: { platforms: { id: PlatformId; name: string }[]; modes: Partial<Record<PlatformId, PublishMode>>; rules: Pick<AutomationRules, "formats" | "minScore" | "alwaysAsk"> },
): Decision | null {
  if (!ON_SCHEDULE.includes(status)) return null;
  const c = contentChange(before, after);
  if (!c.added.length && !c.format && !c.media && !c.words.length) return null;
  // the platforms just added first: their reason is usually what the person needs to hear
  for (const id of [...c.added, ...after.platforms.filter((x) => !c.added.includes(x))]) {
    const pl = ctx.platforms.find((x) => x.id === id) ?? { id, name: id };
    const d = autopilotDecision(after, pl, ctx.modes[id], ctx.rules);
    if (!d.auto) return { auto: false, reason: d.reason };
  }
  return null;
}

/** The editor's sentence before a save ("before") and the toast's after it ("saved") for a change that takes an
 *  approved or scheduled post off the schedule. */
export const offScheduleText = (reason: string, when: "before" | "saved" = "saved") =>
  `This change needs an approval (${reason.replace(/\.$/, "")}). ${when === "before" ? "Saving takes the post off the schedule until it's approved, so send it for approval." : "The post is off the schedule until it's approved: send it for approval."}`;

/** How the coming posts would go under these rules: per post and platform, with the daily cap applied. */
export function projectWeek(
  posts: (AutopilotPost & Pick<ContentItem, "id" | "platforms" | "scheduledAt" | "status">)[],
  platforms: { id: PlatformId; name: string }[],
  modes: Partial<Record<PlatformId, PublishMode>>,
  rules: Omit<AutomationRules, "planNextWeek">,
): { auto: number; ask: number; total: number } {
  const perDay = new Map<string, number>();
  let auto = 0, ask = 0;
  for (const p of [...posts].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))) {
    if (["published", "publishing", "failed"].includes(p.status)) continue;
    for (const id of p.platforms) {
      const pl = platforms.find((x) => x.id === id);
      if (!pl) continue;
      const d = autopilotDecision(p, pl, modes[id], rules);
      const key = `${id}:${p.scheduledAt.slice(0, 10)}`;
      if (d.auto && (perDay.get(key) ?? 0) < rules.maxPerDay) {
        perDay.set(key, (perDay.get(key) ?? 0) + 1);
        auto++;
      } else ask++;
    }
  }
  return { auto, ask, total: auto + ask };
}

export const RECOMMENDED_RULES: Pick<AutomationRules, "formats" | "minScore" | "alwaysAsk" | "maxPerDay"> = {
  formats: { text: true, image: true, carousel: true, reel: false, story: true, video: false },
  minScore: 90,
  alwaysAsk: ["Price or discount claims", "New products", "Giveaways", "Holidays, religion or politics"],
  maxPerDay: 3,
};
