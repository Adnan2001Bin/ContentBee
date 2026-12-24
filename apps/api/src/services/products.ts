/* The business brain's products (api.md §2.3): list, read, add, change, remove with Undo, and the photo stand-in.
   Prices are in the workspace currency; a price the owner hasn't typed is stored as unknown (null), never guessed. */
import { aiOn, readPhotos, toPhotoSuggestion } from "./ai";
import { cutoutInfo, ensurePhotoCutout, ImageError, photoCutoutView } from "@contentbee/ai";
import { mediaRepo, productsRepo, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { fallbackText, type CutoutChoice, type PhotoCutout } from "@contentbee/shared/rules/images";
import { businessKind, kindData, productFields, productKindOf, productSaveProblem } from "@contentbee/shared/rules/business-kind";
import { samplePhotoReading } from "@contentbee/shared/rules/onboarding-content";
import type { BillingPeriod, LinkKind, Product, ProductKind } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import { isUuid, type WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import { cutoutUrl, readyImages, toImageRef } from "./media";

type Row = productsRepo.ProductRow;
/** What the page sends: the product's fields, and its photos as media ids in order (first = main). */
export type ProductInput = Omit<Product, "id" | "images"> & { images?: string[] };

const GONE = "That product no longer exists.";

export function toProduct(r: Row, photos: mediaRepo.MediaRow[] = []): Product {
  return {
    images: photos.map(toImageRef),
    id: r.id,
    name: r.name,
    category: r.category,
    price: r.price ?? 0,
    sizes: r.sizes,
    stock: r.stock,
    color: r.color,
    ...(r.colorName ? { colorName: r.colorName } : {}),
    shape: r.shape,
    tags: r.tags,
    confirmedTags: r.confirmedTags,
    names: r.names as Product["names"],
    promote: r.promote,
    description: r.description,
    url: r.url,
    sku: r.sku,
    priceKnown: r.priceKnown,
    // (BT1) a software business's plan or feature: how often its price is paid, and what its link opens
    ...(r.billingPeriod ? { billingPeriod: r.billingPeriod as BillingPeriod } : {}),
    ...(r.linkKind ? { linkKind: r.linkKind as LinkKind } : {}),
  };
}

/** Page fields → row fields (stored as given, like the mock). A price that was never typed is stored as unknown (null). */
function toRow(p: Partial<ProductInput>): productsRepo.ProductPatch {
  const row: productsRepo.ProductPatch = {};
  for (const k of ["category", "sizes", "stock", "color", "colorName", "shape", "tags", "confirmedTags", "names", "promote", "description", "url", "sku", "billingPeriod", "linkKind"] as const) {
    if (p[k] !== undefined) (row as Record<string, unknown>)[k] = typeof p[k] === "string" ? (p[k] as string).trim() : p[k];
  }
  if (p.name !== undefined) row.name = p.name.trim();
  if (p.priceKnown !== undefined) row.priceKnown = p.priceKnown;
  if (p.price !== undefined) row.price = p.priceKnown === false && p.price === 0 ? null : p.price;
  if (p.stock !== undefined) row.availability = p.stock === 0 ? "out" : "";
  return row;
}

function check(p: Partial<ProductInput>, kind: ProductKind) {
  const bad = productSaveProblem(p, kind);
  if (bad) throw new HttpError("invalid", bad.message, { [bad.field]: bad.code });
}

/** (BT1) What the workspace sells, from its business type. */
const kindOf = async (s: ScopedTx) => productKindOf((await workspacesRepo.getCurrent(s))?.category);

/** (A7 browser test) A cut-out can be made: the AI is on with a background-removal service. */
const cutoutsOn = (deps: ServiceDeps) => aiOn(deps) && !!deps.ai.images?.cutout;

/** What the product sheet shows for a photo's cut-out (no service call). */
function cutoutView(photo: mediaRepo.MediaRow, cut: mediaRepo.MediaRow | null | undefined, available: boolean): PhotoCutout {
  const info = cutoutInfo(cut);
  const choice = photo.cutoutChoice === "cutout" || photo.cutoutChoice === "framed" ? photo.cutoutChoice : null;
  return photoCutoutView({ mediaId: photo.id, src: cut ? cutoutUrl(photo.workspaceId, photo.id) : null, edges: info.edges, choice, available, sandbox: info.sandbox });
}

/** Products with their photos (one query for all of them), each photo with its cut-out view. */
async function withPhotos(s: ScopedTx, rows: Row[], available = false): Promise<Product[]> {
  const photos = await mediaRepo.productPhotos(s, rows.map((r) => r.id));
  const cuts = await mediaRepo.derivedMany(s, [...photos.values()].flat().map((m) => m.id), "cutout");
  return rows.map((r) => {
    const p = toProduct(r, photos.get(r.id));
    const byId = new Map((photos.get(r.id) ?? []).map((m) => [m.id, m]));
    return { ...p, images: (p.images ?? []).map((im) => ({ ...im, cutout: cutoutView(byId.get(im.id)!, cuts.get(im.id), available) })) };
  });
}

const one = async (deps: ServiceDeps, s: ScopedTx, r: Row) => (await withPhotos(s, [r], cutoutsOn(deps)))[0];

async function found(s: ScopedTx, id: string): Promise<Row> {
  const r = await productsRepo.get(s, id);
  if (!r) throw new HttpError("not_found", GONE);
  return r;
}

export function list(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Product[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => withPhotos(s, await productsRepo.list(s), cutoutsOn(deps)));
}

export function get(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<Product> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => one(deps, s, await found(s, id)));
}

export function create(deps: ServiceDeps, ctx: WorkspaceCtx, input: ProductInput): Promise<Product> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const kind = await kindOf(s);
    check(input, kind);
    const images = input.images ? await readyImages(s, input.images, { videos: kindData(kind).product.video }) : [];
    const row = await productsRepo.create(s, { ...(toRow(productFields({ priceKnown: true, ...input }, kind)) as productsRepo.ProductInput), name: input.name.trim() });
    await mediaRepo.setProductPhotos(s, row.id, images.map((m) => m.id));
    await audit(s, ctx, "product.created", `Added product “${row.name}”`, { type: "product", id: row.id });
    return one(deps, s, row);
  });
}

export function update(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, patch: Partial<ProductInput>): Promise<Product> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const kind = await kindOf(s);
    check(patch, kind);
    const before = await found(s, id);
    const { images, ...fields } = patch;
    if (images) await mediaRepo.setProductPhotos(s, id, (await readyImages(s, images, { videos: kindData(kind).product.video })).map((m) => m.id));
    const row = Object.keys(fields).length ? await productsRepo.update(s, id, toRow(productFields(fields, kind, toProduct(before)))) : before;
    if (!row) throw new HttpError("not_found", GONE);
    return one(deps, s, row);
  });
}

export function remove(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<{ id: string }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const p = await found(s, id);
    await productsRepo.softDelete(s, id, deps.clock.now());
    await audit(s, ctx, "product.removed", `Removed product “${p.name}”`, { type: "product", id });
    return { id };
  });
}

/** Undo of a remove: the product comes back in its old place (the list is ordered by when it was added). */
export function restore(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<Product> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const live = await productsRepo.get(s, id);
    if (live) return one(deps, s, live); // already back (a second Undo click)
    const row = await productsRepo.restore(s, id);
    if (!row) throw new HttpError("not_found", GONE);
    await audit(s, ctx, "product.restored", `Restored product “${row.name}”`, { type: "product", id });
    return one(deps, s, row);
  });
}

/** Reads a new product photo: name, category, type, colour, a likely material, a description and tags. Never a price,
 *  stock, sizes or SKU. With a mediaId and AI on (A1) the vision model reads the photo (metered and capped); without
 *  either, the rule-based stand-in answers as before. (BT1) A software business: a screenshot of a plan or a feature
 *  (or a short video's first picture). */
export async function analysePhoto(deps: ServiceDeps, ctx: WorkspaceCtx, n: number, mediaId?: string) {
  if (mediaId && aiOn(deps)) return toPhotoSuggestion(await readPhotos(deps, ctx, [mediaId]));
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const category = (await workspacesRepo.getCurrent(s))?.category;
    if (mediaId) await readyImages(s, [mediaId], { videos: businessKind(category).product.video });
    return samplePhotoReading(category, n);
  });
}

/* ---------- (A7 browser test) a photo's cut-out: "Is this only your product?" ---------- */

async function photoRow(s: ScopedTx, mediaId: string): Promise<mediaRepo.MediaRow> {
  const m = isUuid(mediaId) ? await mediaRepo.get(s, mediaId) : null;
  if (!m || m.parentId || m.kind !== "image") throw new HttpError("not_found", "That photo no longer exists.");
  if (m.status !== "ready") throw new HttpError("invalid", "This photo isn't ready yet.");
  return m;
}

/** The photo's cut-out for the product sheet: the kept one, or made now when a service is set up (one metered call,
 *  then kept and used by every image). The photo itself never changes. */
export async function photoCutout(deps: ServiceDeps, ctx: WorkspaceCtx, mediaId: string): Promise<PhotoCutout> {
  const { m, cut } = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const m = await photoRow(s, mediaId);
    return { m, cut: await mediaRepo.derived(s, m.id, "cutout") };
  });
  if (!cutoutsOn(deps)) {
    const v = cutoutView(m, cut, false);
    return cut ? v : { ...v, note: fallbackText("no_cutout", undefined) };
  }
  const ai = deps.ai!;
  let made: Awaited<ReturnType<typeof ensurePhotoCutout>>;
  try {
    made = await ensurePhotoCutout({ meter: ai.meter, images: ai.images!, db: deps.db, clock: deps.clock }, { workspaceId: ctx.workspaceId, memberId: ctx.member.id }, m.id, { make: true });
  } catch (e) {
    if (e instanceof ImageError) throw new HttpError(e.code === "gone" ? "not_found" : "invalid", e.message);
    throw e;
  }
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const fresh = await photoRow(s, m.id);
    const v = cutoutView(fresh, await mediaRepo.derived(s, m.id, "cutout"), true);
    if (!made.cutout && made.fallback) return { ...v, note: fallbackText(made.fallback, made.capScope) };
    if (made.cutout && !v.edges) return { ...v, edges: made.cutout.edges };
    return v;
  });
}

/** The owner's choice for a photo's images (null: the edge check decides). Every image path follows it. */
export function setCutoutChoice(deps: ServiceDeps, ctx: WorkspaceCtx, mediaId: string, choice: CutoutChoice | null): Promise<PhotoCutout> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const m = await photoRow(s, mediaId);
    const row = await mediaRepo.setCutoutChoice(s, m.id, choice);
    if (!row) throw new HttpError("not_found", "That photo no longer exists.");
    const what = choice === "framed" ? "show it framed" : choice === "cutout" ? "use the cut-out" : "let the edge check decide";
    await audit(s, ctx, "media.cutout_choice", `Images of the photo “${m.name || "untitled"}”: ${what}`, { type: "media", id: m.id });
    return cutoutView(row, await mediaRepo.derived(s, m.id, "cutout"), cutoutsOn(deps));
  });
}

