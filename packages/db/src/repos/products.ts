/* Products (business brain). Delete is soft so the UI can Undo. */
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { products } from "../schema";
import type { ScopedTx } from "../scope";

export type ProductRow = typeof products.$inferSelect;
export type ProductInput = Omit<typeof products.$inferInsert, "id" | "workspaceId" | "createdAt" | "updatedAt" | "deletedAt">;
export type ProductPatch = Partial<ProductInput>;

const mine = (s: ScopedTx, id: string) => and(eq(products.workspaceId, s.workspaceId), eq(products.id, id));

/** Newest first (the business brain shows what was added last at the top; a restored product returns to its place). */
export function list(s: ScopedTx, opts: { includeDeleted?: boolean } = {}): Promise<ProductRow[]> {
  const where = opts.includeDeleted ? eq(products.workspaceId, s.workspaceId) : and(eq(products.workspaceId, s.workspaceId), isNull(products.deletedAt));
  return s.tx.select().from(products).where(where).orderBy(desc(products.createdAt), desc(products.id));
}

export async function get(s: ScopedTx, id: string): Promise<ProductRow | null> {
  const [row] = await s.tx.select().from(products).where(and(mine(s, id), isNull(products.deletedAt)));
  return row ?? null;
}

export async function create(s: ScopedTx, input: ProductInput, id: string = uuidv7()): Promise<ProductRow> {
  const [row] = await s.tx.insert(products).values({ ...input, id, workspaceId: s.workspaceId }).returning();
  return row;
}

export async function update(s: ScopedTx, id: string, patch: ProductPatch): Promise<ProductRow | null> {
  const [row] = await s.tx.update(products).set(patch).where(and(mine(s, id), isNull(products.deletedAt))).returning();
  return row ?? null;
}

export async function softDelete(s: ScopedTx, id: string, at: Date): Promise<boolean> {
  const rows = await s.tx.update(products).set({ deletedAt: at }).where(and(mine(s, id), isNull(products.deletedAt))).returning({ id: products.id });
  return rows.length === 1;
}

export async function restore(s: ScopedTx, id: string): Promise<ProductRow | null> {
  const [row] = await s.tx.update(products).set({ deletedAt: null }).where(and(mine(s, id), isNotNull(products.deletedAt))).returning();
  return row ?? null;
}
