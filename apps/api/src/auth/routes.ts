/* /v1/auth/*: Better Auth's handler, wrapped so it behaves like the rest of the API (specs/backend/security.md §2, §5):
   - our error shape and plain-language messages (the same ones the mock uses),
   - our password rules before sign-up and reset (10+ characters, not a common password),
   - rate limits on sign-in, sign-up and the reset emails (IP + email),
   - sign-up hints (browser time zone and language, an invite token) handed to the user-created hook. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { passwordProblem } from "@contentbee/shared/rules/password";
import { HttpError } from "../errors";
import { signUpHints, type Auth, type SignUpHints } from "./better-auth";

/** Better Auth error codes → our codes and messages. Anything unknown becomes a generic `invalid`. */
const MAP: Record<string, { code: "invalid" | "conflict" | "unauthenticated" | "rate_limited"; message: string }> = {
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

export async function authRoutes(app: FastifyInstance, opts: { auth: Auth; appOrigin: string; strictMax?: number }) {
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

  // Everything else Better Auth serves (sign-out, verify-email links, reset-password link redirects, get-session).
  app.route({ method: ["GET", "POST"], url: "/v1/auth/*", handler: async (req, reply) => forward(req, reply) });
}

/** Only a path on our own site (never another origin). */
function safeRedirect(value: string | undefined, fallback: string): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  return value;
}
