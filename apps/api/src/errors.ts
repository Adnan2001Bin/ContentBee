/* One error shape for every response: { error: { code, message, fields?, requestId } } (shared/contract/errors). */
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "@fastify/type-provider-zod";
import { HTTP_STATUS, type ApiErrorBody, type ApiErrorCode } from "@contentbee/shared/contract";

/** Throw this from a service or route to answer with a known code. */
export class HttpError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "HttpError";
  }

  /** Fastify plugins (rate limit) read the status from the thrown object. */
  get statusCode(): number {
    return HTTP_STATUS[this.code];
  }
}

function body(code: ApiErrorCode, message: string, requestId: string, fields?: Record<string, string>): ApiErrorBody {
  return { error: { code, message, requestId, ...(fields ? { fields } : {}) } };
}

export function errorHandler(err: FastifyError | Error, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof HttpError) {
    return reply.status(HTTP_STATUS[err.code]).send(body(err.code, err.message, req.id, err.fields));
  }
  if (hasZodFastifySchemaValidationErrors(err)) {
    const fields: Record<string, string> = {};
    for (const issue of err.validation) {
      const key = issue.instancePath.replace(/^\//, "").replace(/\//g, ".") || "(root)";
      fields[key] ??= issue.message ?? "Invalid value";
    }
    return reply.status(HTTP_STATUS.invalid).send(body("invalid", "Some values are not valid.", req.id, fields));
  }
  const status = (err as FastifyError).statusCode;
  if (status === 429) return reply.status(429).send(body("rate_limited", "Too many tries. Wait a little and try again.", req.id));
  if (status && status >= 400 && status < 500) {
    // Fastify's own client errors (bad JSON, payload too large, …).
    return reply.status(status === 404 ? 404 : 422).send(body(status === 404 ? "not_found" : "invalid", "The request could not be read.", req.id));
  }
  req.log.error({ err }, "unhandled error");
  // Never send internals to the client.
  return reply.status(500).send(body("network", "Something went wrong on our side. Try again.", req.id));
}

export function notFoundHandler(req: FastifyRequest, reply: FastifyReply) {
  return reply.status(HTTP_STATUS.not_found).send(body("not_found", "That endpoint does not exist.", req.id));
}
