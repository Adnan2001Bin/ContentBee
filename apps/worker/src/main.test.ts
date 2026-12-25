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

describe("automatic weekly plan log lines (AWP)", () => {
  it("says what happened per workspace; a skip says why once per week and reason, then quietly", async () => {
    const { autoPlanLine } = await import("./worker");
    const seen = new Map<string, string>();
    expect(autoPlanLine({ workspaceId: "w1", week: "2026-04-13", outcome: "started", jobId: "j" }, seen)).toMatchObject({ level: "info", msg: "automatic weekly plan started", fields: { jobId: "j" } });
    expect(autoPlanLine({ workspaceId: "w1", week: "2026-04-13", outcome: "planned", count: 5 }, seen)).toMatchObject({ level: "info", msg: "automatic weekly plan made", fields: { count: 5 } });
    const skip = { workspaceId: "w2", week: "2026-04-13", outcome: "skipped" as const, skip: "paused" as const, why: "posting is paused for all of next week" };
    expect(autoPlanLine(skip, seen)).toMatchObject({ level: "info", msg: "automatic weekly plan skipped: posting is paused for all of next week", fields: { skip: "paused" } });
    expect(autoPlanLine(skip, seen).level).toBe("debug");
    expect(autoPlanLine({ ...skip, skip: "off", why: "x" }, seen).level).toBe("info");
    expect(autoPlanLine({ ...skip, week: "2026-04-20" }, seen).level).toBe("info");
    expect(autoPlanLine({ workspaceId: "w3", week: "", outcome: "failed", why: "boom" }, seen)).toMatchObject({ level: "warn", fields: { error: "boom" } });
  });
  it("the weekly research job's line says whether next week's plan started or why it was skipped", async () => {
    const { aiJobLine } = await import("./worker");
    const l = aiJobLine({ task: "research.run", runId: "r", workspaceId: "w", outcome: "done", ms: 1, try: 1, output: { by: "ai", autoPlan: { workspaceId: "w", week: "2026-04-13", outcome: "skipped", skip: "no_platform", why: "no platform is connected" } } });
    expect(l).toMatchObject({ level: "info", msg: "weekly research done, automatic weekly plan skipped: no platform is connected", fields: { autoPlan: "skipped", skip: "no_platform", week: "2026-04-13" } });
    expect(aiJobLine({ task: "research.run", runId: "r", workspaceId: "w", outcome: "done", ms: 1, try: 1, output: { by: "ai" } }).level).toBe("debug");
  });
  it("(R3) the trend check's line: started, suggested, no extra post (why), failed", async () => {
    const { trendCheckLine } = await import("./worker");
    expect(trendCheckLine({ workspaceId: "w", window: "2026-12-22", outcome: "started", jobId: "j" })).toMatchObject({ level: "info", msg: "trend check started", fields: { jobId: "j", window: "2026-12-22" } });
    expect(trendCheckLine({ workspaceId: "w", window: "2026-12-22", outcome: "done", result: { workspaceId: "w", outcome: "suggested", skip: null, text: "t", postId: "p", by: "rules", window: "2026-12-22" } })).toMatchObject({ level: "info", msg: "trend check suggested an extra post for approval", fields: { postId: "p" } });
    expect(trendCheckLine({ workspaceId: "w", window: "2026-12-22", outcome: "done", result: { workspaceId: "w", outcome: "none", skip: "weak", text: "No trend was strong enough.", postId: null, by: "rules", window: "2026-12-22" } })).toMatchObject({ msg: "trend check: no extra post (No trend was strong enough.)", fields: { skip: "weak" } });
    expect(trendCheckLine({ workspaceId: "w", window: "", outcome: "failed", why: "boom" })).toMatchObject({ level: "warn", fields: { error: "boom" } });
  });
});

describe("AI cost alerts (AD2)", () => {
  it("warns once per day and scope, again the next day", async () => {
    const { aiCostLine } = await import("./worker");
    const seen = new Set<string>();
    const total = { scope: "total" as const, workspaceId: null, name: "All workspaces together", day: "2026-04-06", spentUsd: 12.3456, limitUsd: 10 };
    const one = { scope: "workspace" as const, workspaceId: "w1", name: "Shop", day: "2026-04-06", spentUsd: 2, limitUsd: 2 };
    expect(aiCostLine(total, seen)).toEqual({ fields: { day: "2026-04-06", scope: "total", spentUsd: 12.35, limitUsd: 10 }, msg: "AI cost alert: today's total passed the daily alert" });
    // ids only in the log, never a customer's name
    expect(aiCostLine(one, seen)).toEqual({ fields: { day: "2026-04-06", scope: "workspace", workspaceId: "w1", spentUsd: 2, limitUsd: 2 }, msg: "AI cost alert: a workspace passed the daily alert" });
    expect(aiCostLine({ ...total, spentUsd: 15 }, seen)).toBeNull();
    expect(aiCostLine({ ...one, workspaceId: "w2" }, seen)).not.toBeNull();
    expect(aiCostLine({ ...total, day: "2026-04-07" }, seen)).not.toBeNull();
    expect(seen.size, "yesterday is forgotten").toBe(1);
  });
});
