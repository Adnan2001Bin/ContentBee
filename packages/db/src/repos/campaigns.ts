/* Campaigns with their products. Slots, published posts, reach and clicks are derived from the campaign's posts. */
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { uuidv7 } from "@contentbee/config";
import { campaignProducts, campaigns, postMetrics, posts, publishJobs } from "../schema";
import type { ScopedTx } from "../scope";

export type CampaignRow = typeof campaigns.$inferSelect;
export type CampaignInput = Omit<typeof campaigns.$inferInsert, "id" | "workspaceId" | "createdAt" | "updatedAt">;
export type CampaignWithProducts = CampaignRow & { productIds: string[] };
export type CampaignStats = { posts: number; published: number; reach: number; clicks: number };

const mine = (s: ScopedTx, id: string) => and(eq(campaigns.workspaceId, s.workspaceId), eq(campaigns.id, id));

async function withProducts(s: ScopedTx, rows: CampaignRow[]): Promise<CampaignWithProducts[]> {
  if (!rows.length) return [];
  const links = await s.tx.select().from(campaignProducts).where(eq(campaignProducts.workspaceId, s.workspaceId)).orderBy(asc(campaignProducts.position));
  return rows.map((r) => ({ ...r, productIds: links.filter((l) => l.campaignId === r.id).map((l) => l.productId) }));
}

/** Newest first (a new campaign shows at the top, like the mock). */
export async function list(s: ScopedTx): Promise<CampaignWithProducts[]> {
  return withProducts(s, await s.tx.select().from(campaigns).where(eq(campaigns.workspaceId, s.workspaceId)).orderBy(desc(campaigns.createdAt), desc(campaigns.id)));
}

export async function get(s: ScopedTx, id: string): Promise<CampaignWithProducts | null> {
  const [one] = await withProducts(s, await s.tx.select().from(campaigns).where(mine(s, id)));
  return one ?? null;
}

export async function create(s: ScopedTx, input: CampaignInput, productIds: string[], id: string = uuidv7()): Promise<CampaignWithProducts> {
  await s.tx.insert(campaigns).values({ ...input, id, workspaceId: s.workspaceId });
  if (productIds.length) await s.tx.insert(campaignProducts).values(productIds.map((productId, position) => ({ workspaceId: s.workspaceId, campaignId: id, productId, position })));
  return (await get(s, id))!;
}

export async function update(s: ScopedTx, id: string, patch: Partial<CampaignInput>): Promise<CampaignWithProducts | null> {
  const [row] = await s.tx.update(campaigns).set(patch).where(mine(s, id)).returning();
  return row ? get(s, id) : null;
}

/** Per campaign: how many live posts, how many published, and the reach and clicks of their latest metrics. */
export async function stats(s: ScopedTx): Promise<Map<string, CampaignStats>> {
  const latest = s.tx
    .selectDistinctOn([publishJobs.postId], { postId: publishJobs.postId, reach: postMetrics.reach, clicks: postMetrics.clicks })
    .from(postMetrics)
    .innerJoin(publishJobs, and(eq(publishJobs.workspaceId, postMetrics.workspaceId), eq(publishJobs.id, postMetrics.jobId)))
    .where(eq(postMetrics.workspaceId, s.workspaceId))
    .orderBy(publishJobs.postId, desc(postMetrics.takenAt))
    .as("latest");
  const rows = await s.tx
    .select({
      campaignId: posts.campaignId,
      posts: sql<number>`count(*)::int`,
      published: sql<number>`count(*) filter (where ${posts.status} = 'published')::int`,
      reach: sql<number>`coalesce(sum(${latest.reach}), 0)::int`,
      clicks: sql<number>`coalesce(sum(${latest.clicks}), 0)::int`,
    })
    .from(posts)
    .leftJoin(latest, eq(latest.postId, posts.id))
    .where(and(eq(posts.workspaceId, s.workspaceId), isNull(posts.deletedAt), sql`${posts.campaignId} is not null`))
    .groupBy(posts.campaignId);
  return new Map(rows.map((r) => [r.campaignId!, { posts: r.posts, published: r.published, reach: r.reach, clicks: r.clicks }]));
}
