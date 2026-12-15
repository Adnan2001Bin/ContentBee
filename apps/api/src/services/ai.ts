/* The AI in the API (A1, specs/ai/architecture.md): product photo reading, website reading (a job), usage and job
   state. The AI only suggests; these services return suggestions and the person confirms them through the normal
   routes with their own role. Without AI (AI_PROVIDER=off) every route keeps its rule-based stand-in. */
import { createHash } from "node:crypto";
import { AiError, PHOTO_PROMPT_VERSION, PageError, normalizeUrl, finishedJob, jobView, readProductPhoto, startJob, type AiRuntime, type ImageInput, type PhotoSuggestion } from "@contentbee/ai";
import { aiRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { capMessage, capPeriods } from "@contentbee/shared/rules/ai";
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

async function loadImages(deps: ServiceDeps, s: ScopedTx, ids: string[]): Promise<{ images: ImageInput[]; hash: string }> {
  const rows = await readyImages(s, ids.slice(0, 3));
  const images: ImageInput[] = [];
  const h = createHash("sha256");
  for (const r of rows) {
    if (!AI_MIMES.has(r.mime) || r.bytes > MAX_AI_IMAGE_BYTES) throw new HttpError("invalid", "This photo can't be read. Use a JPG, PNG or WebP under 5 MB.", { images: "unreadable" });
    const data = await deps.store.get(r.storageKey);
    if (!data) throw new HttpError("invalid", "A photo isn't ready yet or was removed. Upload it again.", { images: "not_ready" });
    images.push({ mime: r.mime as ImageInput["mime"], data });
    h.update(r.sha256 ?? createHash("sha256").update(data).digest("hex"));
  }
  return { images, hash: h.digest("hex") };
}

/** Reads product photos with the AI; the answer is cached per photo set. */
export async function readPhotos(deps: ServiceDeps & { ai: AiRuntime }, ctx: WorkspaceCtx, mediaIds: string[]): Promise<PhotoSuggestion> {
  const ai = deps.ai;
  const prep = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const w = await workspacesRepo.getCurrent(s);
    const { images, hash } = await loadImages(deps, s, mediaIds);
    const categories = [...new Set((await productsRepo.list(s)).map((p) => p.category).filter(Boolean))];
    const key = `photo:${hash}:${PHOTO_PROMPT_VERSION}:${ai.provider.modelFor("fast")}:${w?.defaultLanguage ?? ""}`;
    const hit = await aiRepo.cacheGet<PhotoSuggestion>(s, key, deps.clock.now());
    return { images, categories, key, hit, language: w?.defaultLanguage || w?.captionLanguages?.[0] || "en" };
  });
  if (prep.hit) return prep.hit;
  try {
    const r = await readProductPhoto(ai, { workspaceId: ctx.workspaceId, memberId: ctx.member.id, requestId: String(ctx.req.id) }, { images: prep.images, language: prep.language, categories: prep.categories });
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
