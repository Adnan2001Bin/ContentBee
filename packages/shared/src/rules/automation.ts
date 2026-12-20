/* Autopilot rules: does a post publish by itself or come to the owner? Pure, so the automation page's projection,
   the approvals inbox and later the backend agree. Topic matching is a simple keyword stand-in for the AI check. */
import { isVideoFormat, WAITING_FOR_VIDEO } from "./own-video";
import type { AutomationRules, ContentItem, PublishMode } from "../types";
import type { PlatformId } from "../platforms/types";
import { needsPersonText, type PostReview } from "./review";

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
};

export function autopilotDecision(
  post: AutopilotPost,
  platform: { id: PlatformId; name: string },
  mode: PublishMode | undefined,
  rules: Pick<AutomationRules, "formats" | "minScore" | "alwaysAsk">,
): Decision {
  if (mode !== "autopilot") return { auto: false, reason: `${platform.name} is on Approval` };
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

/** How the coming posts would go under these rules: per post and platform, with the daily cap applied. */
export function projectWeek(
  posts: (AutopilotPost & Pick<ContentItem, "id" | "platforms" | "scheduledAt" | "status">)[],
  platforms: { id: PlatformId; name: string }[],
  modes: Partial<Record<PlatformId, PublishMode>>,
  rules: AutomationRules,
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
