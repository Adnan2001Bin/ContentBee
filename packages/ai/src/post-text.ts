/* The text engine around one post (A2): load the facts inside the workspace, write the captions (or the simple version
   when the AI can't), and save them as the studio would: through the post state machine, with the member's role checked
   again, an audit row (via "ai") and a live `post.updated`. Used by the `post.generate` job (worker), by the API when the
   AI is off, and by the Autopilot sweep that writes idea posts ahead of time. */
import { auditRepo, campaignsRepo, membersRepo, postsRepo, productsRepo, withWorkspace, type Db, type ScopedTx } from "@contentbee/db";
import { registry } from "@contentbee/shared/platforms/registry";
import type { Format, PlatformId } from "@contentbee/shared/platforms/types";
import { simplePostAi, type AiFallback, type PostAi } from "@contentbee/shared/rules/captions";
import type { CapScope } from "@contentbee/shared/rules/ai";
import { nextStatus } from "@contentbee/shared/rules/posts";
import { can } from "@contentbee/shared/rules/roles";
import type { Role } from "@contentbee/shared/types";
import { defaultRatio } from "@contentbee/shared/rules/studio";
import type { PostStatus } from "@contentbee/shared/types";
import { moneyOf, writeCaptions, type PostFacts, type TextProduct } from "./agents/text";
import { loadBrain } from "./brain";
import { CAPTION_PROMPT_VERSION } from "./prompts/caption";
import type { AiRuntime } from "./runtime";
import { AiError } from "./types";

export class PostTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PostTextError";
  }
}

const enabledIds = () => new Set(registry.enabled().map((m) => m.id));

export const toTextProduct = (p: productsRepo.ProductRow): TextProduct => ({
  name: p.name,
  names: (p.names ?? {}) as Record<string, string>,
  category: p.category,
  price: p.priceKnown && p.price != null ? Number(p.price) : null,
  sizes: p.sizes,
  color: p.color && !p.color.startsWith("#") ? p.color : "",
  tags: p.tags,
  description: p.description,
  stock: p.stock,
});

/** The post's facts and the brain block, read inside the workspace. */
export async function loadPostFacts(s: ScopedTx, postId: string): Promise<{ facts: PostFacts; brain: string; status: PostStatus; version: number }> {
  const r = await postsRepo.get(s, postId);
  if (!r) throw new PostTextError("That post no longer exists.");
  const brain = await loadBrain(s);
  const d = brain.data;
  const product = r.productId ? await productsRepo.get(s, r.productId) : null;
  const campaign = r.campaignId ? await campaignsRepo.get(s, r.campaignId) : null;
  const langs = [...new Set([d.defaultLanguage, ...d.captionLanguages].filter(Boolean))];
  const enabled = enabledIds();
  return {
    facts: {
      title: r.title,
      format: r.format as Format,
      pillar: r.pillar,
      brief: "",
      campaign: campaign ? { name: campaign.name, goal: campaign.goal, step: r.step } : null,
      product: product ? toTextProduct(product) : null,
      region: { currency: d.currency, locale: d.locale },
      banned: d.banned,
      brandHashtags: d.hashtags,
      cta: d.ctas[0] ?? "",
      languages: langs,
      platforms: r.versions.map((v) => v.platform as PlatformId).filter((p) => enabled.has(p)),
    },
    brain: brain.text,
    status: r.status as PostStatus,
    version: r.version,
  };
}

/** The member may still change posts (their role can change while a job waits). Null = ContentBee itself (Autopilot). */
async function mayEdit(s: ScopedTx, memberId: string | null): Promise<boolean> {
  if (!memberId) return true;
  const m = await membersRepo.get(s, memberId);
  return !!m && m.status === "active" && can(m.role as Role, "edit");
}

/** Saves the options and fills the captions with the best one per platform and language: every caption when nobody
 *  changed the post since the job started, otherwise only the empty ones (a person's words are never overwritten). */
export async function saveCaptions(s: ScopedTx, postId: string, ai: PostAi, o: { memberId: string | null; startVersion: number; via: "ai" | "autopilot" }): Promise<void> {
  await postsRepo.lock(s, postId);
  const r = await postsRepo.get(s, postId);
  if (!r) throw new PostTextError("That post no longer exists.");
  if (!(await mayEdit(s, o.memberId))) throw new PostTextError("You can't change posts any more. Ask the owner.");
  const to = nextStatus(r.status as PostStatus, "save");
  if (!to) throw new PostTextError("This post is already out, so it can't be changed.");
  const untouched = r.version === o.startVersion;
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
  const what = ai.fallback ? `Wrote a simple version of “${r.title}” (AI unavailable)` : `The AI wrote captions for “${r.title}”`;
  await auditRepo.append(s, { actorMemberId: o.memberId, actorLabel: "ContentBee", via: o.via, action: "post.written", targetType: "post", targetId: postId, detail: { what } });
}

export type WriteOutcome = { postId: string; fallback: AiFallback | null; fixes: string[]; model: string; provider: string };

/** With a reached cap: which one (the meter puts the scope in the error's detail). */
export function capScopeOf(e: unknown): CapScope | null {
  return e instanceof AiError && e.kind === "cap" && (e.opts.detail === "day" || e.opts.detail === "month" || e.opts.detail === "global") ? e.opts.detail : null;
}

/** Which failures fall back to the simple version (the job still ends "done" with the reason shown). */
export function fallbackFor(e: unknown): AiFallback | null {
  if (!(e instanceof AiError)) return null;
  if (e.kind === "cap") return "cap";
  if (e.kind === "refused") return "refused";
  if (e.kind === "unavailable") return "unavailable";
  if (e.kind === "schema" || e.kind === "truncated") return "failed";
  return null;
}

/** Writes one post's captions. `final`: a passing outage on this try falls back instead of throwing (no try left). */
export async function writePost(
  rt: Pick<AiRuntime, "db" | "clock" | "provider" | "meter">,
  ref: { workspaceId: string; memberId: string | null; runId: string | null },
  postId: string,
  o: { final: boolean; brief?: string; via?: "ai" | "autopilot"; progress?: (pct: number) => Promise<void> },
): Promise<WriteOutcome> {
  const loaded = await withWorkspace(rt.db, ref.workspaceId, async (s) => {
    if (!(await mayEdit(s, ref.memberId))) throw new PostTextError("You can't change posts any more. Ask the owner.");
    return loadPostFacts(s, postId);
  });
  if (!nextStatus(loaded.status, "save")) throw new PostTextError("This post is already out, so it can't be changed.");
  const facts = { ...loaded.facts, brief: o.brief ?? "" };
  if (!facts.platforms.length) throw new PostTextError("The post isn't on any platform yet.");
  await o.progress?.(20);
  let ai: PostAi;
  let fixes: string[] = [];
  try {
    const w = await writeCaptions(rt, { workspaceId: ref.workspaceId, memberId: ref.memberId, runId: ref.runId, jobId: ref.runId }, facts, loaded.brain);
    ai = { runId: ref.runId, promptVersion: CAPTION_PROMPT_VERSION, model: w.model, provider: w.provider, at: rt.clock.now().toISOString(), fallback: null, fixes: w.fixes, versions: w.versions };
    fixes = w.fixes;
  } catch (e) {
    if (e instanceof AiError && e.kind === "invalid" && !e.retryable && /out of stock/.test(e.message)) throw new PostTextError(e.message);
    const fallback = fallbackFor(e);
    if (!fallback || (fallback === "unavailable" && !o.final)) throw e;
    ai = standIn(facts, { at: rt.clock.now().toISOString(), fallback, capScope: capScopeOf(e), runId: ref.runId });
  }
  await o.progress?.(80);
  await withWorkspace(rt.db, ref.workspaceId, (s) => saveCaptions(s, postId, ai, { memberId: ref.memberId, startVersion: loaded.version, via: o.via ?? "ai" }));
  return { postId, fallback: ai.fallback, fixes, model: ai.model, provider: ai.provider };
}

/** The simple version for a post (AI off, over budget, down or refused). */
export function standIn(f: PostFacts, meta: { at: string; fallback: AiFallback; capScope?: CapScope | null; runId?: string | null }): PostAi {
  return simplePostAi(
    { title: f.title, product: f.product, money: moneyOf(f), cta: f.cta, platforms: f.platforms, defaultLanguage: f.languages[0], brandHashtags: f.brandHashtags },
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
