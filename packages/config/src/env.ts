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

  /** (G1) Google sign-in: an OAuth web client from Google Cloud Console → Google Auth Platform (not Firebase). Both or
   *  neither: without them "Continue with Google" is hidden and the Google routes answer not_found. The secret is never
   *  logged. */
  GOOGLE_CLIENT_ID: z.string().regex(/^[\w.-]{10,200}\.apps\.googleusercontent\.com$/, "must be the Client ID ending in .apps.googleusercontent.com").optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(16, "must be the Client secret").max(200).optional(),

  /** (B9) The Telegram bot (from @BotFather). All three or none: without them Telegram is off (the page shows the
   *  simulator in the demo, and linking says the bot isn't set up). The token and secret are never logged. */
  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d{5,15}:[\w-]{30,}$/, "must be the token @BotFather gave").optional(),
  TELEGRAM_BOT_USERNAME: z.string().regex(/^@?[A-Za-z]\w{3,31}bot$/i, "must be the bot's username, ending in bot").optional(),
  /** Telegram sends it back in X-Telegram-Bot-Api-Secret-Token on every webhook call (1–256 of A–Z a–z 0–9 _ -). */
  TELEGRAM_WEBHOOK_SECRET: z.string().regex(/^[\w-]{24,256}$/, "must be 24–256 letters, digits, _ or -").optional(),

  /** (A1) The text AI provider: anthropic (testing), openai (production, A10), fake (e2e and dev without a key), off
   *  (the rule-based stand-ins only). Unset: anthropic when ANTHROPIC_API_KEY is set, otherwise off. */
  AI_PROVIDER: z.enum(["anthropic", "openai", "fake", "off"]).optional(),
  /** Provider keys: only in .env, never logged, never in git or chat. */
  ANTHROPIC_API_KEY: z.string().min(20, "must be the API key from the Anthropic Console").optional(),
  OPENAI_API_KEY: z.string().min(20, "must be the API key from the OpenAI dashboard").optional(),
  /** Model ids per role (specs/ai/providers.md §0: claude-haiku-5-5 for both while testing). Required with a real provider. */
  AI_MODEL_WRITER: z.string().regex(/^[\w.:-]{3,80}$/, "must be a model id").optional(),
  AI_MODEL_FAST: z.string().regex(/^[\w.:-]{3,80}$/, "must be a model id").optional(),
  /** (2026-12-24) The model for research-based work; unset → the writer model. */
  AI_MODEL_RESEARCH: z.string().regex(/^[\w.:-]{3,80}$/, "must be a model id").optional(),
  /** Optional second model the adapter tries when the first one declines a request (refusal). */
  AI_MODEL_FALLBACK: z.string().regex(/^[\w.:-]{3,80}$/, "must be a model id").optional(),
  /** Cost caps in US dollars (providers.md §7): per workspace a month and a day, and every workspace together a month. */
  AI_MONTHLY_CAP_USD: z.coerce.number().min(0).max(100_000).default(15),
  AI_DAILY_CAP_USD: z.coerce.number().min(0).max(100_000).default(3),
  AI_GLOBAL_MONTHLY_CAP_USD: z.coerce.number().min(0).max(1_000_000).default(30),
  /** Research (A4): web searches per run. */
  AI_RESEARCH_MAX_SEARCHES: z.coerce.number().int().min(0).max(20).default(3),
  /** (A4 fix) The weekly research in the worker: on/off. Default on in production, off in development and tests (a
   *  local worker never spends AI money on every seeded workspace unless asked). Run again always works. */
  AI_RESEARCH_AUTORUN: z.enum(["on", "off"]).optional(),

  /** (I1, owner decision 2026-12-24) The image engine (A7/A7.5: Photoroom background removal, built scenes and
   *  designs, text on images, the `image.analyze` vision call, "New image" / "Re-render" and the image jobs) is switched
   *  off: posts use the owner's own photos exactly as uploaded. Off by default; on, the engine comes back (kept for
   *  later, never on for customers now). The CUTOUT_*, SCENE_*, AI_SCENE_* and PRODUCT_ANALYSIS settings below only
   *  count when it is on. */
  IMAGE_ENGINE_ENABLED: z.enum(["true", "false", "on", "off", "1", "0"]).default("false"),
  /** (A7) Background removal: photoroom (CUTOUT_API_KEY; a `sandbox_` key is free and watermarked), fake (tests and
   *  dev, never production) or off (product photos are shown framed). Unset: photoroom when the key is set, else off. */
  CUTOUT_PROVIDER: z.enum(["photoroom", "fake", "off"]).optional(),
  CUTOUT_API_KEY: z.string().min(16, "must be the API key from the Photoroom dashboard").optional(),
  /** The provider's price per cut-out in US dollars (recorded in ai_usage; a sandbox key records $0). */
  CUTOUT_PRICE_USD: z.coerce.number().min(0).max(10).default(0.02),
  /** (A7) Background scenes: library (our scene library, free; testing) or openai (AI-made empty scenes; production,
   *  needs OPENAI_API_KEY). The library is always the fallback. */
  SCENE_PROVIDER: z.enum(["library", "openai"]).default("library"),
  AI_SCENE_MODEL: z.string().regex(/^[\w.:-]{3,80}$/, "must be a model id").default("gpt-image-2"),
  AI_SCENE_QUALITY: z.enum(["low", "medium", "high"]).default("medium"),
  /** The price of one AI scene in US dollars (recorded in ai_usage; A10 measures the real one). */
  AI_SCENE_PRICE_USD: z.coerce.number().min(0).max(10).default(0.04),
  /** (A7.5) Product analysis: code (code measures; material and finish only from the product's words) or vision (the
   *  configured LLM reads material and finish from the photo, with evidence; metered as "image.analyze"). Unset: vision
   *  when a real AI model is configured (anthropic or openai), else code (AI off, or the fake model). A vision call that
   *  fails or is over budget falls back to code for that image. */
  PRODUCT_ANALYSIS: z.enum(["code", "vision"]).optional(),
  /** A folder of scene images with a scenes.json (added to the procedural scenes). */
  SCENE_LIBRARY_DIR: z.string().min(1).optional(),
  /** (V1, owner decision 2026-12-20) The video maker (A8/A8.5: storyboards, Remotion and FFmpeg renders) is switched
   *  off: customers upload their own videos. Off by default; on, the old video studio, its API routes, Telegram's
   *  "New video" and the render jobs come back (kept for later, never on for customers now). */
  VIDEO_MAKER_ENABLED: z.enum(["true", "false", "on", "off", "1", "0"]).default("false"),
  /** (A8) Video rendering: remotion (our templates in headless Chrome on the worker; FFmpeg stands in when it fails),
   *  ffmpeg (the simple FFmpeg-only renderer), fake (tests, dev; refused in production) or off (no videos). */
  VIDEO_RENDERER: z.enum(["remotion", "ffmpeg", "fake", "off"]).default("remotion"),
  /** Frames Remotion renders at once (Chrome tabs); keep low on small machines. */
  VIDEO_RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),
  /** A Remotion bundle made at build time (the worker image); unset: bundled on first use. */
  REMOTION_BUNDLE_DIR: z.string().min(1).optional(),
  /** The FFmpeg binary; unset: the ffmpeg-static package in development, else `ffmpeg` on the PATH. */
  FFMPEG_PATH: z.string().min(1).optional(),
  /** A folder of music tracks with a tracks.json ({file, mood, title}); unset: videos have no music. */
  MUSIC_LIBRARY_DIR: z.string().min(1).optional(),
  /** What one render costs us: the renderer's licence per render (Remotion free for up to 3 people: 0), plus the
   *  worker's CPU time at this hourly price. Recorded in ai_usage (task video.render). */
  VIDEO_RENDER_PRICE_USD: z.coerce.number().min(0).max(10).default(0),
  VIDEO_CPU_PRICE_USD_PER_HOUR: z.coerce.number().min(0).max(100).default(0.05),

  /** (X1, owner decision 2026-12-21) How workspaces publish when their own setting is empty: `api` (the official
   *  Meta Graph API: the plug-ins' adapters) or `browser` (the ContentBee extension in the customer's own browser; the
   *  launch route). A workspace's setting (Settings → Accounts) wins. */
  PUBLISH_ROUTE_DEFAULT: z.enum(["api", "browser"]).default("api"),
  /** (X1) The kill switch: off = no job goes to any browser (posts wait, then fail with the reason). */
  BROWSER_ROUTE_ENABLED: z.enum(["true", "false", "on", "off", "1", "0"]).default("true"),
  /** (X1) Browser posts per account per 24 hours (human pace; the extension keeps the same cap). */
  BROWSER_DAILY_CAP: z.coerce.number().int().min(1).max(50).default(3),
  /** (X1) How long a due post waits for a browser to come online before it fails ("Open Chrome or Brave…"). */
  BROWSER_GRACE_MINUTES: z.coerce.number().int().min(1).max(7 * 24 * 60).default(120),
  /** (X1) The oldest extension version the server talks to; older ones are told to update. */
  EXTENSION_MIN_VERSION: z.string().regex(/^\d+\.\d+\.\d+$/).default("1.0.0"),
  /** (X1) A browser's device token is replaced after this many days (on its next connection). */
  BROWSER_TOKEN_ROTATE_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  /** (R1) Trend pages the extension may read per platform per day in one workspace (human pace; the extension also
   *  keeps its own count per browser and never goes above 60). */
  TREND_DAILY_PAGES: z.coerce.number().int().min(1).max(60).default(30),
  /** (R1) Dev/supervised tests only: short pauses (2–6 s) and gaps (1–2 min) between trend reads, reading at any hour.
   *  Same page limits and stops. Refused in production. */
  TREND_FAST: z.enum(["true", "false", "on", "off", "1", "0"]).default("false"),
  /** (R3) Dev/supervised tests only: the twice-weekly trend check gets a new window every 15 minutes, due at once (so
   *  "Check now" can run again). Refused in production. */
  TREND_CHECK_FAST: z.enum(["true", "false", "on", "off", "1", "0"]).default("false"),
  /** (B11a) The payment provider: `fake` (development and tests: a test checkout page and signed fake webhooks, no
   *  money moves) or `off` (no billing: workspaces have no limits). Default: fake, off in production (where fake is
   *  refused; B11b adds Paddle or Polar). */
  BILLING_PROVIDER: z.enum(["fake", "off"]).optional(),
  /** (B11a) The fake provider's webhook signing secret (a development default when unset). */
  BILLING_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** (B11a) Dev/supervised tests only: the Billing page's test tools (move this workspace's billing days forward, add
   *  test posts). Refused in production. */
  BILLING_DEV_TOOLS: z.enum(["true", "false", "on", "off", "1", "0"]).default("false"),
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
  /** (G1) Google sign-in's OAuth client, or null (Google sign-in is off). */
  google: { clientId: string; clientSecret: string } | null;
  /** (B9) The Telegram bot, or null (Telegram is off). */
  telegram: { token: string; username: string; webhookSecret: string } | null;
  /** (A1) The AI provider and its limits. `provider: "off"` = the rule-based stand-ins only. */
  ai: AiConfig;
  /** (V1) VIDEO_MAKER_ENABLED: the video maker is on (default off: no video studio, routes, buttons or render jobs). */
  videoMaker: boolean;
  /** (I1) IMAGE_ENGINE_ENABLED: the image engine is on (default off: no Photoroom, scenes, designs, text on images,
   *  image analysis, "New image" or image jobs; posts use the owner's photos as uploaded). */
  imageEngine: boolean;
  /** (X1) The browser route (the ContentBee extension). */
  browser: BrowserRouteConfig;
  /** (B11a) Billing: the provider (`off`: no billing, no limits), the fake's webhook secret and the dev test tools. */
  billing: { provider: "fake" | "off"; webhookSecret: string; devTools: boolean };
};

export type BrowserRouteConfig = {
  defaultRoute: "api" | "browser";
  enabled: boolean;
  dailyCap: number;
  graceMs: number;
  minExtensionVersion: string;
  rotateMs: number;
  /** (R1) Trend reading's pace: pages per platform per day, and the dev-only fast pace. */
  trends?: { dailyPages: number; fast: boolean };
};

export type AiConfig = {
  provider: "anthropic" | "openai" | "fake" | "off";
  /** The chosen provider's key (never logged). */
  apiKey?: string;
  models: { writer: string; fast: string; research?: string; fallback?: string };
  caps: { monthlyUsd: number; dailyUsd: number; globalMonthlyUsd: number };
  researchMaxSearches: number;
  /** (A4 fix) Whether the worker runs the weekly research by itself (AI_RESEARCH_AUTORUN). */
  researchAutorun: boolean;
  /** (R3) TREND_CHECK_FAST: a trend-check window every 15 minutes (dev tests only). */
  trendCheckFast?: boolean;
  /** (A7) The image engine's services (keys never logged). (I1) Only with IMAGE_ENGINE_ENABLED; missing: no image
   *  engine at all (no cut-outs, scenes, designs or image analysis). */
  images?: ImagesConfig;
  /** (A8) The video engine. Missing: no videos (the studio keeps the stand-in). (V1) Only with VIDEO_MAKER_ENABLED. */
  video?: VideoConfig;
};

export type VideoConfig = {
  renderer: "remotion" | "ffmpeg" | "fake" | "off";
  concurrency: number;
  bundleDir?: string;
  ffmpegPath?: string;
  musicDir?: string;
  renderPriceUsd: number;
  cpuPriceUsdPerHour: number;
};

export type ImagesConfig = {
  cutout: { provider: "photoroom" | "fake" | "off"; apiKey?: string; priceUsd: number };
  scene: { provider: "library" | "openai"; apiKey?: string; model: string; quality: "low" | "medium" | "high"; priceUsd: number };
  libraryDir?: string;
  /** (A7.5) code | vision (ProductAnalysisProvider); optional so older callers keep working (default code). */
  analysis?: "code" | "vision";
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
/** (B11a) The fake payment provider's signing secret in development and tests (never used with a real provider). */
export const DEV_BILLING_WEBHOOK_SECRET = "dev-fake-billing-webhook-secret";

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
  if (e.NODE_ENV === "production" && ["true", "on", "1"].includes(e.TREND_FAST)) {
    throw new ConfigError(["TREND_FAST: the fast trend-reading pace is refused when NODE_ENV=production"]);
  }
  if (e.NODE_ENV === "production" && ["true", "on", "1"].includes(e.TREND_CHECK_FAST)) {
    throw new ConfigError(["TREND_CHECK_FAST: the fast trend-check windows are refused when NODE_ENV=production"]);
  }
  if (e.NODE_ENV === "production" && e.BILLING_PROVIDER === "fake") {
    throw new ConfigError(["BILLING_PROVIDER: the fake payment provider is refused when NODE_ENV=production"]);
  }
  if (e.NODE_ENV === "production" && ["true", "on", "1"].includes(e.BILLING_DEV_TOOLS)) {
    throw new ConfigError(["BILLING_DEV_TOOLS: the billing test tools are refused when NODE_ENV=production"]);
  }
  if (e.NODE_ENV === "production" && e.APP_CLOCK) {
    throw new ConfigError(["APP_CLOCK: a pinned clock is refused when NODE_ENV=production"]);
  }
  if (e.NODE_ENV === "production" && !e.AUTH_SECRET) {
    throw new ConfigError(["AUTH_SECRET: required when NODE_ENV=production"]);
  }
  if (!!e.META_APP_ID !== !!e.META_APP_SECRET) {
    throw new ConfigError(["META_APP_ID and META_APP_SECRET: set both or neither"]);
  }
  if (!!e.GOOGLE_CLIENT_ID !== !!e.GOOGLE_CLIENT_SECRET) {
    throw new ConfigError(["GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET: set both or neither"]);
  }
  const tg = [e.TELEGRAM_BOT_TOKEN, e.TELEGRAM_BOT_USERNAME, e.TELEGRAM_WEBHOOK_SECRET];
  if (tg.some(Boolean) && !tg.every(Boolean)) {
    throw new ConfigError(["TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET: set all three or none"]);
  }
  if (e.NODE_ENV === "production" && !e.TOKEN_KEYS) {
    throw new ConfigError(["TOKEN_KEYS: required when NODE_ENV=production"]);
  }
  const provider = e.AI_PROVIDER ?? (e.ANTHROPIC_API_KEY ? "anthropic" : "off");
  if (provider === "anthropic" && !e.ANTHROPIC_API_KEY) throw new ConfigError(["ANTHROPIC_API_KEY: required when AI_PROVIDER=anthropic"]);
  if (provider === "openai" && !e.OPENAI_API_KEY) throw new ConfigError(["OPENAI_API_KEY: required when AI_PROVIDER=openai"]);
  if ((provider === "anthropic" || provider === "openai") && (!e.AI_MODEL_WRITER || !e.AI_MODEL_FAST)) {
    throw new ConfigError(["AI_MODEL_WRITER and AI_MODEL_FAST: set both model ids when an AI provider is on (e.g. claude-haiku-5-5)"]);
  }
  if (e.NODE_ENV === "production" && provider === "fake") throw new ConfigError(["AI_PROVIDER: fake is refused when NODE_ENV=production"]);
  const cutout = e.CUTOUT_PROVIDER ?? (e.CUTOUT_API_KEY ? "photoroom" : "off");
  if (cutout === "photoroom" && !e.CUTOUT_API_KEY) throw new ConfigError(["CUTOUT_API_KEY: required when CUTOUT_PROVIDER=photoroom"]);
  if (e.NODE_ENV === "production" && cutout === "fake") throw new ConfigError(["CUTOUT_PROVIDER: fake is refused when NODE_ENV=production"]);
  if (e.NODE_ENV === "production" && e.VIDEO_RENDERER === "fake") throw new ConfigError(["VIDEO_RENDERER: fake is refused when NODE_ENV=production"]);
  if (e.SCENE_PROVIDER === "openai" && !e.OPENAI_API_KEY) throw new ConfigError(["OPENAI_API_KEY: required when SCENE_PROVIDER=openai"]);
  const images: ImagesConfig = {
    cutout: { provider: cutout, ...(cutout === "photoroom" ? { apiKey: e.CUTOUT_API_KEY } : {}), priceUsd: e.CUTOUT_PRICE_USD },
    scene: { provider: e.SCENE_PROVIDER, ...(e.SCENE_PROVIDER === "openai" ? { apiKey: e.OPENAI_API_KEY } : {}), model: e.AI_SCENE_MODEL, quality: e.AI_SCENE_QUALITY, priceUsd: e.AI_SCENE_PRICE_USD },
    ...(e.SCENE_LIBRARY_DIR ? { libraryDir: e.SCENE_LIBRARY_DIR } : {}),
    analysis: e.PRODUCT_ANALYSIS ?? (provider === "anthropic" || provider === "openai" ? "vision" : "code"),
  };
  const videoMaker = ["true", "on", "1"].includes(e.VIDEO_MAKER_ENABLED);
  const imageEngine = ["true", "on", "1"].includes(e.IMAGE_ENGINE_ENABLED);
  const ai: AiConfig = {
    provider,
    ...(provider === "anthropic" ? { apiKey: e.ANTHROPIC_API_KEY } : provider === "openai" ? { apiKey: e.OPENAI_API_KEY } : {}),
    models: { writer: e.AI_MODEL_WRITER ?? "fake-writer", fast: e.AI_MODEL_FAST ?? "fake-fast", research: e.AI_MODEL_RESEARCH ?? e.AI_MODEL_WRITER ?? "fake-writer", ...(e.AI_MODEL_FALLBACK ? { fallback: e.AI_MODEL_FALLBACK } : {}) },
    caps: { monthlyUsd: e.AI_MONTHLY_CAP_USD, dailyUsd: e.AI_DAILY_CAP_USD, globalMonthlyUsd: e.AI_GLOBAL_MONTHLY_CAP_USD },
    researchMaxSearches: e.AI_RESEARCH_MAX_SEARCHES,
    researchAutorun: e.AI_RESEARCH_AUTORUN ? e.AI_RESEARCH_AUTORUN === "on" : e.NODE_ENV === "production",
    trendCheckFast: ["true", "on", "1"].includes(e.TREND_CHECK_FAST),
    ...(imageEngine ? { images } : {}),
    ...(videoMaker ? { video: {
      renderer: e.VIDEO_RENDERER,
      concurrency: e.VIDEO_RENDER_CONCURRENCY,
      ...(e.REMOTION_BUNDLE_DIR ? { bundleDir: e.REMOTION_BUNDLE_DIR } : {}),
      ...(e.FFMPEG_PATH ? { ffmpegPath: e.FFMPEG_PATH } : {}),
      ...(e.MUSIC_LIBRARY_DIR ? { musicDir: e.MUSIC_LIBRARY_DIR } : {}),
      renderPriceUsd: e.VIDEO_RENDER_PRICE_USD,
      cpuPriceUsdPerHour: e.VIDEO_CPU_PRICE_USD_PER_HOUR,
    } } : {}),
  };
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
    google: e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET ? { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET } : null,
    videoMaker,
    imageEngine,
    billing: {
      provider: e.BILLING_PROVIDER ?? (e.NODE_ENV === "production" ? "off" : "fake"),
      webhookSecret: e.BILLING_WEBHOOK_SECRET ?? DEV_BILLING_WEBHOOK_SECRET,
      devTools: ["true", "on", "1"].includes(e.BILLING_DEV_TOOLS),
    },
    browser: {
      defaultRoute: e.PUBLISH_ROUTE_DEFAULT,
      enabled: ["true", "on", "1"].includes(e.BROWSER_ROUTE_ENABLED),
      dailyCap: e.BROWSER_DAILY_CAP,
      graceMs: e.BROWSER_GRACE_MINUTES * 60_000,
      minExtensionVersion: e.EXTENSION_MIN_VERSION,
      rotateMs: e.BROWSER_TOKEN_ROTATE_DAYS * 864e5,
      trends: { dailyPages: e.TREND_DAILY_PAGES, fast: ["true", "on", "1"].includes(e.TREND_FAST) },
    },
    telegram: e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_BOT_USERNAME && e.TELEGRAM_WEBHOOK_SECRET ? { token: e.TELEGRAM_BOT_TOKEN, username: e.TELEGRAM_BOT_USERNAME.replace(/^@/, ""), webhookSecret: e.TELEGRAM_WEBHOOK_SECRET } : null,
    ai,
  };
}
