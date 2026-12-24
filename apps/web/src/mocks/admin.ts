/* (AD1) The demo's admin back office: ContentBee staff and roles, the admin audit log, and fictional people and
   workspaces spread over the market regions (the region list, never a hard-coded country). Kept with the rest of the demo
   database (in memory); the two-step state also survives a refresh of this tab (sessionStorage), like a session would.
   The demo person in the admin area is Avery Quinn, a Super admin whose two-step login isn't set up yet. */
import * as F from "@contentbee/shared/fixtures";
import { registry } from "@contentbee/shared/platforms/registry";
import { BUILT_IN_ROLES, SUPER_ADMIN } from "@contentbee/shared/rules/admin-permissions";
import type { Role } from "@contentbee/shared/types";
import type { AdminAuditRow } from "@/lib/api/admin-types";
import { getDb } from "./state";

export type MockAdminUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: number;
  lastSeenAt: number | null;
  methods: string[];
  twoFactor: boolean;
  suspendedAt: number | null;
};

export type MockAdminWorkspace = {
  id: string;
  name: string;
  ownerId: string | null;
  planId: string;
  subscription: string | null;
  status: string;
  suspendedAt: number | null;
  createdAt: number;
  country: string;
  timezone: string;
  postsThisPeriod: number;
  periodStart: number | null;
  aiCost30d: number;
  accounts: { platform: string; name: string; status: string }[];
  extension: { online: boolean; lastSeenAt: number | null } | null;
  failures: { id: string; postId: string; platform: string; note: string; at: number }[];
  members: { userId: string; role: Role; status: string }[];
};

export type MockAdminRole = { id: string; name: string; description: string; permissions: string[]; builtIn: boolean };
export type MockStaff = { userId: string; roleId: string; disabled: boolean; addedAt: number };

export type MockAdmin = {
  /** The staff member the demo's admin area is signed in as. */
  meId: string;
  twoFactor: { enabled: boolean; verified: boolean; backupCodes: string[] };
  roles: MockAdminRole[];
  staff: MockStaff[];
  users: MockAdminUser[];
  workspaces: MockAdminWorkspace[];
  audit: AdminAuditRow[];
  viewAs: { workspaceId: string; until: number } | null;
  seq: number;
};

const DAY = 864e5;
const TWO_STEP_KEY = "cb:mock-admin-2fa";
export const MOCK_STAFF_EMAIL = "avery@contentbee.example";
/** The demo's authenticator key (a made-up example key; the mock accepts any 6 digits except 000000). */
export const MOCK_TOTP_SECRET = "JBSWY3DPEHPK3PXP";

const session = (): Storage | null => {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
};

/** Two-step login on and passed in this tab (kept across a refresh). */
export function rememberTwoStep(on: boolean) {
  try {
    if (on) session()?.setItem(TWO_STEP_KEY, "on");
    else session()?.removeItem(TWO_STEP_KEY);
  } catch {
    /* blocked storage: memory still works */
  }
}

function rememberedTwoStep(): boolean {
  try {
    return session()?.getItem(TWO_STEP_KEY) === "on";
  } catch {
    return false;
  }
}

export const backupCodesFor = (seed: number) =>
  Array.from({ length: 10 }, (_, i) => {
    const n = ((seed + i * 7919) * 2654435761) >>> 0;
    const s = n.toString(36).toUpperCase().padStart(10, "7").slice(-10);
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });

const FIRST = ["Amara", "Bruno", "Chen", "Dalia", "Emeka", "Freya", "Gustavo", "Hana", "Ivan", "Jun", "Kofi", "Lucia", "Mateo", "Nia", "Omar", "Paula", "Quentin", "Rafael", "Sofia", "Tariq", "Uma", "Viktor", "Wen", "Yara"];
const LAST = ["Okafor", "Silva", "Wei", "Haddad", "Eze", "Larsen", "Pereira", "Sato", "Petrov", "Park", "Mensah", "Romano", "Garcia", "Khumalo", "Farouk", "Novak", "Byrne", "Costa", "Rossi", "Aziz", "Iyer", "Horvat", "Zhang", "Nasser"];
const SHOPS = [
  "Bloom Florist", "Corner Bakery", "Urban Threads", "Green Leaf Café", "Peak Cycles", "Little Paws Pet Shop", "Harbor Books", "Golden Crust Pizza",
  "Lumen Studio", "Velvet Nails", "Copper Kettle Tea", "Wild Honey Soaps", "Northside Barbers", "Sunny Side Diner", "Pixel Repair", "Olive & Thyme",
  "Bright Smile Dental", "Stride Running", "Maple Furniture", "Coral Swim School", "Ember Candles", "Tidy Home Cleaning", "Fresh Fold Laundry", "Atlas Travel",
];
const NOTES = ["The platform said the image is too small.", "The account needs to log in again.", "The browser was offline at the posting time.", "The caption was too long for this platform."];
const slug = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function seedAdmin(now: number): MockAdmin {
  const regions = F.regionOptions;
  const platforms = registry.enabled().map((m) => m.id);
  const users: MockAdminUser[] = [];
  const workspaces: MockAdminWorkspace[] = [];
  const person = (u: Omit<MockAdminUser, "emailVerified" | "methods" | "twoFactor" | "suspendedAt"> & Partial<MockAdminUser>) =>
    users.push({ emailVerified: true, methods: ["password"], twoFactor: false, suspendedAt: null, ...u });

  // staff
  person({ id: "u-avery", name: "Avery Quinn", email: MOCK_STAFF_EMAIL, createdAt: now - 200 * DAY, lastSeenAt: now - 60_000 });
  person({ id: "u-jordan", name: "Jordan Lee", email: "jordan@contentbee.example", createdAt: now - 150 * DAY, lastSeenAt: now - 2 * 3600_000, twoFactor: true });
  person({ id: "u-mina", name: "Mina Okoro", email: "mina@contentbee.example", createdAt: now - 90 * DAY, lastSeenAt: now - DAY, twoFactor: true, methods: ["password", "google"] });
  person({ id: "u-leo", name: "Leo Brandt", email: "leo@contentbee.example", createdAt: now - 300 * DAY, lastSeenAt: now - 80 * DAY, twoFactor: true });

  // the demo shop (Fashion Store) and its team
  const demoRegion = F.workspace.region;
  F.members.forEach((m, i) => person({ id: `u-${m.id}`, name: m.name, email: m.email, createdAt: now - (120 - i * 9) * DAY, lastSeenAt: now - (i + 1) * 3600_000, methods: i === 0 ? ["password", "google"] : ["password"] }));
  workspaces.push({
    id: "ws1", name: F.workspace.name, ownerId: "u-m1", planId: F.workspace.plan, subscription: "active", status: "active", suspendedAt: null, createdAt: now - 120 * DAY,
    country: demoRegion.country, timezone: demoRegion.timezone, postsThisPeriod: 41, periodStart: now - 6 * DAY, aiCost30d: 3.84,
    accounts: F.accounts.map((a) => ({ platform: a.platform, name: a.name, status: a.health })),
    extension: { online: true, lastSeenAt: now - 120_000 },
    failures: [{ id: "f-ws1-1", postId: "p-demo-failed", platform: platforms[0] ?? "mock", note: NOTES[0], at: now - 2 * DAY }],
    members: F.members.map((m) => ({ userId: `u-${m.id}`, role: m.role, status: m.invited ? "invited" : "active" })),
  });

  // the agency's other client workspaces (owners are fictional)
  F.clients.filter((c) => c.id !== "ws1").forEach((c, i) => {
    const r = regions.find((x) => x.country === (c as { country?: string }).country) ?? regions[i % regions.length];
    const id = `u-client-${i}`;
    const [first, last] = [FIRST[(i * 5) % FIRST.length], LAST[(i * 7 + 3) % LAST.length]];
    person({ id, name: `${first} ${last}`, email: `${first.toLowerCase()}@${slug(c.name)}.example`, createdAt: now - (60 - i * 11) * DAY, lastSeenAt: now - (i + 2) * DAY });
    workspaces.push({
      id: c.id, name: c.name, ownerId: id, planId: "agency", subscription: "active", status: "active", suspendedAt: null, createdAt: now - (60 - i * 11) * DAY,
      country: r.country, timezone: r.timezone, postsThisPeriod: 12 + i * 5, periodStart: now - (10 + i) * DAY, aiCost30d: 1.2 + i * 0.7,
      accounts: platforms.slice(0, 2).map((p) => ({ platform: p, name: c.name, status: "connected" })),
      extension: { online: i % 2 === 0, lastSeenAt: now - (i + 1) * 3600_000 }, failures: [], members: [{ userId: id, role: "owner", status: "active" }],
    });
  });

  // owners who signed up over the last month (some on the free trial, some paying, one cancelled, one suspended)
  SHOPS.forEach((shop, i) => {
    const first = FIRST[i % FIRST.length];
    const last = LAST[(i * 5 + 2) % LAST.length];
    const created = now - Math.round((i * 1.3 + 0.4) * DAY);
    const r = regions[(i * 3 + 1) % regions.length];
    const uid = `u-g${i + 1}`;
    person({ id: uid, name: `${first} ${last}`, email: `${first.toLowerCase()}.${last.toLowerCase()}@${slug(shop)}.example`, createdAt: created, lastSeenAt: i % 9 === 8 ? null : created + Math.min(now - created, (i % 4) * DAY + 3600_000), emailVerified: i % 7 !== 6, methods: i % 3 === 0 ? ["google"] : ["password"] });
    const kind = i % 6;
    const planId = kind === 1 || kind === 5 ? "starter" : kind === 3 && i > 12 ? "agency" : "growth";
    const subscription = kind === 0 ? "trialing" : kind === 4 ? "canceled" : "active";
    workspaces.push({
      id: `ws-g${i + 1}`, name: shop, ownerId: uid, planId, subscription, status: kind === 4 ? "read_only" : "active", suspendedAt: i === 7 ? now - 2 * DAY : null, createdAt: created,
      country: r.country, timezone: r.timezone, postsThisPeriod: (i * 7) % 33, periodStart: created, aiCost30d: Math.round(((i * 37) % 290) / 10) / 10,
      accounts: platforms.slice(0, 1 + (i % 2)).map((p) => ({ platform: p, name: shop, status: i % 8 === 5 ? "needs_reconnect" : "connected" })),
      extension: i % 5 === 4 ? null : { online: i % 3 !== 1, lastSeenAt: now - ((i % 6) + 1) * 3600_000 },
      failures: i % 4 === 2 ? [{ id: `f-g${i}`, postId: `p-g${i}`, platform: platforms[i % platforms.length] ?? "mock", note: NOTES[i % NOTES.length], at: now - ((i % 9) + 1) * DAY }] : [],
      members: [{ userId: uid, role: "owner", status: "active" }],
    });
  });

  const roles: MockAdminRole[] = BUILT_IN_ROLES.map((r) => ({ id: r.id, name: r.name, description: r.description, permissions: r.permissions === "all" ? [] : [...r.permissions], builtIn: true }));
  const staff: MockStaff[] = [
    { userId: "u-avery", roleId: SUPER_ADMIN, disabled: false, addedAt: now - 200 * DAY },
    { userId: "u-jordan", roleId: "support", disabled: false, addedAt: now - 150 * DAY },
    { userId: "u-mina", roleId: "billing", disabled: false, addedAt: now - 90 * DAY },
    { userId: "u-leo", roleId: "read_only", disabled: true, addedAt: now - 300 * DAY },
  ];
  const iso = (t: number) => new Date(t).toISOString();
  const row = (id: string, at: number, staffId: string | null, label: string, permission: string, action: string, targetType: string, targetId: string | null, targetLabel: string, reason: string, detail: Record<string, unknown> = {}): AdminAuditRow =>
    ({ id, at: iso(at), staff: { id: staffId, label }, permission, action, targetType, targetId, targetLabel, reason, detail, ip: staffId ? "203.0.113.7" : null });
  const avery = "Avery Quinn (avery@contentbee.example)";
  const jordan = "Jordan Lee (jordan@contentbee.example)";
  const audit: AdminAuditRow[] = [
    row("aa-6", now - 2 * DAY, "u-avery", avery, "workspaces.suspend", "workspace.suspended", "workspace", "ws-g8", SHOPS[7], "Spam reports from the platform about this Page."),
    row("aa-5", now - 3 * DAY, "u-jordan", jordan, "workspaces.view_as", "workspace.viewed_as", "workspace", "ws-g3", SHOPS[2], "Ticket 4121: posts missing from the calendar.", { minutes: 30 }),
    row("aa-4", now - 40 * DAY, "u-avery", avery, "staff.manage", "staff.disabled", "user", "u-leo", "leo@contentbee.example", "Left the company."),
    row("aa-3", now - 90 * DAY, "u-avery", avery, "staff.manage", "staff.added", "user", "u-mina", "mina@contentbee.example", "Joined to look after billing.", { role: "billing" }),
    row("aa-2", now - 150 * DAY, "u-avery", avery, "staff.manage", "staff.added", "user", "u-jordan", "jordan@contentbee.example", "Joined the support team.", { role: "support" }),
    row("aa-1", now - 200 * DAY, null, "Command line", "staff.manage", "staff.added", "user", "u-avery", MOCK_STAFF_EMAIL, "Granted from the command line (admin:grant)", { role: SUPER_ADMIN }),
  ];
  const on = rememberedTwoStep();
  return { meId: "u-avery", twoFactor: { enabled: on, verified: on, backupCodes: on ? backupCodesFor(7) : [] }, roles, staff, users, workspaces, audit, viewAs: null, seq: 100 };
}

/** The demo's admin data (made on first use). */
export function adminDb(): MockAdmin {
  const db = getDb();
  db.admin ??= seedAdmin(db.nowMs);
  return db.admin;
}
