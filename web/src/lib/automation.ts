/* Autopilot rules: does a post publish by itself or come to the owner? Pure, so the automation page's projection,
   the approvals inbox and later the backend agree. Topic matching is a simple keyword stand-in for the AI check. */
import type { AutomationRules, ContentItem, PublishMode } from "@/mocks/types";
import type { PlatformId } from "@/platforms/types";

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

export function autopilotDecision(
  post: Pick<ContentItem, "format" | "score" | "title" | "captions" | "step">,
  platform: { id: PlatformId; name: string },
  mode: PublishMode | undefined,
  rules: Pick<AutomationRules, "formats" | "minScore" | "alwaysAsk">,
): Decision {
  if (mode !== "autopilot") return { auto: false, reason: `${platform.name} is on Approval` };
  if (!rules.formats[post.format]) return { auto: false, reason: `${FORMAT_NAME[post.format] ?? post.format} always come to you` };
  if (post.score == null) return { auto: false, reason: "Not checked yet" };
  if (post.score < rules.minScore) return { auto: false, reason: `Quality ${post.score} is below your minimum (${rules.minScore})` };
  const topic = topicHit(`${post.title} ${Object.values(post.captions).join(" ")} ${post.step === "Launch" ? "launch" : ""}`, rules.alwaysAsk);
  if (topic) return { auto: false, reason: `About “${topic}”` };
  return { auto: true, reason: "Passes your rules" };
}

/** How the coming posts would go under these rules: per post and platform, with the daily cap applied. */
export function projectWeek(
  posts: Pick<ContentItem, "id" | "format" | "score" | "title" | "captions" | "step" | "platforms" | "scheduledAt" | "status">[],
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
