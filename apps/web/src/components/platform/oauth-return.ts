/* The hand-off around a real platform login (B8). Before leaving for the platform's own login page the connect flow
   notes what it started (platform, state, where to come back to); the return page (/app/oauth/<platform>) adds what the
   platform answered and goes back there, where the flow picks up at "choose your account". Kept in sessionStorage (this
   tab only, gone when it closes). Only the state and the one-time code pass through here, never a token: the code is
   exchanged on the server. */
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { OAUTH_DENIED_CODE } from "@contentbee/shared/platforms/errors";

const PENDING = "cb.oauth.pending";
const RESULT = "cb.oauth.result";
/** A login left unfinished longer than this is forgotten (the server's state lasts 15 minutes). */
const MAX_AGE_MS = 15 * 60_000;

export type PendingLogin = { pid: PlatformId; state: string; reconnect: boolean; returnTo: string; at: number };
export type LoginResult = { pid: PlatformId; state: string; code: string };

const read = <T,>(key: string): T | null => {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

export function savePendingLogin(p: Omit<PendingLogin, "at">) {
  window.sessionStorage.setItem(PENDING, JSON.stringify({ ...p, at: Date.now() }));
  window.sessionStorage.removeItem(RESULT);
}

export function pendingLogin(): PendingLogin | null {
  const p = read<PendingLogin>(PENDING);
  return p && Date.now() - p.at < MAX_AGE_MS ? p : null;
}

/** The return page: the platform's answer for the login this tab started. Returns where to go back to, or null when
 *  this tab didn't start a login for that platform with that state (an old or forged link). */
export function recordLoginResult(pid: string, params: URLSearchParams): string | null {
  const p = pendingLogin();
  const state = params.get("state");
  if (!p || p.pid !== pid || !state || state !== p.state) return null;
  // Refused (error=access_denied) or no code: the server answers "permission_denied".
  const code = params.get("error") || !params.get("code") ? OAUTH_DENIED_CODE : params.get("code")!;
  window.sessionStorage.setItem(RESULT, JSON.stringify({ pid: p.pid, state, code } satisfies LoginResult));
  return p.returnTo;
}

/** The flow, back on its page: the finished login for it, once. */
export function takeLoginResult(): (LoginResult & { reconnect: boolean }) | null {
  const r = read<LoginResult>(RESULT);
  const p = pendingLogin();
  if (!r || !p || r.state !== p.state || r.pid !== p.pid) return null;
  window.sessionStorage.removeItem(RESULT);
  window.sessionStorage.removeItem(PENDING);
  return { ...r, reconnect: p.reconnect };
}
