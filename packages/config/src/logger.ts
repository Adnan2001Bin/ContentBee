/* Structured JSON logging (Pino). Secrets and tokens are redacted (specs/backend/security.md). */
import pino, { type Logger, type LoggerOptions } from "pino";
import type { Config } from "./env";

/** Paths redacted in every log line. Add to this list, never remove. */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-telegram-bot-api-secret-token"]',
  'req.headers["x-hub-signature-256"]',
  'res.headers["set-cookie"]',
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.apiKey",
  "*.*.apiKey",
  "*.*.*.apiKey",
  "apiKey",
  'req.headers["x-api-key"]',
  "*.secret",
  "*.clientSecret",
  "*.webhookSecret",
  "*.botToken",
  "*.encryptedToken",
  "*.ciphertext",
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
];

/** (G1) Query values and path parts that are one-time secrets: OAuth codes and states, verify/reset tokens, public media
 *  links. They are cut out of every logged URL. */
const SECRET_QUERY = /^(code|state|token|id_token|access_token|refresh_token|code_verifier)$/i;
const SECRET_PATH = /(\/(?:reset-password|public\/media)\/)[^/?#]+/g;

/** A URL safe to log: one-time secrets in the path or query replaced by [redacted]. */
export function redactUrl(url: string): string {
  if (typeof url !== "string") return url;
  const q = url.indexOf("?");
  const path = (q < 0 ? url : url.slice(0, q)).replace(SECRET_PATH, "$1[redacted]");
  if (q < 0) return path;
  const query = url
    .slice(q + 1)
    .split("&")
    .map((part) => {
      const i = part.indexOf("=");
      const key = decodeURIComponent((i < 0 ? part : part.slice(0, i)).replace(/\+/g, " "));
      return i >= 0 && SECRET_QUERY.test(key) ? `${part.slice(0, i)}=[redacted]` : part;
    })
    .join("&");
  return `${path}?${query}`;
}

type LoggedReq = { method?: string; url?: string; hostname?: string; host?: string; ip?: string; raw?: unknown; socket?: { remotePort?: number } };

/** Fastify's request line, with the URL's one-time secrets cut out (a plain object logged as `req` keeps its fields). */
function reqSerializer(req: LoggedReq) {
  if (!req || typeof req !== "object") return req;
  if (req.raw && typeof req.raw === "object") {
    return { method: req.method, url: redactUrl(req.url ?? ""), host: req.host ?? req.hostname, remoteAddress: req.ip, remotePort: req.socket?.remotePort };
  }
  return typeof req.url === "string" ? { ...req, url: redactUrl(req.url) } : req;
}

/** Options for Fastify's built-in logger and for the worker's own logger. */
export function loggerOptions(config: Pick<Config, "logLevel" | "env">, name?: string): LoggerOptions {
  return {
    level: config.env === "test" ? "silent" : config.logLevel,
    name,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    serializers: { req: reqSerializer },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  };
}

export function createLogger(config: Pick<Config, "logLevel" | "env">, name?: string): Logger {
  return pino(loggerOptions(config, name));
}

export type { Logger };
