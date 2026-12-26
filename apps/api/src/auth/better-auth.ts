/* Better Auth: identity only (users, sessions, passwords, email verification, password reset, (G1) Google sign-in).
   Workspaces, members and roles are ours (specs/backend/architecture.md §4). Mounted under /v1/auth by auth/routes.ts,
   same origin as the web app. Options checked against the Better Auth 1.7 docs (2026-12-12) and, for G1, against the
   1.7.30 sources (social sign-in, OAuth state, account linking, validateUserInfo; 2026-12-24). (AD1) The two-factor
   plugin (TOTP + backup codes, for staff) checked against the 1.7.30 sources and docs (2026-12-24): its sign-in hook
   answers {twoFactorRedirect} for email sign-ins of people with it on; enabling, the setup link and backup codes are
   reached only through the admin routes (auth/routes.ts refuses them from the browser). */
import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { addOAuthServerContext, APIError, createAuthMiddleware, getOAuthState } from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import { BRAND } from "@contentbee/shared/brand";
import { ADMIN_TEXT, TOTP_ISSUER } from "@contentbee/shared/rules/admin-permissions";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { schema, type Db } from "@contentbee/db";
import { uuidv7 } from "@contentbee/config";
import { PASSWORD_MAX, PASSWORD_MIN } from "@contentbee/shared/rules/password";
import type { EmailSender } from "../email";

/** What sign-up knows besides the user (the browser's region guess and an invite token). Set by routes/auth.ts for one request. */
export type SignUpHints = { timezone?: string; locale?: string; invite?: string };
export const signUpHints = new AsyncLocalStorage<SignUpHints>();

/** (G1) The OAuth client for Google sign-in (Google Cloud Console → Google Auth Platform). */
export type GoogleClient = { clientId: string; clientSecret: string };

/** (G1) Where the sign-up hints ride the Google redirect: Better Auth's server-side OAuth state (`serverContext`, set
 *  only by our hook below, never from the request body; kept in the verification table for 10 minutes). */
const HINTS_KEY = "cbSignUp";

/** The hints a Google sign-in carried through the redirect, or null outside a Google callback. */
async function oauthHints(): Promise<SignUpHints | null> {
  try {
    const raw = (await getOAuthState())?.serverContext?.[HINTS_KEY];
    if (!raw || typeof raw !== "object") return null;
    const h = raw as Record<string, unknown>;
    const str = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : undefined);
    return { timezone: str(h.timezone, 64), locale: str(h.locale, 35), invite: str(h.invite, 200) };
  } catch {
    return null; // not inside a Better Auth request
  }
}

/** Google gives Better Auth tokens we never use (identity only): they are not stored. */
const NO_TOKENS = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null };

export type AuthOptions = {
  db: Db;
  /** The web app's origin; the API is served on the same origin under /v1. */
  appOrigin: string;
  /** 32+ random bytes; signs the session cookie. */
  secret: string;
  email: EmailSender;
  /** Called once a user exists: makes their setup workspace or joins the invite (services/provision.ts). */
  onUserCreated: (user: { id: string; name: string; email: string }, hints: SignUpHints) => Promise<void>;
  /** (G1) Google sign-in's OAuth client; null/absent: Google sign-in is off. */
  google?: GoogleClient | null;
  /** (G1) The email an invite token is for (null: unknown or expired). A Google sign-in with an invite for another
   *  email is refused before any user or session is made. */
  inviteEmail?: (token: string) => Promise<string | null>;
  /** (G1) An existing user signed in with Google from an invite link: join that workspace (errors are ignored). */
  onInviteSignIn?: (userId: string, token: string) => Promise<void>;
  /** (AD1) Is this person suspended by staff? A suspended person gets no session, whatever the way in. */
  isSuspended?: (userId: string) => Promise<boolean>;
};

/** (AD1) The error code a suspended person's sign-in answers (auth/routes.ts maps it to a plain message). */
export const ACCOUNT_SUSPENDED = "ACCOUNT_SUSPENDED";

const DAY = 24 * 60 * 60;

export function createAuth(o: AuthOptions) {
  const secure = o.appOrigin.startsWith("https://");
  return betterAuth({
    appName: BRAND.name,
    baseURL: o.appOrigin,
    basePath: "/v1/auth",
    secret: o.secret,
    trustedOrigins: [o.appOrigin],
    database: drizzleAdapter(o.db, {
      provider: "pg",
      // Our table names (data-model.md §3.1): the keys are Better Auth's model names.
      schema: { user: schema.users, session: schema.sessions, account: schema.authAccounts, verification: schema.verifications, twoFactor: schema.twoFactors },
    }),
    // (AD1) Two-step login (staff): TOTP from an authenticator app, ten one-time backup codes. A password is asked when
    // enabling only if the person has one (Google-only staff have none). No "trust this device": every new staff
    // session passes a code. Codes are tried 5 times per sign-in challenge; 10 failures lock it for 15 minutes.
    plugins: [twoFactor({ issuer: TOTP_ISSUER, allowPasswordless: true, twoFactorCookieMaxAge: 600, backupCodeOptions: { amount: 10, length: 10 } })],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      // Sign-up goes straight to onboarding; the verification email is sent at once (B8 asks for a verified email before connecting accounts).
      autoSignIn: true,
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        await o.email.send({
          kind: "reset-password",
          to: user.email,
          subject: `Reset your ${BRAND.name} password`,
          text: `Someone asked to reset the password for ${user.email}. If it was you, open this link within an hour:\n\n${url}\n\nIf it wasn't you, you can ignore this email.`,
          link: url,
          button: "Set a new password",
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      expiresIn: 2 * DAY,
      sendVerificationEmail: async ({ user, url }) => {
        await o.email.send({
          kind: "verify-email",
          to: user.email,
          subject: `Confirm your email for ${BRAND.name}`,
          text: `Welcome to ${BRAND.name}. Confirm your email by opening this link:\n\n${url}`,
          link: url,
          button: "Confirm your email",
        });
      },
    },
    session: {
      expiresIn: 30 * DAY,
      updateAge: DAY,
    },
    // (G1) Google: identity only (openid, email, profile: the provider's default scopes; the client can't add any), the
    // account chooser every time, no ID-token sign-in (only the redirect flow with PKCE and the OAuth state).
    ...(o.google
      ? {
          socialProviders: {
            google: {
              clientId: o.google.clientId,
              clientSecret: o.google.clientSecret,
              prompt: "select_account" as const,
              disableIdTokenSignIn: true,
              mapProfileToUser: (p: { name?: string; email?: string }) => ({ name: p.name?.trim() || (p.email ?? "").split("@")[0] }),
            },
          },
        }
      : {}),
    account: {
      // (G1) A Google sign-in whose verified email matches an existing user links to that same user (never a second
      // one). Better Auth also requires the existing user's own email to be confirmed (requireLocalEmailVerified, on by
      // default and soon always): someone who pre-registered a stranger's email can't capture their Google login.
      // Unverified Google emails are refused by validateUserInfo below (a trusted provider would otherwise skip that).
      accountLinking: { enabled: true, trustedProviders: ["google"], allowDifferentEmails: false, updateUserInfoOnLink: false },
    },
    user: {
      // (G1) Every Google identity (new user, link, sign-in) must have a verified email, and an invite carried through
      // the redirect must be for that email. Refusals go back to the login page as ?error=<code>.
      validateUserInfo: async ({ user, source }) => {
        if (source.method !== "oauth" || source.oauth?.providerId !== "google") return;
        if (user.emailVerified !== true) return { error: "google_email_not_verified", errorDescription: "Google says this email is not verified." };
        const invite = (await oauthHints())?.invite;
        if (invite && o.inviteEmail) {
          const invited = await o.inviteEmail(invite);
          if (invited && invited.toLowerCase() !== String(user.email ?? "").toLowerCase()) return { error: "invite_email_mismatch", errorDescription: "The invite is for another email." };
        }
      },
    },
    // (G1) OAuth errors without a page of their own (a lost or forged state) go back to the login page.
    onAPIError: { errorURL: `${o.appOrigin}/login` },
    hooks: {
      // (G1) The sign-up hints our route put beside the request ride the OAuth state through Google.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/social") return;
        const h = signUpHints.getStore();
        if (h) await addOAuthServerContext({ [HINTS_KEY]: { ...h } });
      }),
    },
    // Our rate limits run in Fastify with Redis (routes/auth.ts); Better Auth's own limiter would count twice.
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: "cb",
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure },
      database: { generateId: () => uuidv7() },
      // Caddy is the only proxy: it sets X-Forwarded-For (security.md §5).
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            // email sign-up: the hints beside the request; (G1) Google: the hints that rode the OAuth state
            await o.onUserCreated({ id: user.id, name: user.name, email: user.email }, signUpHints.getStore() ?? (await oauthHints()) ?? {});
          },
        },
      },
      account: {
        create: { before: async (account) => (account.providerId === "google" ? { data: { ...account, ...NO_TOKENS } } : undefined) },
        update: { before: async (account) => (account.providerId === "google" ? { data: { ...account, ...NO_TOKENS } } : undefined) },
      },
      session: {
        create: {
          // (AD1) a suspended person never gets a session: password, two-step code, Google, verification link
          before: async (session) => {
            if (o.isSuspended && (await o.isSuspended(session.userId))) throw new APIError("FORBIDDEN", { message: ADMIN_TEXT.suspendedUser, code: ACCOUNT_SUSPENDED });
          },
          after: async (session) => {
            // (G1) an existing user who came through an invite link with Google joins that workspace (a new user
            // already joined in onUserCreated; the used invite then answers not_found, which is fine)
            const invite = (await oauthHints())?.invite;
            if (invite && o.onInviteSignIn) await o.onInviteSignIn(session.userId, invite).catch(() => {});
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
