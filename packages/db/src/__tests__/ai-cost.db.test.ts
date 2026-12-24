/* (B11a, from A10) The AI cost report: recorded calls only, per workspace and month, by task and model, with posts. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { aiCostMarkdown, aiCostReport } from "../reports/ai-cost";
import { aiUsage } from "../schema";
import { withSystem } from "../scope";
import { createTestDatabase, makePost, makeWorkspace, type TestDb } from "../testing";

const run = process.env.TEST_INFRA === "1";

describe.skipIf(!run)("AI cost report", () => {
  let db: TestDb;
  let ws: string;
  beforeAll(async () => {
    db = await createTestDatabase(inject("dbTemplate"));
    ws = (await makeWorkspace(db.db)).id;
  });
  afterAll(async () => db?.drop());

  it("adds up recorded calls by task and model; reserved and released ones cost nothing", async () => {
    const at = new Date("2026-11-10T10:00:00Z");
    const row = (task: string, model: string, micros: number, status = "recorded") => ({
      id: randomUUID(), workspaceId: ws, task, provider: "anthropic", model, status, costMicros: micros, estimateMicros: micros, inputTokens: 1000, outputTokens: 200, globalPeriod: "2026-11", at,
    });
    await withSystem(db.db, (s) => s.tx.insert(aiUsage).values([
      row("research.run", "claude-sonnet-5-6", 20_000), row("research.run", "claude-sonnet-5-6", 30_000),
      row("post.generate", "claude-haiku-5-5", 1_000), row("post.generate", "claude-haiku-5-5", 9_000, "released"), row("post.review", "claude-haiku-5-5", 500, "reserved"),
    ]).then(() => undefined));
    await makePost(db.db, ws, "scheduled", { createdAt: at });
    const r = await aiCostReport(db.db, { month: "2026-11" });
    const mine = r.totals.filter((t) => t.month === "2026-11");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ calls: 3, posts: 1 });
    expect(mine[0].cost).toBeCloseTo(0.051, 6);
    expect(r.byTask[0]).toMatchObject({ task: "research.run", model: "claude-sonnet-5-6", calls: 2, cost: 0.05, perCall: 0.025 });
    expect(r.byTask.find((t) => t.task === "post.review")).toBeUndefined();
    expect(aiCostMarkdown(r)).toContain("| research.run | claude-sonnet-5-6 | 2 | $0.05 | $0.03 |");
    await expect(aiCostReport(db.db, { month: "nov" })).rejects.toThrow(/month/);
  });
});
