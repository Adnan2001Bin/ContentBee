/* Runs against real Postgres, Redis and object storage (pnpm test:infra, then TEST_INFRA=1 pnpm test:api).
   CI starts the same services and sets TEST_INFRA=1. Without it these tests are skipped. */
import { afterAll, describe, expect, it } from "vitest";
import { FakeClock, loadConfig } from "@contentbee/config";
import { buildApp } from "./app";
import { createChecks } from "./checks";

const run = process.env.TEST_INFRA === "1";

// Defaults match infra/docker-compose.test.yml.
const config = () =>
  loadConfig({
    NODE_ENV: "test",
    APP_ORIGIN: "http://localhost:3100",
    DATABASE_URL: process.env.DATABASE_URL ?? "postgres://contentbee:contentbee@127.0.0.1:5433/contentbee",
    REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:6380",
    S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://127.0.0.1:9100",
    S3_BUCKET: "contentbee-media-test",
    S3_ACCESS_KEY_ID: "devaccess",
    S3_SECRET_ACCESS_KEY: "devsecret-change-me",
  });

describe.skipIf(!run)("GET /ready against real services", () => {
  const closers: Array<() => Promise<unknown>> = [];
  afterAll(async () => {
    for (const c of closers) await c();
  });

  it("is ready when Postgres, Redis and storage are up", async () => {
    const real = createChecks(config());
    closers.push(real.close);
    const app = await buildApp({ config: { env: "test", logLevel: "silent" }, clock: new FakeClock(), checks: real.checks });
    closers.push(() => app.close());
    const res = await app.inject("/ready");
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("ready");
  });

  it("is not ready (503) when Redis is unreachable", async () => {
    const real = createChecks({ ...config(), redisUrl: "redis://127.0.0.1:1" });
    closers.push(real.close);
    const app = await buildApp({ config: { env: "test", logLevel: "silent" }, clock: new FakeClock(), checks: real.checks });
    closers.push(() => app.close());
    const res = await app.inject("/ready");
    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.checks.redis.ok).toBe(false);
    expect(body.checks.postgres.ok).toBe(true);
    expect(body.checks.storage.ok).toBe(true);
  });
});
