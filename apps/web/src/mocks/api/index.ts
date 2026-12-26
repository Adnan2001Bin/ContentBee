/* Mock API: the same function names the real API will have. In-memory state, realistic delays, and
   forced loading / empty / error states from the scenario panel. Components reach this only through src/lib/api. */
import { BRAND } from "@contentbee/shared/brand";
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { initialsOf, workspaceLabel } from "@contentbee/shared/rules/initials";
import { waitingForApproval } from "@contentbee/shared/rules/posts";
import { registry } from "@contentbee/shared/platforms/registry";
import { PermissionDeniedError } from "@contentbee/shared/platforms/mock/adapter";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { publishPostNow, toConnected } from "../publishing";
import { addAudit, getDb, nextId, nowWall, me } from "../state";
import type {
  AutomationRules, ContentItem, Faq, Plan, PostStatus, Product, PublishMode, SocialAccount, WallTime, Workspace,
} from "@contentbee/shared/types";

import { ApiError, authWrite, instant, read, write } from "./core";
import { oauthAdapter, onboardingApi, type OAuthAccount } from "./onboarding";
import { campaignPlanApi, postPlanApi, researchApi, withStatus } from "./planning";
import { shownChecks, studioPostApi, studioVideoApi } from "./studio";
import { approvalsApi, automationExtraApi, needRefusal, telegramApi } from "./approvals";
import { accountsExtraApi, publishExtraApi, restoreOnHold } from "./publish";
import type { LiveEvent } from "@contentbee/shared/contract";
import { addSignal, analyticsExtraApi } from "./analytics";
import { parseRejectReason } from "@contentbee/shared/rules/learning";
import { aiApi } from "./ai";
import { browserApi } from "./browser";
import { trendsApi } from "./trends";
import { commentsApi } from "./comments";
import { mediaApi } from "./media";
import { clientsExtraApi, membersExtraApi, sessionApi, settingsApi } from "./settings";
import { browserOnly } from "@contentbee/shared/rules/browser-route";
import { can, forbiddenText, type Action } from "@contentbee/shared/rules/roles";
import { planNextWeekAudit } from "@contentbee/shared/rules/auto-plan";
import { passwordProblem } from "@contentbee/shared/rules/password";
import { accessView, billingMockApi, plansView, startCheckout } from "./billing";
import { CHECKOUT_TEXT, gateText, lowestPlanWith, READ_ONLY_TEXT, type Gate } from "@contentbee/shared/rules/billing";
import { photoCutoutView, type CutoutChoice, type PhotoCutout } from "@contentbee/shared/rules/images";
import { productFields, productKindOf, productSaveProblem } from "@contentbee/shared/rules/business-kind";
import { samplePhotoReading } from "@contentbee/shared/rules/onboarding-content";
import { fillRegistryText } from "@contentbee/shared/rules/registry-text";
import { captionCodes, regionsOn } from "@contentbee/shared/rules/system-settings";
import { mockSettings } from "../system";
import { adminApi } from "./admin";
import { systemApi } from "./system";
import { ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { adminDb, MOCK_STAFF_EMAIL } from "../admin";

export { ApiError };

const findPost = (id: string): ContentItem => {
  const p = getDb().posts.find((x) => x.id === id);
  if (!p) throw new ApiError("That post no longer exists.", "not_found");
  return p;
};

/** As the API answers it: with its access, and with letters for its badge also before it has a name. */
const workspaceView = (): Workspace => {
  const ws = getDb().workspace;
  return { ...ws, initials: ws.initials || initialsOf(workspaceLabel(ws.name)), access: accessView() };
};

export type PostFilter = { status?: PostStatus[]; platform?: PlatformId; campaignId?: string; from?: WallTime; to?: WallTime };
export type { CampaignInput } from "./planning";
export type { Period, PeriodResults } from "./analytics";
export type { PostDraft, VideoPatch } from "./studio";
export type ProductInput = Omit<Product, "id">;

export const mockApi = {
  clock: {
    /** Current demo time (ISO instant) and its workspace wall time. */
    now: () => read("shell", () => ({ iso: new Date(getDb().nowMs).toISOString(), wall: nowWall() }), () => ({ iso: new Date(getDb().nowMs).toISOString(), wall: nowWall() })),
  },

  workspace: {
    get: () => read("shell", workspaceView, workspaceView),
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
    ...membersExtraApi,
  },

  clients: clientsExtraApi,
  /** (X1) The browser route (Settings → Accounts): the demo's fake extension. */
  browser: browserApi,
  /** (R1) Trend reading (Settings → Trend reading): picks, on/off, stops and Resume. */
  trends: trendsApi,
  /** (R4) The comment helper (Approvals → Comments): suggested replies, Approve / Edit / Skip. */
  comments: commentsApi,
  session: sessionApi,
  settings: settingsApi,

  accounts: {
    list: () => read("page", () => getDb().accounts, () => []),
    /** Starts the official login for a platform. */
    connect: (platform: PlatformId) =>
      write(async () => {
        const m = registry.manifest(platform);
        if (m.status !== "enabled" && m.status !== "beta") throw new ApiError(`${m.name} is coming soon.`, "invalid");
        // (LI1) no official login here: its accounts are linked from the ContentBee extension's list
        if (browserOnly(m)) throw new ApiError(`${m.name} connects through your own browser (Settings → Accounts).`, "invalid");
        return oauthAdapter(platform).connect(getDb().workspace.id);
      }),
    /** Finishes the login: the platform sends back a code; returns the accounts the owner can pick. */
    completeConnect: (platform: PlatformId, state: string, code = "ok") =>
      write(async () => {
        try {
          return (await oauthAdapter(platform).handleCallback(code, state)) as OAuthAccount[];
        } catch (e) {
          if (e instanceof PermissionDeniedError) throw new ApiError(`You didn't allow ${BRAND.name} to post on ${registry.manifest(platform).name}. Nothing was connected.`, "permission_denied");
          throw new ApiError(e instanceof Error ? e.message : "The login didn't finish.", "invalid");
        }
      }),
    /** Saves the account the owner picked. `externalId` and `pendingId` name it on the real API (the mock ignores them). */
    add: (account: Omit<SocialAccount, "id" | "health" | "lastPostAt"> & { externalId?: string; pendingId?: string }) =>
      write(() => {
        const db = getDb();
        db.accounts = db.accounts.filter((a) => a.platform !== account.platform);
        // the platform returns an instant; accounts keep workspace wall times
        const exp = account.tokenExpiresAt.length > 16 ? instantToWallTime(new Date(account.tokenExpiresAt), db.workspace.region.timezone) : account.tokenExpiresAt;
        const acc: SocialAccount = { platform: account.platform, name: account.name, handle: account.handle, accountType: account.accountType, followers: account.followers, tokenExpiresAt: exp, id: `acc-${account.platform}`, health: "connected", lastPostAt: null };
        db.accounts.push(acc);
        db.demoExpired = (db.demoExpired ?? []).filter((x) => x !== acc.id);
        const back = restoreOnHold(account.platform);
        addAudit(me().name, "web", `Connected ${registry.manifest(account.platform).name}: ${account.name}`);
        return { ...acc, back };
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
        if (t.expiresAt) acc.tokenExpiresAt = instantToWallTime(new Date(t.expiresAt), db.workspace.region.timezone);
        db.demoExpired = (db.demoExpired ?? []).filter((x) => x !== acc.id);
        restoreOnHold(acc.platform);
        addAudit(me().name, "web", `Reconnected ${registry.manifest(acc.platform).name}`);
        return acc;
      }),
    ...accountsExtraApi,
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
        const p: Product = { ...savedProduct(input), id: nextId("p") };
        getDb().products.unshift(p);
        addAudit(me().name, "web", `Added product “${p.name}”`);
        return p;
      }),
    update: (id: string, patch: Partial<ProductInput>) =>
      write(() => {
        const p = getDb().products.find((x) => x.id === id);
        if (!p) throw new ApiError("That product no longer exists.", "not_found");
        Object.assign(p, savedProduct(patch, p));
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
    /** Reads a new product photo (AI, mock): name, category, sizes, colour and tags. The price is left for the owner. */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- same signature as the real API (the demo doesn't read the photo)
    analysePhoto: (n = 0, _mediaId?: string) => authWrite(() => samplePhotoReading(getDb().workspace.category, n), "We couldn't read that photo. Please try another one."),
    /** (A7 browser test) A photo's cut-out for "Is this only your product?". The demo has no background removal: the
     *  photo itself stands in as the preview, and the owner's choice is kept per photo. */
    photoCutout: (mediaId: string) => authWrite(() => mockCutout(mediaId), "We couldn't make the cut-out right now. Please try again in a moment."),
    setCutoutChoice: (mediaId: string, choice: CutoutChoice | null) =>
      write(() => {
        const db = getDb();
        const next = { ...(db.cutoutChoices ?? {}) };
        if (choice) next[mediaId] = choice;
        else delete next[mediaId];
        db.cutoutChoices = next;
        return mockCutout(mediaId);
      }),
    /** Puts a removed product back where it was (Undo). */
    restore: (product: Product, index = 0) =>
      write(() => {
        const db = getDb();
        if (db.products.some((x) => x.id === product.id)) return product;
        db.products.splice(Math.min(index, db.products.length), 0, structuredClone(product));
        addAudit(me().name, "web", `Restored product “${product.name}”`);
        return product;
      }),
  },

  media: mediaApi,

  campaigns: {
    list: () => read("page", () => getDb().campaigns.map(withStatus), () => []),
    get: (id: string) =>
      read("page", () => {
        const c = getDb().campaigns.find((x) => x.id === id);
        if (!c) throw new ApiError("That campaign no longer exists.", "not_found");
        return withStatus(c);
      }, () => {
        throw new ApiError("That campaign no longer exists.", "not_found");
      }),
    ...campaignPlanApi,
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
          waiting: ps.filter(waitingForApproval).length,
          failed: ps.filter((p) => p.status === "failed" || p.status === "reconnect").length,
          publishing: ps.filter((p) => p.status === "publishing").length,
        };
      }, () => ({ waiting: 0, failed: 0, publishing: 0 })),
    qualityChecks: (id: string) => read("page", () => shownChecks(id), () => []),
    approve: (id: string, via: "web" | "telegram" = "web") =>
      write(() => {
        const p = findPost(id);
        if (p.status !== "review") throw new ApiError("This post isn't waiting for approval any more.", "conflict");
        if (p.issues?.length) throw new ApiError("Fix the problems the checks found before approving.", "invalid");
        // (I1) a post that needs the owner's photo or video can't be approved without it (except as a text post)
        const need = needRefusal(p);
        if (need) throw new ApiError(need, "invalid");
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
        // (A9) the rejection teaches the learning loop (its reasons, the post's hour, format and pillar)
        const why = parseRejectReason(reason);
        addSignal({ kind: "reject", postId: p.id, detail: { title: p.title, reasons: why.reasons, note: why.note, hour: p.scheduledAt ? Number(p.scheduledAt.slice(11, 13)) : null, format: p.format, pillar: p.pillar, platforms: p.platforms } });
        return p;
      }),
    ...postPlanApi,
    ...studioPostApi,
    ...approvalsApi,
  },

  publishing: {
    /** false: the page runs the six steps itself (the mock). The real API runs them on the server and streams them. */
    serverRuns: false as boolean,
    /** Live updates (the real API's event stream); the mock has none. Returns the function that stops listening. */
    live: (onEvent: (e: LiveEvent) => void): (() => void) => {
      void onEvent;
      return () => {};
    },
    jobs: () => read("page", () => getDb().jobs, () => []),
    /** Publish a post now (all its platforms). */
    publishNow: (postId: string) => write(async () => ({ status: await publishPostNow(postId) })),
    ...publishExtraApi,
  },

  research: researchApi,

  analytics: {
    get: () => read("page", () => getDb().analytics, () => ({ ...getDb().analytics, kpis: [], reach: {}, engagement: {}, insights: [], lessons: [], markers: [] })),
    weeklyReport: () => read("page", () => getDb().weeklyReport, () => ({ ...getDb().weeklyReport, lines: [] })),
    ...analyticsExtraApi,
  },

  telegram: telegramApi,

  automation: {
    get: () => read("page", () => getDb().automation, () => getDb().automation),
    update: (patch: Partial<AutomationRules>) =>
      write(() => {
        const was = getDb().automation.planNextWeek ?? true;
        Object.assign(getDb().automation, patch);
        // (AWP) the weekly plan's setting has its own audit line, like the API
        const { planNextWeek, ...rules } = patch;
        if (planNextWeek !== undefined && planNextWeek !== was) addAudit(me().name, "web", planNextWeekAudit(planNextWeek));
        if (Object.keys(rules).length || planNextWeek === undefined) addAudit(me().name, "web", "Changed the Autopilot rules");
        return getDb().automation;
      }),
    ...automationExtraApi,
  },

  video: studioVideoApi,

  /** (B11a) Plan, trial, usage, top-ups, the test checkout (mocks/api/billing.ts). */
  billing: billingMockApi,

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

  onboarding: onboardingApi,

  /** (A1) AI usage against the caps and AI jobs (website reading). */
  ai: aiApi,

  /** Mock region service: the countries a business can choose (the workspace region first). (AD2) Without the market
   *  packs staff switched off. */
  regions: {
    list: () => read("shell", () => [getDb().workspace.region, ...regionsOn(mockSettings()).filter((r) => r.country !== getDb().workspace.region.country)], () => regionsOn(mockSettings())),
  },

  /** (AD2) Product-wide settings customers' browsers may know, and the announcement banners. */
  system: systemApi,

  /* Mock sign-in. Nothing is sent anywhere and passwords are never stored: any login works, the password "wrong" fails. */
  auth: {
    /** `invite` (from an invite link) joins that workspace after logging in (real API; the mock ignores it).
     *  (AD1) `twoFactor`: the person has two-step login on (staff): the code comes next (`verifyTwoFactor`); nobody
     *  is signed in until then. In the demo: the admin area's staff member after setting it up there. */
    logIn: (input: { email: string; password: string; invite?: string }) =>
      authWrite((): { name: string; next: "/app"; twoFactor?: true } => {
        if (input.password.toLowerCase() === "wrong") throw new ApiError("That email and password don't match.", "invalid");
        if (input.email.trim().toLowerCase() === MOCK_STAFF_EMAIL && adminDb().twoFactor.enabled) {
          adminDb().twoFactor.verified = false;
          return { name: "", next: "/app", twoFactor: true };
        }
        const m = getDb().members.find((x) => x.email.toLowerCase() === input.email.toLowerCase()) ?? me();
        return { name: m.name, next: "/app" as const };
      }),
    /** (AD1) The two-step code after `logIn` answered `twoFactor`: 6 digits from the authenticator app, or a backup code
     *  (mock: any 6 digits except 000000, or one of the backup codes shown at setup). */
    verifyTwoFactor: (input: { code: string; invite?: string }) =>
      authWrite((): { name: string; next: "/app" } => {
        const code = input.code.replace(/\s/g, "").toUpperCase();
        const a = adminDb();
        const backup = a.twoFactor.backupCodes.indexOf(code.includes("-") ? code : `${code.slice(0, 5)}-${code.slice(5)}`);
        if (backup >= 0) a.twoFactor.backupCodes.splice(backup, 1);
        else if (!/^\d{6}$/.test(code) || code === "000000") throw new ApiError("That code didn't work. Check the time on your phone and try the newest code.", "invalid", { code: "wrong" });
        a.twoFactor.verified = true;
        const u = a.users.find((x) => x.id === a.meId);
        return { name: u?.name ?? me().name, next: "/app" };
      }),
    signUp: (input: { name: string; email: string; password: string; invite?: string }) =>
      authWrite((): { name: string; next: "/start" | "/onboarding" | "/app" } => {
        if (getDb().members.some((m) => m.email.toLowerCase() === input.email.toLowerCase())) throw new ApiError("There's already an account with this email.", "conflict");
        // (B11a) a new owner picks a plan and adds a test card first (invited people don't pay)
        if (!input.invite) startCheckout();
        return { name: input.name.trim() || input.email.split("@")[0], next: input.invite ? "/app" : "/start" };
      }),
    /** Ends the session (mock: nothing to end). */
    logOut: () => authWrite(() => ({ ok: true as const })),
    /** Sets a new password from the emailed reset link. The mock checks the same rules as the server. */
    resetPassword: (input: { token: string; password: string }) =>
      authWrite(() => {
        const problem = passwordProblem(input.password);
        if (problem) throw new ApiError(problem, "invalid", { password: problem });
        if (!input.token) throw new ApiError("This link has expired or was already used. Ask for a new one.", "invalid");
        return { ok: true as const };
      }),
    /** Email a login (or password reset) link. */
    sendLink: (email: string) => authWrite(() => ({ sentTo: email })),
    /** Official Google sign-in (mock: no Google page; the demo owner signs in at once). (G1) The real API sends the
        browser to Google and back to /auth/google, which calls `googleDone`. `invite`, `plan`, `next`: kept for the
        return (the mock ignores them, like `logIn`). */
    google: (mode: "login" | "signup", input: { invite?: string; plan?: string; next?: string } = {}) =>
      authWrite((): { name: string; next: "/start" | "/onboarding" | "/app" } => {
        void input;
        if (mode === "signup") startCheckout();
        getDb().googleLogin = true;
        return { name: me().name, next: mode === "signup" ? "/start" : "/app" };
      }),
    /** (G1) Back from Google: where to go next (mock: the app; the real one reads the session). */
    googleDone: (input: { workspace?: string } = {}) => authWrite((): { name: string; next: "/start" | "/onboarding" | "/app" } => (void input, { name: me().name, next: getDb().sub?.state === "checkout" ? "/start" : "/app" })),
    /** (G1) Which ways to sign in exist (the demo shows Google). */
    options: () => read("shell", () => ({ google: true }), () => ({ google: true })),
    /** (G1) The signed-in person's ways to log in (Settings → Your login). */
    logins: () => read("page", () => ({ email: me().email, password: true, google: !!getDb().googleLogin, googleOn: true }), () => ({ email: me().email, password: true, google: false, googleOn: true })),
    /** (G1) Removes Google from the login: refused while it's the only way in (the demo always has a password). */
    unlinkGoogle: () =>
      authWrite(() => {
        if (!getDb().googleLogin) throw new ApiError("Google isn't part of your login.", "not_found");
        getDb().googleLogin = false;
        return { email: me().email, password: true, google: false, googleOn: true };
      }),
  },

  /** (AD1) The admin dashboard (staff only; mocks/api/admin.ts). */
  admin: adminApi,

  /** The public pricing page: plans and the billing currency (no sign-in). */
  plans: {
    list: () =>
      read("page", () => publicPlans(), () => ({ ...publicPlans(), plans: [] as Plan[] })),
  },

  faq: {
    /** `captions` (AD2): the caption languages that are on; left out, the demo's settings. */
    list: (captions?: readonly string[]) => read("page", () => getDb().faq.map((f): Faq => ({ q: f.q, a: fillRegistryText(f.a, captions ?? captionCodes(mockSettings())) })), () => []),
  },

  marketing: {
    /** Demo data for the landing / sign-up illustrations. Public static content: no network delay
        (the real product serves it with the page). Forced Loading / Error / Empty still apply. */
    showcase: async () => {
      const a = mockApi;
      const [clock, workspace, members, products, posts, accounts, research, analytics, automation] = await instant(() =>
        Promise.all([a.clock.now(), a.workspace.get(), a.members.list(), a.products.list(), a.posts.list(), a.accounts.list(), a.research.get(), a.analytics.get(), a.automation.get()]),
      );
      // The post the illustrations follow: the next one waiting for approval, with a product picture.
      const hero = posts.find((p) => p.status === "review" && p.productId && p.score) ?? posts.find((p) => p.productId) ?? posts[0];
      const checks = hero ? await instant(() => a.posts.qualityChecks(hero.id)) : [];
      return { clock, workspace, members, products, posts, accounts, research, analytics, automation, hero, checks };
    },
  },
};

export type MockApi = typeof mockApi;

function publicPlans() {
  const { currency, locale, taxNote, localNote } = getDb().billing;
  return { plans: plansView(), billing: { currency, locale, taxNote, localNote } };
}

/* Roles: writes that need a role. The mock API refuses them for members whose role can't (lib/roles.ts). */
const READ_ONLY_OPEN = new Set(["settings.exportAll", "settings.deleteWorkspace", "members.remove", "members.setRole", "members.transferOwnership"]);
const NEEDS: Record<string, Action> = {
  "workspace.update": "manage", "workspace.setMode": "publish", "workspace.pause": "publish", "workspace.resume": "publish",
  "members.invite": "manage", "members.resend": "manage", "members.setRole": "manage", "members.remove": "manage", "members.transferOwnership": "manage",
  "settings.saveWorkspace": "manage", "settings.setCountry": "manage", "settings.exportAll": "manage", "settings.disconnectAll": "manage", "settings.deleteWorkspace": "manage",
  "clients.create": "manage",
  "browser.setRoute": "manage", "browser.pairCode": "manage", "browser.disconnect": "manage", "browser.pause": "manage", "browser.scan": "manage", "browser.link": "manage", "browser.acceptNotice": "manage",
  "trends.save": "manage", "trends.resume": "manage", "trends.suggest": "manage", "trends.check": "edit",
  "comments.approve": "approve", "comments.skip": "approve",
  "accounts.connect": "manage", "accounts.completeConnect": "manage", "accounts.add": "manage", "accounts.disconnect": "manage", "accounts.reconnect": "manage",
  "products.create": "edit", "products.update": "edit", "products.remove": "edit", "products.restore": "edit",
  "media.upload": "edit", "media.remove": "edit",
  "campaigns.create": "edit", "campaigns.update": "edit", "campaigns.duplicate": "edit", "campaigns.fillSlots": "edit",
  "posts.approve": "approve", "posts.reject": "approve", "posts.approveMany": "approve", "posts.unapprove": "approve", "posts.approveWithoutMedia": "approve",
  "posts.reschedule": "edit", "posts.remove": "edit", "posts.restore": "edit", "posts.generateWeek": "edit", "posts.save": "edit", "posts.submit": "edit", "posts.create": "edit", "posts.rewrite": "edit", "posts.newImage": "edit", "posts.rerenderImage": "edit", "posts.generate": "edit", "posts.useOption": "edit",
  "publishing.publishNow": "publish", "publishing.start": "publish", "publishing.retry": "publish", "publishing.confirm": "publish",
  "research.run": "edit", "research.toggleIdea": "edit", "research.addTopIdeas": "edit",
  "analytics.undoInsight": "edit", "analytics.undoLesson": "edit", "analytics.learn": "edit",
  "automation.update": "publish", "automation.resetRules": "publish",
  "video.make": "edit", "video.update": "edit", "video.render": "edit", "video.use": "edit", "video.keep": "edit", "video.setTextStyle": "edit",
  "billing.changePlan": "manage", "billing.cancel": "manage", "billing.setEmail": "manage", "billing.startNow": "manage", "billing.portal": "manage", "billing.topup": "manage", "billing.devAdvance": "manage", "billing.devPosts": "manage",
};
for (const [key, action] of Object.entries(NEEDS)) {
  const [ns, name] = key.split(".");
  const group = (mockApi as unknown as Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>>)[ns];
  const fn = group?.[name];
  if (!fn) throw new Error(`Unknown API method in the role table: ${key}`);
  group[name] = (...args: unknown[]) => {
    const role = me().role;
    if (!can(role, action)) return Promise.reject(new ApiError(forbiddenText(role, action), "permission_denied"));
    // (AD1) like the real API: a workspace suspended by staff changes nothing (billing and the export stay open)
    if (getDb().workspace.suspended && ns !== "billing" && key !== "settings.exportAll") return Promise.reject(new ApiError(ADMIN_TEXT.suspendedWorkspace, "permission_denied", { suspended: "true" }));
    // (B11a) like the real API: read-only (or no plan yet) allows only billing, export, delete and team removals; a
    // plan's feature needs its gate
    const access = accessView();
    if (access.readOnly && ns !== "billing" && !READ_ONLY_OPEN.has(key))
      return Promise.reject(new ApiError(access.state === "checkout" ? CHECKOUT_TEXT : READ_ONLY_TEXT, "plan_limit", { billing: access.state }));
    const gate: Gate | null = key === "workspace.setMode" && args[1] === "autopilot" ? "autopilot" : key === "clients.create" ? "clients" : key === "campaigns.create" ? "campaigns" : key === "analytics.learn" ? "learning_report" : key === "trends.check" ? "trend_check" : null;
    if (gate && !access.gates.includes(gate)) return Promise.reject(new ApiError(gateText(gate, lowestPlanWith(getDb().plans, gate)?.name ?? null), "plan_limit", { gate }));
    return fn(...args);
  };
}

/** (BT1) A product as it is stored, by what the workspace sells (the same check and fields as the real API). */
function savedProduct<T extends Partial<ProductInput>>(input: T, before?: Product): T {
  const kind = productKindOf(getDb().workspace.category);
  const bad = productSaveProblem(input, kind);
  if (bad) throw new ApiError(bad.message, "invalid");
  return productFields(input, kind, before);
}

/** The demo's cut-out view of a photo: the photo is its own preview (no service), nothing touches an edge. */
function mockCutout(mediaId: string): PhotoCutout {
  const db = getDb();
  const photo = (db.media ?? []).find((m) => m.id === mediaId) ?? db.products.flatMap((p) => p.images ?? []).find((im) => im.id === mediaId);
  if (!photo) throw new ApiError("That photo no longer exists.", "not_found");
  const choice = db.cutoutChoices?.[mediaId] ?? null;
  return photoCutoutView({ mediaId, src: photo.src ?? null, edges: { top: 0, right: 0, bottom: 0, left: 0 }, choice, available: true });
}
