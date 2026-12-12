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
  };
  /** ISO instant the clock is pinned to, or undefined for the real clock. */
  pinnedClock?: string;
};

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
    },
    pinnedClock: e.APP_CLOCK,
  };
}
