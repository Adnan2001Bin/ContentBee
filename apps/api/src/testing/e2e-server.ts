/* The API for the real-API e2e tests (apps/web/playwright.real.config.ts). Never used in production.
   - A fresh database on the test Postgres (infra/docker-compose.test.yml), migrated and seeded with the demo; dropped on exit.
   - The clock pinned to the demo's "now", like the mock.
   - Emails kept in memory; GET /v1/test/emails?to=…&kind=… returns the last link, so a test can follow an invite or
     reset link. That route exists only in this script.
   - Media in the test RustFS (bucket contentbee-media-e2e, made with CORS for the web origin at start).
   Env: E2E_API_PORT (4100), E2E_APP_ORIGIN (http://localhost:3200), TEST_DATABASE_URL, E2E_S3_ENDPOINT (http://localhost:9100). */
import { FakeClock } from "@contentbee/config";
import { createDb, migrateUp, runSeed } from "@contentbee/db";
import { createEmptyDatabase } from "@contentbee/db/testing";
import * as F from "@contentbee/shared/fixtures";
import { wallTimeToInstant } from "@contentbee/shared/rules/format";
import { S3ObjectStore } from "@contentbee/media";
import { buildApp } from "../app";
import { MemoryEmailSender, type EmailMessage } from "../email";

const port = Number(process.env.E2E_API_PORT ?? 4100);
const appOrigin = process.env.E2E_APP_ORIGIN ?? "http://localhost:3200";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("The e2e server never runs in production.");
  const database = await createEmptyDatabase("cb_e2e");
  await migrateUp(database.url);
  const db = createDb(database.url, { applicationName: "contentbee-e2e" });
  const clock = new FakeClock(wallTimeToInstant(F.DEMO_NOW, F.workspace.region.timezone));
  await runSeed(db.db, "demo", "test");

  const email = new MemoryEmailSender();
  const store = new S3ObjectStore({
    endpoint: process.env.E2E_S3_ENDPOINT ?? "http://localhost:9100",
    region: "us-east-1",
    bucket: "contentbee-media-e2e",
    accessKeyId: "devaccess",
    secretAccessKey: "devsecret-change-me", // the local test store's own password (infra/docker-compose.test.yml)
    forcePathStyle: true,
  });
  await store.ensureBucket([appOrigin]);
  const app = await buildApp({
    config: { env: "test", logLevel: "warn", appOrigin, authSecret: "e2e-only-session-signing-secret-0123456789" },
    clock,
    checks: {},
    core: { db: db.db, email, store },
  });
  app.get("/v1/test/emails", async (req, reply) => {
    const q = req.query as { to?: string; kind?: EmailMessage["kind"] };
    const mail = q.to && q.kind ? email.last(q.to, q.kind) : undefined;
    return mail ? { link: mail.link, subject: mail.subject } : reply.code(404).send({ error: { code: "not_found", message: "No email." } });
  });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await app.close().catch(() => {});
    await db.close().catch(() => {});
    await database.drop().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());

  await app.listen({ host: "127.0.0.1", port });
  console.log(`e2e API on http://127.0.0.1:${port} (database ${database.name})`);
}

main().catch((e: Error) => {
  console.error(e);
  process.exit(1);
});
