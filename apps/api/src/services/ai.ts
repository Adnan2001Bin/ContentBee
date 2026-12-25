/* The AI in the API (A1, specs/ai/architecture.md): product photo reading, website reading (a job), usage and job
   state. The AI only suggests; these services return suggestions and the person confirms them through the normal
   routes with their own role. Without AI (AI_PROVIDER=off) every route keeps its rule-based stand-in. */
import { createHash } from "node:crypto";
import {
  AiError, PageError, capScopeOf, editCaption, fallbackFor, finishedJob, jobView, loadBrain, normalizeUrl, photoPromptVersion, readProductPhoto, rewritePromptVersion, softwareBusiness, startJob, toTextProduct,
  type AiRuntime, type EditKind, type ImageInput, type PhotoSuggestion,
} from "@contentbee/ai";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { aiRepo, mediaRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { isSoftware } from "@contentbee/shared/rules/business-kind";
import { capMessage, capPeriods, type CapScope } from "@contentbee/shared/rules/ai";
import { editProblem, postLink, type AiFallback } from "@contentbee/shared/rules/captions";
import { calmer } from "@contentbee/shared/rules/studio";
import { ownWriting } from "@contentbee/shared/rules/writing";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import type { ServiceDeps } from "./common";
import { readyImages } from "./media";

/** Photos the AI may read: ready images of this workspace, at most 3, at most 5 MB each. */
const MAX_AI_IMAGE_BYTES = 5 * 1024 * 1024;
const AI_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
/** Photo readings are cached for 30 days (same bytes + prompt version + model = same answer). */
const PHOTO_CACHE_MS = 30 * 864e5;

export const aiOn = (deps: ServiceDeps): deps is ServiceDeps & { ai: AiRuntime } => !!deps.ai;

/** AiError → the API's error codes. A reached cap is `plan_limit` with the person's message. */
export function aiHttpError(e: unknown): unknown {
  if (!(e instanceof AiError)) return e;
  if (e.kind === "cap") return new HttpError("plan_limit", e.message || capMessage("month"));
  if (e.kind === "unavailable") return new HttpError("network", "The AI is busy right now. Try again in a minute.");
  return new HttpError("invalid", "The AI couldn't read this. Fill in the details yourself.");
}

/** `videos` (BT1): a short video of a plan or feature is read from its cover picture. */
async function loadImages(deps: ServiceDeps, s: ScopedTx, ids: string[], videos = false): Promise<{ images: ImageInput[]; hash: string }> {
  const rows = await readyImages(s, ids.slice(0, 3), { videos });
  const covers = await mediaRepo.derivedMany(s, rows.filter((r) => r.kind === "video").map((r) => r.id), "thumb");
  const images: ImageInput[] = [];
  const h = createHash("sha256");
  for (const row of rows) {
    const r = row.kind === "video" ? covers.get(row.id) : row;
    if (!r) throw new HttpError("invalid", "This video has no picture to read yet. Fill in the details yourself.", { images: "unreadable" });
    if (!AI_MIMES.has(r.mime) || r.bytes > MAX_AI_IMAGE_BYTES) throw new HttpError("invalid", "This photo can't be read. Use a JPG, PNG or WebP under 5 MB.", { images: "unreadable" });
    const data = await deps.store.get(r.storageKey);
    if (!data) throw new HttpError("invalid", "A photo isn't ready yet or was removed. Upload it again.", { images: "not_ready" });
    images.push({ mime: r.mime as ImageInput["mime"], data });
    h.update(r.sha256 ?? createHash("sha256").update(data).digest("hex"));
  }
  return { images, hash: h.digest("hex") };
}

/** Reads product photos with the AI; the answer is cached per photo set. */
export async function readPhotos(deps: ServiceDeps & { ai: AiRuntime }, ctx: WorkspaceCtx, mediaIds: string[], businessType?: string): Promise<PhotoSuggestion> {
  const ai = deps.ai;
  const prep = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    // (BT1) a software business sends screenshots (or a short video) of its plans and features. During setup the type is
    // the one picked there (the workspace gets it when setup finishes).
    const software = isSoftware(businessType ?? w?.category);
    const { images, hash } = await loadImages(deps, s, mediaIds, software);
    const categories = [...new Set((await productsRepo.list(s)).map((p) => p.category).filter(Boolean))];
    const key = `photo:${hash}:${photoPromptVersion(software)}:${ai.provider.modelFor("fast")}:${w?.defaultLanguage ?? ""}`;
    const hit = await aiRepo.cacheGet<PhotoSuggestion>(s, key, deps.clock.now());
    return { images, categories, key, hit, software, language: w?.defaultLanguage || w?.captionLanguages?.[0] || "en" };
  });
  if (prep.hit) return prep.hit;
  try {
    const r = await readProductPhoto(ai, { workspaceId: ctx.workspaceId, memberId: ctx.member.id, requestId: String(ctx.req.id) }, { images: prep.images, language: prep.language, categories: prep.categories, software: prep.software });
    const now = deps.clock.now();
    await withWorkspace(deps.db, ctx.workspaceId, (s) => aiRepo.cachePut(s, prep.key, r.suggestion, new Date(now.getTime() + PHOTO_CACHE_MS), now));
    return r.suggestion;
  } catch (e) {
    throw aiHttpError(e);
  }
}

/** The product sheet's shape (PhotoSuggestionSchema): never a price, stock, sizes or SKU. */
export const toPhotoSuggestion = (p: PhotoSuggestion) => ({
  name: p.name,
  category: p.category,
  sizes: "",
  color: p.colorHex,
  shape: p.shape,
  tags: p.tags,
  description: p.description,
  colorName: p.colorName,
  material: p.material,
  unsure: p.unsure,
  source: "ai" as const,
});

/* ---------- website reading (a job) ---------- */

export async function readWebsite(deps: ServiceDeps, ctx: WorkspaceCtx, raw: string) {
  let url: string;
  try {
    url = normalizeUrl(raw).toString();
  } catch (e) {
    throw new HttpError("invalid", e instanceof PageError ? e.message : "That doesn't look like a website address.", { url: "invalid" });
  }
  const input = { url };
  const ref = { workspaceId: ctx.workspaceId, memberId: ctx.member.id };
  if (!aiOn(deps)) {
    // Without AI there is nothing to read the page with: a finished job with empty suggestions (the owner types them).
    const empty = { url, about: "", audience: "", special: [], buyers: [], who: null, ages: [], tone: null, categories: [] };
    return finishedJob({ db: deps.db, clock: deps.clock }, ref, "website.read", input, empty);
  }
  return startJob(deps.ai, ref, "website.read", input, "profile");
}

export async function job(deps: ServiceDeps, ctx: WorkspaceCtx, id: string) {
  const v = await jobView(deps.db, ctx.workspaceId, id);
  if (!v) throw new HttpError("not_found", "That no longer exists.");
  return v;
}

/* ---------- usage (Settings → Billing) ---------- */

export async function usage(deps: ServiceDeps, ctx: WorkspaceCtx) {
  if (aiOn(deps)) return { on: true, ...(await deps.ai.meter.summary(ctx.workspaceId)) };
  // AI off: nothing is spent; the caps still come from config so the page shows the budget.
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    const p = capPeriods(deps.clock.now(), w?.timezone);
    const spent = await aiRepo.spend(s, p.dayStart, p.monthStart);
    const caps = deps.aiCaps ?? { monthlyUsd: 0, dailyUsd: 0 };
    return {
      on: false,
      month: { key: p.monthKey, spentMicros: spent.month, capMicros: Math.round(caps.monthlyUsd * 1e6) },
      day: { key: p.dayKey, spentMicros: spent.day, capMicros: Math.round(caps.dailyUsd * 1e6) },
      tasks: await aiRepo.byTask(s, p.monthStart),
    };
  });
}

/* ---------- caption edits (A2): rewrite chips, Translate, typed changes on Telegram ---------- */

/** Identical edits are answered from the cache for a day (same text, kind, language, product, brain and prompt). */
const EDIT_CACHE_MS = 24 * 3_600_000;
/** A quick call: the page (or the bot) waits for it, so it gives up after 20 s and the stand-in answers. */
const EDIT_TIMEOUT_MS = 20_000;

/** `calmer`: a typed change that asks for a calmer, more professional text (code then drops the emoji too). */
export type TextEditInput = { kind: EditKind; text: string; source?: string; instruction?: string; lang: string; productId: string | null; platforms: PlatformId[]; hashtags?: string[]; calmer?: boolean };

/** One caption edit by the text engine, checked by code. Null when the AI is off, over budget (the owners get the
 *  100% notice), down, too slow, or its answer failed the checks: the caller then uses the rule-based stand-in. */
export async function textEdit(deps: ServiceDeps, ctx: WorkspaceCtx, e: TextEditInput): Promise<string | null> {
  return (await textEditResult(deps, ctx, e)).text;
}

/** The same, with why there is no AI text (so the page can say it used the simple version, and which budget ran out). */
export type TextEditResult = { text: string | null; fallback: AiFallback | null; capScope: CapScope | null };

export async function textEditResult(deps: ServiceDeps, ctx: WorkspaceCtx, e: TextEditInput): Promise<TextEditResult> {
  if (!aiOn(deps)) return { text: null, fallback: "off", capScope: null };
  const ai = deps.ai;
  const now = deps.clock.now();
  // (LI1) the caption of one platform with its own way of writing is edited in that way (one for several isn't theirs)
  const way = e.platforms.length === 1 ? (ownWriting(e.platforms)[0] ?? null) : null;
  const prep = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const brain = await loadBrain(s);
    const p = e.productId ? await productsRepo.get(s, e.productId) : null;
    const hash = createHash("sha256").update(JSON.stringify([e.kind, e.text, e.source ?? "", e.instruction ?? "", e.lang, e.productId ?? "", [...e.platforms].sort(), e.hashtags ?? []])).digest("hex").slice(0, 32);
    // (BT1) a software business's captions are edited by the software rules, with their link kept under them
    const business = softwareBusiness(brain.data);
    const key = `rewrite:${hash}:${brain.version}:${rewritePromptVersion(!!business, !!way)}:${ai.provider.modelFor("fast")}`;
    return { brain, business, link: postLink(p, brain.data.website), product: p ? toTextProduct(p) : null, key, hit: await aiRepo.cacheGet<string>(s, key, now) };
  });
  // A3 fix: "More professional" never keeps emoji, even from an answer cached before the fix.
  // (A8 re-test) a cached answer passes today's edit checks too (shorter is shorter, no call to action nobody asked for)
  if (prep.hit && !editProblem(e.kind, e.kind === "translate" ? (e.source ?? "") : e.text, prep.hit, e.instruction ?? "")) return { text: e.kind === "pro" || e.calmer ? calmer(prep.hit) : prep.hit, fallback: null, capScope: null };
  const d = prep.brain.data;
  const ids = e.platforms.filter((p) => registry.has(p));
  const max = Math.min(...(ids.length ? ids : registry.enabled().map((m) => m.id)).map((id) => registry.manifest(id).text.maxCaption));
  try {
    const r = await editCaption(
      ai,
      { workspaceId: ctx.workspaceId, memberId: ctx.member.id, requestId: String(ctx.req.id) },
      { kind: e.kind, text: e.text, source: e.source, instruction: e.instruction, calmer: e.calmer, lang: e.lang, max, hashtags: e.hashtags ?? [], writing: way, facts: { product: prep.product, region: { currency: d.currency, locale: d.locale }, banned: d.banned, languages: [...new Set([d.defaultLanguage, ...d.captionLanguages])], ...(prep.business ? { business: prep.business, link: prep.link } : {}) } },
      prep.brain.text,
      { signal: AbortSignal.timeout(EDIT_TIMEOUT_MS) },
    );
    const at = deps.clock.now();
    await withWorkspace(deps.db, ctx.workspaceId, (s) => aiRepo.cachePut(s, prep.key, r.text, new Date(at.getTime() + EDIT_CACHE_MS), at));
    return { text: r.text, fallback: null, capScope: null };
  } catch (err) {
    if (err instanceof AiError) return { text: null, fallback: fallbackFor(err) ?? "failed", capScope: capScopeOf(err) };
    throw err;
  }
}
