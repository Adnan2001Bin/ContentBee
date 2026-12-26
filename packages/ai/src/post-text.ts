/* The text engine around one post (A2): load the facts inside the workspace, write the captions (or the simple version
   when the AI can't), and save them as the studio would: through the post state machine, with the member's role checked
   again, an audit row (via "ai") and a live `post.updated`. Used by the `post.generate` job (worker), by the API when the
   AI is off, and by the Autopilot sweep that writes idea posts ahead of time. */
import { BRAND } from "@contentbee/shared/brand";
import { TREND_APPROVAL_REASON } from "@contentbee/shared/rules/automation";
import { auditRepo, membersRepo, notificationsRepo, postsRepo, prefsRepo, withWorkspace, type Db, type ScopedTx } from "@contentbee/db";
import { mergeNotify } from "@contentbee/shared/rules/notify";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { simplePostAi, type AiFallback, type CaptionSet, type PostAi } from "@contentbee/shared/rules/captions";
import { ownWriting } from "@contentbee/shared/rules/writing";
import { factProblems, GIVEAWAY_MISSING, needsGiveawayDetails, type FactProblem } from "@contentbee/shared/rules/facts";
import { captionsHash, type PostReview, type ReviewItem } from "@contentbee/shared/rules/review";
import type { CapScope } from "@contentbee/shared/rules/ai";
import { nextStatus } from "@contentbee/shared/rules/posts";
import { can } from "@contentbee/shared/rules/roles";
import type { Role } from "@contentbee/shared/types";
import { defaultRatio } from "@contentbee/shared/rules/studio";
import type { PostStatus } from "@contentbee/shared/types";
import { moneyOf, postFactContext, standInSoftware, visualBacking, writeCaptions, type PostFacts } from "./agents/text";
import { capScopeOf, fallbackFor, loadPostFacts, ownVideoFrames, PostTextError } from "./post-facts";
export { capScopeOf, fallbackFor, loadPostFacts, PostTextError, softwareBusiness, toTextProduct } from "./post-facts";
import { captionPromptVersion } from "./prompts/caption";
import { mixHashtags, withChoice } from "@contentbee/shared/rules/playbook";
import type { PostPlan } from "@contentbee/shared/rules/strategy";
import { chainMemo, codeItems, memoryMemo, reviewTexts, type ReviewMemo, type ReviewTarget } from "./agents/reviewer";
import { autopilotCheck, autopilotInput, buildReview, dbReviewMemo, hardFailures, loadGate, postContent, recheckSchedule, reviewLoaded, ruleGate, storeGate, type GateLoad } from "./gate";
import type { CallRef } from "./meter";
import type { Runner } from "./run";
import type { AiRuntime } from "./runtime";
import { AiError } from "./types";

/** The member may still change posts (their role can change while a job waits). Null = ContentBee itself (Autopilot). */
async function mayEdit(s: ScopedTx, memberId: string | null): Promise<boolean> {
  if (!memberId) return true;
  const m = await membersRepo.get(s, memberId);
  return !!m && m.status === "active" && can(m.role as Role, "edit");
}

/** Saves the options and fills the captions with the best one per platform and language: every caption when nobody
 *  changed the post since the job started, otherwise only the empty ones (a person's words are never overwritten). */
export async function saveCaptions(s: ScopedTx, postId: string, ai: PostAi, o: { memberId: string | null; startVersion: number; via: "ai" | "autopilot"; ahead?: boolean }): Promise<void> {
  await postsRepo.lock(s, postId);
  const r = await postsRepo.get(s, postId);
  if (!r) throw new PostTextError("That post no longer exists.");
  if (!(await mayEdit(s, o.memberId))) throw new PostTextError("You can't change posts any more. Ask the owner.");
  const to = nextStatus(r.status as PostStatus, "save");
  if (!to) throw new PostTextError("This post is already out, so it can't be changed.");
  const untouched = r.version === o.startVersion;
  const before = await postContent(s, postId);
  await postsRepo.setVersions(
    s,
    postId,
    r.versions.map((v) => {
      const got = ai.versions[v.platform as PlatformId];
      const old = (v.captions ?? {}) as Record<string, string>;
      if (!got) return { platform: v.platform, captions: old, hashtags: v.hashtags, ratio: v.ratio };
      const captions = { ...old };
      for (const [lang, set] of Object.entries(got.captions)) {
        const best = set.options[set.best]?.text;
        if (best && (untouched || !old[lang]?.trim())) captions[lang] = best;
      }
      const ratio = v.ratio || (registry.has(v.platform as PlatformId) ? defaultRatio(registry.manifest(v.platform as PlatformId)) : "");
      return { platform: v.platform, captions, hashtags: untouched || !v.hashtags.length ? got.hashtags : v.hashtags, ratio };
    }),
  );
  await postsRepo.update(s, postId, { ai, status: to });
  // (V1 fix round 1) new words on an approved or scheduled post go out only when the rules let them
  if (before) await recheckSchedule(s, postId, before, to);
  // (R0) a pre-write says so: ContentBee wrote it ahead of time, nobody asked
  const ahead = o.ahead ? " ahead of time" : "";
  const what = ai.fallback ? `Wrote a simple version of “${r.title}”${ahead} (AI unavailable)` : o.ahead ? `${BRAND.name} wrote “${r.title}” ahead of time` : `The AI wrote captions for “${r.title}”`;
  await auditRepo.append(s, { actorMemberId: o.memberId, actorLabel: BRAND.name, via: o.via, action: "post.written", targetType: "post", targetId: postId, detail: { what } });
}

export type WriteOutcome = {
  postId: string;
  fallback: AiFallback | null;
  fixes: string[];
  model: string;
  provider: string;
  /** (A3) The quality gate after writing: the score, whether a person must look, how many writes it took. */
  score?: number;
  needsPerson?: boolean;
  tries?: number;
  /** (A3, Autopilot) What happened to a pre-written post: scheduled by itself, or sent to a person (and why). */
  autopilot?: { auto: boolean; reason: string } | null;
};

/** At most this many regenerations after the reviewer fails a version (three writes in all). */
export const MAX_REGENERATIONS = 2;

type Written = { versions: PostAi["versions"]; fixes: string[]; model: string; provider: string };

/** What a fact rule's failure says in the review. */
function factNote(p: FactProblem): string {
  if (p.kind === "shop") return `“${p.text}” is a shop's word, and you sell software.`;
  if (p.kind === "cta") return `“${p.text}”: this post's link doesn't open a free trial.`;
  if (p.kind === "offer") return p.giveaway ? `“${p.text}”: no giveaway is set on this post.` : p.trial ? `“${p.text}”: you haven't set this free trial.` : `“${p.text}” isn't an offer you set.`;
  return `Size ${p.text} isn't one of the product's sizes.`;
}

/** (A3) Checks every option the text engine wrote: code's fact rules, the script and near copies, then the AI reviewer.
 *  Code picks the best option per platform and language: the model's best if it passes, else the first one that does;
 *  when none passes, one that fits the post's angle, then the one with the fewest failures.
 *  Returns the review of the picked captions (needs a person when even the picked one fails). */
export async function reviewOptions(
  rt: Runner,
  ref: CallRef,
  facts: PostFacts,
  w: Written,
  g: Pick<GateLoad, "brain" | "recent">,
  o: { now: Date; tries: number; memo?: ReviewMemo | null },
): Promise<{ versions: PostAi["versions"]; review: PostReview }> {
  const ctx = postFactContext(facts);
  // (BT1) software has no visible details to look for
  const visual = facts.business ? null : { backing: visualBacking(facts, [facts.title, facts.campaign?.name ?? "", facts.campaign?.goal ?? ""].join("\n")), ai: true };
  const targets: ReviewTarget[] = [];
  for (const [platform, v] of Object.entries(w.versions)) {
    for (const [lang, set] of Object.entries(v?.captions ?? {})) set.options.forEach((op, i) => targets.push({ key: `${platform}|${lang}|${i}`, platform: platform as PlatformId, lang, text: op.text }));
  }
  const code = new Map(
    targets.map((t) => [
      t.key,
      [
        ...codeItems(t, g.recent, facts.audience, null, visual),
        ...factProblems(t.text, t.lang, ctx)
          .filter((p) => p.kind !== "color")
          .map((p): ReviewItem => ({ platform: t.platform, lang: t.lang, kind: "claims", status: "fail", note: factNote(p) })),
      ],
    ]),
  );
  let ai: Map<string, ReviewItem[]> | null = null;
  let model = "";
  let unavailable: PostReview["unavailable"] = null;
  let capScope: PostReview["capScope"] = null;
  try {
    const r = targets.length ? await reviewTexts(rt, ref, facts, targets, g.brain, { memo: o.memo ?? null }) : null;
    ai = r?.items ?? new Map();
    model = r?.model ?? "";
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    unavailable = fallbackFor(e) ?? "failed";
    capScope = capScopeOf(e);
  }
  const itemsOf = (key: string): ReviewItem[] => {
    const c = code.get(key) ?? [];
    const fromAi = ai?.get(key);
    // The AI's items replace code's language item (they already hold the script check); copy and facts stay code's.
    return fromAi ? [...fromAi, ...c.filter((x) => x.kind !== "language")] : c;
  };
  const versions: PostAi["versions"] = {};
  const picked: ReviewItem[] = [];
  const texts: Record<string, Record<string, string>> = {};
  for (const [platform, v] of Object.entries(w.versions)) {
    const captions: Record<string, CaptionSet> = {};
    for (const [lang, set] of Object.entries(v?.captions ?? {})) {
      // Rank: passes everything; then fits the post's angle; then the fewest failures; ties keep the model's best.
      const rank = set.options.map((_, i) => {
        const its = itemsOf(`${platform}|${lang}|${i}`);
        const fails = its.filter((x) => x.status === "fail");
        return [fails.length ? 1 : 0, fails.some((x) => x.kind === "angle") ? 1 : 0, fails.length, i === set.best ? 0 : 1];
      });
      const order = set.options.map((_, i) => i).sort((a, b) => {
        for (let k = 0; k < 4; k++) if (rank[a][k] !== rank[b][k]) return rank[a][k] - rank[b][k];
        return a - b;
      });
      const best = order.length ? order[0] : set.best;
      captions[lang] = { ...set, best };
      if (set.options[best]) {
        picked.push(...itemsOf(`${platform}|${lang}|${best}`));
        (texts[platform] ??= {})[lang] = set.options[best].text;
      }
    }
    versions[platform as PlatformId] = { hashtags: v!.hashtags, captions };
  }
  const review = buildReview(picked, { by: ai ? "ai" : "rules", at: o.now, tries: o.tries, textHash: captionsHash(texts), model, software: !!facts.business, unavailable, capScope });
  return { versions, review };
}

/** Writes one post's captions. `final`: a passing outage on this try falls back instead of throwing (no try left).
 *  A3: every version goes through the reviewer; a failing one is written again with the reasons (at most
 *  MAX_REGENERATIONS times); what is saved carries its review, score and "needs a person" flag. An Autopilot
 *  pre-write is then scheduled when the gate passes, else sent to a person with the reasons. */
export async function writePost(
  rt: Pick<AiRuntime, "db" | "clock" | "provider" | "meter"> & { notifier?: AiRuntime["notifier"]; images?: AiRuntime["images"]; files?: AiRuntime["files"] },
  ref: { workspaceId: string; memberId: string | null; runId: string | null },
  postId: string,
  o: { final: boolean; brief?: string; via?: "ai" | "autopilot"; ahead?: boolean; progress?: (pct: number) => Promise<void> },
): Promise<WriteOutcome> {
  const loaded = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    if (!(await mayEdit(s, ref.memberId))) throw new PostTextError("You can't change posts any more. Ask the owner.");
    return { ...(await loadPostFacts(s, postId, rt.clock.now())), gate: await loadGate(s, postId) };
  });
  if (!nextStatus(loaded.status, "save")) throw new PostTextError("This post is already out, so it can't be changed.");
  // (V1) the owner's own video: the writer sees its cover frame (context only, never facts)
  const facts = { ...loaded.facts, brief: o.brief ?? "", ownVideo: await ownVideoFrames(loaded.ownVideo, rt.files ?? rt.images?.store) };
  if (!facts.platforms.length) throw new PostTextError("The post isn't on any platform yet.");
  // A3 fix: a giveaway post without its details could never pass the offer rule; the owner adds them first.
  if (needsGiveawayDetails({ title: facts.title, campaignName: facts.campaign?.name, giveaway: facts.giveaway })) throw new PostTextError(GIVEAWAY_MISSING);
  await o.progress?.(15);
  const cref = { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId, jobId: ref.runId };
  let ai: PostAi;
  let fixes: string[] = [];
  let review: PostReview | null = null;
  let tries = 0;
  // A3 fix: a caption the reviewer already judged (an earlier try, "Check with AI") keeps its verdict.
  const memo = chainMemo(memoryMemo(), dbReviewMemo(rt.db, ref.workspaceId, () => rt.clock.now()));
  try {
    let last: { w: Written; review: PostReview } | null = null;
    let feedback: string[] = [];
    for (;;) {
      tries++;
      let w: Written;
      try {
        w = await writeCaptions(rt, cref, facts, loaded.brain, { feedback });
      } catch (e) {
        // A regeneration that can't run (budget, outage) keeps the last version and its review.
        if (last) {
          tries--;
          break;
        }
        throw e;
      }
      await o.progress?.(Math.min(70, 15 + tries * 20));
      const r = await reviewOptions(rt, cref, facts, w, loaded.gate, { now: rt.clock.now(), tries, memo });
      last = { w: { ...w, versions: r.versions }, review: r.review };
      if (!r.review.needsPerson || r.review.by !== "ai" || tries > MAX_REGENERATIONS) break;
      feedback = r.review.reasons;
    }
    const w = last!.w;
    review = last!.review;
    ai = { runId: ref.runId, promptVersion: captionPromptVersion({ playbook: !!facts.playbook, software: !!facts.business, writing: ownWriting(facts.platforms).length > 0 }), model: w.model, provider: w.provider, at: rt.clock.now().toISOString(), fallback: null, fixes: w.fixes, versions: w.versions };
    fixes = w.fixes;
  } catch (e) {
    if (e instanceof AiError && e.kind === "invalid" && !e.retryable && /out of stock/.test(e.message)) throw new PostTextError(e.message);
    const fallback = fallbackFor(e);
    if (!fallback || (fallback === "unavailable" && !o.final)) throw e;
    ai = standIn(facts, { at: rt.clock.now().toISOString(), fallback, capScope: capScopeOf(e), runId: ref.runId });
  }
  await o.progress?.(80);
  const via = o.via ?? "ai";
  const gate = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    await saveCaptions(s, postId, ai, { memberId: ref.memberId, startVersion: loaded.version, via, ahead: !!o.ahead && via !== "autopilot" });
    // (R4) the playbook's hashtag mix and its reason go on the post's plan (what the Why? drawer shows)
    if (facts.playbook) await savePlaybookTags(s, postId, facts, ai);
    // The stored review must be of what was saved: a person's words kept meanwhile (or the simple version) get code's
    // checks now, and the AI review again when they send it.
    const saved = await loadGate(s, postId);
    const fresh: PostReview =
      review && review.textHash === captionsHash(saved.captions)
        ? review
        : { ...(await reviewLoaded(null, cref, saved, { now: rt.clock.now(), tries })), unavailable: ai.fallback ?? "off", ...(ai.capScope ? { capScope: ai.capScope } : {}) };
    const stored = await storeGate(s, postId, rt.clock.now(), await ruleGate(s, postId), fresh);
    return { review: fresh, score: stored.score };
  });
  let autopilot: WriteOutcome["autopilot"] = null;
  if (via === "autopilot") {
    autopilot = await withWorkspace(rt.db, ref.workspaceId, (s) => handOn(s, postId, gate.review, gate.score, rt.clock.now()));
    if (autopilot && !autopilot.auto) await rt.notifier?.notify(ref.workspaceId, { kind: "approval_waiting", postId }).catch(() => {});
  } else if (o.ahead) {
    // (R0) Approval mode: the finished post goes for approval (app notice here, Telegram's preview with Approve / Edit / Reject)
    const sent = await withWorkspace(rt.db, ref.workspaceId, (s) => handOnAhead(s, postId, gate.review, rt.clock.now()));
    if (sent) {
      autopilot = { auto: false, reason: sent.reason };
      await rt.notifier?.notify(ref.workspaceId, { kind: "approval_waiting", postId }).catch(() => {});
    }
  }
  return { postId, fallback: ai.fallback, fixes, model: ai.model, provider: ai.provider, score: gate.score, needsPerson: gate.review.needsPerson, tries, autopilot };
}

/** (A3) Autopilot hands a pre-written draft on: scheduled by itself when the gate and its rules pass on every platform
 *  (the real score, the AI reviewer's verdict, the daily cap), otherwise sent for approval with the reason. A post a
 *  person already moved on (not a draft any more) is left alone. */
export async function handOn(s: ScopedTx, postId: string, review: PostReview, score: number, now: Date): Promise<{ auto: boolean; reason: string } | null> {
  await postsRepo.lock(s, postId);
  const r = await postsRepo.get(s, postId);
  if (!r || r.status !== "draft") return null;
  const hard = hardFailures(await ruleGate(s, postId));
  const input = await autopilotInput(s, postId, review, score);
  if (!input) return null;
  const d = hard.length ? { auto: false, reason: `Fix first: ${hard[0]}` } : await autopilotCheck(s, input.post, input);
  const to = nextStatus(r.status as PostStatus, d.auto ? "autoApprove" : "submit");
  if (!to) return null;
  await postsRepo.update(s, postId, { status: to, changesRequested: false });
  if (d.auto) {
    await postsRepo.addApproval(s, { postId, memberId: null, action: "auto_approve", via: "autopilot", at: now });
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "autopilot", action: "post.auto_approved", targetType: "post", targetId: postId, detail: { what: `Autopilot approved “${r.title}” (quality ${score})` } });
  } else {
    await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "autopilot", action: "post.submitted", targetType: "post", targetId: postId, detail: { what: `Autopilot sent “${r.title}” for approval: ${d.reason}` } });
    await approvalNoticeInApp(s, postId, r.title, d.reason, now);
  }
  return d;
}

/** (R0, owner decision 2026-12-22) A post on Approval-mode platforms that ContentBee wrote ahead of time goes for
 *  approval as a finished post: review, an audit line, and the in-app notice for approvers (Telegram's preview is sent by
 *  the caller). A post a person already moved on (not a draft any more) is left alone. The gate's blocking failures
 *  are named in the notice, so the approver sees what to fix first. */
export async function handOnAhead(s: ScopedTx, postId: string, review: PostReview, now: Date): Promise<{ reason: string } | null> {
  await postsRepo.lock(s, postId);
  const r = await postsRepo.get(s, postId);
  if (!r || r.status !== "draft" || r.deletedAt) return null;
  const to = nextStatus(r.status as PostStatus, "submit");
  if (!to) return null;
  const hard = hardFailures(await ruleGate(s, postId));
  const person = review.needsPerson ? review.reasons[0] : null;
  // (R3) the trend check's extra post says where it came from (and is always a person's to approve)
  const trend = (r.plan as { trend?: { title?: string } | null } | null)?.trend ?? null;
  const reason = hard.length ? `Fix first: ${hard[0]}` : person ? `Check first: ${person}` : trend ? TREND_APPROVAL_REASON : "Written ahead of time, ready for you";
  await postsRepo.update(s, postId, { status: to, changesRequested: false });
  await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: "ai", action: "post.submitted", targetType: "post", targetId: postId, detail: { what: trend ? `${BRAND.name} wrote the trend check's extra post “${r.title}” and sent it for approval` : `${BRAND.name} wrote “${r.title}” ahead of time and sent it for approval` } });
  for (const m of await membersRepo.list(s)) {
    if (m.status !== "active" || !can(m.role as Role, "approve")) continue;
    const prefs = await prefsRepo.get(s, m.id);
    if (!mergeNotify(prefs?.notify as Parameters<typeof mergeNotify>[0]).approval_waiting?.inapp) continue;
    await notificationsRepo.add(s, { kind: "approval_waiting", memberId: m.id, text: trend ? `Extra post from the trend check: “${r.title}” is written and waiting for your approval${reason === TREND_APPROVAL_REASON ? "" : ` (${reason.charAt(0).toLowerCase()}${reason.slice(1)})`}` : `“${r.title}” is written and waiting for your approval (${reason.charAt(0).toLowerCase()}${reason.slice(1)})`, link: `/app/approvals?post=${postId}`, at: now });
  }
  return { reason };
}

/** (A3 fix) The in-app notice when Autopilot holds a written post for approval (Telegram already gets its own): one per
 *  active member who may approve and keeps the "A post needs my approval" alert on in the app (Settings → Notifications). */
export async function approvalNoticeInApp(s: ScopedTx, postId: string, title: string, reason: string, now: Date): Promise<number> {
  let n = 0;
  for (const m of await membersRepo.list(s)) {
    if (m.status !== "active" || !can(m.role as Role, "approve")) continue;
    const prefs = await prefsRepo.get(s, m.id);
    if (!mergeNotify(prefs?.notify as Parameters<typeof mergeNotify>[0]).approval_waiting?.inapp) continue;
    await notificationsRepo.add(s, { kind: "approval_waiting", memberId: m.id, text: `Autopilot needs your approval for “${title}”: ${reason}`, link: `/app/approvals?post=${postId}`, at: now });
    n++;
  }
  return n;
}

/** (A4 fix) Autopilot couldn't pre-write an idea post for a reason only a person can fix (the product is out of
 *  stock, a giveaway has no details): the post stays an idea, and each active member who may edit posts and keeps
 *  "A post needs my approval" on in the app gets a notice with the reason and a link to the post. Telegram follows
 *  the same alert (the notifier's `autopilot_failed`). Returns the post's title (null: the post is gone). */
export async function autopilotFailedInApp(s: ScopedTx, postId: string, reason: string, now: Date, who = "Autopilot"): Promise<string | null> {
  const r = await postsRepo.get(s, postId);
  if (!r || r.deletedAt) return null;
  for (const m of await membersRepo.list(s)) {
    if (m.status !== "active" || !can(m.role as Role, "edit")) continue;
    const prefs = await prefsRepo.get(s, m.id);
    if (!mergeNotify(prefs?.notify as Parameters<typeof mergeNotify>[0]).approval_waiting?.inapp) continue;
    await notificationsRepo.add(s, { kind: "approval_waiting", memberId: m.id, text: `${who} couldn't write “${r.title}”: ${reason}`, link: `/app/studio/${postId}`, at: now });
  }
  await auditRepo.append(s, { actorMemberId: null, actorLabel: BRAND.name, via: who === "Autopilot" ? "autopilot" : "ai", action: "post.autopilot_failed", targetType: "post", targetId: postId, detail: { what: `${who} couldn't write “${r.title}”: ${reason}` } });
  return r.title;
}

/** The simple version for a post (AI off, over budget, down or refused). */
export function standIn(f: PostFacts, meta: { at: string; fallback: AiFallback; capScope?: CapScope | null; runId?: string | null }): PostAi {
  return simplePostAi(
    { title: f.title, product: f.product, money: moneyOf(f), cta: f.cta, ctas: f.ctas, software: standInSoftware(f), platforms: f.platforms, defaultLanguage: f.languages[0], languages: f.languages, brandHashtags: f.brandHashtags },
    f.region,
    (id) => registry.manifest(id),
    meta,
  );
}

/** AI off: the simple version, saved the same way (the API answers with an already finished job). */
export async function writePostSimple(db: Db, now: Date, ref: { workspaceId: string; memberId: string | null }, postId: string): Promise<WriteOutcome> {
  const loaded = await withWorkspace(db, ref.workspaceId, (s) => loadPostFacts(s, postId));
  if (!nextStatus(loaded.status, "save")) throw new PostTextError("This post is already out, so it can't be changed.");
  if (!loaded.facts.platforms.length) throw new PostTextError("The post isn't on any platform yet.");
  const ai = standIn(loaded.facts, { at: now.toISOString(), fallback: "off" });
  await withWorkspace(db, ref.workspaceId, (s) => saveCaptions(s, postId, ai, { memberId: ref.memberId, startVersion: loaded.version, via: "ai" }));
  return { postId, fallback: "off", fixes: [], model: "", provider: "stand-in" };
}

/** (R4) The hashtag mix of the version with the most slots, as a playbook choice with its reason and label. */
async function savePlaybookTags(s: ScopedTx, postId: string, facts: PostFacts, ai: PostAi): Promise<void> {
  const p = facts.playbook;
  const row = await postsRepo.get(s, postId);
  const plan = row?.plan as PostPlan | null;
  if (!p || !plan?.playbook) return;
  const tags = Object.values(ai.versions ?? {}).map((v) => v.hashtags).sort((a, b) => b.length - a.length)[0] ?? [];
  if (!tags.length) return;
  const mix = mixHashtags({ brand: facts.brandHashtags, candidates: tags, picks: p.picks, local: p.local, localWords: p.localWords, stats: new Map(p.stats), max: tags.length, lang: p.lang, signals: p.signals });
  await postsRepo.setPlan(s, postId, { ...plan, playbook: withChoice(plan.playbook, mix.choice) });
}
