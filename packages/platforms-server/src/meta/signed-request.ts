/* Meta's `signed_request` (data-deletion and deauthorize callbacks): "<signature>.<payload>", both base64url; the
   signature is HMAC-SHA256 of the payload string with the app secret, and the payload says
   {algorithm:"HMAC-SHA256", issued_at, user_id}. Checked 2026-12-13. */
import { createHmac, timingSafeEqual } from "node:crypto";

export type SignedRequest = { userId: string; issuedAt: number | null };

/** The verified payload, or null when the signature, the algorithm or the shape is wrong. */
export function verifySignedRequest(raw: string, appSecret: string): SignedRequest | null {
  if (typeof raw !== "string" || raw.length > 4096) return null;
  const [sig, payload, extra] = raw.split(".");
  if (!sig || !payload || extra !== undefined) return null;
  const expected = createHmac("sha256", appSecret).update(payload).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { algorithm?: string; user_id?: unknown; issued_at?: unknown };
    if (String(data.algorithm).toUpperCase() !== "HMAC-SHA256") return null;
    if (typeof data.user_id !== "string" && typeof data.user_id !== "number") return null;
    return { userId: String(data.user_id), issuedAt: typeof data.issued_at === "number" ? data.issued_at : null };
  } catch {
    return null;
  }
}

/** Makes one (tests, and the manual check script). */
export function signRequest(data: Record<string, unknown>, appSecret: string): string {
  const payload = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", ...data })).toString("base64url");
  const sig = createHmac("sha256", appSecret).update(payload).digest("base64url");
  return `${sig}.${payload}`;
}
