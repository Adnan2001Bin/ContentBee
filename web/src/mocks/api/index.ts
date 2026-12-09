/* Mock API: the same function names the real API will have. In-memory state, realistic delays, and
   forced loading / empty / error states from the scenario panel. Components reach this only through src/lib/api. */
import { registry } from "@/platforms/registry";
import { languages } from "@/markets/languages";
import { PermissionDeniedError } from "@/platforms/mock/adapter";
import type { PlatformId } from "@/platforms/types";
import { publishVersion, publishPostNow, toConnected } from "../publishing";
import { useScenario } from "../scenario";
import { addAudit, addNotification, commit, getDb, nextId, nowWall } from "../state";
import type {
  AutomationRules, ContentItem, Faq, Plan, PostStatus, Product, PublishMode, SocialAccount, WallTime, Workspace,
} from "../types";

export class ApiError extends Error {
  constructor(
    message: string,
    public code: "network" | "not_found" | "invalid" | "permission_denied" | "conflict" = "network",
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** "shell" data (workspace, counts, notifications) is never forced, so the app frame keeps working. */
type Scope = "shell" | "page";

const clone = <T,>(v: T): T => structuredClone(v);

async function wait(): Promise<void> {
  const [min, max] = useScenario.getState().delay;
  const ms = max <= 0 ? 0 : min + Math.random() * (max - min);
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
}

const NEVER = () => new Promise<never>(() => {});
const LOAD_ERROR = "We couldn't load this right now. Your data is safe. Please try again.";

/** Read: applies delay + forced state. `empty` is what an empty workspace returns. */
async function read<T>(scope: Scope, get: () => T, empty: () => T): Promise<T> {
  const forced = scope === "page" ? useScenario.getState().forced : "default";
  if (forced === "loading") return NEVER();
  await wait();
  if (forced === "error") throw new ApiError(LOAD_ERROR);
  return clone(forced === "empty" ? empty() : get());
}

/** Write: delay, then the change, then commit. */
async function write<T>(change: () => T | Promise<T>): Promise<T> {
  await wait();
  const out = await change();
  commit();
  return clone(out);
}

/** Sign-in writes (mock): forced "loading" never answers and forced "error" fails like a network problem, so the auth screens can be checked from the scenario panel. */
async function authWrite<T>(change: () => T): Promise<T> {
  const forced = useScenario.getState().forced;
  if (forced === "loading") return NEVER();
  await wait();
  if (forced === "error") throw new ApiError("We couldn't reach ContentBee right now. Please try again in a moment.");
  return clone(change());
}

/** Fills registry placeholders in fixture text: platform names from the platform registry, caption languages from the language registry. */
const fillPlatforms = (s: string) => {
  const caption = languages.captionLanguages().map((l) => l.name);
  return s
    .replace("{enabledPlatforms}", registry.enabled().map((p) => p.name).join(" and "))
    .replace("{comingSoonPlatforms}", registry.comingSoon().slice(0, 3).map((p) => p.name).join(", "))
    .replace("{captionLanguageCount}", String(caption.length))
    .replace("{captionLanguages}", new Intl.ListFormat("en", { type: "conjunction" }).format(caption));
};

const findPost = (id: string): ContentItem => {
  const p = getDb().posts.find((x) => x.id === id);
  if (!p) throw new ApiError("That post no longer exists.", "not_found");
  return p;
};
const me = () => getDb().members[0];

export type PostFilter = { status?: PostStatus[]; platform?: PlatformId; campaignId?: string; from?: WallTime; to?: WallTime };
export type ProductInput = Omit<Product, "id">;

export const mockApi = {
  clock: {
    /** Current demo time (ISO instant) and its workspace wall time. */
    now: () => read("shell", () => ({ iso: new Date(getDb().nowMs).toISOString(), wall: nowWall() }), () => ({ iso: new Date(getDb().nowMs).toISOString(), wall: nowWall() })),
  },

  workspace: {
    get: () => read("shell", () => getDb().workspace, () => getDb().workspace),
    update: (patch: Partial<Omit<Workspace, "id">>) =>
      write(() => {
        Object.assign(getDb().workspace, patch);
        return getDb().workspace;
      }),
    setMode: (platform: PlatformId, mode: PublishMode) =>
      write(() => {
        getDb().workspace.modes[platform] = mode;
        addAudit(me().name, "web", `Set ${registry.manifest(platform).name} to ${mode === "autopilot" ? "Autopilot" : "Approval"}`);
        return getDb().workspace;
      }),
    pause: (until: WallTime | "forever") =>
      write(() => {
        getDb().workspace.pausedUntil = until;
        addAudit(me().name, "web", "Paused all posting");
        return getDb().workspace;
      }),
    resume: () =>
      write(() => {
        getDb().workspace.pausedUntil = null;
        addAudit(me().name, "web", "Resumed posting");
        return getDb().workspace;
      }),
  },

  members: {
    list: () => read("page", () => getDb().members, () => getDb().members.slice(0, 1)),
  },

  clients: {
    list: () => read("shell", () => getDb().clients, () => getDb().clients.filter((c) => c.id === getDb().workspace.id)),
  },

  accounts: {
    list: () => read("page", () => getDb().accounts, () => []),
    /** Starts the official login for a platform. */
    connect: (platform: PlatformId) =>
      write(async () => {
        const m = registry.manifest(platform);
        if (m.status !== "enabled" && m.status !== "beta") throw new ApiError(`${m.name} is coming soon.`, "invalid");
        return registry.get(platform).connect(getDb().workspace.id);
      }),
    /** Finishes the login: the platform sends back a code; returns the accounts the owner can pick. */
    completeConnect: (platform: PlatformId, state: string, code = "ok") =>
      write(async () => {
        try {
          return await registry.get(platform).handleCallback(code, state);
        } catch (e) {
          if (e instanceof PermissionDeniedError) throw new ApiError(`You didn't allow ContentBee to post on ${registry.manifest(platform).name}. Nothing was connected.`, "permission_denied");
          throw new ApiError(e instanceof Error ? e.message : "The login didn't finish.", "invalid");
        }
      }),
    /** Saves the account the owner picked. */
    add: (account: Omit<SocialAccount, "id" | "health" | "lastPostAt">) =>
      write(() => {
        const db = getDb();
        db.accounts = db.accounts.filter((a) => a.platform !== account.platform);
        const acc: SocialAccount = { ...account, id: `acc-${account.platform}`, health: "connected", lastPostAt: null };
        db.accounts.push(acc);
        addAudit(me().name, "web", `Connected ${registry.manifest(account.platform).name}: ${account.name}`);
        return acc;
      }),
    disconnect: (id: string) =>
      write(async () => {
        const db = getDb();
        const acc = db.accounts.find((a) => a.id === id);
        if (!acc) throw new ApiError("That account is already disconnected.", "not_found");
        await registry.get(acc.platform).disconnect(toConnected(acc));
        db.accounts = db.accounts.filter((a) => a.id !== id);
        addAudit(me().name, "web", `Disconnected ${registry.manifest(acc.platform).name}`);
        return { id };
      }),
    /** Refreshes access for an expiring or expired account; waiting posts go back to scheduled. */
    reconnect: (id: string) =>
      write(async () => {
        const db = getDb();
        const acc = db.accounts.find((a) => a.id === id);
        if (!acc) throw new ApiError("That account isn't connected.", "not_found");
        const t = await registry.get(acc.platform).refresh(toConnected(acc));
        acc.health = "connected";
        if (t.expiresAt) acc.tokenExpiresAt = t.expiresAt.slice(0, 16);
        for (const p of db.posts) if (p.status === "reconnect" && p.platforms.includes(acc.platform)) {
          p.status = "scheduled";
          p.failReason = undefined;
        }
        addAudit(me().name, "web", `Reconnected ${registry.manifest(acc.platform).name}`);
        return acc;
      }),
  },

  products: {
    list: () => read("page", () => getDb().products, () => []),
    get: (id: string) =>
      read("page", () => {
        const p = getDb().products.find((x) => x.id === id);
        if (!p) throw new ApiError("That product no longer exists.", "not_found");
        return p;
      }, () => {
        throw new ApiError("That product no longer exists.", "not_found");
      }),
    create: (input: ProductInput) =>
      write(() => {
        if (!input.name.trim()) throw new ApiError("Give the product a name.", "invalid");
        if (!(input.price >= 0)) throw new ApiError("The price must be 0 or more.", "invalid");
        const p: Product = { ...input, id: nextId("p") };
        getDb().products.unshift(p);
        addAudit(me().name, "web", `Added product “${p.name}”`);
        return p;
      }),
    update: (id: string, patch: Partial<ProductInput>) =>
      write(() => {
        const p = getDb().products.find((x) => x.id === id);
        if (!p) throw new ApiError("That product no longer exists.", "not_found");
        Object.assign(p, patch);
        return p;
      }),
    remove: (id: string) =>
      write(() => {
        const db = getDb();
        const p = db.products.find((x) => x.id === id);
        if (!p) throw new ApiError("That product no longer exists.", "not_found");
        db.products = db.products.filter((x) => x.id !== id);
        addAudit(me().name, "web", `Removed product “${p.name}”`);
        return { id };
      }),
  },

  campaigns: {
    list: () => read("page", () => getDb().campaigns, () => []),
    get: (id: string) =>
      read("page", () => {
        const c = getDb().campaigns.find((x) => x.id === id);
        if (!c) throw new ApiError("That campaign no longer exists.", "not_found");
        return c;
      }, () => {
        throw new ApiError("That campaign no longer exists.", "not_found");
      }),
  },

  posts: {
    list: (filter: PostFilter = {}) =>
      read("page", () =>
        getDb()
          .posts.filter((p) => !filter.status || filter.status.includes(p.status))
          .filter((p) => !filter.platform || p.platforms.includes(filter.platform))
          .filter((p) => !filter.campaignId || p.campaignId === filter.campaignId)
          .filter((p) => !filter.from || p.scheduledAt >= filter.from)
          .filter((p) => !filter.to || p.scheduledAt < filter.to)
          .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)), () => []),
    get: (id: string) => read("page", () => findPost(id), () => findPost(id)),
    /** Counts for the app shell (sidebar and bottom bar badges). */
    counts: () =>
      read("shell", () => {
        const ps = getDb().posts;
        return {
          waiting: ps.filter((p) => p.status === "review").length,
          failed: ps.filter((p) => p.status === "failed" || p.status === "reconnect").length,
          publishing: ps.filter((p) => p.status === "publishing").length,
        };
      }, () => ({ waiting: 0, failed: 0, publishing: 0 })),
    qualityChecks: (id: string) => read("page", () => getDb().qualityChecks[id] ?? [], () => []),
    approve: (id: string, via: "web" | "telegram" = "web") =>
      write(() => {
        const p = findPost(id);
        if (p.status !== "review") throw new ApiError("This post isn't waiting for approval any more.", "conflict");
        if (p.issues?.length) throw new ApiError("Fix the problems the checks found before approving.", "invalid");
        p.status = "scheduled";
        p.changesRequested = false;
        addAudit(me().name, via, `Approved “${p.title}”`);
        return p;
      }),
    reject: (id: string, reason: string, via: "web" | "telegram" = "web") =>
      write(() => {
        const p = findPost(id);
        if (p.status !== "review") throw new ApiError("This post isn't waiting for approval any more.", "conflict");
        p.status = "draft";
        p.changesRequested = true;
        addAudit(me().name, via, `Sent back “${p.title}”${reason ? `: ${reason}` : ""}`);
        return p;
      }),
  },

  publishing: {
    jobs: () => read("page", () => getDb().jobs, () => []),
    /** Publish a post now (all its platforms). */
    publishNow: (postId: string) => write(async () => ({ status: await publishPostNow(postId) })),
    /** Try a failed job again. */
    retry: (jobId: string) =>
      write(async () => {
        const db = getDb();
        const job = db.jobs.find((j) => j.id === jobId);
        if (!job) throw new ApiError("That publish job no longer exists.", "not_found");
        const post = findPost(job.postId);
        const res = await publishVersion(post, job.platform);
        const all = db.jobs.filter((j) => j.postId === post.id);
        if (all.every((j) => j.state === "published")) {
          post.status = "published";
          post.failReason = undefined;
          addNotification("published", `“${post.title}” published on ${registry.manifest(job.platform).name}`);
        }
        addAudit(me().name, "web", `Retried “${post.title}” on ${registry.manifest(job.platform).name}: ${res.state}`);
        return res;
      }),
  },

  research: {
    get: () => read("page", () => getDb().research, () => ({ ...getDb().research, findings: [], competitors: [], events: [] })),
  },

  analytics: {
    get: () => read("page", () => getDb().analytics, () => ({ ...getDb().analytics, kpis: [], reach: {}, insights: [], markers: [] })),
    weeklyReport: () => read("page", () => getDb().weeklyReport, () => ({ ...getDb().weeklyReport, lines: [] })),
  },

  telegram: {
    messages: () => read("page", () => getDb().telegram, () => []),
  },

  automation: {
    get: () => read("page", () => getDb().automation, () => getDb().automation),
    update: (patch: Partial<AutomationRules>) =>
      write(() => {
        Object.assign(getDb().automation, patch);
        addAudit(me().name, "web", "Changed the Autopilot rules");
        return getDb().automation;
      }),
  },

  video: {
    get: () => read("page", () => getDb().video, () => ({ ...getDb().video, scenes: [] })),
  },

  billing: {
    get: () =>
      read("page", () => {
        const db = getDb();
        const plans: Plan[] = db.plans.map((p) => ({ ...p, features: p.features.map(fillPlatforms) }));
        return { billing: db.billing, plans, usage: db.usage, invoices: db.invoices, currentPlan: db.workspace.plan };
      }, () => {
        const db = getDb();
        return { billing: db.billing, plans: db.plans.map((p) => ({ ...p, features: p.features.map(fillPlatforms) })), usage: [], invoices: [], currentPlan: db.workspace.plan };
      }),
  },

  notifications: {
    list: () => read("shell", () => getDb().notifications, () => []),
    markAllRead: () =>
      write(() => {
        getDb().notifications.forEach((n) => (n.read = true));
        return getDb().notifications;
      }),
  },

  audit: {
    list: () => read("page", () => getDb().audit, () => []),
  },

  onboarding: {
    get: () => read("page", () => getDb().onboarding, () => getDb().onboarding),
  },

  /* Mock sign-in. Nothing is sent anywhere and passwords are never stored: any login works, the password "wrong" fails. */
  auth: {
    logIn: (input: { email: string; password: string }) =>
      authWrite(() => {
        if (input.password.toLowerCase() === "wrong") throw new ApiError("That email and password don't match.", "invalid");
        const m = getDb().members.find((x) => x.email.toLowerCase() === input.email.toLowerCase()) ?? me();
        return { name: m.name, next: "/app" as const };
      }),
    signUp: (input: { name: string; email: string; password: string }) =>
      authWrite(() => {
        if (getDb().members.some((m) => m.email.toLowerCase() === input.email.toLowerCase())) throw new ApiError("There's already an account with this email.", "conflict");
        return { name: input.name.trim() || input.email.split("@")[0], next: "/onboarding" as const };
      }),
    /** Email a login (or password reset) link. */
    sendLink: (email: string) => authWrite(() => ({ sentTo: email })),
    /** Official Google sign-in (mock). */
    google: (mode: "login" | "signup") => authWrite(() => ({ name: me().name, next: mode === "signup" ? ("/onboarding" as const) : ("/app" as const) })),
  },

  faq: {
    list: () => read("page", () => getDb().faq.map((f): Faq => ({ q: f.q, a: fillPlatforms(f.a) })), () => []),
  },
};

export type MockApi = typeof mockApi;
