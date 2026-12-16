/* What the bot says around the chat agent (A6, specs/ai/architecture.md §20): code writes every confirmation, refusal
   and fact, in the member's interface language (texts per interface language from the language registry's `ui`
   languages; English is the only one today, and a language without its own texts uses English). The model's own
   words appear only in a short reply that code checked. */
import { languages } from "../markets/languages";
import type { PostPlan } from "./strategy";
import { planFallbackText } from "./strategy";

export type ChatTexts = {
  help: string;
  clarify: string;
  notPossible: string;
  automation: string;
  automationLink: string;
  approveButtons: string;
  nothingToApprove: string;
  askPost: string;
  confirm: (title: string, when: string, what: string) => string;
  yes: string;
  no: string;
  cancelled: string;
  newImageSoon: string;
  openPost: string;
  created: (title: string, when: string, writing: boolean) => string;
  past: string;
  moved: (title: string, when: string) => string;
  keep: (time: string) => string;
  notCaptionLanguage: (name: string) => string;
  slowDown: string;
  noChange: string;
  /** What a role without "edit" can still ask here. */
  roleCan: (role: string) => string;
  explain: (o: { title: string; when: string; plan: PostPlan | null; quality: string }) => string;
  what: Record<"edit_post" | "new_image" | "change_time" | "explain", (o: { change?: string; when?: string }) => string>;
};

const EN: ChatTexts = {
  help: "You can ask me to change a post (“make it shorter”), move it (“post it at 9 pm”), add a post (“a post about the new scarves tomorrow”), say why a post was planned, or how last week went.",
  clarify: "I'm not sure what you mean.",
  notPossible: "I can't do that here.",
  automation: "Automation settings (pausing posts, approval rules, Autopilot and asking for new content) stay in the app.",
  automationLink: "Open automation",
  approveButtons: "Approving and rejecting stay with the buttons, so a person always decides. Here is the post:",
  nothingToApprove: "Nothing is waiting for approval right now.",
  askPost: "Which post do you mean?",
  confirm: (title, when, what) => `Do you mean “${title}” (${when})? I'll ${what}.`,
  yes: "✅ Yes, do it",
  no: "✖️ No",
  cancelled: "Okay, nothing changed.",
  newImageSoon: "Making new images with the AI comes soon. For now you can change the photo in the app.",
  openPost: "Open the post",
  created: (title, when, writing) =>
    writing ? `📝 Added “${title}” for ${when}. The AI is writing it now; it will wait as a draft in ContentBee for you to check and send for approval.` : `📝 Added “${title}” for ${when} as a draft with a simple caption. Check it in ContentBee and send it for approval.`,
  past: "That time has already passed. Pick a later time.",
  moved: (title, when) => `🕒 Moved “${title}” to ${when}.`,
  keep: (time) => `↩️ Keep ${time}`,
  notCaptionLanguage: (name) => `${name} isn't one of your caption languages yet. Add it in the app (Business brain → Brand kit), then I can write it.`,
  slowDown: "You're sending messages faster than I can keep up. Wait a minute, then try again.",
  noChange: "I couldn't make a different version of this caption, so nothing changed. Try saying what to change, or edit it in the app.",
  roleCan: (role) => (role === "approver" ? "You can approve or reject with the buttons, ask why a post was planned, or how last week went." : "You can ask why a post was planned, or how last week went."),
  explain: ({ title, when, plan, quality }) =>
    [
      `💡 “${title}” · ${when}`,
      plan?.why ? `Why this post: ${plan.why}` : "There's no saved reason for this post: it was made by hand, not planned.",
      plan?.by === "rules" && plan.fallback ? planFallbackText(plan.fallback) : "",
      quality,
    ]
      .filter(Boolean)
      .join("\n"),
  what: {
    edit_post: ({ change }) => `change it: “${change ?? ""}”`,
    new_image: () => "look for a new image",
    change_time: ({ when }) => `move it to ${when ?? ""}`,
    explain: () => "say why it was planned",
  },
};

const TEXTS: Record<string, ChatTexts> = { en: EN };

/** The texts for the interface language (English when it has none of its own). */
export function chatTexts(ui: string): ChatTexts {
  return TEXTS[ui] ?? (languages.has(ui) && TEXTS[languages.get(ui).code]) ?? EN;
}

/* ---------- a per-chat limit on AI messages (one API process; B12 moves it to Redis with the others) ---------- */

export const CHAT_LIMITS = { perMinute: 6, perHour: 40 } as const;

/** True when the chat may send another AI message now (and counts it). `times` is the chat's recent message times. */
export function chatAllowed(times: number[], now: number, limits: { perMinute: number; perHour: number } = CHAT_LIMITS): boolean {
  while (times.length && times[0] <= now - 3_600_000) times.shift();
  const lastMinute = times.filter((t) => t > now - 60_000).length;
  if (lastMinute >= limits.perMinute || times.length >= limits.perHour) return false;
  times.push(now);
  return true;
}
