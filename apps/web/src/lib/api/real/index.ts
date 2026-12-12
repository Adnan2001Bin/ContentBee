/* The real API, one area at a time. Each B chunk that switches an area adds it here with the same function names as the
   mock (so `api.<area>.<fn>` does not change). B3: auth, session, members, workspace, clients. B4: products, settings,
   notifications, audit, regions, plans, onboarding. B5: media (and photos in products, onboarding and the brand kit).

   While some areas are still the mock (until B6+), `session.me` tells the mock who is signed in (by email), so the
   mock's role checks and the real role agree in mixed mode. That bridge goes away when the last area switches. */
import { mockApi } from "@/mocks/api";
import { getDb, commit } from "@/mocks/state";
import { ApiError } from "@contentbee/shared/contract";
import type { z } from "zod";
import type { SessionSchema } from "@contentbee/shared/contract";
import type { AuditEvent, BrandKit, ClientWorkspace, MediaAsset, Member, Notification, OnboardingDraft, PlanItem, Product, ProductImage, Role, Workspace } from "@contentbee/shared/types";
import { mediaError, type MediaKind } from "@contentbee/shared/rules/media";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import type { NotifyPrefs, QuietHours } from "@contentbee/shared/rules/notify";
import type { Starter, ToneSample } from "@contentbee/shared/rules/onboarding-content";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { createHttpClient, type CallArgs } from "./client";
import { activeWorkspace } from "./workspace-store";

export type MockApi = typeof mockApi;
export type RealApi = Partial<MockApi>;
type Session = z.infer<typeof SessionSchema>;

/** Same origin in production (Caddy) and in development (Next rewrites /v1 to the API). */
const http = createHttpClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "",
  workspaceId: () => activeWorkspace.get(),
  onUnauthenticated: () => {
    activeWorkspace.clear();
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/app")) window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
  },
});

let sessionLoad: Promise<Session> | null = null;

/** Loads the session once (or again after a change) and makes its workspace the active one. */
function loadSession(force = false): Promise<Session> {
  if (!sessionLoad || force) {
    sessionLoad = http.call<Session>("session.me").then(
      (s) => {
        activeWorkspace.set(s.workspace.id);
        bridgeMockIdentity(s.member.email);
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
    await http.call("auth.logIn", { body: { email: input.email, password: input.password } });
    if (input.invite) {
      const joined = await http.call<{ workspaceId: string }>("invites.accept", { body: { token: input.invite } });
      activeWorkspace.set(joined.workspaceId);
    }
    const s = await loadSession(true);
    return { name: s.user.name, next: "/app" as const };
  },
  signUp: async (input) => {
    resetSession();
    await http.call("auth.signUp", { body: { name: input.name, email: input.email, password: input.password, invite: input.invite, ...regionHint() } });
    const s = await loadSession(true);
    // An invite puts the person straight into a running workspace; everyone else starts onboarding.
    return { name: s.user.name, next: s.workspace.status === "setup" ? ("/onboarding" as const) : ("/app" as const) };
  },
  sendLink: async (email) => {
    await http.call("auth.sendLink", { body: { email, redirectTo: "/reset-password" } });
    return { sentTo: email };
  },
  google: async () => {
    throw new ApiError("Google sign-in isn't switched on yet. Use your email and a password.", "invalid");
  },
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
const PRODUCT_FIELDS = ["name", "category", "price", "sizes", "stock", "color", "shape", "tags", "confirmedTags", "names", "promote", "description", "url", "sku", "priceKnown"] as const;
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
};

const settings: MockApi["settings"] = {
  get: () => wcall<{ notify: NotifyPrefs; quietHours: QuietHours }>("settings.get"),
  saveWorkspace: (patch, what) => wcall<Workspace>("workspace.update", { body: { ...workspaceBody(patch, (k) => (PATCHABLE as readonly string[]).includes(k) || k === "region"), what } }),
  setCountry: (country) => wcall<Workspace>("settings.setCountry", { body: { country } }),
  setNotify: (key, channel, on) => wcall<NotifyPrefs>("settings.setNotify", { body: { key, channel, on } }),
  setQuietHours: (q) => wcall<QuietHours>("settings.setQuietHours", { body: q }),
  exportAll: () => wcall<{ filename: string; data: Record<string, unknown> }>("settings.exportAll", { body: {} }) as ReturnType<MockApi["settings"]["exportAll"]>,
  /** Social accounts are still the mock until B8 (official logins), so disconnecting them is too. */
  disconnectAll: () => mockApi.settings.disconnectAll(),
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

const asImage = (m: MediaAsset): ProductImage => ({ id: m.id, src: m.src, thumb: m.thumb, name: m.name });

type Onboarding = MockApi["onboarding"];

const onboarding: Onboarding = {
  get: () => wcall("onboarding.get") as ReturnType<Onboarding["get"]>,
  toneSamples: (starterId, country) => wcall<ToneSample[]>("onboarding.toneSamples", { query: { starter: starterId, country } }),
  analysePhotos: (starterId) => wcall("onboarding.analysePhotos", { body: { starterId } }) as ReturnType<Onboarding["analysePhotos"]>,
  recognisePhotos: (starterId, groups, offset) => wcall("onboarding.analysePhotos", { body: { starterId, groups, offset } }) as ReturnType<Onboarding["recognisePhotos"]>,
  /** Photos and the logo upload as media; the draft keeps only their ids and addresses. */
  uploadPhoto: async (file) => asImage(await uploadFile(file, "image")),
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

export type { Starter };
export const realApi: RealApi = { auth, session, members, workspace, clients, products, settings, notifications, audit, regions, plans, onboarding, media };
