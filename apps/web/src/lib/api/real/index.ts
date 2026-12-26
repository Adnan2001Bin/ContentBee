/* The real API, one area at a time. Each B chunk that switches an area adds it here with the same function names as the
   mock (so `api.<area>.<fn>` does not change). B3: auth, session, members, workspace, clients. B4: products, settings,
   notifications, audit, regions, plans, onboarding. B5: media (and photos in products, onboarding and the brand kit).
   B6: clock, posts, campaigns, research, automation, video. B7: accounts, publishing. B9: telegram. B10: analytics. X1: browser. R1: trends. R4: comments. B11a: billing.
   AD1: admin (real/admin.ts), and the two-step code at log-in (auth.verifyTwoFactor). AD2: system (product-wide settings, announcement banners).

   While some areas are still the mock (until B6+), `session.me` tells the mock who is signed in (by email), so the
   mock's role checks and the real role agree in mixed mode. That bridge goes away when the last area switches. */
import { mockApi, type PostDraft, type PostFilter } from "@/mocks/api";
import { getDb, commit } from "@/mocks/state";
import { BRAND } from "@contentbee/shared/brand";
import { ApiError, EVENTS_PATH, LIVE_EVENT_TYPES, type LiveEvent } from "@contentbee/shared/contract";
import type { OAuthAccount } from "@/mocks/api/onboarding";
import type { z } from "zod";
import type { BrowserStatus, CommentList, CommentView, SessionSchema, TrendStatus } from "@contentbee/shared/contract";
import type {
  AuditEvent, AutomationRules, BrandKit, Campaign, ClientWorkspace, ContentItem, MediaAsset, Member, Notification, OnboardingDraft, PlanItem, Product, ProductImage,
  PublishJob, QualityCheck, ResearchReport, Role, SocialAccount, TelegramMessage, VideoProject, Workspace,
} from "@contentbee/shared/types";
import type { ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import type { PlanBy, PlanFallback } from "@contentbee/shared/rules/strategy";
import type { PhotoCutout } from "@contentbee/shared/rules/images";
import { mediaError, type MediaKind } from "@contentbee/shared/rules/media";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import type { NotifyPrefs, QuietHours } from "@contentbee/shared/rules/notify";
import type { Starter, ToneSample } from "@contentbee/shared/rules/onboarding-content";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { createHttpClient, type CallArgs } from "./client";
import { activeWorkspace } from "./workspace-store";
import { viewAs } from "@/lib/view-as";
import { admin } from "./admin";

export type MockApi = typeof mockApi;
export type RealApi = Partial<MockApi>;
type Session = z.infer<typeof SessionSchema>;

/** Same origin in production (Caddy) and in development (Next rewrites /v1 to the API). */
const http = createHttpClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "",
  workspaceId: () => activeWorkspace.get(),
  // (AD1) view as customer: every call says so; the server allows only the main screens' reads
  headers: (): Record<string, string> => (viewAs.get() ? { "x-view-as": "1" } : {}),
  onUnauthenticated: () => {
    activeWorkspace.clear();
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/app")) window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
  },
});

let sessionLoad: Promise<Session> | null = null;

// (AD1) view as customer starts or ends: the session read before belongs to the other side
viewAs.subscribe(() => {
  sessionLoad = null;
});

/** After the password (and the two-step code, if on): join the invited workspace, then load the session. */
async function afterLogIn(invite?: string) {
  if (invite) {
    const joined = await http.call<{ workspaceId: string }>("invites.accept", { body: { token: invite } });
    activeWorkspace.set(joined.workspaceId);
  }
  const s = await loadSession(true);
  return { name: s.user.name, next: "/app" as const };
}

/** Loads the session once (or again after a change) and makes its workspace the active one. */
function loadSession(force = false): Promise<Session> {
  if (!sessionLoad || force) {
    sessionLoad = http.call<Session>("session.me").then(
      (s) => {
        activeWorkspace.set(s.workspace.id);
        // (AD1) the staff member viewing as the customer isn't a member of the demo's mock workspace
        if (!viewAs.get()) bridgeMockIdentity(s.member.email);
        return s;
      },
      (e) => {
        sessionLoad = null;
        throw e;
      },
    );
  }
  return sessionLoad;
}

/** Workspace routes need X-Workspace: if none is chosen yet, the session picks one first. */
async function wcall<T>(id: string, args: CallArgs = {}): Promise<T> {
  if (!activeWorkspace.get() && !args.workspace) await loadSession();
  return http.call<T>(id, args);
}

function bridgeMockIdentity(email: string) {
  const db = getDb();
  const m = db.members.find((x) => x.email.toLowerCase() === email.toLowerCase());
  if (db.meId !== m?.id) {
    db.meId = m?.id;
    commit();
  }
}

function resetSession() {
  sessionLoad = null;
  activeWorkspace.clear();
}

/** The browser's guess for a new workspace's region (the server picks from the region list). */
function regionHint() {
  try {
    return { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: typeof navigator !== "undefined" ? navigator.language : undefined };
  } catch {
    return {};
  }
}

const auth: MockApi["auth"] = {
  logIn: async (input) => {
    resetSession();
    const r = await http.call<{ twoFactorRedirect?: boolean }>("auth.logIn", { body: { email: input.email, password: input.password } });
    // (AD1) two-step login is on (staff): nobody is signed in until the code is checked (verifyTwoFactor)
    if (r && "twoFactorRedirect" in r && r.twoFactorRedirect) return { name: "", next: "/app" as const, twoFactor: true as const };
    return afterLogIn(input.invite);
  },
  verifyTwoFactor: async (input) => {
    const code = input.code.replace(/\s/g, "");
    // a backup code looks like XXXXX-XXXXX; the authenticator's code is 6 digits
    await http.call(/^\d{6}$/.test(code) ? "auth.verifyTwoFactor" : "auth.verifyBackupCode", { body: { code } });
    const done = await afterLogIn(input.invite);
    return { name: done.name, next: done.next };
  },
  signUp: async (input) => {
    resetSession();
    await http.call("auth.signUp", { body: { name: input.name, email: input.email, password: input.password, invite: input.invite, ...regionHint() } });
    const s = await loadSession(true);
    // An invite puts the person straight into a running workspace; (B11a) a new owner picks a plan and adds a card
    // first (the free trial), then onboarding.
    return { name: s.user.name, next: s.workspace.billing === "checkout" ? ("/start" as const) : s.workspace.status === "setup" ? ("/onboarding" as const) : ("/app" as const) };
  },
  sendLink: async (email) => {
    await http.call("auth.sendLink", { body: { email, redirectTo: "/reset-password" } });
    return { sentTo: email };
  },
  /** (G1) Continue with Google: the API answers Google's sign-in page and the browser goes there (this never resolves:
   *  the page is left). Google sends the person back to /auth/google, which calls `googleDone`. */
  google: async (mode, input = {}) => {
    resetSession();
    const r = await http.call<{ url: string }>("auth.google", { body: { mode, ...(input.invite ? { invite: input.invite } : {}), ...(input.plan ? { plan: input.plan } : {}), ...(input.next ? { next: input.next } : {}), ...regionHint() } });
    window.location.assign(r.url);
    return new Promise<never>(() => {});
  },
  /** (G1) Back from Google (signed in by then): open the invited workspace if there was one, then go where sign-up or
   *  log-in would. */
  googleDone: async (input = {}) => {
    resetSession();
    if (input.workspace) activeWorkspace.set(input.workspace);
    const s = await loadSession(true);
    return { name: s.user.name, next: s.workspace.billing === "checkout" ? ("/start" as const) : s.workspace.status === "setup" ? ("/onboarding" as const) : ("/app" as const) };
  },
  options: () => http.call<{ google: boolean }>("auth.options"),
  logins: () => http.call<{ email: string; password: boolean; google: boolean; googleOn: boolean }>("auth.logins"),
  unlinkGoogle: () => http.call<{ email: string; password: boolean; google: boolean; googleOn: boolean }>("auth.unlinkGoogle", { body: {} }),
  logOut: async () => {
    try {
      await http.call("auth.logOut", { body: {} });
    } finally {
      resetSession();
    }
    return { ok: true as const };
  },
  resetPassword: async (input) => {
    await http.call("auth.resetPassword", { body: { token: input.token, newPassword: input.password } });
    return { ok: true as const };
  },
};

const session: MockApi["session"] = {
  me: async (): Promise<Member> => (await loadSession(true)).member,
  signInAs: async () => {
    throw new ApiError("Switching people is only in the demo.", "invalid");
  },
};

const members: MockApi["members"] = {
  list: () => wcall<Member[]>("members.list"),
  invite: (input) => wcall<Member>("members.invite", { body: input }),
  resend: (id) => wcall<{ email: string }>("members.resend", { params: { id } }),
  setRole: (id, role) => wcall<{ member: Member; before: Exclude<Role, "owner"> }>("members.setRole", { params: { id }, body: { role } }),
  remove: (id) => wcall<Member>("members.remove", { params: { id } }),
  setTelegram: async (id, linked) => {
    if (linked) throw new ApiError("Link Telegram from the Telegram page: open the bot and send the code.", "invalid");
    return wcall<Member>("members.setTelegram", { params: { id } });
  },
  transferOwnership: async (id) => {
    const m = await wcall<Member>("members.transferOwnership", { params: { id } });
    await loadSession(true); // the caller's own role changed
    return m;
  },
};

/** Fields `workspace.update` accepts (the rest of Workspace changes through its own calls). */
const PATCHABLE = ["name", "category", "color", "city", "about", "audience", "hours", "openingHours", "delivery", "ordersByInbox", "logoOnPosts", "website", "phone", "languages", "features", "brand"] as const;

/** The brand kit's logos go as { id } (the media id); the rest of the kit as it is. */
const brandBody = (b: Partial<BrandKit>) => {
  const ref = (l: ProductImage | null | undefined) => (l === undefined ? undefined : l && { id: l.id, src: l.src, name: l.name });
  return { ...b, ...(b.logo !== undefined ? { logo: ref(b.logo) } : {}), ...(b.logoDark !== undefined ? { logoDark: ref(b.logoDark) } : {}) };
};
const workspaceBody = (patch: Record<string, unknown>, keep: (k: string) => boolean) =>
  Object.fromEntries(Object.entries(patch).filter(([k]) => keep(k)).map(([k, v]) => [k, k === "brand" && v ? brandBody(v as Partial<BrandKit>) : v]));

const workspace: MockApi["workspace"] = {
  get: () => wcall<Workspace>("workspace.get"),
  update: (patch) => wcall<Workspace>("workspace.update", { body: workspaceBody(patch, (k) => (PATCHABLE as readonly string[]).includes(k)) }),
  setMode: (platform: PlatformId, mode) => wcall<Workspace>("workspace.setMode", { params: { platform }, body: { mode } }),
  pause: (until) => wcall<Workspace>("workspace.pause", { body: { until } }),
  resume: () => wcall<Workspace>("workspace.resume"),
};

const clients: MockApi["clients"] = {
  list: () => http.call<ClientWorkspace[]>("clients.list"),
  overview: () => wcall<{ clients: ClientWorkspace[]; limit: number }>("clients.overview"),
  /** Switching is client-side: check the new workspace answers for this person, then make it the active one. */
  switchTo: async (id) => {
    const ws = await http.call<Workspace>("workspace.get", { workspace: id });
    activeWorkspace.set(id);
    await loadSession(true);
    return ws;
  },
  create: async (input) => {
    const ws = await wcall<Workspace>("clients.create", { body: { ...input, approverEmail: input.approverEmail ?? "" } });
    activeWorkspace.set(ws.id);
    await loadSession(true);
    return ws;
  },
};

/* ---------- B4 ---------- */

/** Product fields the API takes (the id is in the path). Photos go as media ids, in order. */
const PRODUCT_FIELDS = ["name", "category", "price", "sizes", "stock", "color", "colorName", "shape", "tags", "confirmedTags", "names", "promote", "description", "url", "sku", "priceKnown", "billingPeriod", "linkKind"] as const;
const productBody = (p: Partial<Product>) => ({
  ...Object.fromEntries(Object.entries(p).filter(([k, v]) => v !== undefined && (PRODUCT_FIELDS as readonly string[]).includes(k))),
  ...(p.images ? { images: p.images.map((im) => im.id) } : {}),
});

const products: MockApi["products"] = {
  list: () => wcall<Product[]>("products.list"),
  get: (id) => wcall<Product>("products.get", { params: { id } }),
  create: (input) => wcall<Product>("products.create", { body: productBody(input) }),
  update: (id, patch) => wcall<Product>("products.update", { params: { id }, body: productBody(patch) }),
  remove: (id) => wcall<{ id: string }>("products.remove", { params: { id } }),
  /** Undo: the server puts it back in its old place (the list is ordered by when it was added). */
  restore: (product) => wcall<Product>("products.restore", { params: { id: product.id } }),
  analysePhoto: (n = 0, mediaId?: string) => wcall("products.analysePhoto", { body: { n, ...(mediaId ? { mediaId } : {}) } }) as ReturnType<MockApi["products"]["analysePhoto"]>,
  /** (A7 browser test) The photo's cut-out (made now when there is none; one background-removal call, then kept). */
  photoCutout: (mediaId) => wcall<PhotoCutout>("products.photoCutout", { params: { mediaId } }),
  setCutoutChoice: (mediaId, choice) => wcall<PhotoCutout>("products.setCutoutChoice", { params: { mediaId }, body: { choice } }),
};

const settings: MockApi["settings"] = {
  get: () => wcall<{ notify: NotifyPrefs; quietHours: QuietHours }>("settings.get"),
  saveWorkspace: (patch, what) => wcall<Workspace>("workspace.update", { body: { ...workspaceBody(patch, (k) => (PATCHABLE as readonly string[]).includes(k) || k === "region"), what } }),
  setCountry: (country) => wcall<Workspace>("settings.setCountry", { body: { country } }),
  setNotify: (key, channel, on) => wcall<NotifyPrefs>("settings.setNotify", { body: { key, channel, on } }),
  setQuietHours: (q) => wcall<QuietHours>("settings.setQuietHours", { body: q }),
  exportAll: () => wcall<{ filename: string; data: Record<string, unknown> }>("settings.exportAll", { body: {} }) as ReturnType<MockApi["settings"]["exportAll"]>,
  /** Disconnects every account through the real accounts area (each one is revoked at its platform). `held` counts the
   *  upcoming posts that now wait for a login (they go on hold when their time comes). */
  disconnectAll: async () => {
    const list = await accounts.list();
    if (!list.length) throw new ApiError("No accounts are connected.", "invalid");
    for (const a of list) await accounts.disconnect(a.id);
    const gone = new Set(list.map((a) => a.platform));
    const upcoming = await posts.list({ status: ["scheduled", "approved"] });
    return { accounts: list.length, held: upcoming.filter((p) => p.platforms.some((x) => gone.has(x))).length };
  },
  deleteWorkspace: async (confirmName) => {
    const r = await wcall<{ deleted: string; now: string; nowId: string }>("settings.deleteWorkspace", { body: { confirmName } });
    activeWorkspace.set(r.nowId);
    await loadSession(true);
    return { deleted: r.deleted, now: r.now };
  },
};

const notifications: MockApi["notifications"] = {
  list: () => wcall<Notification[]>("notifications.list"),
  markAllRead: () => wcall<Notification[]>("notifications.markAllRead", { body: {} }),
};

const audit: MockApi["audit"] = {
  list: () => wcall<AuditEvent[]>("audit.list"),
};

/** Public: no workspace needed. */
const regions: MockApi["regions"] = {
  list: () => http.call<WorkspaceRegion[]>("regions.list"),
};

const plans: MockApi["plans"] = {
  list: () => http.call("plans.list") as ReturnType<MockApi["plans"]["list"]>,
};

/* ---------- B5: media ---------- */

type Started = { media: MediaAsset; upload: { url: string; method: "PUT"; headers: Record<string, string>; expiresAt: string } };
const UPLOAD_FAILED = "The upload didn't go through. Check your connection and try again.";

/** One file: a presigned PUT straight to storage, then the server checks it (type from the bytes, scan, re-encode). */
async function uploadFile(file: File, kind: MediaKind): Promise<MediaAsset> {
  const problem = mediaError(kind, { type: file.type, size: file.size });
  if (problem) throw new ApiError(problem, "invalid");
  const s = await wcall<Started>("media.start", { body: { kind, name: file.name || "file", mime: file.type, bytes: file.size } });
  let res: Response;
  try {
    res = await fetch(s.upload.url, { method: s.upload.method, headers: s.upload.headers, body: file });
  } catch {
    throw new ApiError(UPLOAD_FAILED, "network");
  }
  if (!res.ok) throw new ApiError(UPLOAD_FAILED, "network");
  return wcall<MediaAsset>("media.complete", { params: { id: s.media.id }, body: {} });
}

const media: MockApi["media"] = {
  upload: (file, kind) => uploadFile(file, kind),
  get: (id) => wcall<MediaAsset>("media.get", { params: { id } }),
  list: (kind) => wcall<MediaAsset[]>("media.list", { query: { kind } }),
  remove: (id) => wcall<{ id: string }>("media.remove", { params: { id } }),
};

const asImage = (m: MediaAsset): ProductImage => ({ id: m.id, src: m.src, thumb: m.thumb, name: m.name, ...(m.kind === "video" ? { kind: "video" as const } : {}) });

type Onboarding = MockApi["onboarding"];

const onboarding: Onboarding = {
  get: () => wcall("onboarding.get") as ReturnType<Onboarding["get"]>,
  toneSamples: (starterId, country, product) =>
    wcall<ToneSample[]>("onboarding.toneSamples", {
      query: {
        starter: starterId, country,
        ...(product?.name.trim() ? { product: product.name.trim(), price: product.price ?? undefined, billingPeriod: product.billingPeriod ?? undefined, linkKind: product.linkKind ?? undefined } : {}),
      },
    }),
  analysePhotos: (starterId) => wcall("onboarding.analysePhotos", { body: { starterId } }) as ReturnType<Onboarding["analysePhotos"]>,
  /** (A1) Groups send their uploaded photos' media ids, so the server's AI reads the real photos. */
  recognisePhotos: (starterId, groups, offset) =>
    wcall("onboarding.analysePhotos", { body: { starterId, groups: groups.map((g) => ({ key: g.key, color: g.color, ...(g.mediaIds?.some(isUuid) ? { mediaIds: g.mediaIds.filter(isUuid).slice(0, 10) } : {}) })), offset } }) as ReturnType<Onboarding["recognisePhotos"]>,
  readWebsite: (url) => wcall("onboarding.readWebsite", { body: { url } }) as ReturnType<Onboarding["readWebsite"]>,
  /** Photos ((BT1) or a plan's or feature's short video) and the logo upload as media; the draft keeps only their ids
   *  and addresses. */
  uploadPhoto: async (file) => asImage(await uploadFile(file, file.type.startsWith("video/") ? "video" : "image")),
  uploadLogo: async (logo, file) => {
    if (!file) return logo;
    const m = await uploadFile(file, "logo");
    return { ...logo, src: m.src, mediaId: m.id };
  },
  saveDraft: (d: OnboardingDraft) => wcall<{ saved: true }>("onboarding.saveDraft", { body: d }),
  autosave: (d: OnboardingDraft) => wcall<{ saved: true }>("onboarding.saveDraft", { body: d }),
  firstPlan: (d) => wcall<PlanItem[]>("onboarding.firstPlan", { body: d }),
  finish: async (d) => {
    const r = await wcall<{ next: "/app" }>("onboarding.finish", { body: d });
    await loadSession(true); // the workspace is active now
    return r;
  },
};

/* ---------- B6: clock, posts, campaigns, research, automation, video ---------- */

/** The edit counter of each post this tab has seen: save and submit send it back (If-Match), so a second tab that
 *  saved in between gets a conflict instead of being overwritten. */
const postVersions = new Map<string, number>();
const seen = <T extends ContentItem>(p: T): T => {
  if (p.version !== undefined) postVersions.set(p.id, p.version);
  return p;
};
const seenAll = (ps: ContentItem[]) => ps.map(seen);
const ifMatch = (id: string) => {
  const v = postVersions.get(id);
  return v === undefined ? undefined : { "if-match": String(v) };
};
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const clock: MockApi["clock"] = {
  now: () => wcall<{ iso: string; wall: string }>("clock.now"),
};

type Posts = MockApi["posts"];
const draftBody = (d: PostDraft) => ({ title: d.title, platforms: d.platforms, versions: d.versions, scheduledAt: d.scheduledAt, ...(d.media ? { media: d.media.map((m) => m.id) } : {}), ...(d.giveaway !== undefined ? { giveaway: d.giveaway } : {}), ...(d.format ? { format: d.format } : {}) });

const posts: Posts = {
  list: async (filter: PostFilter = {}) =>
    seenAll(
      await wcall<ContentItem[]>("posts.list", {
        query: { status: filter.status?.join(","), platform: filter.platform, campaignId: filter.campaignId, from: filter.from, to: filter.to },
      }),
    ),
  get: async (id) => seen(await wcall<ContentItem>("posts.get", { params: { id } })),
  counts: () => wcall("posts.counts"),
  qualityChecks: (id) => wcall<QualityCheck[]>("posts.qualityChecks", { params: { id } }),
  approve: async (id, via = "web") => seen(await wcall<ContentItem>("posts.approve", { params: { id }, body: { via } })),
  approveWithoutMedia: async (id, via = "web") => seen(await wcall<ContentItem>("posts.approveWithoutMedia", { params: { id }, body: { via } })),
  reject: async (id, reason, via = "web") => seen(await wcall<ContentItem>("posts.reject", { params: { id }, body: { reason, via } })),
  approveMany: (ids) => wcall<{ approved: number; skipped: string[] }>("posts.approveMany", { body: { ids } }),
  unapprove: async (id) => seen(await wcall<ContentItem>("posts.unapprove", { params: { id }, body: {} })),
  reschedule: async (id, at) => seen(await wcall<ContentItem>("posts.reschedule", { params: { id }, body: { at } })),
  remove: (id) => wcall<{ post: ContentItem; index: number }>("posts.remove", { params: { id } }),
  /** Undo: the server knows the removed post; the index is the mock's list position (the real list is by time). */
  restore: async (post) => seen(await wcall<ContentItem>("posts.restore", { params: { id: post.id }, body: {} })),
  /** (A5) The strategy agent plans the week as a job: follow it, then read the new posts (same shape as the mock). */
  generateWeek: async (date) => {
    type Out = { by: PlanBy; fallback: PlanFallback | null; postIds: string[]; paused: boolean };
    const out = await followJob<Out>(await wcall<AiJobView>("posts.generateWeek", { body: { date } }), "The AI is still planning. Check the calendar again in a minute.");
    const posts = await Promise.all((out.postIds ?? []).map((id) => wcall<ContentItem>("posts.get", { params: { id } })));
    return { posts: seenAll(posts), by: out.by, fallback: out.fallback ?? null, paused: !!out.paused };
  },
  save: async (id, d) => seen(await wcall<ContentItem>("posts.save", { params: { id }, body: draftBody(d), headers: ifMatch(id) })),
  /** A refused submit still saved the draft: the error carries its new version. */
  submit: async (id, d) => {
    try {
      return seen(await wcall<ContentItem>("posts.submit", { params: { id }, body: draftBody(d), headers: ifMatch(id) }));
    } catch (e) {
      const v = e instanceof ApiError ? Number(e.fields?.version) : NaN;
      if (Number.isInteger(v)) postVersions.set(id, v);
      throw e;
    }
  },
  /** One key per click: a retried request (slow network) can't make a second post. */
  create: async (input) => seen(await wcall<ContentItem>("posts.create", { body: input, headers: { "idempotency-key": newKey() } })),
  rewrite: (input) => wcall<Awaited<ReturnType<MockApi["posts"]["rewrite"]>>>("posts.rewrite", { body: input }),
  /** (A2) The text engine runs as a job: start it, wait for it (the job route, like onboarding's website reading), then
   *  read the written post, so the page gets the same shape as the mock. */
  generate: async (id, opts) => {
    type Job = Awaited<ReturnType<MockApi["ai"]["job"]>>;
    let job = await wcall<Job>("posts.generate", { params: { id }, body: opts?.brief?.trim() ? { brief: opts.brief.trim() } : {} });
    opts?.onProgress?.(job.progress);
    for (let i = 0; i < 90 && (job.status === "queued" || job.status === "running"); i++) {
      await new Promise((r) => setTimeout(r, i < 5 ? 400 : 1000));
      job = await wcall<Job>("ai.job", { params: { id: job.id } });
      opts?.onProgress?.(job.progress);
    }
    if (job.status !== "done") throw new ApiError(job.error ?? "The AI is still writing. Check the post again in a minute.", "network");
    return seen(await wcall<ContentItem>("posts.get", { params: { id } }));
  },
  useOption: async (id, input) => seen(await wcall<ContentItem>("posts.useOption", { params: { id }, body: input })),
  /** (A3) The quality gate with the AI reviewer, on the saved post (the score doesn't count as an edit). */
  review: async (id) => seen(await wcall<ContentItem>("posts.review", { params: { id }, body: {} })),
  /** (A7) The image engine as a job (the AI off answers at once with the stand-in's next drawing). A new image isn't an
   *  edit: the version stays, so an open editor's next save doesn't conflict. Gives the post with its new image. */
  newImage: async (id) => {
    await followJob(await wcall<AiJobView>("posts.newImage", { params: { id }, body: {} }), "The image is still being made. Check the post again in a minute.");
    return seen(await wcall<ContentItem>("posts.get", { params: { id } }));
  },
  /** (A7.5 browser test) The same job with keep: the post's current design again (its look, set and presentation)
   *  with the product's current name and price; the replaced image is kept one level back. Gives the post. */
  rerenderImage: async (id) => {
    await followJob(await wcall<AiJobView>("posts.rerenderImage", { params: { id }, body: {} }), "The image is still being made. Check the post again in a minute.");
    return seen(await wcall<ContentItem>("posts.get", { params: { id } }));
  },
};

type AiJobView = Awaited<ReturnType<MockApi["ai"]["job"]>>;

/** (A5) Follows an AI job to its end (once a second, like `posts.generate`) and gives its result. */
async function followJob<T>(start: AiJobView, still: string): Promise<T> {
  let job = start;
  for (let i = 0; i < 120 && (job.status === "queued" || job.status === "running"); i++) {
    await new Promise((r) => setTimeout(r, i < 5 ? 400 : 1000));
    job = await wcall<AiJobView>("ai.job", { params: { id: job.id } });
  }
  if (job.status !== "done") throw new ApiError(job.error ?? still, job.status === "failed" ? "invalid" : "network");
  return job.result as T;
}

const campaigns: MockApi["campaigns"] = {
  list: () => wcall<Campaign[]>("campaigns.list"),
  get: (id) => wcall<Campaign>("campaigns.get", { params: { id } }),
  /** (A5) The strategy agent's plan for a new campaign, as a job (nothing saved). */
  propose: async (input) => (await followJob<{ proposals: ProposedPost[] }>(await wcall<AiJobView>("campaigns.propose", { body: input }), "The AI is still planning. Try again in a minute.")).proposals,
  create: (input, proposals) => wcall<Campaign>("campaigns.create", { body: { ...input, ...(proposals?.length ? { proposals } : {}) } }),
  update: (id, patch) => wcall<Campaign>("campaigns.update", { params: { id }, body: patch }),
  duplicate: (id) => wcall<Campaign>("campaigns.duplicate", { params: { id }, body: {} }),
  /** (A5) "Fill empty slots" by the strategy agent, as a job: how many posts were added. */
  fillSlots: async (id) => (await followJob<{ count: number }>(await wcall<AiJobView>("campaigns.fillSlots", { params: { id }, body: {} }), "The AI is still writing. Check the campaign again in a minute.")).count,
};

const research: MockApi["research"] = {
  get: () => wcall<ResearchReport>("research.get"),
  /** (A4) Starts this week's research as a job, follows it, then reads the new report (the simple version stands in
   *  when the AI can't, so a finished job always has a report). */
  run: async (opts) => {
    type Job = Awaited<ReturnType<MockApi["ai"]["job"]>>;
    let job = await wcall<Job>("research.run", { body: {} });
    opts?.onProgress?.(job.progress);
    for (let i = 0; i < 120 && (job.status === "queued" || job.status === "running"); i++) {
      await new Promise((r) => setTimeout(r, i < 5 ? 500 : 1000));
      job = await wcall<Job>("ai.job", { params: { id: job.id } });
      opts?.onProgress?.(job.progress);
    }
    if (job.status !== "done") throw new ApiError(job.error ?? "The research is still running. Check again in a minute.", "network");
    return wcall<ResearchReport>("research.get");
  },
  toggleFinding: (id) => wcall<boolean>("research.toggleFinding", { params: { id }, body: {} }),
  toggleIdea: (idea) => wcall<boolean>("research.toggleIdea", { body: { idea } }),
  addTopIdeas: () => wcall<number>("research.addTopIdeas", { body: {} }),
};

/** The rules the API takes (`projected` is computed by the server). */
const RULE_FIELDS = ["formats", "minScore", "alwaysAsk", "maxPerDay", "quietHours", "report", "planNextWeek"] as const;
const automation: MockApi["automation"] = {
  get: () => wcall<AutomationRules>("automation.get"),
  update: (patch) => wcall<AutomationRules>("automation.update", { body: Object.fromEntries(Object.entries(patch).filter(([k]) => (RULE_FIELDS as readonly string[]).includes(k))) }),
  resetRules: () => wcall<AutomationRules>("automation.resetRules", { body: {} }),
};

const video: MockApi["video"] = {
  /** The real API has one video per post; without a post there is nothing to show. */
  get: async (postId) => {
    if (!postId) throw new ApiError("Open the video studio from a post.", "not_found");
    return wcall<VideoProject>("video.get", { params: { id: postId } });
  },
  make: (postId, template) => wcall<VideoProject>("video.make", { params: { id: postId }, body: { template } }),
  update: (postId, patch) => wcall<VideoProject>("video.update", { params: { id: postId }, body: patch }),
  render: (postId, o) => wcall<VideoProject>("video.render", { params: { id: postId }, body: o?.fresh ? { fresh: true } : {} }),
  use: async (postId) => seen(await wcall<ContentItem>("video.use", { params: { id: postId }, body: {} })),
  keep: async (postId) => seen(await wcall<ContentItem>("video.keep", { params: { id: postId }, body: {} })),
  setTextStyle: (postId, s) => wcall<VideoProject>("video.update", { params: { id: postId }, body: { textStyle: s } }),
};

/* ---------- B7: connected accounts and the publishing queue ---------- */

type Accounts = MockApi["accounts"];
const accounts: Accounts = {
  list: () => wcall<SocialAccount[]>("accounts.list"),
  connect: (platform) => wcall<{ redirectUrl: string; state: string }>("accounts.connect", { body: { platform } }),
  /** The server finishes the official login and keeps its tokens; the picks come back with `pendingId`. */
  completeConnect: (platform, state, code = "ok") => wcall<OAuthAccount[]>("accounts.completeConnect", { body: { platform, state, code } }),
  add: (a) => {
    if (!a.pendingId || !a.externalId) throw new ApiError("Log in on the platform again, then choose the account.", "invalid");
    return wcall<SocialAccount & { back: string[] }>("accounts.add", { body: { platform: a.platform, pendingId: a.pendingId, externalId: a.externalId } });
  },
  disconnect: (id) => wcall<{ id: string }>("accounts.disconnect", { params: { id } }),
  reconnect: (id) => wcall<SocialAccount>("accounts.reconnect", { params: { id }, body: {} }),
  // The demo switch and the coming-soon list are demo features; they stay on the mock.
  demo: () => mockApi.accounts.demo(),
  setDemo: (after) => mockApi.accounts.setDemo(after),
  notifySoon: () => mockApi.accounts.notifySoon(),
  notifySoonOn: () => mockApi.accounts.notifySoonOn(),
};

/* ---------- R1: trend reading (Settings → Trend reading) ---------- */

const trends: MockApi["trends"] = {
  get: () => wcall<TrendStatus>("trends.get"),
  save: (input) => wcall<TrendStatus>("trends.save", { body: input }),
  resume: (platform) => wcall<TrendStatus>("trends.resume", { body: { platform } }),
  suggest: () => wcall<TrendStatus["picks"] & { by: "ai" | "rules" }>("trends.suggest", { body: {} }),
  /** (R3) "Check now": the trend check for the current window as a job, followed to its end; then the check's view. */
  check: async () => {
    await followJob<unknown>(await wcall<AiJobView>("trends.check", { body: {} }), "The trend check is still running. Check again in a minute.");
    return (await wcall<TrendStatus>("trends.get")).check;
  },
};

/* ---------- X1: the browser route (the ContentBee extension) ---------- */

type Browser = MockApi["browser"];
const browser: Browser = {
  status: () => wcall<BrowserStatus>("browser.status"),
  setRoute: (input) => wcall<BrowserStatus>("browser.setRoute", { body: input }),
  pairCode: () => wcall<{ code: string; expiresAt: string }>("browser.pairCode", { body: {} }),
  disconnect: (id) => wcall<{ id: string }>("browser.disconnect", { params: { id } }),
  pause: (paused) => wcall<BrowserStatus>("browser.pause", { body: { paused } }),
  scan: (input) => wcall<{ started: number }>("browser.scan", { body: input?.platform ? { platform: input.platform } : {} }),
  acceptNotice: (input) => wcall<BrowserStatus>("browser.notice", { body: input }),
  link: (input) => wcall<SocialAccount & { back: string[] }>("browser.link", { body: input }),
};

type Telegram = MockApi["telegram"];
type LinkCode = Awaited<ReturnType<Telegram["linkCode"]>>;
const inTelegram = () => Promise.reject(new ApiError("Do that in Telegram: tap the buttons or type to the bot there.", "invalid"));

/** B9: the real bot. Linking, the chat log and a test message; the buttons and typing happen in Telegram itself. */
const telegram: Telegram = {
  simulator: false,
  messages: () => wcall<TelegramMessage[]>("telegram.messages"),
  linkCode: () => wcall<LinkCode>("telegram.linkCode"),
  status: () => wcall<{ linked: boolean; bot: string | null }>("telegram.status"),
  test: () => wcall<{ sent: boolean }>("telegram.test"),
  press: inTelegram,
  reply: inTelegram,
  trigger: inTelegram,
  reset: inTelegram,
};

type PublishNowOut = { post: ContentItem; jobs: PublishJob[] };
type Publishing = MockApi["publishing"];

/** The workspace's live events (GET /v1/events, server-sent). EventSource reconnects by itself; the page also polls
 *  while something is publishing, so a lost stream only makes updates slower. */
function live(onEvent: (e: LiveEvent) => void): () => void {
  const ws = activeWorkspace.get();
  if (typeof window === "undefined" || typeof EventSource === "undefined" || !ws) return () => {};
  const src = new EventSource(`${process.env.NEXT_PUBLIC_API_URL ?? ""}${EVENTS_PATH}?w=${encodeURIComponent(ws)}`, { withCredentials: true });
  const handler = (m: MessageEvent<string>) => {
    try {
      onEvent(JSON.parse(m.data) as LiveEvent);
    } catch {
      /* not an event of ours */
    }
  };
  for (const t of LIVE_EVENT_TYPES) src.addEventListener(t, handler as EventListener);
  return () => src.close();
}

const publishing: Publishing = {
  serverRuns: true,
  live,
  jobs: () => wcall<PublishJob[]>("publishing.jobs"),
  /** One key per click: a repeated request answers with the same jobs instead of a conflict. */
  start: async (postId) => seen((await wcall<PublishNowOut>("publishing.publishNow", { params: { id: postId }, body: {}, headers: { "idempotency-key": newKey() } })).post),
  publishNow: async (postId) => ({ status: (await wcall<PublishNowOut>("publishing.publishNow", { params: { id: postId }, body: {}, headers: { "idempotency-key": newKey() } })).post.status }),
  /** The server queues the retry and answers at once (state "queued"); the outcome arrives as a live update. */
  retry: (jobId, opts = {}) => wcall<PublishJob>("publishing.retry", { params: { id: jobId }, body: { ...(opts.smallerImage ? { smallerImage: true } : {}), ...(opts.repost ? { repost: true } : {}) } }),
  /** (X1 round 9) "It's there": the unconfirmed browser post is on the page. */
  confirm: (jobId, url) => wcall<PublishJob>("publishing.confirm", { params: { id: jobId }, body: url ? { url } : {} }),
  /** (R0) A browser post that missed its time: post now, move to the next good time, or skip. */
  missed: async (postId, choice) => {
    const r = await wcall<PublishNowOut>("publishing.missed", { params: { id: postId }, body: { choice } });
    return { post: seen(r.post), jobs: r.jobs };
  },
};

type Analytics = MockApi["analytics"];
type Download = { blob: Blob; filename: string };

/** (B10) Read from the server's rollups. Insights are undone by id: the page passes the position, so the id comes
 *  from the overview it is showing. */
const analytics: Analytics = {
  get: () => wcall("analytics.get"),
  period: (period, platforms) => wcall("analytics.period", { query: { period, platform: platforms?.length ? platforms : undefined } }),
  firstWeek: () => wcall("analytics.firstWeek"),
  weeklyReport: () => wcall("analytics.weeklyReport"),
  undoInsight: async (index, undone = true) => {
    const ins = (await wcall<Awaited<ReturnType<Analytics["get"]>>>("analytics.get")).insights[index];
    if (!ins?.id) throw new ApiError("That insight is gone.", "not_found");
    return wcall("analytics.undoInsight", { params: { id: ins.id }, body: { undone } });
  },
  // (A9) a lesson's Undo / Bring it back (by id), and "Refresh": the learning job, followed to its end
  undoLesson: (id, undone = true) => wcall("analytics.undoLesson", { params: { id }, body: { undone } }),
  learn: async () => followJob(await wcall<AiJobView>("analytics.learn", { body: {} }), `${BRAND.name} is still learning. Check again in a minute.`),
  exportCsv: (period, platforms) => wcall<Download>("analytics.exportCsv", { query: { period, platform: platforms?.length ? platforms : undefined } }),
  reportPdf: () => wcall<Download>("analytics.reportPdf"),
};

/** (A1) AI usage and jobs. */
const ai: MockApi["ai"] = {
  usage: () => wcall("ai.usage") as ReturnType<MockApi["ai"]["usage"]>,
  job: (id) => wcall("ai.job", { params: { id } }) as ReturnType<MockApi["ai"]["job"]>,
};

/* ---------- R4: the comment helper (Approvals → Comments) ---------- */

const comments: MockApi["comments"] = {
  list: () => wcall<CommentList>("comments.list"),
  approve: (id, input = {}) => wcall<{ comment: CommentView }>("comments.approve", { params: { id }, body: input }),
  skip: (id) => wcall<{ comment: CommentView }>("comments.skip", { params: { id } }),
};

/* ---------- B11a: billing (plan, trial, usage, top-ups) and the fake provider's test checkout ---------- */

type Billing = MockApi["billing"];
type BillingView = Awaited<ReturnType<Billing["get"]>>;
const billing: Billing = {
  get: () => wcall<BillingView>("billing.get"),
  checkout: (input) => wcall<{ url: string }>("billing.checkout", { body: { plan: input.plan, cycle: input.cycle ?? "month", trial: input.trial ?? true } }),
  changePlan: (plan, cycle) => wcall<Awaited<ReturnType<Billing["changePlan"]>>>("billing.changePlan", { body: { plan, cycle } }),
  cancel: (undo = false) => wcall<BillingView>(undo ? "billing.resume" : "billing.cancel"),
  startNow: () => wcall<BillingView>("billing.startNow"),
  setEmail: (email) => wcall<BillingView>("billing.setEmail", { body: { email } }),
  portal: () => wcall<{ url: string }>("billing.portal"),
  topup: (pack) => wcall<{ posts: number; charged: number }>("billing.topup", { body: { pack } }),
  devAdvance: (days) => wcall<BillingView>("billing.devAdvance", { body: { days } }),
  devPosts: (count) => wcall<BillingView>("billing.devPosts", { body: { count } }),
  fakeSession: (id) => http.call<Awaited<ReturnType<Billing["fakeSession"]>>>("billing.fakeSession", { params: { id } }),
  fakePay: (id, input) => http.call<{ returnUrl: string }>("billing.fakePay", { params: { id }, body: input }),
};

/** (AD2) Product-wide settings customers' browsers may know (public), and the announcement banners for this workspace. */
const system: MockApi["system"] = {
  settings: () => http.call<Awaited<ReturnType<MockApi["system"]["settings"]>>>("system.settings"),
  announcements: () => wcall<Awaited<ReturnType<MockApi["system"]["announcements"]>>>("system.announcements"),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: string) => UUID.test(v);

export type { Starter };
export const realApi: RealApi = {
  auth, session, members, workspace, clients, products, settings, notifications, audit, regions, plans, onboarding, media,
  clock, posts, campaigns, research, automation, video, accounts, publishing, telegram, analytics, ai, browser, trends, comments, billing, system, admin,
};
