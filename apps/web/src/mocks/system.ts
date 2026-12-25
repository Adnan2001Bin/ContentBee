/* (AD2) Product-wide settings and announcement banners in the demo. The admin's Settings and Plans pages write them and
   the app reads them like the real API does (shared/rules/system-settings.ts): code defaults for everything not stored. */
import type { AnnouncementRule } from "@contentbee/shared/rules/announcements";
import { settingsFrom, type SettingKey, type SystemSettings } from "@contentbee/shared/rules/system-settings";
import { getDb } from "./state";

export type MockAnnouncement = AnnouncementRule & { updatedAt: string };
export type MockSystem = { rows: Partial<Record<SettingKey, { value: unknown; at: number }>>; announcements: MockAnnouncement[] };

const DAY = 864e5;

/** Nothing the demo's own workspace sees: a banner that has ended, and one for another plan next month. */
function seed(now: number): MockSystem {
  const iso = (t: number) => new Date(t).toISOString();
  return {
    rows: {},
    announcements: [
      { id: "an-2", text: "We're doing maintenance next month. Posts scheduled in that hour go out right after it.", level: "warning", audience: "plan", audienceId: "starter", startsAt: iso(now + 30 * DAY), endsAt: iso(now + 31 * DAY), updatedAt: iso(now - DAY) },
      { id: "an-1", text: "Publishing was slow this morning. It works again and no post was lost.", level: "info", audience: "all", audienceId: null, startsAt: iso(now - 20 * DAY), endsAt: iso(now - 19 * DAY), updatedAt: iso(now - 20 * DAY) },
    ],
  };
}

export function systemDb(): MockSystem {
  const db = getDb();
  db.system ??= seed(db.nowMs);
  return db.system;
}

/** The settings in force in the demo. */
export const mockSettings = (): SystemSettings => settingsFrom(Object.entries(systemDb().rows).map(([key, r]) => ({ key, value: r?.value })));
