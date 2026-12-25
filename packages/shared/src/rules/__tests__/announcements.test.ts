/* (AD2) Announcement banners: who sees which one, when, in what order, and what an edit may contain. */
import { describe, expect, it } from "vitest";
import { ANNOUNCEMENTS_SHOWN, announcementFor, announcementKey, announcementProblems, announcementsFor, announcementState, type AnnouncementRule } from "../announcements";

const now = new Date("2026-04-06T15:00:00Z");
const base: AnnouncementRule = { id: "a1", text: "Short maintenance tonight", level: "info", audience: "all", audienceId: null, startsAt: "2026-04-06T12:00:00.000Z", endsAt: null };
const a = (o: Partial<AnnouncementRule>): AnnouncementRule => ({ ...base, ...o });
const who = { workspaceId: "ws1", planId: "growth" };

describe("when", () => {
  it("scheduled, live, ended; the end itself is over", () => {
    expect(announcementState(a({ startsAt: "2026-04-06T15:00:01.000Z" }), now)).toBe("scheduled");
    expect(announcementState(base, now)).toBe("live");
    expect(announcementState(a({ endsAt: "2026-04-06T15:00:00.000Z" }), now)).toBe("ended");
    expect(announcementState(a({ endsAt: "2026-04-06T15:00:01.000Z" }), now)).toBe("live");
  });
});

describe("who", () => {
  it("everyone, one plan, or one workspace", () => {
    expect(announcementFor(base, who, now)).toBe(true);
    expect(announcementFor(a({ audience: "plan", audienceId: "growth" }), who, now)).toBe(true);
    expect(announcementFor(a({ audience: "plan", audienceId: "agency" }), who, now)).toBe(false);
    expect(announcementFor(a({ audience: "workspace", audienceId: "ws1" }), who, now)).toBe(true);
    expect(announcementFor(a({ audience: "workspace", audienceId: "ws2" }), who, now)).toBe(false);
    // a plan's id is never taken for a workspace's
    expect(announcementFor(a({ audience: "workspace", audienceId: "growth" }), who, now)).toBe(false);
  });
  it("never one that hasn't started or is over, even for the right workspace", () => {
    expect(announcementFor(a({ audience: "workspace", audienceId: "ws1", startsAt: "2026-04-07T00:00:00.000Z" }), who, now)).toBe(false);
    expect(announcementFor(a({ endsAt: "2026-04-06T13:00:00.000Z" }), who, now)).toBe(false);
  });
});

describe("order", () => {
  it("the most urgent first, then the newest, at most a few at once", () => {
    const list = [
      a({ id: "old", startsAt: "2026-04-01T00:00:00.000Z" }),
      a({ id: "new", startsAt: "2026-04-06T10:00:00.000Z" }),
      a({ id: "warn", level: "warning", startsAt: "2026-04-02T00:00:00.000Z" }),
      a({ id: "urgent", level: "critical", startsAt: "2026-04-01T00:00:00.000Z" }),
      a({ id: "other", audience: "plan", audienceId: "agency", level: "critical" }),
    ];
    expect(announcementsFor(list, who, now).map((x) => x.id)).toEqual(["urgent", "warn", "new"]);
    expect(ANNOUNCEMENTS_SHOWN).toBe(3);
  });
});

describe("closing", () => {
  it("is remembered for what it said: new words or a new level show again, a new end doesn't", () => {
    expect(announcementKey({ ...base, endsAt: "2026-05-01T00:00:00.000Z" } as AnnouncementRule)).toBe(announcementKey(base));
    expect(announcementKey({ ...base, text: "Maintenance moved to 22:00" })).not.toBe(announcementKey(base));
    expect(announcementKey({ ...base, level: "critical" })).not.toBe(announcementKey(base));
    expect(announcementKey({ ...base, id: "a2" })).not.toBe(announcementKey(base));
    expect(announcementKey(base)).not.toContain(base.text);
  });
});

describe("edits", () => {
  it("text, an audience's target and the times are checked", () => {
    expect(announcementProblems(base)).toEqual({});
    expect(announcementProblems({ ...base, text: "  a " }).text).toMatch(/3 to 280/);
    expect(announcementProblems({ ...base, text: "x".repeat(281) }).text).toMatch(/3 to 280/);
    expect(announcementProblems({ ...base, audience: "plan" }).audienceId).toMatch(/plan/);
    expect(announcementProblems({ ...base, audience: "workspace" }).audienceId).toMatch(/workspace/);
    expect(announcementProblems({ ...base, endsAt: base.startsAt }).endsAt).toMatch(/after the start/);
    expect(announcementProblems({ ...base, startsAt: "soon" }).startsAt).toMatch(/start/);
    expect(announcementProblems({ ...base, endsAt: "later" }).endsAt).toMatch(/end/);
  });
});
