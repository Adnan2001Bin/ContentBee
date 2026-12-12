import { describe, expect, it } from "vitest";
import { loadConfig } from "@contentbee/config";
import { startWorker } from "./worker";

const env = {
  NODE_ENV: "test",
  APP_ORIGIN: "http://localhost:3100",
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  S3_ENDPOINT: "http://localhost:9000",
  S3_BUCKET: "media",
  S3_ACCESS_KEY_ID: "key",
  S3_SECRET_ACCESS_KEY: "secret",
};

describe("worker", () => {
  it("starts and stops cleanly", async () => {
    const w = startWorker(loadConfig(env));
    await expect(w.stop()).resolves.toBeUndefined();
  });
});
