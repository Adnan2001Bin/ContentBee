/* In-memory demo database, with an optional localStorage copy and a reset. */
import type { LearnSignal } from "@contentbee/shared/rules/learning";
import { instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import * as F from "@contentbee/shared/fixtures";
import type {
  Analytics, AuditEvent, MediaAsset, AutomationRules, Billing, Campaign, ClientWorkspace, ContentItem, Faq, Invoice, Member, Notification,
  OnboardingData, OnboardingDraft, Plan, Product, PublishJob, QualityCheck, ResearchReport, SocialAccount, TelegramMessage, Usage, VideoProject,
  WallTime, WeeklyReport, Workspace,
} from "@contentbee/shared/types";

export type MockDb = {
  version: number;
  /** Current demo time (ms since epoch). The scenario panel can move it forward. */
  nowMs: number;
  workspace: Workspace;
  members: Member[];
  accounts: SocialAccount[];
  clients: ClientWorkspace[];
  products: Product[];
  campaigns: Campaign[];
  posts: ContentItem[];
  qualityChecks: Record<string, QualityCheck[]>;
  jobs: PublishJob[];
  research: ResearchReport;
  analytics: Analytics;
  weeklyReport: WeeklyReport;
  telegram: TelegramMessage[];
  automation: AutomationRules;
  video: VideoProject;
  /** Video projects made in the studio for other posts (by post id). */
  videos?: Record<string, VideoProject>;
  /** The post the Telegram chat is talking about (for typed replies). */
  telegramActive?: string;
  /** Accounts the Accounts page demo switch moved past their token end. */
  demoExpired?: string[];
  /** (A7 browser test) The owner's choice per product photo for images (media id → "cutout" | "framed"). */
  cutoutChoices?: Record<string, "cutout" | "framed">;
  notifySoon?: boolean;
  /** (R0) The last choice after a missed browser post (a repeat of it answers, not refuses). */
  lastMissed?: { postId: string; choice: string };
  billing: Billing;
  /** (B11a) The mock subscription (mocks/api/billing.ts): missing = the demo's active plan. */
  sub?: import("./api/billing").MockSub;
  plans: Plan[];
  usage: Usage[];
  invoices: Invoice[];
  notifications: Notification[];
  audit: AuditEvent[];
  onboarding: OnboardingData;
  /** Onboarding saved half-way ("Save and finish later"); null when none. */
  onboardingDraft: OnboardingDraft | null;
  faq: Faq[];
  seq: number;
  /** The member the demo is signed in as (scenario panel). Missing = the first member (the owner). */
  meId?: string;
  /** (G1) The demo person logged in with Google too (Settings → Your login shows it). */
  googleLogin?: boolean;
  /** Data of the other client workspaces, by workspace id (agency switcher). */
  shelf?: Record<string, WorkspaceData>;
  /** Where each alert goes: event key → channel → on. */
  notifyPrefs?: NotifyPrefs;
  quietHours?: { on: boolean; from: string; to: string };
  /** Uploaded files (small copies; the demo has no storage). */
  media?: MediaAsset[];
  /** (A9) What the team did that teaches the learning loop (edits of the AI's captions, rejections). */
  signals?: LearnSignal[];
  /** (AD1) The admin back office (mocks/admin.ts): made on first use. */
  admin?: import("./admin").MockAdmin;
  /** (AD2) Product-wide settings and announcement banners (mocks/system.ts): made on first use. */
  system?: import("./system").MockSystem;
};

export type { NotifyChannel, NotifyPrefs } from "@contentbee/shared/rules/notify";
import type { NotifyPrefs } from "@contentbee/shared/rules/notify";
/** Everything that belongs to one workspace (the rest of MockDb is shared: clock, clients, billing, plans, onboarding). */
export const WS_KEYS = ["workspace", "members", "accounts", "products", "campaigns", "posts", "qualityChecks", "jobs", "research", "analytics", "weeklyReport", "telegram", "automation", "video", "videos", "telegramActive", "demoExpired", "notifySoon", "notifications", "audit", "notifyPrefs", "quietHours", "media"] as const;
export type WorkspaceData = Pick<MockDb, (typeof WS_KEYS)[number]>;

const VERSION = 1;
export const DB_STORAGE_KEY = "cb:mock-db";
export const PERSIST_STORAGE_KEY = "cb:mock-persist";

export function createInitialDb(): MockDb {
  const clone = <T,>(v: T): T => structuredClone(v);
  return {
    version: VERSION,
    nowMs: wallTimeToInstant(F.DEMO_NOW, F.workspace.region.timezone).getTime(),
    workspace: clone(F.workspace),
    members: clone(F.members),
    accounts: clone(F.accounts),
    clients: clone(F.clients),
    products: clone(F.products),
    campaigns: clone(F.campaigns),
    posts: clone(F.posts),
    qualityChecks: clone(F.qualityChecks),
    jobs: clone(F.jobs),
    research: clone(F.research),
    analytics: clone(F.analytics),
    weeklyReport: clone(F.weeklyReport),
    telegram: clone(F.telegram),
    automation: clone(F.automation),
    video: clone(F.video),
    billing: clone(F.billing),
    plans: clone(F.plans),
    usage: clone(F.usage),
    invoices: clone(F.invoices),
    notifications: clone(F.notifications),
    audit: clone(F.audit),
    onboarding: clone(F.onboarding),
    onboardingDraft: null,
    faq: clone(F.faq),
    seq: 100,
  };
}

const storage = (): Storage | null => {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
};

export function isPersistOn(): boolean {
  return storage()?.getItem(PERSIST_STORAGE_KEY) === "1";
}

function load(): MockDb | null {
  const s = storage();
  if (!s || !isPersistOn()) return null;
  try {
    const raw = s.getItem(DB_STORAGE_KEY);
    if (!raw) return null;
    const db = JSON.parse(raw) as MockDb;
    return db.version === VERSION ? db : null;
  } catch {
    return null;
  }
}

let db: MockDb | null = null;
const listeners = new Set<() => void>();

const DRAFT_KEY = "cb:ob-draft";
const session = (): Storage | null => {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
};

export function getDb(): MockDb {
  if (!db) {
    db = load() ?? createInitialDb();
    if (!db.onboardingDraft) {
      try {
        const raw = session()?.getItem(DRAFT_KEY);
        if (raw) db.onboardingDraft = JSON.parse(raw);
      } catch {
        /* a broken copy is ignored */
      }
    }
  }
  return db;
}

/** Call after every change: saves the copy (if persist is on) and tells listeners. */
export function commit(): void {
  const s = storage();
  if (s && isPersistOn() && db) {
    try {
      s.setItem(DB_STORAGE_KEY, JSON.stringify(db));
    } catch {
      /* storage full or blocked: the in-memory copy still works */
    }
  }
  // the onboarding draft also survives a refresh of this tab
  try {
    const ss = session();
    if (ss && db) {
      if (db.onboardingDraft) ss.setItem(DRAFT_KEY, JSON.stringify(db.onboardingDraft));
      else ss.removeItem(DRAFT_KEY);
    }
  } catch {
    /* storage full or blocked */
  }
  listeners.forEach((l) => l());
}

export function resetDb(): void {
  db = createInitialDb();
  storage()?.removeItem(DB_STORAGE_KEY);
  commit();
}

export function setPersist(on: boolean): void {
  const s = storage();
  if (!s) return;
  if (on) s.setItem(PERSIST_STORAGE_KEY, "1");
  else {
    s.removeItem(PERSIST_STORAGE_KEY);
    s.removeItem(DB_STORAGE_KEY);
  }
  commit();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/* ---------- helpers ---------- */
export const nextId = (prefix: string): string => `${prefix}${++getDb().seq}`;
/** The signed-in member (the owner unless the scenario panel signed in as someone else). */
export const me = (): Member => { const db = getDb(); return db.members.find((m) => m.id === db.meId) ?? db.members.find((m) => m.role === "owner") ?? db.members[0]; };
export const tz = (): string => getDb().workspace.region.timezone;
export const nowWall = (): WallTime => instantToWallTime(getDb().nowMs, tz());
export const toInstant = (wall: WallTime): number => wallTimeToInstant(wall, tz()).getTime();

export function addAudit(who: string, via: AuditEvent["via"], what: string): void {
  getDb().audit.unshift({ id: nextId("a"), at: nowWall(), who, via, what });
}

export function addNotification(kind: Notification["kind"], text: string): void {
  getDb().notifications.unshift({ id: nextId("n"), kind, text, at: nowWall(), read: false });
}
