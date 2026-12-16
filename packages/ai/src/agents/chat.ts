/* The chat agent (A6, specs/ai/architecture.md §12 and §20): a normal Telegram message → at most one action. The AI
   suggests, code decides: the answer is parsed with Zod, the function must be one the member's role allows (the API
   checks the role again before acting), post and product ids must be among the ones code listed, days and times are
   read by code, and a free reply keeps only sentences in the interface language whose numbers code gave it. When
   the target post isn't clear, code asks with buttons instead of guessing. Agents never act: the API's Telegram
   service runs the action through the same services as the buttons. */
import { inInterfaceLanguage } from "@contentbee/shared/rules/captions";
import { chatTexts } from "@contentbee/shared/rules/telegram-chat";
import type { CallRef } from "../meter";
import { CHAT_PROMPT_VERSION, CHAT_TOOLS, ChatAnswerSchema, ChatArgs, captionSource, chatFunctions, chatInput, chatMaxTokens, chatSystem, MESSAGE_SOURCE, type ChatAnswer, type ChatTool, type ReplyKind } from "../prompts/chat";
import { callLlm, type Runner } from "../run";
import type { LlmPart, LlmRequest } from "../types";

/** A post the member may act on, as code listed it (P1 is the one they are looking at when `focus`). */
export type ChatPost = { ref: string; id: string; title: string; when: string; day: string | null; status: string; platforms: string; focus: boolean; caption?: string };

export type ChatFacts = {
  uiLanguage: string;
  role: string;
  /** The tools the member's role allows now (code decides; the API checks again before acting). */
  tools: ChatTool[];
  now: string;
  /** Today in the workspace (YYYY-MM-DD) and the current wall time (YYYY-MM-DDTHH:mm). */
  today: string;
  nowWall: string;
  calendar: string[];
  captionLanguages: { code: string; default: boolean }[];
  posts: ChatPost[];
  products: { ref: string; id: string; name: string }[];
  message: string;
};

export type ChatAction =
  | { tool: "edit_post"; postId: string; change: string; language: string | null }
  | { tool: "new_image"; postId: string }
  | { tool: "create_post"; topic: string; productId: string | null; day: string | null; time: string | null }
  | { tool: "change_time"; postId: string; day: string | null; time: string }
  | { tool: "explain"; postId: string }
  | { tool: "report"; period: "today" | "week" };

export type ChatDecision =
  /** `focus`: the action is about the post the member is looking at (or needs no post). */
  | { kind: "act"; action: ChatAction; focus: boolean }
  /** The tool needs a post and the model didn't say which: code asks with a button per candidate. */
  | { kind: "ask_post"; tool: Exclude<ChatTool, "create_post" | "report">; action: Record<string, unknown>; candidates: string[] }
  /** `posts`: the listed posts the answer is about (code shows their titles and times). */
  | { kind: "reply"; reason: ReplyKind; text: string; posts?: string[] }
  /** The model called a tool the member's role doesn't allow (never acted on). */
  | { kind: "refused"; tool: string };

const clip = (t: string, n: number) => t.replace(/\s+/g, " ").trim().slice(0, n).trim();
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** "9:5" → null, "9:05" → "09:05", "21:30" → "21:30". */
export function readTime(t: string): string | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(t);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${m[2]}` : null;
}

/** A day the member may plan on: a real date from today up to 90 days ahead. */
export function readDay(d: string, today: string): string | null {
  const t = d.trim();
  if (!DAY.test(t) || Number.isNaN(Date.parse(`${t}T00:00:00Z`)) || new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) !== t) return null;
  return t >= today && t <= addDays(today, 90) ? t : null;
}

/** Internal ids the model may leak into words: "(P1)", "P2", "R3", "post 6", "post #2" (A6 fix: code shows posts by
 *  their titles and times instead). */
const REF_IN_TEXT = /\s*\(\s*[PR]\d+(?:\s*(?:,|&|\/|\band\b|\bor\b)\s*[PR]\d+)*\s*\)|\b[PR]\d+\b/g;
const NUMBERED_POST = /\bposts?\s*#?\s*\d+\b/i;

/** Code decides: a free reply keeps only sentences in the interface language whose numbers were in what code gave,
 *  without internal ids (a sentence that numbers posts goes), and (A6 fix) without promises or offers of data the app
 *  doesn't have (the language's `noPromise` words). */
export function cleanReply(text: string, ui: string, context: string): string {
  const banned = chatTexts(ui).noPromise;
  const sentences = clip(text, 500).match(/[^.!?。！？]+[.!?。！？]*/gu) ?? [];
  const kept = sentences
    .map((s) => s.replace(REF_IN_TEXT, "").replace(/\s+([,.!?])/g, "$1"))
    .filter((s) => s.trim() && !NUMBERED_POST.test(s))
    .filter((s) => !banned.some((w) => s.toLowerCase().includes(w)))
    .filter((s) => (s.match(/\d+/g) ?? []).every((n) => context.includes(n)));
  const out = kept.join("").replace(/\s+/g, " ").trim();
  return out && inInterfaceLanguage(out, ui) ? out : "";
}

/** Code decides what the answer means (see the file comment). */
export function toDecision(a: ChatAnswer, f: ChatFacts): ChatDecision {
  const context = chatInput(promptOf(f));
  const call = a.call;
  if (!call) return { kind: "reply", reason: "other", text: cleanReply(a.text, f.uiLanguage, context) };
  if (call.name === "reply") {
    const r = ChatArgs.reply.safeParse(call.args);
    if (!r.success) return { kind: "reply", reason: "clarify", text: "" };
    // (A6 fix) Posts by ref only among the listed ones, at most 3; code writes their titles and times.
    const posts = [...new Set(r.data.posts.map((x) => f.posts.find((p) => p.ref === x.trim().toUpperCase())?.id).filter((x): x is string => !!x))].slice(0, 3);
    return { kind: "reply", reason: r.data.kind, text: cleanReply(r.data.text, f.uiLanguage, context), ...(posts.length ? { posts } : {}) };
  }
  if (!(CHAT_TOOLS as readonly string[]).includes(call.name)) return { kind: "reply", reason: "not_possible", text: "" };
  const tool = call.name as ChatTool;
  if (!f.tools.includes(tool)) return { kind: "refused", tool };
  const postOf = (ref: string) => f.posts.find((p) => p.ref === ref.trim().toUpperCase()) ?? null;
  const ask = (t: Exclude<ChatTool, "create_post" | "report">, action: Record<string, unknown>): ChatDecision =>
    f.posts.length ? { kind: "ask_post", tool: t, action, candidates: f.posts.slice(0, 3).map((p) => p.id) } : { kind: "reply", reason: "not_possible", text: "" };
  const clarify: ChatDecision = { kind: "reply", reason: "clarify", text: "" };
  switch (tool) {
    case "edit_post": {
      const r = ChatArgs.edit_post.safeParse(call.args);
      if (!r.success || !clip(r.data.change, 300)) return clarify;
      const lang = r.data.language.trim().toLowerCase() || null;
      const p = postOf(r.data.post);
      const action = { change: clip(r.data.change, 300), language: lang };
      return p ? { kind: "act", action: { tool, postId: p.id, ...action }, focus: p.focus } : ask(tool, action);
    }
    case "new_image":
    case "explain": {
      const r = ChatArgs[tool].safeParse(call.args);
      if (!r.success) return clarify;
      const p = postOf(r.data.post);
      return p ? { kind: "act", action: { tool, postId: p.id }, focus: p.focus } : ask(tool, {});
    }
    case "change_time": {
      const r = ChatArgs.change_time.safeParse(call.args);
      const time = r.success ? readTime(r.data.time) : null;
      if (!r.success || !time) return clarify;
      const day = r.data.day.trim() ? readDay(r.data.day, f.today) : null;
      if (r.data.day.trim() && !day) return clarify;
      const p = postOf(r.data.post);
      return p ? { kind: "act", action: { tool, postId: p.id, day, time }, focus: p.focus } : ask(tool, { day, time });
    }
    case "create_post": {
      const r = ChatArgs.create_post.safeParse(call.args);
      if (!r.success || !clip(r.data.topic, 120)) return clarify;
      const time = r.data.time.trim() ? readTime(r.data.time) : null;
      const day = r.data.day.trim() ? readDay(r.data.day, f.today) : null;
      if ((r.data.time.trim() && !time) || (r.data.day.trim() && !day)) return clarify;
      const product = f.products.find((x) => x.ref === r.data.product.trim().toUpperCase()) ?? null;
      return { kind: "act", action: { tool, topic: clip(r.data.topic, 120), productId: product?.id ?? null, day, time }, focus: true };
    }
    case "report": {
      const r = ChatArgs.report.safeParse(call.args);
      return r.success ? { kind: "act", action: { tool, period: r.data.period }, focus: true } : clarify;
    }
  }
}

function promptOf(f: ChatFacts) {
  return {
    uiLanguage: f.uiLanguage,
    role: f.role,
    now: f.now,
    calendar: f.calendar,
    captionLanguages: f.captionLanguages,
    posts: f.posts.map(({ ref, title, when, status, platforms, focus }) => ({ ref, title, when, status, platforms, focus })),
    products: f.products.map(({ ref, name }) => ({ ref, name })),
  };
}

export function chatRequest(f: ChatFacts, brain: string, signal?: AbortSignal): LlmRequest<ChatAnswer> {
  const focus = f.posts.find((p) => p.focus && p.caption);
  const input: LlmPart[] = [
    { text: chatInput(promptOf(f)) },
    ...(focus ? [{ untrusted: focus.caption!.slice(0, 2_000), source: captionSource(focus.ref) }] : []),
    { untrusted: f.message.slice(0, 1_000), source: MESSAGE_SOURCE },
  ];
  return {
    task: "chat.reply",
    promptVersion: CHAT_PROMPT_VERSION,
    model: "fast",
    effort: "low",
    system: chatSystem(),
    brain,
    cache: "short",
    input,
    schema: ChatAnswerSchema,
    functions: chatFunctions(f.tools),
    maxOutputTokens: chatMaxTokens,
    ...(signal ? { signal } : {}),
  };
}

/** One chat turn. Throws AiError (a cap before the call, a failure after the runner's retries): the caller then uses
 *  the rule-based reading (`parseInstruction`). */
export async function chatTurn(rt: Runner, ref: CallRef, f: ChatFacts, brain: string, opts: { signal?: AbortSignal } = {}): Promise<{ decision: ChatDecision; model: string; provider: string }> {
  const res = await callLlm(rt, ref, chatRequest(f, brain, opts.signal));
  return { decision: toDecision(res.value, f), model: res.model, provider: res.provider };
}

/* ---------- the fake (tests, the e2e server) ---------- */

/** A deterministic stand-in for the model: reads the member's message and the listed posts and picks a function by
 *  simple words, only among those offered, except a message containing "call <tool>" which calls it anyway (to test
 *  that code refuses a tool the role doesn't allow, like a model talked into it). */
export function fakeChatAnswer(req: LlmRequest<unknown>): ChatAnswer {
  const msg = req.input.find((p): p is { untrusted: string; source: string } => "untrusted" in p && p.source === MESSAGE_SOURCE)?.untrusted ?? "";
  const ctx = req.input.map((p) => ("text" in p ? p.text : "")).join("\n");
  const offered = new Set((req.functions ?? []).map((f) => f.name));
  const t = msg.toLowerCase();
  const posts = [...ctx.matchAll(/^- (P\d+)( \(the post the member is looking at\))? · “(.+?)”/gm)].map((m) => ({ ref: m[1], focus: !!m[2], title: m[3] }));
  const named = posts.find((p) => t.includes(p.title.toLowerCase()));
  const post = named?.ref ?? posts.find((p) => p.focus)?.ref ?? "";
  const today = /^- (\d{4}-\d{2}-\d{2}) [^\n]*\(today\)/m.exec(ctx)?.[1] ?? "";
  const tomorrow = /^- (\d{4}-\d{2}-\d{2}) [^\n]*\(tomorrow\)/m.exec(ctx)?.[1] ?? "";
  const reply = (kind: ReplyKind, text: string, refs: string[] = []): ChatAnswer => ({ call: { name: "reply", args: { kind, text, posts: refs } }, text: "" });
  const use = (name: string, args: Record<string, unknown>): ChatAnswer => (offered.has(name) ? { call: { name, args }, text: "" } : reply("not_possible", "I can't do that for your role."));
  const forced = /\bcall (edit_post|new_image|create_post|change_time|explain|report)\b/.exec(t)?.[1];
  if (forced) {
    const args: Record<string, Record<string, unknown>> = {
      edit_post: { post, change: "make it shorter", language: "" },
      new_image: { post },
      create_post: { topic: "A forced post", product: "", day: "", time: "" },
      change_time: { post, day: "", time: "21:00" },
      explain: { post },
      report: { period: "week" },
    };
    return { call: { name: forced, args: args[forced] }, text: "" };
  }
  if (/\b(autopilot|pause|automation)\b/.test(t)) return reply("automation", "Automation settings are in the app.");
  // Like the @live model did before the A6 fix: ids in the words and a promise of sales data.
  if (/\b(which posts|what posts|coming up)\b/.test(t)) return reply("other", "Here are your next posts (P1) and post 2. Send your sales question and I'll look at the results.", posts.slice(0, 2).map((p) => p.ref));
  if (/\b(approve|reject)\b/.test(t)) return reply("approve_or_reject", "Use the buttons under the post.");
  if (/\bwhy\b/.test(t)) return use("explain", { post });
  if (/\b(how did|report|results)\b/.test(t)) return use("report", { period: /\btoday\b/.test(t) ? "today" : "week" });
  if (/\b(new image|another image|new photo)\b/.test(t)) return use("new_image", { post });
  const product = /^Products: (.*)$/m.exec(ctx)?.[1]?.split("; ").map((x) => /^(R\d+) (.*)$/.exec(x)).find((m) => m && t.includes(m[2].toLowerCase()))?.[1] ?? "";
  const time = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(t);
  const day = /\btomorrow\b/.test(t) ? tomorrow : /\btoday\b/.test(t) ? today : "";
  const hhmm = time ? `${String((Number(time[1]) % 12) + (time[3] === "pm" ? 12 : 0)).padStart(2, "0")}:${time[2] ?? "00"}` : "";
  if (/\b(create|new post|post about|add a post)\b/.test(t)) {
    const topic = /\babout (.+?)(?:\s+(?:tomorrow|today|at \d.*))?[.!]?$/.exec(msg)?.[1] ?? "A new post";
    return use("create_post", { topic, product, day, time: hhmm });
  }
  if (time) return use("change_time", { post, day, time: hhmm });
  const lang = /\bin (spanish|english|french|german|bangla)\b/.exec(t)?.[1];
  const code = lang ? ({ spanish: "es", english: "en", french: "fr", german: "de", bangla: "bn" } as Record<string, string>)[lang] : "";
  if (/\b(shorter|longer|price|emoji|professional|friendlier|translate|change|add|remove|rewrite|mention)\b/.test(t) || code) return use("edit_post", { post, change: msg.trim(), language: code });
  // Like the rule-based reading: anything else about the post they look at is a change to its words.
  if (post && offered.has("edit_post") && !/\?\s*$/.test(t)) return use("edit_post", { post, change: msg.trim(), language: "" });
  return reply("clarify", "What would you like me to do with your posts?");
}
