/* Typed environment, validated at boot. The process refuses to start if a required value is missing or wrong.
   Errors name the variable and the problem, never the value (it may be a secret). See specs/backend/architecture.md §6. */
import { z } from "zod";

const bool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  API_HOST: z.string().min(1).default("0.0.0.0"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  APP_ORIGIN: z.url(),

  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must start with postgres:// or postgresql://"),
  /** Login for named cross-workspace queries (cb_system). Defaults to DATABASE_URL (local work: a superuser that can SET ROLE). */
  DATABASE_SYSTEM_URL: z.string().regex(/^postgres(ql)?:\/\//, "must start with postgres:// or postgresql://").optional(),
  REDIS_URL: z.string().regex(/^rediss?:\/\//, "must start with redis:// or rediss://"),

  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1).default("auto"),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: bool.default(false),
  /** The address browsers use for presigned URLs when it differs from S3_ENDPOINT (e.g. the API reaches storage by a Docker name). */
  S3_PUBLIC_ENDPOINT: z.url().optional(),

  /** ClamAV (clamd) for scanning uploaded videos. Off when unset (images are always re-encoded instead). */
  CLAMAV_HOST: z.string().min(1).optional(),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),

  /** Signs session cookies (Better Auth). 32+ characters; required in production. Dev and tests use a fixed dev-only value. */
  AUTH_SECRET: z.string().min(32, "must be at least 32 characters").optional(),

  /** Keys that encrypt platform tokens (AES-256-GCM): "k2:<base64 32 bytes>,k1:<…>", newest first (security.md §6).
   *  Required in production; dev and tests use a fixed dev-only key. Never logged. */
  TOKEN_KEYS: z.string().min(1).optional(),

  /** (B8) The Meta app (Facebook + Instagram). Both or neither: without them the mock platform stands in for Meta.
   *  The secret is never logged. */
  META_APP_ID: z.string().regex(/^\d{5,20}$/, "must be the numeric App ID").optional(),
  META_APP_SECRET: z.string().min(16, "must be the App Secret").optional(),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/, "must look like v27.0").default("v27.0"),
  /** A Facebook Login for Business configuration id (optional; Meta then takes the permissions from it). */
  META_LOGIN_CONFIG_ID: z.string().regex(/^\d{5,30}$/, "must be the numeric configuration id").optional(),
  /** Serve public media links (files platforms pull) through the API instead of redirecting to storage. For local
   *  testing through a tunnel, where the storage address isn't reachable from the internet. */
  PUBLIC_MEDIA_STREAM: bool.default(false),

  /** (B9) The Telegram bot (from @BotFather). All three or none: without them Telegram is off (the page shows the
   *  simulator in the demo, and linking says the bot isn't set up). The token and secret are never logged. */
  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d{5,15}:[\w-]{30,}$/, "must be the token @BotFather gave").optional(),
  TELEGRAM_BOT_USERNAME: z.string().regex(/^@?[A-Za-z]\w{3,31}bot$/i, "must be the bot's username, ending in bot").optional(),
  /** Telegram sends it back in X-Telegram-Bot-Api-Secret-Token on every webhook call (1–256 of A–Z a–z 0–9 _ -). */
  TELEGRAM_WEBHOOK_SECRET: z.string().regex(/^[\w-]{24,256}$/, "must be 24–256 letters, digits, _ or -").optional(),

  /** A pinned (frozen) clock for dev, e2e and the demo. Refused in production. */
  APP_CLOCK: z.iso.datetime({ offset: true }).optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export type Config = {
  env: Env["NODE_ENV"];
  isProduction: boolean;
  logLevel: Env["LOG_LEVEL"];
  api: { host: string; port: number };
  appOrigin: string;
  databaseUrl: string;
  databaseSystemUrl: string;
  redisUrl: string;
  storage: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
    publicEndpoint: string;
  };
  clamav?: { host: string; port: number };
  /** Session-cookie signing secret. */
  authSecret: string;
  /** Token encryption keys, newest first (the first one encrypts; any of them decrypts). */
  tokenKeys: TokenKey[];
  /** ISO instant the clock is pinned to, or undefined for the real clock. */
  pinnedClock?: string;
  /** (B8) The Meta app, or null (the mock platform stands in for Facebook and Instagram). */
  meta: { appId: string; appSecret: string; graphVersion: string; loginConfigId?: string } | null;
  /** Public media links stream the file through the API (local tunnel testing) instead of redirecting to storage. */
  publicMediaStream: boolean;
  /** (B9) The Telegram bot, or null (Telegram is off). */
  telegram: { token: string; username: string; webhookSecret: string } | null;
};

export type TokenKey = { id: string; key: Buffer };

/** Dev and tests only (never valid in production): tokens stay readable across restarts of a local stack. */
export const DEV_TOKEN_KEYS = "dev1:ZGV2LW9ubHktdG9rZW4ta2V5LW5vdC1mb3ItcHJvZCE=";

/** "id:base64,id:base64" → keys; each must be 32 bytes and ids unique. Problems name the key id, never the key. */
export function parseTokenKeys(raw: string): TokenKey[] {
  const keys = raw.split(",").map((part) => part.trim()).filter(Boolean).map((part) => {
    const i = part.indexOf(":");
    const id = i > 0 ? part.slice(0, i) : "";
    if (!/^[a-z0-9_-]{1,20}$/i.test(id)) throw new ConfigError(["TOKEN_KEYS: each key must look like <id>:<base64 of 32 bytes>"]);
    const key = Buffer.from(part.slice(i + 1), "base64");
    if (key.length !== 32) throw new ConfigError([`TOKEN_KEYS: key ${id} must be 32 bytes (base64)`]);
    return { id, key };
  });
  if (!keys.length) throw new ConfigError(["TOKEN_KEYS: no key"]);
  if (new Set(keys.map((k) => k.id)).size !== keys.length) throw new ConfigError(["TOKEN_KEYS: key ids must be unique"]);
  return keys;
}

/** Used only outside production when AUTH_SECRET is not set, so dev sessions survive a restart. Never valid in production. */
export const DEV_AUTH_SECRET = "dev-only-session-signing-not-for-production";

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  // An empty string in .env means "not set".
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  }
  const e = parsed.data;
  if (e.NODE_ENV === "production" && e.APP_CLOCK) {
    throw new ConfigError(["APP_CLOCK: a pinned clock is refused when NODE_ENV=production"]);
  }
  if (e.NODE_ENV === "production" && !e.AUTH_SECRET) {
    throw new ConfigError(["AUTH_SECRET: required when NODE_ENV=production"]);
  }
  if (!!e.META_APP_ID !== !!e.META_APP_SECRET) {
    throw new ConfigError(["META_APP_ID and META_APP_SECRET: set both or neither"]);
  }
  const tg = [e.TELEGRAM_BOT_TOKEN, e.TELEGRAM_BOT_USERNAME, e.TELEGRAM_WEBHOOK_SECRET];
  if (tg.some(Boolean) && !tg.every(Boolean)) {
    throw new ConfigError(["TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET: set all three or none"]);
  }
  if (e.NODE_ENV === "production" && !e.TOKEN_KEYS) {
    throw new ConfigError(["TOKEN_KEYS: required when NODE_ENV=production"]);
  }
  return {
    env: e.NODE_ENV,
    isProduction: e.NODE_ENV === "production",
    logLevel: e.LOG_LEVEL,
    api: { host: e.API_HOST, port: e.API_PORT },
    appOrigin: e.APP_ORIGIN,
    databaseUrl: e.DATABASE_URL,
    databaseSystemUrl: e.DATABASE_SYSTEM_URL ?? e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    storage: {
      endpoint: e.S3_ENDPOINT,
      region: e.S3_REGION,
      bucket: e.S3_BUCKET,
      accessKeyId: e.S3_ACCESS_KEY_ID,
      secretAccessKey: e.S3_SECRET_ACCESS_KEY,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
      publicEndpoint: e.S3_PUBLIC_ENDPOINT ?? e.S3_ENDPOINT,
    },
    ...(e.CLAMAV_HOST ? { clamav: { host: e.CLAMAV_HOST, port: e.CLAMAV_PORT } } : {}),
    authSecret: e.AUTH_SECRET ?? DEV_AUTH_SECRET,
    tokenKeys: parseTokenKeys(e.TOKEN_KEYS ?? DEV_TOKEN_KEYS),
    pinnedClock: e.APP_CLOCK,
    meta: e.META_APP_ID && e.META_APP_SECRET ? { appId: e.META_APP_ID, appSecret: e.META_APP_SECRET, graphVersion: e.META_GRAPH_VERSION, ...(e.META_LOGIN_CONFIG_ID ? { loginConfigId: e.META_LOGIN_CONFIG_ID } : {}) } : null,
    publicMediaStream: e.PUBLIC_MEDIA_STREAM,
    telegram: e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_BOT_USERNAME && e.TELEGRAM_WEBHOOK_SECRET ? { token: e.TELEGRAM_BOT_TOKEN, username: e.TELEGRAM_BOT_USERNAME.replace(/^@/, ""), webhookSecret: e.TELEGRAM_WEBHOOK_SECRET } : null,
  };
}
