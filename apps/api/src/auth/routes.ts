/* /v1/auth/*: Better Auth's handler, wrapped so it behaves like the rest of the API (specs/backend/security.md §2, §5):
   - our error shape and plain-language messages (the same ones the mock uses),
   - our password rules before sign-up and reset (10+ characters, not a common password),
   - rate limits on sign-in, sign-up and the reset emails (IP + email),
   - sign-up hints (browser time zone and language, an invite token) handed to the user-created hook,
   - (G1) Google sign-in: the start (our own body: return pages built here, hints into the OAuth state), the callback
     (rate limited; Google off → back to the login page), which ways to log in exist, and removing Google from a login.
     Better Auth's other account routes (link-social, unlink-account, tokens) are not served.
   - (AD1) Two-step login (staff): the sign-in code step (verify-totp, verify-backup-code) is served here, rate limited
     and never "trust this device"; a staff session that passes it is marked verified for the admin area. Enabling,
     disabling, the setup link and backup codes are not served to the browser: only the admin routes reach them. A
     suspended person's sign-in answers a plain message. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { passwordProblem } from "@contentbee/shared/rules/password";
import { GoogleStartInputSchema } from "@contentbee/shared/contract";
import { GOOGLE_ERROR_TEXT, isInviteToken, isPlanId, safeAppPath, safeRedirect } from "@contentbee/shared/rules/sign-in";
import { HttpError } from "../errors";
import { ADMIN_TEXT } from "@contentbee/shared/rules/admin-permissions";
import { ACCOUNT_SUSPENDED, signUpHints, type Auth, type SignUpHints } from "./better-auth";

/** Better Auth error codes → our codes and messages. Anything unknown becomes a generic `invalid`. */
const MAP: Record<string, { code: "invalid" | "conflict" | "unauthenticated" | "rate_limited" | "permission_denied"; message: string }> = {
  [ACCOUNT_SUSPENDED]: { code: "permission_denied", message: ADMIN_TEXT.suspendedUser },
  // (AD1) the two-step code step
  INVALID_CODE: { code: "invalid", message: "That code didn't work. Check the time on your phone and try the newest code." },
  INVALID_BACKUP_CODE: { code: "invalid", message: "That backup code didn't work (each one works once)." },
  INVALID_TWO_FACTOR_COOKIE: { code: "unauthenticated", message: "The sign-in step expired. Log in again." },
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: { code: "rate_limited", message: "Too many wrong codes. Log in again to get a new try." },
  ACCOUNT_TEMPORARILY_LOCKED: { code: "rate_limited", message: "Too many wrong codes: two-step login is locked for 15 minutes." },
  TOTP_NOT_ENABLED: { code: "invalid", message: "Two-step login isn't set up for this account." },
  INVALID_EMAIL_OR_PASSWORD: { code: "invalid", message: "That email and password don't match." },
  INVALID_EMAIL: { code: "invalid", message: "Enter an email like name@shop.com." },
  INVALID_PASSWORD: { code: "invalid", message: "That email and password don't match." },
  USER_ALREADY_EXISTS: { code: "conflict", message: "There's already an account with this email." },
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: { code: "conflict", message: "There's already an account with this email." },
  PASSWORD_TOO_SHORT: { code: "invalid", message: "Use 10 or more characters." },
  PASSWORD_TOO_LONG: { code: "invalid", message: "Use 128 characters or fewer." },
  INVALID_TOKEN: { code: "invalid", message: "This link has expired or was already used. Ask for a new one." },
  TOKEN_EXPIRED: { code: "invalid", message: "This link has expired. Ask for a new one." },
  EMAIL_NOT_VERIFIED: { code: "invalid", message: "Confirm your email first: we sent you a link." },
  FAILED_TO_CREATE_USER: { code: "invalid", message: "We couldn't create the account. Try again." },
};

type Body = Record<string, unknown> | undefined;
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** IP + email: one person can't lock out everyone behind a shared IP, and one IP can't spray many emails fast. */
const ipEmailKey = (req: FastifyRequest) => `${req.ip}|${(str((req.body as Body)?.email) ?? "").trim().toLowerCase()}`;
const STRICT = { max: 10, timeWindow: "10 minutes", keyGenerator: ipEmailKey };

/** Better Auth routes we don't serve: linking and unlinking go through our own routes, provider tokens are never handed out. */
const NOT_SERVED = new Set(["/v1/auth/link-social", "/v1/auth/unlink-account", "/v1/auth/list-accounts", "/v1/auth/account-info", "/v1/auth/get-access-token", "/v1/auth/refresh-token", "/v1/auth/sign-in/oauth2", "/v1/auth/oauth2/callback"]);
const ipKey = (req: FastifyRequest) => req.ip;

export type AuthRouteOptions = {
  auth: Auth;
  appOrigin: string;
  strictMax?: number;
  /** (AD1) A session passed the two-step code at sign-in (the admin area counts it as verified). */
  onTwoFactorVerified?: (sessionToken: string, userId: string) => Promise<void>;
  /** (G1) Google sign-in is configured. */
  google?: boolean;
  /** (G1) The workspace a live invite joins (the page opens it after Google). */
  inviteWorkspace?: (token: string) => Promise<string | null>;
};

export async function authRoutes(app: FastifyInstance, opts: AuthRouteOptions) {
  // (CI e2e) the browser suite signs the same seed accounts in many times from one IP: its own server may raise the
  // sign-in/sign-up limit (buildApp refuses that in production)
  const STRICT_ = opts.strictMax ? { ...STRICT, max: opts.strictMax } : STRICT;
  const forward = async (req: FastifyRequest, reply: FastifyReply, body?: Body) => {
    // Build the URL from our own origin, never from the Host header.
    const url = new URL(req.url, opts.appOrigin);
    const headers = fromNodeHeaders(req.headers);
    headers.delete("content-length");
    const init: RequestInit = { method: req.method, headers };
    if (req.method !== "GET" && req.method !== "HEAD") {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(body ?? req.body ?? {});
    }
    const res = await opts.auth.handler(new Request(url, init));

    if (res.status >= 400) {
      const data = (await res.json().catch(() => null)) as { code?: string; message?: string } | null;
      if (res.status === 429) throw new HttpError("rate_limited", "Too many tries. Wait a little and try again.");
      const hit = data?.code ? MAP[data.code] : undefined;
      if (res.status === 401 && !hit) throw new HttpError("unauthenticated", "Please log in again.");
      if (hit) throw new HttpError(hit.code, hit.message);
      req.log.warn({ status: res.status, code: data?.code }, "auth request refused");
      throw new HttpError("invalid", "That didn't work. Check the details and try again.");
    }

    reply.status(res.status);
    res.headers.forEach((value, key) => {
      if (key === "set-cookie") return; // several cookies: set below one by one
      if (key === "content-length" || key === "content-encoding" || key === "transfer-encoding") return;
      reply.header(key, value);
    });
    const cookies = res.headers.getSetCookie();
    if (cookies.length) reply.header("set-cookie", cookies);
    const text = res.body ? await res.text() : "";
    return reply.send(text || null);
  };

  const checkPassword = (password: unknown, about: { email?: string; name?: string }) => {
    const problem = passwordProblem(str(password) ?? "", about);
    if (problem) throw new HttpError("invalid", problem, { password: problem });
  };

  app.post("/v1/auth/sign-up/email", { config: { rateLimit: STRICT_ } }, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const name = str(b.name)?.trim() || (str(b.email) ?? "").split("@")[0];
    const email = (str(b.email) ?? "").trim().toLowerCase();
    checkPassword(b.password, { email, name });
    const hints: SignUpHints = { timezone: str(b.timezone)?.slice(0, 64), locale: str(b.locale)?.slice(0, 35), invite: str(b.invite)?.slice(0, 200) };
    // Only the fields Better Auth knows; the hints travel beside the request.
    return signUpHints.run(hints, () => forward(req, reply, { name, email, password: b.password, ...(b.callbackURL ? { callbackURL: b.callbackURL } : {}) }));
  });

  app.post("/v1/auth/sign-in/email", { config: { rateLimit: STRICT_ } }, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    return forward(req, reply, { email: (str(b.email) ?? "").trim().toLowerCase(), password: str(b.password) ?? "", rememberMe: true });
  });

  app.post("/v1/auth/request-password-reset", { config: { rateLimit: STRICT_ } }, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    // Always "sent", whether or not the email has an account (no account enumeration).
    return forward(req, reply, { email: (str(b.email) ?? "").trim().toLowerCase(), redirectTo: safeRedirect(str(b.redirectTo), "/reset-password") });
  });

  app.post("/v1/auth/reset-password", { config: { rateLimit: { ...STRICT_, keyGenerator: (req: FastifyRequest) => req.ip } } }, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    checkPassword(b.newPassword, {});
    return forward(req, reply, { newPassword: b.newPassword, token: str(b.token) ?? "" });
  });

  app.post("/v1/auth/send-verification-email", { config: { rateLimit: { max: 5, timeWindow: "1 hour", keyGenerator: ipEmailKey } } }, async (req, reply) => forward(req, reply));

  /* ---------- (G1) Google sign-in ---------- */
  const googleOff = () => new HttpError("not_found", GOOGLE_ERROR_TEXT.google_off);
  const session = async (req: FastifyRequest) => {
    const s = await opts.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!s) throw new HttpError("unauthenticated", "Please log in again.");
    return s.user;
  };
  const logins = async (user: { id: string; email: string }) => {
    const ctx = await opts.auth.$context;
    const accounts = await ctx.internalAdapter.findAccounts(user.id);
    return {
      email: user.email,
      password: accounts.some((a) => a.providerId === "credential" && !!a.password),
      google: accounts.some((a) => a.providerId === "google"),
      googleOn: !!opts.google,
      accounts,
    };
  };

  app.get("/v1/auth/options", async () => ({ google: !!opts.google }));

  app.post("/v1/auth/sign-in/social", { config: { rateLimit: { ...STRICT_, keyGenerator: ipKey } } }, async (req, reply) => {
    if (!opts.google) throw googleOff();
    const parsed = GoogleStartInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError("invalid", "That didn't work. Reload the page and try again.");
    const b = parsed.data;
    // Only what we expect, in the shape we expect: anything else is dropped (no open redirect through callbackURL,
    // no extra scopes, no ID-token sign-in, no client-made OAuth state).
    const invite = isInviteToken(b.invite) ? b.invite : undefined;
    const plan = isPlanId(b.plan) ? b.plan : undefined;
    const next = safeAppPath(b.next);
    const ws = invite && opts.inviteWorkspace ? await opts.inviteWorkspace(invite) : null;
    const done = new URLSearchParams();
    if (plan) done.set("plan", plan);
    if (next) done.set("next", next);
    if (ws) done.set("ws", ws);
    const fresh = new URLSearchParams(done);
    fresh.set("new", "1");
    const back = new URLSearchParams();
    if (plan && b.mode === "signup") back.set("plan", plan);
    if (invite) back.set("invite", invite);
    const q = (p: URLSearchParams) => (p.size ? `?${p.toString()}` : "");
    const hints: SignUpHints = { timezone: b.timezone?.slice(0, 64), locale: b.locale?.slice(0, 35), invite };
    return signUpHints.run(hints, () =>
      forward(req, reply, {
        provider: "google",
        callbackURL: `/auth/google${q(done)}`,
        newUserCallbackURL: `/auth/google${q(fresh)}`,
        errorCallbackURL: `/${b.mode === "signup" ? "signup" : "login"}${q(back)}`,
        disableRedirect: true,
      }),
    );
  });

  // Google sends the browser back here (a GET with ?code&state, or ?error=access_denied when the person cancels).
  app.get("/v1/auth/callback/:id", { config: { rateLimit: { max: 30, timeWindow: "10 minutes", keyGenerator: ipKey } } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (id !== "google" || !opts.google) return reply.redirect(`/login?error=google_off`, 302);
    return forward(req, reply);
  });

  app.get("/v1/auth/logins", async (req) => {
    const { accounts: _a, ...view } = await logins(await session(req));
    return view;
  });

  app.post("/v1/auth/unlink-google", { config: { rateLimit: { ...STRICT_, keyGenerator: ipKey } } }, async (req) => {
    const user = await session(req);
    const now = await logins(user);
    const google = now.accounts.filter((a) => a.providerId === "google");
    if (!google.length) throw new HttpError("not_found", "Google isn't part of your login.");
    // never the last way in: a password must exist first
    if (!now.password) throw new HttpError("invalid", "Set a password first: “Forgot password?” on the login page emails you a link. Then you can remove Google.");
    const ctx = await opts.auth.$context;
    for (const a of google) await ctx.internalAdapter.deleteAccount(a.id);
    req.log.info({ userId: user.id }, "google removed from a login");
    const { accounts: _a, ...view } = await logins(user);
    return view;
  });

  /* ---------- (AD1) the two-step sign-in step ---------- */
  // The sign-in answered {twoFactorRedirect} and set a short-lived signed cookie; the code comes here. Per IP (the person
  // has no session yet) on top of Better Auth's own 5 tries per challenge and 15-minute lock after 10 failures.
  const verifyStep = (path: "verify-totp" | "verify-backup-code") => async (req: FastifyRequest, reply: FastifyReply) => {
    const code = (str((req.body as Body)?.code) ?? "").trim().slice(0, 24);
    // our own body: never "trust this device", never "disable the session"
    const url = new URL(`/v1/auth/two-factor/${path}`, opts.appOrigin);
    const headers = fromNodeHeaders(req.headers);
    headers.delete("content-length");
    headers.set("content-type", "application/json");
    const res = await opts.auth.handler(new Request(url, { method: "POST", headers, body: JSON.stringify({ code }) }));
    if (res.status >= 400) {
      const data = (await res.json().catch(() => null)) as { code?: string } | null;
      const hit = data?.code ? MAP[data.code] : undefined;
      if (hit) throw new HttpError(hit.code, hit.message);
      if (res.status === 401) throw new HttpError("unauthenticated", "The sign-in step expired. Log in again.");
      throw new HttpError("invalid", "That code didn't work. Try again.");
    }
    const data = (await res.json()) as { token?: string; user?: { id: string; name: string; email: string } };
    if (data.token && data.user && opts.onTwoFactorVerified) await opts.onTwoFactorVerified(data.token, data.user.id);
    const cookies = res.headers.getSetCookie();
    if (cookies.length) reply.header("set-cookie", cookies);
    // the session token stays in its httpOnly cookie: the page gets the person only
    return reply.send({ user: data.user ? { id: data.user.id, name: data.user.name, email: data.user.email } : null });
  };
  const TWO_STEP = { max: 20, timeWindow: "10 minutes", keyGenerator: ipKey };
  app.post("/v1/auth/two-factor/verify-totp", { config: { rateLimit: TWO_STEP } }, verifyStep("verify-totp"));
  app.post("/v1/auth/two-factor/verify-backup-code", { config: { rateLimit: TWO_STEP } }, verifyStep("verify-backup-code"));

  // Everything else Better Auth serves (sign-out, verify-email links, reset-password link redirects, get-session).
  app.route({
    method: ["GET", "POST"],
    url: "/v1/auth/*",
    handler: async (req, reply) => {
      const path = req.url.split("?")[0];
      // (AD1) the rest of the two-factor plugin (enable, disable, setup link, backup codes, email codes) only through
      // the admin routes, server-side
      if (NOT_SERVED.has(path) || path.startsWith("/v1/auth/two-factor/")) throw new HttpError("not_found", "That page doesn't exist.");
      return forward(req, reply);
    },
  });
}
