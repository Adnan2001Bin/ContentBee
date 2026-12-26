/* (R4, owner decision 2026-12-22 "comment helper") Suggested replies to new comments on the business's own posts.
   Code looks first (rules/comments.ts classifyComment: spam and abuse are flagged, never answered); with the AI on, one
   fast metered call per comment suggests a short reply in the brand's voice and the comment's language (or says a
   person must answer: `cant_answer`); code checks the reply (no link, no price but the product's own, no offer nobody
   set, no promise, no banned word, one line) and flags it when it fails. With the AI off, capped or failing, code
   suggests a short thanks for praise only and flags everything else for a person.
   Every new comment then waits for a person in the app (Approvals → Comments) and on Telegram (the `comment_new` card
   with Approve / Edit / Skip). Nothing is ever posted by itself, Autopilot included. */
import type { Clock } from "@contentbee/config";
import { auditRepo, commentsRepo, notificationsRepo, postsRepo, productsRepo, withWorkspace, workspacesRepo, type Db, type ScopedTx } from "@contentbee/db";
import { BRAND } from "@contentbee/shared/brand";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { classifyComment, codeFlag, COMMENT_DEFAULTS, commentTexts, fillText, oneLineReply, replyProblem, ruleReply, type CommentFlag, type CommentKind } from "@contentbee/shared/rules/comments";
import { formatMoney } from "@contentbee/shared/rules/format";
import { softwareFacts, type SoftwareFacts } from "@contentbee/shared/rules/facts";
import { loadBrain } from "./brain";
import { softwareBusiness, toTextProduct } from "./post-facts";
import { inlineJob, startJob, type JobView } from "./jobs";
import type { CallRef } from "./meter";
import { COMMENT_REPLY_PROMPT_VERSION, commentReplyPromptVersion, CommentReplyAnswerSchema, commentReplyInput, commentReplySystem, type CommentReplyAnswer } from "./prompts/comment-reply";
import { textOf } from "./providers/fake";
import { callLlm, type Runner } from "./run";
import type { AiRuntime } from "./runtime";
import type { LlmRequest } from "./types";

export type CommentNotice = { kind: "comment_new"; commentId: string };
export type CommentsDeps = { db: Db; clock: Clock; rt: AiRuntime | null; notifier: { notify(workspaceId: string, n: CommentNotice): Promise<void> } | null; events?: { emit(workspaceId: string, ev: { type: "notification.created" }): Promise<void> } | null };
export type SuggestResult = { suggested: number; flagged: number; by: "ai" | "rules" | "mixed"; ids: string[] };

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

/** Code's look at a comment in every language the business writes (spam/abuse in any of them wins, then a question). */
export function classifyIn(text: string, langs: readonly string[]): CommentKind {
  const kinds = (langs.length ? langs : ["en"]).map((l) => classifyComment(text, l));
  for (const k of ["spam", "abuse", "question", "praise"] as const) if (kinds.includes(k)) return k;
  return "other";
}

/** One AI suggestion (fast model, low effort, metered). */
export async function commentReplyAi(rt: Runner, ref: CallRef, input: Parameters<typeof commentReplyInput>[0], comment: string, brain: string): Promise<{ answer: CommentReplyAnswer; model: string }> {
  const res = await callLlm(rt, ref, {
    task: "comment.reply",
    promptVersion: commentReplyPromptVersion(!!input.software),
    model: "fast",
    effort: "low",
    system: commentReplySystem(!!input.software),
    brain,
    input: [{ text: commentReplyInput(input) }, { untrusted: comment, source: "a comment on the business's post" }],
    schema: CommentReplyAnswerSchema,
    maxOutputTokens: 300,
  });
  return { answer: res.value, model: res.model };
}

/** The fake's answer: thanks for praise, a price answer for "how much" when a price is given, `cant_answer` for other
 *  questions, the verdict code gave for anything else. */
export function fakeCommentReplyAnswer(req: LlmRequest<unknown>): CommentReplyAnswer {
  const t = textOf(req);
  const kind = t.match(/^Code's first look at the comment: (\w+)\./m)?.[1] ?? "other";
  const name = t.match(/^The commenter's name: (.+)$/m)?.[1]?.trim() ?? "";
  const product = t.match(/^The (?:product|plan or feature) in the post: ([^,.\n]+)/m)?.[1]?.trim() ?? "";
  const price = t.match(/, price ([^.\n]+)/)?.[1]?.trim() ?? "";
  const comment = (req.input.find((p) => "untrusted" in p) as { untrusted: string } | undefined)?.untrusted ?? "";
  const lang = t.match(/Main language: (\w+)/)?.[1] ?? "en";
  if (kind === "praise") return { verdict: "reply", reply: `Thank you so much${name ? `, ${name}` : ""}! So glad you like ${product ? `the ${product}` : "it"}.`, language: lang };
  if (kind === "question" && /how much|price|cost/i.test(comment) && price) return { verdict: "reply", reply: `Hi${name ? ` ${name}` : ""}! The ${product} is ${price}.`, language: lang };
  if (kind === "question") return { verdict: "cant_answer", reply: "", language: lang };
  return { verdict: "reply", reply: `Thank you for your comment${name ? `, ${name}` : ""}!`, language: lang };
}

type Ctx = { langs: string[]; main: string; brain: string; banned: string[]; region: { currency: string; locale: string } };
type Row = Awaited<ReturnType<typeof commentsRepo.get>> & {};
/** `software` (BT1): what a software business's own words back in a reply (null: it sells goods). */
type Loaded = { row: Row; title: string; product: { name: string; price: number | null; description: string; per?: string } | null; software: SoftwareFacts | null };

/** The comments to look at and what a reply may say (one short transaction; the AI calls happen outside it). */
async function load(s: ScopedTx, ids: readonly string[] | null, now: Date): Promise<{ c: Ctx; items: Loaded[] } | null> {
  const rows = ids ? (await Promise.all(ids.map((id) => commentsRepo.get(s, id)))).filter((r): r is Row => !!r && r.status === "new") : await commentsRepo.unsuggested(s, new Date(now.getTime() + 1), 20);
  if (!rows.length) return null;
  const brain = await loadBrain(s);
  const w = await workspacesRepo.getCurrent(s);
  const business = softwareBusiness(brain.data);
  const langs = brain.data.captionLanguages.length ? brain.data.captionLanguages : [brain.data.defaultLanguage];
  const items: Loaded[] = [];
  for (const row of rows) {
    const p = row.postId ? await postsRepo.get(s, row.postId) : null;
    const r = p?.productId ? await productsRepo.get(s, p.productId) : null;
    items.push({ row, title: p?.title ?? "", product: r ? { name: r.name, price: r.priceKnown && r.price != null ? Number(r.price) : null, description: r.description ?? "", ...(business && r.billingPeriod ? { per: r.billingPeriod } : {}) } : null, software: softwareFacts(business, r ? [toTextProduct(r)] : brain.data.products) });
  }
  return { c: { langs, main: brain.data.defaultLanguage, brain: brain.text, banned: brain.data.banned, region: { currency: w?.currency || brain.data.currency, locale: w?.locale || brain.data.locale } }, items };
}

/** Suggests a reply for each comment still `new` (the ids given, else every one waiting): flags or a suggestion, then
 *  one in-app notification and one Telegram card per comment. */
export async function suggestReplies(d: CommentsDeps, workspaceId: string, ids: readonly string[] | null, runId: string | null = null): Promise<SuggestResult> {
  const out: SuggestResult = { suggested: 0, flagged: 0, by: "rules", ids: [] };
  const usedAi = new Set<"ai" | "rules">();
  const loaded = await withWorkspace(d.db, workspaceId, (s) => load(s, ids, d.clock.now()));
  if (!loaded) return out;
  const { c, items } = loaded;
  const decided: { item: Loaded; kind: CommentKind; flag: CommentFlag | null; suggestion: string | null; by: "ai" | "rules" }[] = [];
  for (const item of items) {
    const { row, product } = item;
    const kind = classifyIn(row.text, c.langs);
    let flag: CommentFlag | null = codeFlag(kind);
    let suggestion: string | null = null;
    let by: "ai" | "rules" = "rules";
    const check = (reply: string) => replyProblem(reply, { lang: c.main, banned: c.banned, price: product?.price ?? null, region: c.region, offerSet: false, software: item.software }, { max: COMMENT_DEFAULTS.replyMax });
    if (!flag && d.rt) {
      try {
        const { answer } = await commentReplyAi(
          d.rt,
          { workspaceId, memberId: null, runId },
          {
            languages: c.langs.map((l) => ({ code: l, name: languages.has(l) ? languages.get(l).name : l })),
            main: c.main,
            post: `${item.title || "a post"} on ${pname(row.platform)}`,
            product: product ? { name: product.name, price: product.price !== null ? (item.software && product.price === 0 ? "free" : `${formatMoney(product.price, c.region)}${product.per ? ` per ${product.per}` : ""}`) : null, description: product.description } : null,
            offer: null,
            author: row.author,
            kind,
            ...(item.software ? { software: { trial: item.software.trial } } : {}),
          },
          row.text,
          c.brain,
        );
        by = "ai";
        if (answer.verdict !== "reply") flag = answer.verdict;
        else {
          const reply = oneLineReply(answer.reply);
          if (check(reply)) flag = "cant_answer";
          else suggestion = reply;
        }
      } catch {
        // the AI can't answer now (cap, busy, a refusal): code's own suggestion below
      }
    }
    if (!flag && !suggestion) {
      const r = ruleReply(kind, c.main, row.key);
      if (r && !check(r)) {
        suggestion = r;
        by = "rules";
      } else flag = "cant_answer";
    }
    usedAi.add(by);
    decided.push({ item, kind, flag, suggestion, by });
  }
  const t = commentTexts(languages.uiLanguages()[0]?.code);
  await withWorkspace(d.db, workspaceId, async (s) => {
    const now = d.clock.now();
    for (const x of decided) {
      const { row } = x.item;
      const saved = await commentsRepo.update(s, row.id, { status: x.flag ? "flagged" : "suggested", kind: x.kind, flag: x.flag, suggestion: x.suggestion, by: x.by }, ["new"]);
      if (!saved) continue;
      if (x.flag) out.flagged++;
      else out.suggested++;
      out.ids.push(row.id);
      const text = `${fillText(t.card, { post: x.item.title || pname(row.platform), platform: pname(row.platform), author: row.author, text: row.text.slice(0, 200) })}\n${x.flag ? fillText(t.flagged[x.flag], { platform: pname(row.platform) }) : `${t.suggestion} ${x.suggestion}`}`;
      await notificationsRepo.add(s, { kind: "comment_new", text: text.slice(0, 600), link: "/app/approvals?tab=comments", at: now });
    }
    if (out.ids.length) await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "system", action: "comment.suggest", targetType: "workspace", targetId: workspaceId, detail: { what: `Suggested ${out.suggested} ${out.suggested === 1 ? "reply" : "replies"} and flagged ${out.flagged} ${out.flagged === 1 ? "comment" : "comments"} for a person (${[...usedAi].join(" + ") || "rules"})` } });
  });
  out.by = usedAi.size > 1 ? "mixed" : usedAi.has("ai") ? "ai" : "rules";
  if (out.ids.length) {
    await d.events?.emit(workspaceId, { type: "notification.created" }).catch(() => {});
    if (d.notifier) for (const id of out.ids) await d.notifier.notify(workspaceId, { kind: "comment_new", commentId: id }).catch(() => {});
  }
  return out;
}

/** New comments arrived (the gateway's hook): the AI job with the AI on (the worker runs it), else the rules at once. */
export async function startSuggestions(d: CommentsDeps, workspaceId: string, ids: readonly string[]): Promise<JobView | null> {
  if (!ids.length) return null;
  const input = { ids: [...ids].sort() };
  const ref = { workspaceId, memberId: null };
  if (d.rt) return startJob(d.rt, ref, "comment.reply", input, "comments");
  return inlineJob({ db: d.db, clock: d.clock }, ref, "comment.reply", input, "comments", (runId) => suggestReplies({ ...d, rt: null }, workspaceId, ids, runId));
}

export { COMMENT_REPLY_PROMPT_VERSION };
