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

/** Options for Fastify's built-in logger and for the worker's own logger. */
export function loggerOptions(config: Pick<Config, "logLevel" | "env">, name?: string): LoggerOptions {
  return {
    level: config.env === "test" ? "silent" : config.logLevel,
    name,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  };
}

export function createLogger(config: Pick<Config, "logLevel" | "env">, name?: string): Logger {
  return pino(loggerOptions(config, name));
}

export type { Logger };
