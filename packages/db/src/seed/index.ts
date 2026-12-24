/* Seeds: demo (Fashion Store + client workspaces), minimal (fast API tests), empty (a new sign-up).
   All are idempotent and refuse to run when NODE_ENV=production. */
import type { Db } from "../client";
import { withSystem, type SystemTx } from "../scope";
import { seedDemo } from "./demo";
import { seedEmpty } from "./empty";
import { seedMinimal } from "./minimal";

export { DEMO, demoFiles } from "./demo";
export { EMPTY } from "./empty";
export { MINIMAL } from "./minimal";
export { seedId } from "./ids";
export { planRows, seedPlans, syncPlans } from "./plans";
export { SEED_SIGN_IN } from "./sign-in";

export const SEEDS = ["demo", "minimal", "empty"] as const;
export type SeedName = (typeof SEEDS)[number];

type SeedResult = { demo: Awaited<ReturnType<typeof seedDemo>>; minimal: Awaited<ReturnType<typeof seedMinimal>>; empty: Awaited<ReturnType<typeof seedEmpty>> };

export async function runSeed<N extends SeedName>(db: Db, name: N, env: string | undefined = process.env.NODE_ENV): Promise<SeedResult[N]> {
  if (env === "production") throw new Error("Seeds never run in production.");
  const seeds: { [K in SeedName]: (s: SystemTx) => Promise<SeedResult[K]> } = { demo: seedDemo, minimal: seedMinimal, empty: seedEmpty };
  const fn = seeds[name];
  if (!fn) throw new Error(`Unknown seed "${name}" (use ${SEEDS.join(", ")})`);
  return withSystem(db, (s) => fn(s));
}
