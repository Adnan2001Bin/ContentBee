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

describe("worker log lines (A8 fix)", () => {
  it("logs one line per video job with how it was made, its time and size; other jobs quietly", async () => {
    const { aiJobLine } = await import("./worker");
    const v = aiJobLine({ task: "video.render", runId: "r", workspaceId: "w", outcome: "done", ms: 41000, try: 1, output: { renderer: "remotion", fallback: null, check: "pass", seconds: 15, bytes: 6 * 1048576, renderMs: 38000 } });
    expect(v).toMatchObject({ level: "info", msg: "video job", fields: { renderer: "remotion", check: "pass", seconds: 15, mb: 6, renderMs: 38000, outcome: "done" } });
    expect(aiJobLine({ task: "video.render", runId: "r", workspaceId: "w", outcome: "failed", ms: 1, try: 4, error: "The video stopped before it finished. Try again." }).level).toBe("warn");
    expect(aiJobLine({ task: "post.generate", runId: "r", workspaceId: "w", outcome: "done", ms: 1, try: 1 }).level).toBe("debug");
  });
});
