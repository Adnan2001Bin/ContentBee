import { describe, expect, it } from "vitest";
import {
  accountCanPost,
  accountHealth,
  afterFailure,
  dueAction,
  errorClassOf,
  failedJobsOf,
  platformOutcome,
  GRACE_MS,
  inQuiet,
  jobKeyFor,
  minutesToQuietEnd,
  postStatusFromJobs,
  RETRY_DELAYS_MS,
  type DueInput,
} from "../publishing";

const H = 3_600_000;
const base: DueInput = { nowMs: 10 * H, scheduledMs: 10 * H, nowWall: "2026-04-06T10:00", scheduledWall: "2026-04-06T10:00", autopilot: false, quiet: null, accountOk: true, usedLast24h: 0 };

describe("afterFailure (jobs.md §5)", () => {
  it("retries a transient failure with 30 s, 2 min, 10 min, then stops", () => {
    expect(afterFailure("transient", 1)).toEqual({ action: "retry", delayMs: 30_000 });
    expect(afterFailure("transient", 2)).toEqual({ action: "retry", delayMs: 120_000 });
    expect(afterFailure("transient", 3)).toEqual({ action: "retry", delayMs: 600_000 });
    expect(afterFailure("transient", 4)).toEqual({ action: "fail" });
  });
  it("honours Retry-After when it is longer", () => {
    expect(afterFailure("transient", 1, 90_000)).toEqual({ action: "retry", delayMs: 90_000 });
    expect(afterFailure("transient", 1, 1_000)).toEqual({ action: "retry", delayMs: 30_000 });
  });
  it("never retries a refused post, holds on a lost login, checks before retrying an unknown outcome", () => {
    expect(afterFailure("permanent", 1)).toEqual({ action: "fail" });
    expect(afterFailure("auth", 3)).toEqual({ action: "hold" });
    expect(afterFailure("unknown", 1)).toEqual({ action: "check", delayMs: RETRY_DELAYS_MS[0] });
    expect(afterFailure("unknown", 4)).toEqual({ action: "fail" });
  });
  it("takes custom delays (tests, e2e)", () => {
    expect(afterFailure("transient", 2, 0, [5, 6])).toEqual({ action: "retry", delayMs: 6 });
    expect(afterFailure("transient", 3, 0, [5, 6])).toEqual({ action: "fail" });
  });
  it("classifies results without a class by retryable", () => {
    expect(errorClassOf({ retryable: true })).toBe("transient");
    expect(errorClassOf({ retryable: false })).toBe("permanent");
    expect(errorClassOf({ retryable: false, errorClass: "auth" })).toBe("auth");
  });
});

describe("quiet hours", () => {
  it("handles same-day and over-midnight windows", () => {
    expect(inQuiet("13:00", "12:00", "14:00")).toBe(true);
    expect(inQuiet("14:00", "12:00", "14:00")).toBe(false);
    expect(inQuiet("2026-04-06T23:30", "22:00", "07:00")).toBe(true);
    expect(inQuiet("2026-04-06T06:59", "22:00", "07:00")).toBe(true);
    expect(inQuiet("2026-04-06T07:00", "22:00", "07:00")).toBe(false);
    expect(inQuiet("10:00", null, "07:00")).toBe(false);
    expect(inQuiet("10:00", "07:00", "07:00")).toBe(false);
  });
  it("says how long until they end", () => {
    expect(minutesToQuietEnd("23:30", "22:00", "07:00")).toBe(450);
    expect(minutesToQuietEnd("10:00", "22:00", "07:00")).toBe(0);
  });
});

describe("dueAction (jobs.md §3.1)", () => {
  it("publishes a post that is due", () => expect(dueAction(base)).toEqual({ kind: "publish" }));
  it("holds when the account can't post", () => expect(dueAction({ ...base, accountOk: false })).toEqual({ kind: "hold" }));
  it("fails a post more than 2 hours late, but not one just inside the window", () => {
    expect(dueAction({ ...base, nowMs: base.scheduledMs + GRACE_MS + 1 })).toEqual({ kind: "missed" });
    expect(dueAction({ ...base, nowMs: base.scheduledMs + GRACE_MS })).toEqual({ kind: "publish" });
  });
  it("Autopilot posts wait out quiet hours; posts a person approved do not", () => {
    const night = { ...base, nowWall: "2026-04-06T23:00", quiet: { from: "22:00", to: "07:00" } };
    expect(dueAction({ ...night, autopilot: true })).toEqual({ kind: "wait", why: "quiet", minutes: 480 });
    expect(dueAction(night)).toEqual({ kind: "publish" });
  });
  it("waiting for quiet hours to end never makes an Autopilot post 'missed'", () => {
    // timed 23:00 inside 22:00–07:00; at 07:30 it is 8.5 hours late, but it could only go from 07:00
    const morning = { ...base, scheduledMs: 0, scheduledWall: "2026-04-06T23:00", nowMs: 8.5 * H, nowWall: "2026-04-07T07:30", quiet: { from: "22:00", to: "07:00" } };
    expect(dueAction({ ...morning, autopilot: true })).toEqual({ kind: "publish" });
    expect(dueAction({ ...morning, autopilot: true, nowMs: 10.5 * H, nowWall: "2026-04-07T09:30" })).toEqual({ kind: "missed" });
  });
  it("the platform's 24-hour limit makes a post wait (and waiting for room is never 'missed')", () => {
    expect(dueAction({ ...base, usedLast24h: 50, platformLimit: 50 })).toEqual({ kind: "wait", why: "cap" });
    expect(dueAction({ ...base, usedLast24h: 49, platformLimit: 50 })).toEqual({ kind: "publish" });
    expect(dueAction({ ...base, usedLast24h: 49, platformLimit: 50, nowMs: base.scheduledMs + 5 * H })).toEqual({ kind: "missed" });
  });
});

describe("accounts", () => {
  const now = Date.parse("2026-04-06T15:00:00Z");
  it("derives health from status and token end", () => {
    expect(accountHealth("connected", now + 30 * 864e5, now)).toBe("connected");
    expect(accountHealth("connected", now + 5 * 864e5, now)).toBe("expiring");
    expect(accountHealth("connected", now - 1, now)).toBe("needs_reconnect");
    expect(accountHealth("needs_reconnect", now + 30 * 864e5, now)).toBe("needs_reconnect");
    expect(accountHealth("connected", null, now)).toBe("connected");
  });
  it("can post only while connected and before the token ends", () => {
    expect(accountCanPost("connected", now + 1, now)).toBe(true);
    expect(accountCanPost("connected", now, now)).toBe(false);
    expect(accountCanPost("needs_reconnect", null, now)).toBe(false);
  });
});

describe("postStatusFromJobs", () => {
  it("waits while a job is live, then decides", () => {
    expect(postStatusFromJobs([])).toBeNull();
    expect(postStatusFromJobs(["published", "publishing"])).toBeNull();
    expect(postStatusFromJobs(["published", "published"])).toBe("published");
    expect(postStatusFromJobs(["published", "failed"])).toBe("failed");
    expect(postStatusFromJobs(["failed", "reconnect"])).toBe("reconnect");
  });
  it("job keys change with the post version", () => expect(jobKeyFor("p1", "instagram", 2)).not.toBe(jobKeyFor("p1", "instagram", 3)));
});

describe("failedJobsOf (the Queue's failed card)", () => {
  const job = (id: string, platform: string, state: string, at: string, result = `${platform} said no`) => ({ id, platform, state, attempts: [{ n: 1, at, result }] });
  it("every failed platform is retried; the newest failure names the card's platform", () => {
    const jobs = [job("ig2", "instagram", "failed", "2026-12-21T10:05"), job("fb2", "facebook", "failed", "2026-12-21T10:01"), job("ig1", "instagram", "failed", "2026-12-20T09:00")];
    const r = failedJobsOf(jobs);
    expect(r.all.map((j) => j.id)).toEqual(["ig2", "fb2"]);
    expect(r.latest?.id).toBe("ig2");
  });
  it("the post's reason picks its job; published platforms and older jobs are left out", () => {
    const jobs = [job("fb", "facebook", "failed", "2026-12-21T10:05", "Facebook's page looked different"), job("ig", "instagram", "failed", "2026-12-21T10:05", "Instagram's page looked different"), job("x", "x", "published", "2026-12-21T10:06")];
    expect(failedJobsOf(jobs, "failed", "Instagram's page looked different").latest?.id).toBe("ig");
    expect(failedJobsOf(jobs).all.map((j) => j.id)).toEqual(["fb", "ig"]);
    expect(failedJobsOf(jobs, "reconnect")).toEqual({ all: [], latest: null });
  });
});

describe("platformOutcome (a post that went out on some platforms only)", () => {
  const nameOf = (p: string) => ({ facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn" })[p] ?? p;
  it("names where it went out and where it failed or waits, newest job per platform", () => {
    expect(platformOutcome([{ platform: "facebook", state: "published" }, { platform: "instagram", state: "failed" }], nameOf)).toBe("Published on Facebook · Instagram failed");
    expect(platformOutcome([{ platform: "facebook", state: "published" }, { platform: "instagram", state: "reconnect" }, { platform: "linkedin", state: "failed" }], nameOf)).toBe("Published on Facebook · LinkedIn failed · Instagram on hold");
    // an older failed job of a platform that later published doesn't count
    expect(platformOutcome([{ platform: "facebook", state: "published" }, { platform: "facebook", state: "failed" }, { platform: "instagram", state: "failed" }], nameOf)).toBe("Published on Facebook · Instagram failed");
  });
  it("says nothing when nothing went out or nothing failed", () => {
    expect(platformOutcome([{ platform: "facebook", state: "failed" }, { platform: "instagram", state: "failed" }], nameOf)).toBeNull();
    expect(platformOutcome([{ platform: "facebook", state: "published" }], nameOf)).toBeNull();
  });
});
