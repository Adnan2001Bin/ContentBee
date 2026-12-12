/* Error codes shared by the mock API, the real API and the web client (specs/backend/api.md, architecture.md §8).
   The first five are the mock's original codes and keep their meaning. The rest are additive for the real API. */
import { z } from "zod";

export const API_ERROR_CODES = [
  "network",
  "not_found",
  "invalid",
  "permission_denied",
  "conflict",
  "unauthenticated", // 401: the web client redirects to log in
  "rate_limited", // 429
  "plan_limit", // 402
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** HTTP status the real API answers with for each code. */
export const HTTP_STATUS: Record<ApiErrorCode, number> = {
  network: 503,
  not_found: 404,
  invalid: 422,
  permission_denied: 403,
  conflict: 409,
  unauthenticated: 401,
  rate_limited: 429,
  plan_limit: 402,
};

/** The JSON body of every error response. */
export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
    /** Field-level problems for `invalid`. */
    fields: z.record(z.string(), z.string()).optional(),
    requestId: z.string().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export function codeForStatus(status: number): ApiErrorCode {
  const hit = (Object.entries(HTTP_STATUS) as [ApiErrorCode, number][]).find(([, s]) => s === status);
  if (hit) return hit[0];
  if (status === 400) return "invalid";
  return "network";
}

/** The error the web client throws for every failed call, from the mock API and the real one alike. */
export class ApiError extends Error {
  constructor(
    message: string,
    public code: ApiErrorCode = "network",
    public fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
