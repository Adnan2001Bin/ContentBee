/* (AD1) The demo's admin back office: ContentBee staff and roles, the admin audit log, and fictional people and
   workspaces spread over the market regions (the region list, never a hard-coded country). Kept with the rest of the demo
   database (in memory); the two-step state also survives a refresh of this tab (sessionStorage), like a session would.
   The demo person in the admin area is Avery Quinn, a Super admin whose two-step login isn't set up yet.
   (AD2) Every workspace also has its billing, and there are a few jobs that failed or hang (System health). The demo
   shop's own billing lives with the app (mocks/api/billing.ts). */
import { BRAND } from "@contentbee/shared/brand";
import * as F from "@contentbee/shared/fixtures";
import { BUILT_IN_ROLES, SUPER_ADMIN } from "@contentbee/shared/rules/admin-permissions";
import { GRACE_DAYS, priceOf, READ_ONLY_DAYS, TRIAL, type Cycle, type SubStatus } from "@contentbee/shared/rules/billing";
import { workspacePlatforms } from "@contentbee/shared/rules/workspace-platforms";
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

export type MockInvoice = { number: string; date: string; amount: number; refunded: number; status: "paid" | "due" | "failed"; kind: "subscription" | "proration" | "topup"; description: string };
/** (AD2) One customer's billing. Times are epoch ms; `price` is what they pay per month or year (their own price). */
export type MockBilling = {
  planId: string;
  status: SubStatus;
  cycle: Cycle;
  price: number | null;
  trialStartedAt: number | null;
  trialEndsAt: number | null;
  periodStart: number | null;
  periodEnd: number | null;
  cancelAt: number | null;
  graceUntil: number | null;
  readOnlyUntil: number | null;
  card: { label: string; exp: string } | null;
  email: string | null;
  pending: { planId: string; cycle: Cycle } | null;
  trialRefused: string | null;
  /** Extra posts: rows newest first, and what is left. */
  credits: { at: number; delta: number; reason: "topup" | "used" | "adjust" }[];
  topup: number;
  postsUsed: number;
  invoices: MockInvoice[];
};
/** (AD2) A background job that failed, or that nobody works on. */
export type MockJob = { queue: string; list: "failed" | "stuck"; id: string; name: string; attempts: number; createdAt: number; at: number; reason: string; refs: Record<string, string> };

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
  extension: { online: boolean; lastSeenAt: number | null; version: string } | null;
  failures: { id: string; postId: string; platform: string; note: string; at: number }[];
  members: { userId: string; role: Role; status: string }[];
  /** (AD2) Null for the demo shop: its billing is the app's own (`demoBilling`). */
  billing: MockBilling | null;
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
  /** (AD2) Jobs that failed or hang, what else is in each queue, and when a plan was last edited (by plan id). */
  jobs: MockJob[];
  queues: Record<string, { waiting: number; active: number; delayed: number }>;
  planEditedAt: Record<string, number>;
  seq: number;
};

const DAY = 864e5;
const TWO_STEP_KEY = "cb:mock-admin-2fa";
export const MOCK_STAFF_EMAIL = `avery@${BRAND.slug}.example`;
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
const CARDS = ["Visa ending 4242", "Mastercard ending 5454", "Visa ending 1881", "American Express ending 0005"];
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** (AD2) A customer's billing that fits their subscription: a trial that runs, a paid month or year, or an ended plan. */
function seedBilling(x: { n: number; planId: string; status: SubStatus; cycle?: Cycle; since: number; now: number; email: string | null; posts: number; trialDays?: number }): MockBilling {
  const { now, since, status } = x;
  const cycle = x.cycle ?? "month";
  const plan = F.plans.find((p) => p.id === x.planId) ?? F.plans[0];
  const price = priceOf(plan, cycle);
  const trialing = status === "trialing";
  const trialEndsAt = trialing ? since + (x.trialDays ?? TRIAL.days) * DAY : null;
  const months = cycle === "year" ? 0 : Math.floor((now - since) / (30 * DAY));
  const periodStart = trialing ? since : since + months * 30 * DAY;
  const ended = status === "canceled";
  const periodEnd = trialEndsAt ?? (ended ? Math.min(now - DAY, periodStart + 30 * DAY) : periodStart + (cycle === "year" ? 365 : 30) * DAY);
  const bill = (at: number, i: number, over: Partial<MockInvoice> = {}): MockInvoice => ({ number: `INV-${String(1000 + x.n * 10 + i)}`, date: day(at), amount: price, refunded: 0, status: "paid", kind: "subscription", description: `${plan.name}, paid ${cycle === "year" ? "yearly" : "monthly"}`, ...over });
  const paid = trialing ? [] : Array.from({ length: months + 1 }, (_, i) => bill(since + i * 30 * DAY, i)).reverse();
  return {
    planId: plan.id, status, cycle, price, trialStartedAt: trialing ? since : null, trialEndsAt, periodStart, periodEnd, cancelAt: ended ? periodEnd : null,
    graceUntil: null, readOnlyUntil: ended ? periodEnd + READ_ONLY_DAYS * DAY : null, card: { label: CARDS[x.n % CARDS.length], exp: "11/28" }, email: x.email, pending: null, trialRefused: null,
    credits: [], topup: 0, postsUsed: x.posts, invoices: paid,
  };
}

/* (AD2) A few customers with something to look at on the Billing pages (by their place in SHOPS). */
const YEARLY = 3;
const PAST_DUE = 11;
function seedSpecial(b: MockBilling, i: number, now: number) {
  // set to end at the end of the paid month
  if (i === 2) b.cancelAt = b.periodEnd;
  // moves to a smaller plan when the month ends
  if (i === 8) b.pending = { planId: "starter", cycle: "month" };
  // bought a pack of extra posts and used some
  if (i === 9) {
    const pack = F.topups[1] ?? F.topups[0];
    b.credits = [{ at: now - DAY, delta: -4, reason: "used" }, { at: now - 3 * DAY, delta: pack.posts, reason: "topup" }];
    b.topup = pack.posts - 4;
    b.invoices.unshift({ number: `INV-${1000 + (i + 1) * 10 + 9}`, date: day(now - 3 * DAY), amount: pack.price, refunded: 0, status: "paid", kind: "topup", description: `${pack.posts} extra posts` });
  }
  // the last charge failed
  if (i === PAST_DUE) {
    b.graceUntil = now + (GRACE_DAYS - 2) * DAY;
    b.invoices.unshift({ ...b.invoices[0], number: `INV-${1000 + (i + 1) * 10 + 9}`, date: day(now - 2 * DAY), status: "failed" });
  }
}

/** (AD2) What is in the job queues: mostly nothing, a few failures and one job nobody started. Ids are made up. */
function seedJobs(now: number): Pick<MockAdmin, "jobs" | "queues"> {
  const job = (x: Omit<MockJob, "list" | "at"> & Partial<MockJob>): MockJob => ({ list: "failed", at: x.createdAt + 90_000, ...x });
  return {
    queues: { publish: { waiting: 0, active: 1, delayed: 2 }, metrics: { waiting: 1, active: 0, delayed: 6 }, scheduler: { waiting: 0, active: 0, delayed: 1 }, tokens: { waiting: 0, active: 0, delayed: 1 }, maintenance: { waiting: 0, active: 0, delayed: 1 }, notify: { waiting: 0, active: 0, delayed: 4 }, ai: { waiting: 2, active: 1, delayed: 0 }, telegram: { waiting: 0, active: 0, delayed: 0 } },
    jobs: [
      job({ queue: "publish", id: "pub-3812", name: "publish", attempts: 1, createdAt: now - 3 * 3600_000, reason: "Connection terminated due to connection timeout", refs: { workspaceId: "ws-g3", jobId: "job-3812" } }),
      job({ queue: "publish", id: "pub-3790", name: "publish", attempts: 1, createdAt: now - 26 * 3600_000, reason: "Connection terminated due to connection timeout", refs: { workspaceId: "ws-g7", jobId: "job-3790" } }),
      job({ queue: "maintenance", id: "maint-77", name: "housekeeping", attempts: 1, createdAt: now - 9 * 3600_000, reason: "Connection terminated unexpectedly", refs: {} }),
      job({ queue: "ai", id: "ai-1206", name: "run", attempts: 3, createdAt: now - 20 * 3600_000, reason: "The answer didn't match the expected shape: findings is missing", refs: { workspaceId: "ws-g14", runId: "run-1206" } }),
      job({ queue: "metrics", list: "stuck", id: "met-512", name: "metrics", attempts: 0, createdAt: now - 95 * 60_000, at: now - 35 * 60_000, reason: "Ready to run, but nothing has started it.", refs: { workspaceId: "ws-g2", window: "24h" } }),
    ],
  };
}

function seedAdmin(now: number): MockAdmin {
  const regions = F.regionOptions;
  const platforms = workspacePlatforms([]);
  const users: MockAdminUser[] = [];
  const workspaces: MockAdminWorkspace[] = [];
  const person = (u: Omit<MockAdminUser, "emailVerified" | "methods" | "twoFactor" | "suspendedAt"> & Partial<MockAdminUser>) =>
    users.push({ emailVerified: true, methods: ["password"], twoFactor: false, suspendedAt: null, ...u });

  // staff
  person({ id: "u-avery", name: "Avery Quinn", email: MOCK_STAFF_EMAIL, createdAt: now - 200 * DAY, lastSeenAt: now - 60_000 });
  person({ id: "u-jordan", name: "Jordan Lee", email: `jordan@${BRAND.slug}.example`, createdAt: now - 150 * DAY, lastSeenAt: now - 2 * 3600_000, twoFactor: true });
  person({ id: "u-mina", name: "Mina Okoro", email: `mina@${BRAND.slug}.example`, createdAt: now - 90 * DAY, lastSeenAt: now - DAY, twoFactor: true, methods: ["password", "google"] });
  person({ id: "u-leo", name: "Leo Brandt", email: `leo@${BRAND.slug}.example`, createdAt: now - 300 * DAY, lastSeenAt: now - 80 * DAY, twoFactor: true });

  // the demo shop (Fashion Store) and its team
  const demoRegion = F.workspace.region;
  F.members.forEach((m, i) => person({ id: `u-${m.id}`, name: m.name, email: m.email, createdAt: now - (120 - i * 9) * DAY, lastSeenAt: now - (i + 1) * 3600_000, methods: i === 0 ? ["password", "google"] : ["password"] }));
  workspaces.push({
    id: "ws1", name: F.workspace.name, ownerId: "u-m1", planId: F.workspace.plan, subscription: "active", status: "active", suspendedAt: null, createdAt: now - 120 * DAY,
    country: demoRegion.country, timezone: demoRegion.timezone, postsThisPeriod: 41, periodStart: now - 6 * DAY, aiCost30d: 3.84,
    accounts: F.accounts.map((a) => ({ platform: a.platform, name: a.name, status: a.health })),
    extension: { online: true, lastSeenAt: now - 120_000, version: "1.0.24" },
    failures: [{ id: "f-ws1-1", postId: "p-demo-failed", platform: platforms[0] ?? "mock", note: NOTES[0], at: now - 2 * DAY }],
    members: F.members.map((m) => ({ userId: `u-${m.id}`, role: m.role, status: m.invited ? "invited" : "active" })), billing: null,
  });

  // the agency's other client workspaces (owners are fictional)
  F.clients.filter((c) => c.id !== "ws1").forEach((c, i) => {
    const r = regions.find((x) => x.country === (c as { country?: string }).country) ?? regions[i % regions.length];
    const id = `u-client-${i}`;
    const [first, last] = [FIRST[(i * 5) % FIRST.length], LAST[(i * 7 + 3) % LAST.length]];
    const email = `${first.toLowerCase()}@${slug(c.name)}.example`;
    person({ id, name: `${first} ${last}`, email, createdAt: now - (60 - i * 11) * DAY, lastSeenAt: now - (i + 2) * DAY });
    workspaces.push({
      id: c.id, name: c.name, ownerId: id, planId: "agency", subscription: "active", status: "active", suspendedAt: null, createdAt: now - (60 - i * 11) * DAY,
      country: r.country, timezone: r.timezone, postsThisPeriod: 12 + i * 5, periodStart: now - (10 + i) * DAY, aiCost30d: 1.2 + i * 0.7,
      accounts: platforms.slice(0, 2).map((p) => ({ platform: p, name: c.name, status: "connected" })),
      extension: { online: i % 2 === 0, lastSeenAt: now - (i + 1) * 3600_000, version: "1.0.24" }, failures: [], members: [{ userId: id, role: "owner", status: "active" }],
      billing: seedBilling({ n: 40 + i, planId: "agency", status: "active", since: now - (60 - i * 11) * DAY, now, email, posts: 12 + i * 5 }),
    });
  });

  // owners who signed up over the last month (some on the free trial, some paying, one cancelled, one suspended)
  SHOPS.forEach((shop, i) => {
    const first = FIRST[i % FIRST.length];
    const last = LAST[(i * 5 + 2) % LAST.length];
    const created = now - Math.round((i * 1.3 + 0.4) * DAY);
    const r = regions[(i * 3 + 1) % regions.length];
    const uid = `u-g${i + 1}`;
    const email = `${first.toLowerCase()}.${last.toLowerCase()}@${slug(shop)}.example`;
    person({ id: uid, name: `${first} ${last}`, email, createdAt: created, lastSeenAt: i % 9 === 8 ? null : created + Math.min(now - created, (i % 4) * DAY + 3600_000), emailVerified: i % 7 !== 6, methods: i % 3 === 0 ? ["google"] : ["password"] });
    const kind = i % 6;
    const planId = kind === 1 || kind === 5 ? "starter" : kind === 3 && i > 12 ? "agency" : "growth";
    const subscription: SubStatus = kind === 0 ? "trialing" : kind === 4 ? "canceled" : i === PAST_DUE ? "past_due" : "active";
    // two older trials were made longer, so every trial in the demo still runs
    const billing = seedBilling({ n: i + 1, planId, status: subscription, cycle: i === YEARLY ? "year" : "month", since: created, now, email, posts: (i * 7) % 33, trialDays: TRIAL.days + (i > 15 ? 14 : i > 9 ? 7 : 0) });
    seedSpecial(billing, i, now);
    workspaces.push({
      id: `ws-g${i + 1}`, name: shop, ownerId: uid, planId, subscription, status: kind === 4 ? "read_only" : "active", suspendedAt: i === 7 ? now - 2 * DAY : null, createdAt: created,
      country: r.country, timezone: r.timezone, postsThisPeriod: (i * 7) % 33, periodStart: created, aiCost30d: Math.round(((i * 37) % 290) / 10) / 10,
      accounts: platforms.slice(0, 1 + (i % 2)).map((p) => ({ platform: p, name: shop, status: i % 8 === 5 ? "needs_reconnect" : "connected" })),
      extension: i % 5 === 4 ? null : { online: i % 3 !== 1, lastSeenAt: now - ((i % 6) + 1) * 3600_000, version: i % 7 === 3 ? "0.9.8" : i % 3 === 0 ? "1.0.22" : "1.0.24" },
      failures: i % 4 === 2 ? [{ id: `f-g${i}`, postId: `p-g${i}`, platform: platforms[i % platforms.length] ?? "mock", note: NOTES[i % NOTES.length], at: now - ((i % 9) + 1) * DAY }] : [],
      members: [{ userId: uid, role: "owner", status: "active" }], billing,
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
  const avery = `Avery Quinn (avery@${BRAND.slug}.example)`;
  const jordan = `Jordan Lee (jordan@${BRAND.slug}.example)`;
  const audit: AdminAuditRow[] = [
    row("aa-6", now - 2 * DAY, "u-avery", avery, "workspaces.suspend", "workspace.suspended", "workspace", "ws-g8", SHOPS[7], "Spam reports from the platform about this Page."),
    row("aa-5", now - 3 * DAY, "u-jordan", jordan, "workspaces.view_as", "workspace.viewed_as", "workspace", "ws-g3", SHOPS[2], "Ticket 4121: posts missing from the calendar.", { minutes: 30 }),
    row("aa-4", now - 40 * DAY, "u-avery", avery, "staff.manage", "staff.disabled", "user", "u-leo", `leo@${BRAND.slug}.example`, "Left the company."),
    row("aa-3", now - 90 * DAY, "u-avery", avery, "staff.manage", "staff.added", "user", "u-mina", `mina@${BRAND.slug}.example`, "Joined to look after billing.", { role: "billing" }),
    row("aa-2", now - 150 * DAY, "u-avery", avery, "staff.manage", "staff.added", "user", "u-jordan", `jordan@${BRAND.slug}.example`, "Joined the support team.", { role: "support" }),
    row("aa-1", now - 200 * DAY, null, "Command line", "staff.manage", "staff.added", "user", "u-avery", MOCK_STAFF_EMAIL, "Granted from the command line (admin:grant)", { role: SUPER_ADMIN }),
  ];
  const on = rememberedTwoStep();
  return { meId: "u-avery", twoFactor: { enabled: on, verified: on, backupCodes: on ? backupCodesFor(7) : [] }, roles, staff, users, workspaces, audit, viewAs: null, ...seedJobs(now), planEditedAt: {}, seq: 100 };
}

/** The demo's admin data (made on first use). */
export function adminDb(): MockAdmin {
  const db = getDb();
  db.admin ??= seedAdmin(db.nowMs);
  return db.admin;
}
