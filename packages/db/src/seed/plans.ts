/* The plan catalogue (global). The shared plan data (`@contentbee/shared/fixtures` plans) is where it starts: names,
   taglines, prices, limits, gates and features. (B11a fix 1) `syncPlans` writes it on every `migrate` (development,
   tests and production alike) and every seed, so a database made before a plan change never keeps old cards or gates.
   (AD2) A plan staff changed on the admin Plans page (`edited_at` set) keeps its prices, limits, gates and features from
   then on: a release never undoes them. Its name, tagline, order and "Most popular" still follow the shared data, and
   "Back to standard" clears the marker. Prices per billing currency; the catalogue is in the fixture billing currency.
   Rows no longer in the data are kept (a subscription may still point at one). */
import { sql } from "drizzle-orm";
import { billing, plans as planFixtures } from "@contentbee/shared/fixtures";
import type { DbTx } from "../client";
import { plans } from "../schema";
import type { SystemTx } from "../scope";

/** The rows the shared plan data asks for, in display order. */
export function planRows() {
  return planFixtures.map((p, i) => ({
    id: p.id,
    name: p.name,
    tagline: p.for,
    prices: { [billing.currency]: { month: p.month, year: p.year } },
    limits: { posts: p.posts, workspaces: p.workspaces, seats: p.seats },
    gates: [...p.gates],
    features: [...p.features],
    popular: p.popular ?? false,
    position: i,
  }));
}

/** What a plan row keeps once staff changed it. */
const kept = (column: "prices" | "limits" | "features" | "gates") => sql.raw(`case when plans.edited_at is null then excluded.${column} else plans.${column} end`);

/** Inserts or updates every plan row from the shared plan data (idempotent; an edited row keeps its edits). Runs as the
 *  migrator in `migrateUp` and as cb_system in the seeds (the app role can't change plans). */
export async function syncPlans(tx: DbTx): Promise<number> {
  const rows = planRows();
  await tx
    .insert(plans)
    .values(rows)
    .onConflictDoUpdate({
      target: plans.id,
      set: {
        name: sql`excluded.name`,
        tagline: sql`excluded.tagline`,
        prices: kept("prices"),
        limits: kept("limits"),
        features: kept("features"),
        gates: kept("gates"),
        popular: sql`excluded.popular`,
        position: sql`excluded.position`,
      },
    });
  return rows.length;
}

export async function seedPlans(s: SystemTx): Promise<void> {
  await syncPlans(s.tx);
}
