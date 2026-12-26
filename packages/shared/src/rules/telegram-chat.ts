/* What the bot says around the chat agent (A6, specs/ai/architecture.md §20): code writes every confirmation, refusal
   and fact, in the member's interface language (texts per interface language from the language registry's `ui`
   languages; English is the only one today, and a language without its own texts uses English). The model's own
   words appear only in a short reply that code checked. */
import { languages } from "../markets/languages";
import type { PostPlan } from "./strategy";
import { planFallbackText } from "./strategy";
import { imageDesignKind, imageLabel, type PostImage } from "./images";
import { BRAND } from "../brand";

export type ChatTexts = {
  help: string;
  clarify: string;
  notPossible: string;
  automation: string;
  automationLink: string;
  approveButtons: string;
  nothingToApprove: string;
  /** (A8 browser test) The post the message names isn't waiting for approval. */
  notWaiting: (title: string, state: string) => string;
  sentBack: string;
  askPost: string;
  confirm: (title: string, when: string, what: string) => string;
  yes: string;
  no: string;
  cancelled: string;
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
  /** (A8 re-test 3) A workspace with no name yet (onboarding names it): said instead of an empty name. */
  unnamedWorkspace: string;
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
  /** (A7) The engine's new image: what it is, honestly (code's label), and the post's quality. */
  newImageMade: (img: Pick<PostImage, "kind" | "fallback" | "scene"> & Partial<Pick<PostImage, "capScope" | "cutout" | "design">>, score: string) => string;
  newImageDone: string;
  videoInApp: string;
  videoLink: string;
  videoDone: string;
  /** (A8) "New video" started a render: the video comes to this chat when it is ready. */
  videoMaking: string;
  videoMakingDone: string;
  /** (A8 re-test) A new video is ready next to the one on the post: use it, or keep the current one. */
  videoReady: (title: string) => string;
  videoUsed: (title: string) => string;
  videoUsedDone: string;
  videoKept: (title: string) => string;
  videoKeptDone: string;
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
  /** (LI1) Above the text of platforms whose text is another one than the one shown (`platforms`: their names). */
  ownText: (platforms: string) => string;
  /** (LI1) Under texts that are too long for one Telegram message. */
  textsCut: string;
  writingCaption: (title: string) => string;
  fullReport: string;
  /** (A6 fix) A model's sentence with one of these (lowercase) is dropped: it promises something code didn't do or
   *  offers what the app doesn't have (sales or order data). */
  noPromise: string[];
  /** (A6 fix) The posts a reply is about, written by code from their titles and times. */
  postChoices: (lines: string[]) => string;
  /* (A6 real-bot test) */
  /** A post's status as the member reads it in a list. */
  status: Record<string, string>;
  /** Words of a message that never name a post (commands, times of day), skipped by the post search on top of the
   *  registry's common words of the interface and caption languages. Lowercase. */
  searchIgnore: string[];
  /** A model's sentence with one of these (lowercase) claims a post doesn't exist; code never lets it say that. */
  notFoundClaims: string[];
  /** Code couldn't tell which post the message means: the closest posts follow (as buttons or lines). */
  noMatch: string;
  /** Code searched every post the member can see and none has the message's words (`words` as written there). */
  noneMatches: (words: string, count: number) => string;
  calendarLink: string;
  /** The code-written list of posts: its first line. `shown` of `total` posts. */
  listHead: (which: "coming" | "waiting", shown: number, total: number) => string;
  listEmpty: (which: "coming" | "waiting") => string;
  /** What a tapped message says afterwards (the chat history keeps it). */
  kept: (time: string) => string;
  movedTo: (time: string) => string;
  /** Sent to the chat when the member's Telegram is unlinked in the app. */
  unlinked: (workspace: string) => string;
  /** (AWP) ContentBee planned next week by itself: `range` the week's dates, `platforms` each platform's post count
   *  (code writes both from the region and the registry). */
  weekPlanned: (o: { count: number; range: string; platforms: { name: string; count: number }[] }) => string;
  /** The summary's link to the calendar on that week. */
  reviewWeek: string;
};

const EN: ChatTexts = {
  help: "You can ask me to change a post (“make it shorter”), move it (“post it at 9 pm”), add a post (“a post about the new scarves tomorrow”), say why a post was planned, or how last week went.",
  clarify: "I'm not sure what you mean.",
  notPossible: "I can't do that here.",
  automation: "Automation settings (pausing posts, approval rules, Autopilot and asking for new content) stay in the app.",
  automationLink: "Open automation",
  approveButtons: "Approving and rejecting stay with the buttons, so a person always decides. Here is the post:",
  nothingToApprove: "Nothing is waiting for approval right now.",
  notWaiting: (title, state) => `“${title}” isn't waiting for approval (it is ${state}).`,
  sentBack: "sent back for changes",
  askPost: "Which post do you mean?",
  confirm: (title, when, what) => `Do you mean “${title}” (${when})? I'll ${what}.`,
  yes: "✅ Yes, do it",
  no: "✖️ No",
  cancelled: "✖️ Cancelled. Nothing changed.",
  openPost: "Open the post",
  created: (title, when, writing) =>
    writing ? `📝 Added “${title}” for ${when}. The AI is writing it now; it will wait as a draft in ${BRAND.name} for you to check and send for approval.` : `📝 Added “${title}” for ${when} as a draft with a simple caption. Check it in ${BRAND.name} and send it for approval.`,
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
    new_image: () => "make a new image (the same product, a new scene)",
    change_time: ({ when }) => `move it to ${when ?? ""}`,
    explain: () => "say why it was planned",
  },
  howToLink: `👋 Hi! I'm the ${BRAND.name} bot. To get your posts here, open ${BRAND.name} → Telegram, tap “Link Telegram” and send me the code you see there (it looks like ${BRAND.code}-AB23CD).`,
  badCode: `That code didn't work. Codes last 10 minutes and work once. Get a new one in ${BRAND.name} → Telegram.`,
  tooManyCodes: "Too many codes that didn't work. Wait 10 minutes, then get a new code in the app.",
  privateOnly: "I only work in a private chat. Open a chat with me and send your code there.",
  linkedTo: (names) => `You're linked to ${names}. Tap the buttons under a post to approve, reject or change it. To change the last post, just type, e.g. “make it shorter”, “add the price” or “post it at 9 pm”.`,
  unnamedWorkspace: `your new ${BRAND.name} workspace`,
  linked: (workspace, who, role) => `✅ Linked to ${workspace} as ${who} (${role}). Posts that need you will arrive here. Tap the buttons under a post to approve, reject or change it. To change the last post, just type, e.g. “make it shorter”, “add the price” or “post it at 9 pm”.`,
  buttonGone: "That button no longer works.",
  notLinked: "This chat isn't linked any more. Link it again in the app.",
  roleCant: (role) => `As ${role.toLowerCase()} you can't do that. Ask the owner.`,
  alreadyAnswered: "That was already answered.",
  somethingWrong: "Something went wrong. Try again in a moment.",
  failed: "Sorry, I couldn't work on your last message. Nothing changed. Try again in a moment.",
  unfinished: `Sorry, something went wrong while I was working on your last message. Check the post in ${BRAND.name} before you try again.`,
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
  // (A7 browser test) "New image" for every kind: a framed photo is never announced as a new background
  newImageMade: (img, score) => {
    // (A7.5 browser test) the headline per design kind (a whole photo or a crop is not "framed" or "a new background")
    const k = imageDesignKind(img);
    const head = k === "card" ? "New card." : k === "framed" ? "New image: your photo, framed." : k === "closeup" ? "New image: a close-up of your photo." : k === "full_photo" ? "New image: your whole photo." : "New background.";
    // (the preview it goes with adds the photo tip line)
    return `🖼 ${head} ${imageLabel(img)} Quality ${score}/100`;
  },
  newImageDone: "🖼 New image made",
  videoInApp: "Videos are edited in the app.",
  videoLink: "Open the video studio",
  videoDone: "🎬 Opening the video studio",
  videoMaking: "🎬 Making a new video. I'll send it here when it's ready (usually a minute or two).",
  videoMakingDone: "🎬 Making a new video",
  videoReady: (title) => `🎬 New video ready for “${title}”: use it? The post keeps its current video until you say.`,
  videoUsed: (title) => `✅ The new video is on “${title}” now.`,
  videoUsedDone: "✅ Using the new video",
  videoKept: (title) => `↩️ “${title}” keeps its current video. The new one was removed.`,
  videoKeptDone: "↩️ Kept the current video",
  whenOut: "When should it go out?",
  pickInApp: "Pick a time in the app: there are no good times left today or tomorrow.",
  openInApp: "Open in the app",
  pickingTime: "🕒 Picking a time",
  undone: "↩️ Undone: back to the earlier version",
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
  ownText: (platforms) => `The text for ${platforms}:`,
  textsCut: "The texts are too long to show here in full. Read them in the app.",
  writingCaption: (title) => `✍️ “${title}” had no caption yet, so the AI is writing it now. It will wait as a draft in ${BRAND.name}.`,
  fullReport: "Full report",
  noPromise: ["i'll", "i will", "i’ll", "let me", "send me", "send your", "i'm going to", "i’m going to", "i can look", "i can check", "i can send", "i can tell you about sales", "sales", "orders", "revenue", "profit", "income", "conversions"],
  postChoices: (lines) => `Your posts:\n${lines.map((l) => `• ${l}`).join("\n")}`,
  status: { idea: "idea, no caption yet", draft: "draft", review: "waiting for approval", approved: "approved", scheduled: "scheduled", publishing: "publishing", published: "published", failed: "failed" },
  searchIgnore: [
    "post", "posts", "plan", "planned", "calendar", "move", "moving", "put", "make", "change", "schedule", "reschedule", "publish", "set", "please", "can", "could", "would", "will", "want", "one", "ones",
    "pm", "am", "time", "today", "tomorrow", "tonight", "morning", "afternoon", "evening", "night", "instead", "later", "earlier", "next", "last", "week", "day",
    "my", "our", "me", "we", "us", "him", "her", "them", "do", "did", "does", "be", "was", "at", "from", "by", "up", "out", "about", "which", "where", "when",
    "why", "show", "tell", "see", "give", "add", "new", "go", "get", "let", "lets", "let's", "hey", "hi", "ok", "okay", "yes", "no", "not", "just", "now",
  ],
  notFoundClaims: ["can't find", "cannot find", "can not find", "couldn't find", "could not find", "can’t find", "couldn’t find", "not in your plan", "isn't in your plan", "isn’t in your plan", "doesn't exist", "doesn’t exist", "does not exist", "no such post", "don't see", "don’t see", "do not see", "don't have a post", "don’t have a post", "there is no post", "there's no post", "there’s no post", "not found"],
  noMatch: "I couldn't match that to one post. Here are the closest:",
  noneMatches: (words, count) => `I looked through your ${count} planned post${count === 1 ? "" : "s"} and none mentions “${words}”. The next ones:`,
  calendarLink: "Open the calendar",
  listHead: (which, shown, total) => (which === "waiting" ? `Waiting for approval (${shown === total ? total : `${shown} of ${total}`}):` : `Coming up (${shown === total ? `${total} post${total === 1 ? "" : "s"}` : `the next ${shown} of ${total}`}):`),
  listEmpty: (which) => (which === "waiting" ? "Nothing is waiting for approval right now." : "No posts are planned for the coming days."),
  kept: (time) => `🕒 Kept ${time}`,
  movedTo: (time) => `🕒 Moved to ${time}`,
  unlinked: (workspace) => `🔌 This chat is no longer linked to ${workspace}. Posts won't come here any more. To link it again, open ${BRAND.name} → Telegram.`,
  weekPlanned: ({ count, range, platforms }) => {
    const posts = `${count} ${new Intl.PluralRules("en").select(count) === "one" ? "post" : "posts"}`;
    const per = platforms.length ? ` (${new Intl.ListFormat("en", { type: "unit", style: "short" }).format(platforms.map((p) => `${p.count} ${p.name}`))})` : "";
    return `🗓 Next week is planned: ${posts}${per} for ${range} · tap to review. They're ideas for now: each one still passes the quality checks and your Autopilot or Approval setting.`;
  },
  reviewWeek: "Review next week",
};

const TEXTS: Record<string, ChatTexts> = { en: EN };

/** The texts for the interface language (English when it has none of its own). */
export function chatTexts(ui: string): ChatTexts {
  // (AWP) an unknown code fell through as `false` (`false ?? EN` is false): English, as the comment says
  return TEXTS[ui] ?? (languages.has(ui) ? TEXTS[languages.get(ui).code] : undefined) ?? EN;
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

/* ---------- (A6 real-bot test) finding the post a message names, by code ---------- */

/** A post the member can see, with the words it may be named by. `dates`: its weekday and month names (the region's
 *  locale, long and short) and its day of the month. */
export type SearchPost = { id: string; title: string; product?: string | null; pillar?: string | null; step?: string | null; weekdays: string[]; months: string[]; dayOfMonth: string | null };

const WORDS = /[\p{L}\p{M}\p{N}]+/gu;
const wordsOf = (t: string) => (t.toLocaleLowerCase().match(WORDS) ?? []).map((w) => w.normalize("NFC"));
/** Two words are the same word: equal, or one is the other with a short ending ("thank"/"thanks", "linen"/"linens"). */
const sameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= 3 && (a.startsWith(b) || b.startsWith(a)));

/** The message's words worth searching for: letters only (times and numbers are not names), at least 3 characters,
 *  without the ignored words. */
export function searchWords(message: string, ignore: string[]): string[] {
  const skip = new Set(ignore.map((w) => w.toLocaleLowerCase()));
  return [...new Set(wordsOf(message).filter((w) => !/^\p{N}+$/u.test(w) && w.length >= 3 && !skip.has(w)))];
}

/** Posts whose title, product, pillar, campaign step or day match the message's words, best first (a title word counts
 *  2, a product/pillar/step word or the weekday 1, the month with its day number 2). Ties keep the given order (the
 *  caller lists posts by time). `words`: what was searched for. */
export function matchPosts(message: string, posts: SearchPost[], ignore: string[]): { words: string[]; hits: { id: string; score: number }[] } {
  const words = searchWords(message, ignore);
  const numbers = new Set((message.match(/\p{N}+/gu) ?? []).map((n) => String(Number(n))));
  const hit = (field: string | null | undefined) => {
    const ws = wordsOf(field ?? "");
    return words.filter((w) => ws.some((x) => sameWord(w, x))).length;
  };
  const hits = posts
    .map((p, i) => {
      const lower = (xs: string[]) => xs.map((x) => x.toLocaleLowerCase().replace(/\.$/, ""));
      const weekday = words.some((w) => lower(p.weekdays).includes(w)) ? 1 : 0;
      const month = words.some((w) => lower(p.months).includes(w)) && !!p.dayOfMonth && numbers.has(String(Number(p.dayOfMonth))) ? 2 : 0;
      return { id: p.id, i, score: 2 * hit(p.title) + hit(p.product) + hit(p.pillar) + hit(p.step) + weekday + month };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ id, score }) => ({ id, score }));
  return { words, hits };
}

/** (A8 browser test) The post an "approve …" / "reject …" message is about: a post the message names wins over the
 *  post the chat was looking at. `named`: the posts the model says the message is about; `matches`: code's title
 *  matches, best first (loose: "approve it" can match a post with "approve" in its title, so a match counts only when it
 *  waits). A post the model names that isn't waiting is said, never swapped for another. Without a name: the looked-at
 *  post when it waits, then the first one waiting. `waiting`: ids waiting for approval (in time order). */
export function approvalTarget(o: { named: string[]; matches?: string[]; focus: string | null; waiting: string[] }): { id: string; waiting: boolean } | null {
  const named = [...new Set(o.named)];
  const hit = named.find((id) => o.waiting.includes(id));
  if (hit) return { id: hit, waiting: true };
  if (named.length) return { id: named[0], waiting: false };
  const match = (o.matches ?? []).find((id) => o.waiting.includes(id));
  if (match) return { id: match, waiting: true };
  if (o.focus && o.waiting.includes(o.focus)) return { id: o.focus, waiting: true };
  return o.waiting[0] ? { id: o.waiting[0], waiting: true } : null;
}

/** True when a model's sentence claims a post isn't there (code didn't check that, so it never goes out). */
export const claimsNotFound = (text: string, ui: string) => chatTexts(ui).notFoundClaims.some((w) => text.toLowerCase().includes(w));
