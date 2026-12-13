import { describe, expect, it } from "vitest";
import { loadConfig } from "@contentbee/config";
import { startWorker } from "./worker";

const run = process.env.TEST_INFRA === "1";
const env = {
  NODE_ENV: "test",
  APP_ORIGIN: "http://localhost:3100",
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6380",
  S3_ENDPOINT: "http://localhost:9000",
  S3_BUCKET: "media",
  S3_ACCESS_KEY_ID: "key",
  S3_SECRET_ACCESS_KEY: "secret",
};

describe.skipIf(!run)("worker", () => {
  it("starts its queues on Redis and stops cleanly", async () => {
    const w = startWorker(loadConfig(env));
    await expect(w.ready).resolves.toBeUndefined();
    await expect(w.stop()).resolves.toBeUndefined();
  }, 30_000);
});
