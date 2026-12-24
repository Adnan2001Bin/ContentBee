/* The plan catalogue (global). Prices per billing currency; the demo fixtures are in the fixture billing currency. */
import { sql } from "drizzle-orm";
import { billing, plans as planFixtures } from "@contentbee/shared/fixtures";
import { plans } from "../schema";
import type { SystemTx } from "../scope";

export async function seedPlans(s: SystemTx): Promise<void> {
  const rows = planFixtures.map((p, i) => ({
    id: p.id,
    name: p.name,
    tagline: p.for,
    prices: { [billing.currency]: { month: p.month, year: p.year } },
    limits: { posts: p.posts, workspaces: p.workspaces, seats: p.seats },
    gates: p.gates,
    features: p.features,
    popular: p.popular ?? false,
    position: i,
  }));
  await s.tx
    .insert(plans)
    .values(rows)
    .onConflictDoUpdate({
      target: plans.id,
      set: {
        name: sql`excluded.name`,
        tagline: sql`excluded.tagline`,
        prices: sql`excluded.prices`,
        limits: sql`excluded.limits`,
        features: sql`excluded.features`,
        gates: sql`excluded.gates`,
        popular: sql`excluded.popular`,
        position: sql`excluded.position`,
      },
    });
}
