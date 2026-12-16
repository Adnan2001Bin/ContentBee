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
  /* (A6 fix) Every other bot string of the conversation (linking, taps, the rule-based reading, the queue). */
  howToLink: string;
  badCode: string;
  tooManyCodes: string;
  privateOnly: string;
  linkedTo: (names: string) => string;
  linked: (workspace: string, who: string, role: string) => string;
  buttonGone: string;
  notLinked: string;
  roleCant: (role: string) => string;
  alreadyAnswered: string;
  somethingWrong: string;
  /** The queue gave up on a message before it changed anything. */
  failed: string;
  /** A message whose run had started changing something and didn't finish (never run twice). */
  unfinished: string;
  confirmed: string;
  approved: (title: string, when: string, platforms: string) => string;
  approvedDone: string;
  rejectWhy: string;
  rejecting: string;
  tellWhy: string;
  rejected: (title: string, reason: string) => string;
  rejectedDone: (reason: string) => string;
  editAsk: (title: string) => string;
  editWaiting: string;
  editToast: string;
  newImageLine: (score: string) => string;
  newImageDone: string;
  videoInApp: string;
  videoLink: string;
  videoDone: string;
  whenOut: string;
  pickInApp: string;
  openInApp: string;
  pickingTime: string;
  undone: string;
  retrying: string;
  retryingDone: string;
  openQueue: string;
  secureLink: string;
  secureLinkLabel: string;
  linkSent: string;
  snoozed: string;
  nothingWaiting: string;
  approverOnly: (role: string) => string;
  pastToday: string;
  inLanguage: (name: string, caption: string) => string;
  writingCaption: (title: string) => string;
  fullReport: string;
  /** (A6 fix) A model's sentence with one of these (lowercase) is dropped: it promises something code didn't do or
   *  offers what the app doesn't have (sales or order data). */
  noPromise: string[];
  /** (A6 fix) The posts a reply is about, written by code from their titles and times. */
  postChoices: (lines: string[]) => string;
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
  howToLink: "👋 Hi! I'm the ContentBee bot. To get your posts here, open ContentBee → Telegram, tap “Link Telegram” and send me the code you see there (it looks like BEE-AB12CD).",
  badCode: "That code didn't work. Codes last 10 minutes and work once. Get a new one in ContentBee → Telegram.",
  tooManyCodes: "Too many codes that didn't work. Wait 10 minutes, then get a new code in the app.",
  privateOnly: "I only work in a private chat. Open a chat with me and send your code there.",
  linkedTo: (names) => `You're linked to ${names}. Tap the buttons under a post to approve, reject or change it. To change the last post, just type, e.g. “make it shorter”, “add the price” or “post it at 9 pm”.`,
  linked: (workspace, who, role) => `✅ Linked to ${workspace} as ${who} (${role}). Posts that need you will arrive here. Tap the buttons under a post to approve, reject or change it. To change the last post, just type, e.g. “make it shorter”, “add the price” or “post it at 9 pm”.`,
  buttonGone: "That button no longer works.",
  notLinked: "This chat isn't linked any more. Link it again in the app.",
  roleCant: (role) => `As ${role.toLowerCase()} you can't do that. Ask the owner.`,
  alreadyAnswered: "That was already answered.",
  somethingWrong: "Something went wrong. Try again in a moment.",
  failed: "Sorry, I couldn't work on your last message. Nothing changed. Try again in a moment.",
  unfinished: "Sorry, something went wrong while I was working on your last message. Check the post in ContentBee before you try again.",
  confirmed: "✅ Confirmed",
  approved: (title, when, platforms) => `👍 Done. “${title}” will publish ${when} on ${platforms}.`,
  approvedDone: "✅ Approved by you",
  rejectWhy: "What was wrong? Your answer teaches the AI for next time.",
  rejecting: "❌ Rejecting… tell me why",
  tellWhy: "Tell me why",
  rejected: (title, reason) => `Got it. “${title}” went back with your reason (${reason}). The new version will come here.`,
  rejectedDone: (reason) => `❌ Rejected: ${reason}`,
  editAsk: (title) => `Tell me what to change in “${title}”. For example “make it shorter” or “add the price”.`,
  editWaiting: "✏️ Waiting for your change",
  editToast: "Type your change",
  newImageLine: (score) => `New image · same product, new background · Quality ${score}/100`,
  newImageDone: "🖼 New image made",
  videoInApp: "Videos are edited in the app.",
  videoLink: "Open the video studio",
  videoDone: "🎬 Opening the video studio",
  whenOut: "When should it go out?",
  pickInApp: "Pick a time in the app: there are no good times left today or tomorrow.",
  openInApp: "Open in the app",
  pickingTime: "🕒 Picking a time",
  undone: "↩️ Back to the earlier version",
  retrying: "🔁 Trying again now. I'll tell you how it went.",
  retryingDone: "🔁 Retrying…",
  openQueue: "Open the queue",
  secureLink: "Here is a secure link. It opens the official login page. We never see your password.",
  secureLinkLabel: "Open secure link",
  linkSent: "🔗 Link sent",
  snoozed: "⏰ Reminder snoozed",
  nothingWaiting: "Nothing is waiting for you right now. I'll message you when there is. 🎉",
  approverOnly: (role) => `As ${role.toLowerCase()} you can approve or reject, but not change posts. Ask an editor or the owner.`,
  pastToday: "That time has already passed today. Pick a later time.",
  inLanguage: (name, caption) => `✏️ Here it is in ${name}:\n“${caption}”`,
  writingCaption: (title) => `✍️ “${title}” had no caption yet, so the AI is writing it now. It will wait as a draft in ContentBee.`,
  fullReport: "Full report",
  noPromise: ["i'll", "i will", "i’ll", "let me", "send me", "send your", "i'm going to", "i’m going to", "i can look", "i can check", "i can send", "i can tell you about sales", "sales", "orders", "revenue", "profit", "income", "conversions"],
  postChoices: (lines) => `Your posts:\n${lines.map((l) => `• ${l}`).join("\n")}`,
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
