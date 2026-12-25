/* (AD2) What every signed-in screen reads about the product itself, like the real API: the settings customers' browsers may
   know (caption languages and market packs on offer, switches, the free trial) and the announcement banners for this
   workspace now. */
import { announcementsFor, type AnnouncementLevel } from "@contentbee/shared/rules/announcements";
import { publicSettings, type PublicSettings } from "@contentbee/shared/rules/system-settings";
import { getDb } from "../state";
import { mockSettings, systemDb } from "../system";
import { demoPlanId } from "./billing";
import { read } from "./core";

export type AnnouncementView = { id: string; text: string; level: AnnouncementLevel };

const settings = (): PublicSettings => publicSettings(mockSettings());
const banners = (): AnnouncementView[] => {
  const db = getDb();
  return announcementsFor(systemDb().announcements, { workspaceId: db.workspace.id, planId: demoPlanId() }, new Date(db.nowMs)).map(({ id, text, level }) => ({ id, text, level }));
};

export const systemApi = {
  /** Public: the pricing page reads the trial from it before anyone signs in. */
  settings: () => read("shell", settings, settings),
  announcements: () => read("shell", banners, banners),
};
