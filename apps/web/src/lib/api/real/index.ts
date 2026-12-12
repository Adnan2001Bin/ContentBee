/* The real API, one area at a time. Each B chunk that switches an area adds it here with the same function names as the
   mock (so `api.<area>.<fn>` does not change). B3: auth, session, members, workspace, clients.

   While some areas are still the mock (until B6+), `session.me` tells the mock who is signed in (by email), so the
   mock's role checks and the real role agree in mixed mode. That bridge goes away when the last area switches. */
import type { mockApi } from "@/mocks/api";
import { getDb, commit } from "@/mocks/state";
import { ApiError } from "@contentbee/shared/contract";
import type { z } from "zod";
import type { SessionSchema } from "@contentbee/shared/contract";
import type { ClientWorkspace, Member, Role, Workspace } from "@contentbee/shared/types";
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

const workspace: MockApi["workspace"] = {
  get: () => wcall<Workspace>("workspace.get"),
  update: (patch) => wcall<Workspace>("workspace.update", { body: Object.fromEntries(Object.entries(patch).filter(([k]) => (PATCHABLE as readonly string[]).includes(k))) }),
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

export const realApi: RealApi = { auth, session, members, workspace, clients };
