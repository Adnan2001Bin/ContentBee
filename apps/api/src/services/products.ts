/* The business brain's products (api.md §2.3): list, read, add, change, remove with Undo, and the photo stand-in.
   Prices are in the workspace currency; a price the owner hasn't typed is stored as unknown (null), never guessed. */
import { aiOn, readPhotos, toPhotoSuggestion } from "./ai";
import { mediaRepo, productsRepo, withWorkspace, type ScopedTx } from "@contentbee/db";
import * as F from "@contentbee/shared/fixtures";
import type { Product } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";
import { readyImages, toImageRef } from "./media";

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
  };
}

/** Page fields → row fields (stored as given, like the mock). A price that was never typed is stored as unknown (null). */
function toRow(p: Partial<ProductInput>): productsRepo.ProductPatch {
  const row: productsRepo.ProductPatch = {};
  for (const k of ["category", "sizes", "stock", "color", "colorName", "shape", "tags", "confirmedTags", "names", "promote", "description", "url", "sku"] as const) {
    if (p[k] !== undefined) (row as Record<string, unknown>)[k] = typeof p[k] === "string" ? (p[k] as string).trim() : p[k];
  }
  if (p.name !== undefined) row.name = p.name.trim();
  if (p.priceKnown !== undefined) row.priceKnown = p.priceKnown;
  if (p.price !== undefined) row.price = p.priceKnown === false && p.price === 0 ? null : p.price;
  if (p.stock !== undefined) row.availability = p.stock === 0 ? "out" : "";
  return row;
}

function check(p: Partial<ProductInput>) {
  if (p.name !== undefined && !p.name.trim()) throw new HttpError("invalid", "Give the product a name.", { name: "required" });
  if (p.price !== undefined && !(p.price >= 0)) throw new HttpError("invalid", "The price must be 0 or more.", { price: "min" });
}

/** Products with their photos (one query for all of them). */
async function withPhotos(s: ScopedTx, rows: Row[]): Promise<Product[]> {
  const photos = await mediaRepo.productPhotos(s, rows.map((r) => r.id));
  return rows.map((r) => toProduct(r, photos.get(r.id)));
}
const one = async (s: ScopedTx, r: Row) => (await withPhotos(s, [r]))[0];

async function found(s: ScopedTx, id: string): Promise<Row> {
  const r = await productsRepo.get(s, id);
  if (!r) throw new HttpError("not_found", GONE);
  return r;
}

export function list(deps: ServiceDeps, ctx: WorkspaceCtx): Promise<Product[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => withPhotos(s, await productsRepo.list(s)));
}

export function get(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<Product> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => one(s, await found(s, id)));
}

export function create(deps: ServiceDeps, ctx: WorkspaceCtx, input: ProductInput): Promise<Product> {
  check(input);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const images = input.images ? await readyImages(s, input.images) : [];
    const row = await productsRepo.create(s, { ...(toRow({ priceKnown: true, ...input }) as productsRepo.ProductInput), name: input.name.trim() });
    await mediaRepo.setProductPhotos(s, row.id, images.map((m) => m.id));
    await audit(s, ctx, "product.created", `Added product “${row.name}”`, { type: "product", id: row.id });
    return one(s, row);
  });
}

export function update(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, patch: Partial<ProductInput>): Promise<Product> {
  check(patch);
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const before = await found(s, id);
    const { images, ...fields } = patch;
    if (images) await mediaRepo.setProductPhotos(s, id, (await readyImages(s, images)).map((m) => m.id));
    const row = Object.keys(fields).length ? await productsRepo.update(s, id, toRow(fields)) : before;
    if (!row) throw new HttpError("not_found", GONE);
    return one(s, row);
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
    if (live) return one(s, live); // already back (a second Undo click)
    const row = await productsRepo.restore(s, id);
    if (!row) throw new HttpError("not_found", GONE);
    await audit(s, ctx, "product.restored", `Restored product “${row.name}”`, { type: "product", id });
    return one(s, row);
  });
}

/** Reads a new product photo: name, category, type, colour, a likely material, a description and tags. Never a price,
 *  stock, sizes or SKU. With a mediaId and AI on (A1) the vision model reads the photo (metered and capped); without
 *  either, the rule-based stand-in answers as before. */
export async function analysePhoto(deps: ServiceDeps, ctx: WorkspaceCtx, n: number, mediaId?: string) {
  if (mediaId && aiOn(deps)) return toPhotoSuggestion(await readPhotos(deps, ctx, [mediaId]));
  if (mediaId) await withWorkspace(deps.db, ctx.workspaceId, (s) => readyImages(s, [mediaId]));
  return { ...F.photoSuggestions[n % F.photoSuggestions.length] };
}
