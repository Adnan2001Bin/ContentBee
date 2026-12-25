/* (AD2) The System health page's rules: when a job is stuck, and what a failed job may show. */
import { describe, expect, it } from "vitest";
import { HIDDEN, JOB_REASON_MAX, jobReason, jobRefs, jobSince, jobStuck, queueLabel, STUCK_RUNNING_MS, STUCK_WAITING_MS, SYSTEM_QUEUES } from "../system-queues";

const NOW = Date.parse("2026-04-06T12:00:00Z");
const MIN = 60_000;

describe("stuck jobs", () => {
  it("a waiting job is stuck after 10 minutes, a running one after 30", () => {
    const waiting = (ago: number) => ({ state: "waiting" as const, addedAt: NOW - ago, delayMs: 0, startedAt: null });
    expect(jobStuck(waiting(STUCK_WAITING_MS), NOW)).toBe(false);
    expect(jobStuck(waiting(STUCK_WAITING_MS + 1), NOW)).toBe(true);
    const running = (ago: number) => ({ state: "active" as const, addedAt: NOW - 24 * 60 * MIN, delayMs: 0, startedAt: NOW - ago });
    expect(jobStuck(running(STUCK_RUNNING_MS), NOW)).toBe(false);
    expect(jobStuck(running(STUCK_RUNNING_MS + 1), NOW)).toBe(true);
  });

  it("a job set for later is fine until its time has passed: that is how a stopped worker shows", () => {
    const later = (addedAgo: number, delayMs: number, startedAt: number | null = null) => ({ state: "delayed" as const, addedAt: NOW - addedAgo, delayMs, startedAt });
    expect(jobSince(later(5 * MIN, 60 * MIN))).toBe(NOW + 55 * MIN);
    expect(jobStuck(later(5 * MIN, 60 * MIN), NOW)).toBe(false);
    expect(jobStuck(later(12 * MIN, MIN), NOW)).toBe(true);
    // the wait before another try: counted from the last try's start, with the longer limit
    expect(jobStuck(later(3 * 60 * MIN, 10 * MIN, NOW - 25 * MIN), NOW)).toBe(false);
    expect(jobStuck(later(3 * 60 * MIN, 10 * MIN, NOW - 41 * MIN), NOW)).toBe(true);
    // one set for days later that has just become ready: ready since its time, not since it was added
    const ready = { state: "waiting" as const, addedAt: NOW - 3 * 24 * 60 * MIN, delayMs: 3 * 24 * 60 * MIN - MIN, startedAt: null };
    expect(jobSince(ready)).toBe(NOW - MIN);
    expect(jobStuck(ready, NOW)).toBe(false);
    expect(jobStuck(ready, NOW + STUCK_WAITING_MS)).toBe(true);
  });

  it("names every queue once, in plain words", () => {
    expect(new Set(SYSTEM_QUEUES.map((q) => q.name)).size).toBe(SYSTEM_QUEUES.length);
    expect(queueLabel("publish")).toBe("Publishing");
    expect(queueLabel("something-new")).toBe("something-new");
  });
});

describe("what a failed job shows", () => {
  it("only the first line, cut to a readable length", () => {
    expect(jobReason("Error: connect ECONNREFUSED 127.0.0.1:5432\n    at secret/path.ts:1")).toBe("Error: connect ECONNREFUSED 127.0.0.1:5432");
    expect(jobReason("\n\n  The photo is too small.  ")).toBe("The photo is too small.");
    expect(jobReason("")).toBe("No reason was kept.");
    expect(jobReason(undefined)).toBe("No reason was kept.");
    expect(jobReason("word ".repeat(200)).length).toBeLessThanOrEqual(JOB_REASON_MAX);
  });

  it("never a token, key, password, code or email address", () => {
    // made up, and in two parts, so no secret scanner takes them for real ones
    const secret = ["EAAG", "m0PX4ZCpsBAKZBZCx7y8z9Q1w2e3r4t5y6u7i8o9"].join("");
    const bot = ["123456789", "AAExampleTokenValue_0123456789abcdef"].join(":");
    for (const text of [
      `GET https://graph.example.com/me?access_token=${secret}&fields=id failed`,
      `Unauthorized: Bearer ${secret}`,
      `https://api.example.org/bot${bot}/sendMessage 404`,
      `{"token":"${secret}"}`,
      `api_key: ${secret}`,
      `wrong password=hunter2`,
      `bad value ${secret}`,
      `connect to postgres://app:s3cr3t-pass@db.internal:5432/app failed`,
      `callback https://app.example.com/oauth?code=hunter2&state=ok failed`,
    ]) {
      const out = jobReason(text);
      expect(out, text).toContain(HIDDEN);
      expect(out, text).not.toContain(secret);
      expect(out, text).not.toMatch(/hunter2|AAExampleTokenValue|s3cr3t/);
    }
    expect(jobReason("No user jane.doe+x@example.com here")).toBe("No user [email] here");
    // the platform's own error code is what staff need
    expect(jobReason("(#190) Error validating access. code: 190")).toBe("(#190) Error validating access. code: 190");
  });

  it("keeps ids and ordinary words readable", () => {
    const id = "0196a0b4-7a5d-7c11-9d2e-3f4a5b6c7d8e";
    expect(jobReason(`Publish job ${id} was not found`)).toBe(`Publish job ${id} was not found`);
    expect(jobReason(`job pub-${id}-3 stalled more than allowable limit`)).toBe(`job pub-${id}-3 stalled more than allowable limit`);
    expect(jobReason("duplicate key value violates unique constraint \"social_accounts_one_per_platform_key\"")).toBe("duplicate key value violates unique constraint \"social_accounts_one_per_platform_key\"");
  });

  it("shows only the known ids of a job's data", () => {
    expect(jobRefs({ workspaceId: "w-1", jobId: "j-1", seq: 2, caption: "Private text", token: "x" })).toEqual({ workspaceId: "w-1", jobId: "j-1" });
    expect(jobRefs({ updateId: 42 })).toEqual({ updateId: "42" });
    expect(jobRefs({ runId: "has spaces and more" })).toEqual({});
    expect(jobRefs(null)).toEqual({});
  });
});
