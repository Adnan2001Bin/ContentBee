/* (R4) The comment helper in the app and on Telegram: the list (Approvals → Comments), Approve (the suggestion, or an
   edited reply), Skip. Approving is the ONLY way a reply goes out: it makes a `postReply` browser job (engine
   queueReply) that types exactly the approved text under that one comment. Nothing replies by itself, Autopilot
   included. Every decision is audited (never the comment's words, only who and where). */
import { commentsRepo, postsRepo, productsRepo, trendsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { dispatchReplies, queueReply } from "@contentbee/engine";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import type { CommentList, CommentView } from "@contentbee/shared/contract";
import { COMMENT_AUDIT, commentTexts, fillText, oneLineReply, replyProblem } from "@contentbee/shared/rules/comments";
import { COMMENTS_HARD } from "@contentbee/shared/rules/browser-protocol";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { softwareFacts } from "@contentbee/shared/rules/facts";
import { loadBrain, softwareBusiness, toTextProduct } from "@contentbee/ai";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type AuditVia, type ServiceDeps } from "./common";

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

async function viewOf(s: ScopedTx, r: commentsRepo.CommentRow, tz: string, titles: Map<string, string>): Promise<CommentView> {
  let postTitle = r.postId ? titles.get(r.postId) : undefined;
  if (r.postId && postTitle === undefined) {
    postTitle = (await postsRepo.get(s, r.postId))?.title ?? "";
    titles.set(r.postId, postTitle);
  }
  return {
    id: r.id,
    platform: r.platform as PlatformId,
    postId: r.postId,
    postTitle: postTitle ?? "",
    postUrl: r.postUrl,
    author: r.author,
    text: r.text,
    at: instantToWallTime(r.commentedAt ?? r.readAt, tz),
    status: r.status as CommentView["status"],
    flag: (r.flag as CommentView["flag"]) ?? null,
    suggestion: r.suggestion,
    reply: r.reply,
    by: (r.by as CommentView["by"]) ?? null,
    error: r.error ? r.error.replace(/^needs_check:/, "") || null : null,
  };
}

export async function list(d: ServiceDeps, ctx: WorkspaceCtx): Promise<CommentList> {
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    const tz = w?.timezone || "UTC";
    const titles = new Map<string, string>();
    const rows = await commentsRepo.list(s, 100);
    const on = (await trendsRepo.settings(s)).commentsOn;
    return { on, comments: await Promise.all(rows.map((r) => viewOf(s, r, tz, titles))) };
  });
}

async function one(d: ServiceDeps, s: ScopedTx, id: string): Promise<CommentView> {
  const r = await commentsRepo.get(s, id);
  if (!r) throw new HttpError("not_found", "That comment is gone.");
  const w = await workspacesRepo.getCurrent(s);
  return viewOf(s, r, w?.timezone || "UTC", new Map());
}

/** Approve: the suggestion as it is, or `text` (an edited reply, checked the same way). A comment already decided
 *  answers `conflict`. Then the reply job is made (it waits for a browser that can post it). */
export async function approve(d: ServiceDeps, ctx: WorkspaceCtx, id: string, input: { text?: string }, via: AuditVia = "web"): Promise<{ comment: CommentView }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError("not_found", "That comment is gone.");
  const t = commentTexts();
  const made = await withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const row = await commentsRepo.lock(s, id);
    if (!row) throw new HttpError("not_found", "That comment is gone.");
    if (!["suggested", "flagged", "failed"].includes(row.status)) throw new HttpError("conflict", row.status === "skipped" ? "This comment was skipped." : row.status === "replied" ? "This comment was already answered." : "This reply is already on its way.");
    const edited = input.text !== undefined;
    const reply = oneLineReply(edited ? input.text! : (row.status === "failed" ? (row.reply ?? row.suggestion) : row.suggestion) ?? "");
    if (!reply) throw new HttpError("invalid", t.bad.empty, { text: "empty" });
    // the same checks as the suggestion, with the product's price and the banned words
    const brain = await loadBrain(s);
    const post = row.postId ? await postsRepo.get(s, row.postId) : null;
    const prod = post?.productId ? await productsRepo.get(s, post.productId) : null;
    const w = await workspacesRepo.getCurrent(s);
    // (BT1) a software business's reply: its own trial is a fact, a shop's words are not
    const software = softwareFacts(softwareBusiness(brain.data), prod ? [toTextProduct(prod)] : brain.data.products);
    const problem = replyProblem(reply, { lang: brain.data.defaultLanguage, banned: brain.data.banned, price: prod?.priceKnown && prod.price != null ? Number(prod.price) : null, region: { currency: w?.currency || brain.data.currency, locale: w?.locale || brain.data.locale }, offerSet: false, software }, { max: COMMENTS_HARD.reply });
    if (problem) throw new HttpError("invalid", fillText(t.bad[problem], { max: COMMENTS_HARD.reply }), { text: problem });
    const now = d.clock.now();
    const saved = await commentsRepo.update(s, id, { status: "approved", reply, decidedBy: ctx.member.id, decidedAt: now, ...(row.status === "failed" && !row.error?.startsWith("needs_check:") ? { error: null } : {}) }, ["suggested", "flagged", "failed"]);
    if (!saved) throw new HttpError("conflict", "This reply is already on its way.");
    const changed = edited && reply !== row.suggestion;
    await audit(s, ctx, changed ? COMMENT_AUDIT.edit : COMMENT_AUDIT.approve, `${changed ? "Edited and approved" : "Approved"} a reply to ${row.author} on ${pname(row.platform)}`, { type: "comment", id }, via);
    const job = d.engine ? await queueReply(d.engine, s, saved, now) : { jobId: null };
    return { view: await one(d, s, id), queued: !!job.jobId };
  });
  if (made.queued) d.engine?.browser?.wake?.(ctx.workspaceId);
  return { comment: made.view };
}

/** No reply: the comment stays in the list as skipped (pruned with the rest). */
export async function skip(d: ServiceDeps, ctx: WorkspaceCtx, id: string, via: AuditVia = "web"): Promise<{ comment: CommentView }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError("not_found", "That comment is gone.");
  return withWorkspace(d.db, ctx.workspaceId, async (s) => {
    const row = await commentsRepo.lock(s, id);
    if (!row) throw new HttpError("not_found", "That comment is gone.");
    if (row.status === "skipped") return { comment: await one(d, s, id) };
    if (!["suggested", "flagged", "failed", "new"].includes(row.status)) throw new HttpError("conflict", row.status === "replied" ? "This comment was already answered." : "This reply is already on its way.");
    await commentsRepo.update(s, id, { status: "skipped", decidedBy: ctx.member.id, decidedAt: d.clock.now() }, ["suggested", "flagged", "failed", "new"]);
    await audit(s, ctx, COMMENT_AUDIT.skip, `Skipped a comment from ${row.author} on ${pname(row.platform)}`, { type: "comment", id }, via);
    return { comment: await one(d, s, id) };
  });
}

/** Approved replies that waited for a browser (a browser connected). */
export const flushApproved = (d: ServiceDeps, workspaceId: string) => (d.engine ? dispatchReplies(d.engine, workspaceId) : Promise.resolve(0));
