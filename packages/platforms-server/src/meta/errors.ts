/* Meta's error codes → the engine's four classes (jobs.md §5). Codes from Meta's error-handling and rate-limit guides
   and the Instagram publishing error reference (checked 2026-12-13). The engine decides retries from the class only;
   the sentence is for the owner. Unknown codes are transient (the engine stops after its tries). */
import { BRAND } from "@contentbee/shared/brand";
import type { PublishErrorClass, PublishResult } from "@contentbee/shared/platforms/types";
import { RATE_LIMITED } from "@contentbee/shared/rules/publishing";
import { GraphError } from "./graph";

type Failure = Extract<PublishResult, { ok: false }>;
type Mapped = { errorClass: PublishErrorClass; code: string; retryAfterMs?: number; why?: string };

const TOKEN_SUBCODES = new Set([458, 459, 460, 463, 464, 467, 492]);
/** Rate limits for one Page or Instagram account, or for this user (Meta: 17, 32, 613, 80001 Pages, 80002 Instagram). */
const ACCOUNT_RATE = new Set([17, 32, 613, 80001, 80002]);
/** Limits on the whole app (4 application limit, 341 application limit reached). */
const APP_RATE = new Set([4, 341]);

/** Instagram publishing subcodes (error-codes reference). */
const IG: Record<number, Mapped> = {
  2207027: { errorClass: "transient", code: "media_not_ready" },
  2207042: { errorClass: "transient", code: RATE_LIMITED.account, retryAfterMs: 60 * 60_000, why: "the daily posting limit is used up" },
  2207008: { errorClass: "transient", code: "upload_expired" },
  2207020: { errorClass: "transient", code: "upload_expired" },
  2207052: { errorClass: "transient", code: "media_fetch_failed", why: "it couldn't download the media" },
  2207001: { errorClass: "transient", code: "server_error" },
  2207003: { errorClass: "transient", code: "timeout" },
  2207032: { errorClass: "transient", code: "upload_failed" },
  2207053: { errorClass: "transient", code: "upload_failed" },
  2207004: { errorClass: "permanent", code: "media_size", why: "the image is larger than it allows" },
  2207005: { errorClass: "permanent", code: "media_type", why: "it doesn't take this file type" },
  2207009: { errorClass: "permanent", code: "media_ratio", why: "the picture's shape (aspect ratio) isn't allowed" },
  2207010: { errorClass: "permanent", code: "caption_length", why: "the caption is too long" },
  2207026: { errorClass: "permanent", code: "video_format", why: "it doesn't take this video format" },
  2207023: { errorClass: "permanent", code: "media_type", why: "it doesn't know this kind of media" },
  2207028: { errorClass: "permanent", code: "carousel_count", why: "the carousel has too many or too few items" },
  2207051: { errorClass: "permanent", code: "spam", why: "it flagged the post as spam" },
  2207050: { errorClass: "permanent", code: "account_restricted", why: "the account is restricted" },
};

export function mapGraphError(err: GraphError): Mapped {
  const { code, subcode } = err;
  if (subcode && IG[subcode]) return IG[subcode];
  if (code === 190 || code === 102 || (subcode && TOKEN_SUBCODES.has(subcode))) return { errorClass: "auth", code: subcode === 463 ? "token_expired" : "token_invalid" };
  if (code === 10 || (code != null && code >= 200 && code <= 299)) return { errorClass: "auth", code: "permission_missing" };
  if (code != null && APP_RATE.has(code)) return { errorClass: "transient", code: RATE_LIMITED.app, ...(err.retryAfterMs ? { retryAfterMs: err.retryAfterMs } : {}) };
  if (code != null && ACCOUNT_RATE.has(code)) return { errorClass: "transient", code: RATE_LIMITED.account, ...(err.retryAfterMs ? { retryAfterMs: err.retryAfterMs } : {}) };
  if (code === 9007) return { errorClass: "transient", code: "media_not_ready" };
  if (code === 1 || code === 2) return { errorClass: "transient", code: `graph_${code}` };
  if (code === 368) return { errorClass: "transient", code: "temporarily_blocked", retryAfterMs: 10 * 60_000, why: "it temporarily blocked posting" };
  if (code === 506) return { errorClass: "permanent", code: "duplicate", why: "the same post was just published" };
  if (code === 1609005) return { errorClass: "permanent", code: "link_failed", why: "it couldn't read the link" };
  if (code === 100) return { errorClass: "permanent", code: "invalid", why: "it didn't accept the post" };
  if (err.status >= 500 || code == null) return { errorClass: "transient", code: `http_${err.status}` };
  return { errorClass: "transient", code: `graph_${code}` };
}

/** The owner's sentence for a failure (never the token, never a raw stack). */
export function reasonFor(name: string, m: Mapped, err: GraphError): string {
  switch (m.errorClass) {
    case "auth":
      return m.code === "permission_missing" ? `${name} didn't give ${BRAND.name} permission to post. Reconnect ${name} and allow posting.` : `${name} access has ended. Reconnect ${name} and try again.`;
    case "permanent":
      return `${name} refused the post${m.why ? `: ${m.why}` : err.userMessage ? `: ${err.userMessage}` : ""}. Nothing was posted.`;
    default:
      if (m.code === RATE_LIMITED.account || m.code === RATE_LIMITED.app) return `${name} asked us to slow down${m.why ? ` (${m.why})` : ""}. Nothing was posted yet; it goes out when ${name} allows.`;
      return `${name} couldn't take the post right now${m.why ? ` (${m.why})` : ""}. Nothing was posted.`;
  }
}

export function failureFrom(name: string, err: unknown, publishId = ""): Failure {
  if (!(err instanceof GraphError)) throw err; // no answer: the engine treats a throw as "unknown"
  const m = mapGraphError(err);
  return { ok: false, publishId, reason: reasonFor(name, m, err), retryable: m.errorClass === "transient", errorClass: m.errorClass, code: m.code, ...(m.retryAfterMs ? { retryAfterMs: m.retryAfterMs } : {}) };
}
