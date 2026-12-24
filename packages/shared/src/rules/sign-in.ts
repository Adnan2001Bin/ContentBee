/* (G1) Sign-in rules shared by the API and the web app: where a sign-in may send the browser back to (our own pages
   only, never another site: no open redirect), the shape of a plan id and an invite token carried through the Google
   redirect, and the plain messages for a Google sign-in that came back with an error. */

/** A path on our own site: starts with one "/", no "//" or "\" (another host), no scheme, no control characters. */
export function isSamePath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 500) return false;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    // resolving against a fixed origin must stay on it (catches "/\t/evil.com"-style tricks the browser would normalise)
    return new URL(value, "https://same.invalid").origin === "https://same.invalid";
  } catch {
    return false;
  }
}

/** Only a path on our own site, else the fallback. */
export function safeRedirect(value: unknown, fallback: string): string {
  return isSamePath(value) ? value : fallback;
}

/** "Back to where you were" after logging in: only a page inside the app (`/app` or `/app/...`), else undefined. */
export function safeAppPath(value: unknown): string | undefined {
  return isSamePath(value) && /^\/app(\/|\?|#|$)/.test(value) ? value : undefined;
}

/** A plan id as the pricing page puts it in `?plan=` (lower-case letters). */
export const isPlanId = (v: unknown): v is string => typeof v === "string" && /^[a-z]{1,20}$/.test(v);
/** An invite token from an invite link (base64url, 20–200 characters). */
export const isInviteToken = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{20,200}$/.test(v);

/** Error codes a Google sign-in can come back to the login page with (`?error=`). */
export const GOOGLE_ERROR_TEXT: Record<string, string> = {
  access_denied: "Google sign-in was cancelled. Nothing was changed.",
  google_email_not_verified: "Your Google account's email isn't verified yet. Verify it with Google first, or use your email and a password.",
  invite_email_mismatch: "This invite is for another email. Choose the Google account with the invited email, or log in with that email.",
  account_not_linked: "There's already an account with this email that isn't confirmed yet. Log in with your password (or reset it) and confirm your email; after that, Continue with Google works too.",
  google_off: "Google sign-in isn't switched on. Use your email and a password.",
};

/** The plain message for a Google sign-in error code (anything unknown gets the general one). */
export function googleErrorText(code: string | null | undefined): string | null {
  if (!code) return null;
  return GOOGLE_ERROR_TEXT[code] ?? "Google sign-in didn't work. Try again, or use your email and a password.";
}
