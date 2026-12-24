/* Database commands (run with tsx; see package.json):
     migrate [up]         apply migrations (bootstraps roles when connected as a superuser)
     migrate down [n|all] roll back the newest n migrations (local and tests only)
     migrate status       list applied migrations
     roles                create/update the three roles (as the Postgres superuser; passwords from DB_*_PASSWORD)
     seed <demo|minimal|empty>
     cost-report [YYYY-MM] (B11a) real AI cost per workspace per month from ai_usage, by task and model (Markdown)
   Connection: DATABASE_ADMIN_URL (superuser) for roles, DATABASE_MIGRATOR_URL for migrate, DATABASE_URL for seed;
   each falls back to DATABASE_URL for local work. Errors never print the URL. */
import pg from "pg";
import { createDb } from "./client";
import { appliedMigrations, migrateDown, migrateUp } from "./migrate";
import { runSeed, SEEDS, type SeedName } from "./seed";
import { bootstrapRoles } from "./sql/bootstrap-roles";
import { aiCostMarkdown, aiCostReport } from "./reports/ai-cost";

const passwords = () => ({ migrator: process.env.DB_MIGRATOR_PASSWORD, app: process.env.DB_APP_PASSWORD, system: process.env.DB_SYSTEM_PASSWORD });
const need = (name: string, ...fallbacks: string[]) => {
  for (const n of [name, ...fallbacks]) if (process.env[n]) return process.env[n]!;
  throw new Error(`${name} is not set`);
};

async function main(argv: string[]) {
  const [cmd, sub, arg] = argv;
  if (cmd === "migrate") {
    const url = need("DATABASE_MIGRATOR_URL", "DATABASE_URL");
    if (!sub || sub === "up") {
      await migrateUp(url, { passwords: passwords() });
      console.log("Migrations applied; plans synced with the shared plan data.");
    } else if (sub === "down") {
      if (process.env.NODE_ENV === "production") throw new Error("migrate down is refused in production");
      const done = await migrateDown(url, arg === "all" ? Infinity : Number(arg ?? 1));
      console.log(done.length ? `Rolled back: ${done.join(", ")}` : "Nothing to roll back.");
    } else if (sub === "status") {
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      console.log((await appliedMigrations(c)).join("\n") || "(none applied)");
      await c.end();
    } else throw new Error(`Unknown: migrate ${sub}`);
    return;
  }
  if (cmd === "roles") {
    const c = new pg.Client({ connectionString: need("DATABASE_ADMIN_URL", "DATABASE_URL") });
    await c.connect();
    await bootstrapRoles(c, passwords());
    await c.end();
    console.log("Roles ready: cb_migrator, cb_app, cb_system.");
    return;
  }
  if (cmd === "seed") {
    if (!SEEDS.includes(sub as SeedName)) throw new Error(`Usage: seed <${SEEDS.join("|")}>`);
    const h = createDb(need("DATABASE_URL"), { max: 1 });
    try {
      const r = await runSeed(h.db, sub as SeedName);
      console.log(`Seed "${sub}" loaded.`, r);
      if (sub === "demo") console.log("The demo's sample Reel lives in the object store: the e2e API puts it there at start; elsewhere the seeded Reels show without a playable file.");
    } finally {
      await h.close();
    }
    return;
  }
  if (cmd === "cost-report") {
    const h = createDb(need("DATABASE_URL"), { max: 1 });
    try {
      console.log(aiCostMarkdown(await aiCostReport(h.db, { month: sub })));
    } finally {
      await h.close();
    }
    return;
  }
  throw new Error("Usage: migrate [up|down [n|all]|status] | roles | seed <demo|minimal|empty> | cost-report [YYYY-MM]");
}

main(process.argv.slice(2)).catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
