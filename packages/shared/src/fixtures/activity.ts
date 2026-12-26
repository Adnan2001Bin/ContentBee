/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { AuditEvent, Notification } from "../types";
import { BRAND } from "../brand";

export const notifications: Notification[] = [
  {
    id: "n1",
    kind: "approval_waiting",
    text: "2 posts are waiting for your approval",
    at: "2026-04-06T09:40",
    read: false
  },
  {
    id: "n2",
    kind: "publishing",
    text: "“Summer Collection is live” is publishing now",
    at: "2026-04-06T10:00",
    read: false
  },
  {
    id: "n3",
    kind: "token_expiring",
    text: "Instagram connection ends in 5 days",
    at: "2026-04-06T09:55",
    read: false
  },
  {
    id: "n4",
    kind: "publish_failed",
    text: "“Weekend sale reminder” failed on Instagram",
    at: "2026-04-04T18:40",
    read: false
  },
  {
    id: "n5",
    kind: "published",
    text: "“Good morning!” published on Facebook",
    at: "2026-04-06T09:01",
    read: false
  }
];

export const audit: AuditEvent[] = [
  {
    id: "a1",
    at: "2026-04-06T09:34",
    who: "Nadia Ross",
    via: "telegram",
    what: "Asked for a shorter caption on “New cotton tunic just landed”"
  },
  {
    id: "a2",
    at: "2026-04-06T09:30",
    who: BRAND.ai,
    via: "ai",
    what: "Sent “New cotton tunic just landed” for approval (quality 92)"
  },
  {
    id: "a3",
    at: "2026-04-06T09:01",
    who: BRAND.ai,
    via: "autopilot",
    what: "Published “Good morning!” on Facebook"
  },
  {
    id: "a4",
    at: "2026-04-05T21:12",
    who: "Ryan Adams",
    via: "web",
    what: "Edited the caption of “Linen dress, three colours”"
  },
  {
    id: "a5",
    at: "2026-04-05T20:00",
    who: BRAND.ai,
    via: "ai",
    what: "Published “Summer Collection teaser” on Facebook and Instagram"
  },
  {
    id: "a6",
    at: "2026-04-04T18:40",
    who: BRAND.ai,
    via: "ai",
    what: "Stopped retrying “Weekend sale reminder” after 3 attempts"
  },
  {
    id: "a7",
    at: "2026-04-04T11:20",
    who: "Tom Hayes",
    via: "telegram",
    what: "Approved “Behind the scenes: packing orders”"
  }
];
