import { describe, expect, it } from "vitest";
import { ConfigError, DEV_BILLING_WEBHOOK_SECRET, loadConfig, parseTokenKeys } from "./env";

const PROD_KEYS = `k1:${Buffer.alloc(32, 7).toString("base64")}`;
const valid = {
  APP_ORIGIN: "http://localhost:3100",
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  S3_ENDPOINT: "http://localhost:9000",
  S3_BUCKET: "media",
  S3_ACCESS_KEY_ID: "key",
  S3_SECRET_ACCESS_KEY: "super-secret-value",
};

const SECRET = "x".repeat(40);
const validBase = valid;

describe("loadConfig", () => {
  it("reads a valid environment and applies defaults", () => {
    const c = loadConfig(valid);
    expect(c.env).toBe("development");
    expect(c.api).toEqual({ host: "0.0.0.0", port: 4000 });
    expect(c.storage.forcePathStyle).toBe(false);
    expect(c.pinnedClock).toBeUndefined();
  });

  it("(R1) trend reading: 30 pages a day by default, at most 60; the fast test pace is refused in production", () => {
    expect(loadConfig(valid).browser.trends).toEqual({ dailyPages: 30, fast: false });
    expect(loadConfig({ ...valid, TREND_DAILY_PAGES: "12", TREND_FAST: "true" }).browser.trends).toEqual({ dailyPages: 12, fast: true });
    expect(() => loadConfig({ ...valid, TREND_DAILY_PAGES: "61" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...valid, NODE_ENV: "production", TREND_FAST: "true" })).toThrow(/TREND_FAST/);
  });

  it("(R3) the trend check's fast windows: off by default, refused in production", () => {
    expect(loadConfig(valid).ai.trendCheckFast).toBe(false);
    expect(loadConfig({ ...valid, TREND_CHECK_FAST: "true" }).ai.trendCheckFast).toBe(true);
    expect(() => loadConfig({ ...valid, NODE_ENV: "production", TREND_CHECK_FAST: "true" })).toThrow(/TREND_CHECK_FAST/);
  });

  it("(B11a) billing: the fake provider by default in development, off in production (fake refused there); dev tools off by default and refused in production", () => {
    expect(loadConfig(valid).billing).toEqual({ provider: "fake", webhookSecret: DEV_BILLING_WEBHOOK_SECRET, devTools: false });
    expect(loadConfig({ ...valid, BILLING_PROVIDER: "off" }).billing.provider).toBe("off");
    expect(loadConfig({ ...valid, BILLING_DEV_TOOLS: "on", BILLING_WEBHOOK_SECRET: "a-longer-test-secret-123" }).billing).toEqual({ provider: "fake", webhookSecret: "a-longer-test-secret-123", devTools: true });
    expect(() => loadConfig({ ...valid, BILLING_WEBHOOK_SECRET: "short" })).toThrow(/BILLING_WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...valid, BILLING_PROVIDER: "paypal" })).toThrow(/BILLING_PROVIDER/);
  });

  it("converts types (port number, boolean flag)", () => {
    const c = loadConfig({ ...valid, API_PORT: "8080", S3_FORCE_PATH_STYLE: "true" });
    expect(c.api.port).toBe(8080);
    expect(c.storage.forcePathStyle).toBe(true);
  });

  it("reads the Meta app only when both the id and the secret are set, never echoing the secret", () => {
    const SECRET = "x".repeat(32); // a placeholder, not a real App Secret
    expect(loadConfig(valid).meta).toBeNull();
    const c = loadConfig({ ...valid, META_APP_ID: "100000000000000", META_APP_SECRET: SECRET });
    expect(c.meta).toEqual({ appId: "100000000000000", appSecret: SECRET, graphVersion: "v27.0" });
    expect(loadConfig({ ...valid, META_APP_ID: "100000000000000", META_APP_SECRET: SECRET, META_LOGIN_CONFIG_ID: "123456789" }).meta?.loginConfigId).toBe("123456789");
    expect(() => loadConfig({ ...valid, META_APP_ID: "100000000000000" })).toThrow(/set both or neither/);
    try {
      loadConfig({ ...valid, META_APP_ID: "not-a-number", META_APP_SECRET: SECRET });
    } catch (e) {
      expect((e as Error).message).toMatch(/META_APP_ID/);
      expect((e as Error).message).not.toContain(SECRET);
    }
    expect(loadConfig({ ...valid, PUBLIC_MEDIA_STREAM: "true" }).publicMediaStream).toBe(true);
  });

  it("(G1) reads Google sign-in only when both the client id and secret are set, never echoing the secret", () => {
    const ID = "123456789012-abcdefghijklmnop0123456789abcdef.apps.googleusercontent.com";
    const GSECRET = "GOCSPX-placeholder-not-a-real-secret"; // a placeholder
    expect(loadConfig(valid).google).toBeNull();
    expect(loadConfig({ ...valid, GOOGLE_CLIENT_ID: ID, GOOGLE_CLIENT_SECRET: GSECRET }).google).toEqual({ clientId: ID, clientSecret: GSECRET });
    expect(() => loadConfig({ ...valid, GOOGLE_CLIENT_ID: ID })).toThrow(/GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET: set both or neither/);
    expect(() => loadConfig({ ...valid, GOOGLE_CLIENT_SECRET: GSECRET })).toThrow(/set both or neither/);
    // an empty value is "not set" (the .env.example placeholders)
    expect(loadConfig({ ...valid, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" }).google).toBeNull();
    for (const bad of [{ GOOGLE_CLIENT_ID: "not-a-google-client", GOOGLE_CLIENT_SECRET: GSECRET }, { GOOGLE_CLIENT_ID: ID, GOOGLE_CLIENT_SECRET: "short" }]) {
      let message = "";
      try {
        loadConfig({ ...valid, ...bad });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/GOOGLE_CLIENT_(ID|SECRET)/);
      expect(message).not.toContain(GSECRET);
      expect(message).not.toContain("not-a-google-client");
    }
  });

  it("reads the Telegram bot only when all three values are set, never echoing the token (B9)", () => {
    const TOKEN = `123456789:${"A".repeat(35)}`; // a placeholder in the token's shape, not a real token
    const SECRET = "s".repeat(32);
    expect(loadConfig(valid).telegram).toBeNull();
    const c = loadConfig({ ...valid, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_BOT_USERNAME: "@ContentBeeTestBot", TELEGRAM_WEBHOOK_SECRET: SECRET });
    expect(c.telegram).toEqual({ token: TOKEN, username: "ContentBeeTestBot", webhookSecret: SECRET });
    expect(() => loadConfig({ ...valid, TELEGRAM_BOT_TOKEN: TOKEN })).toThrow(/all three or none/);
    try {
      loadConfig({ ...valid, TELEGRAM_BOT_TOKEN: `${TOKEN}!`, TELEGRAM_BOT_USERNAME: "ContentBeeTestBot", TELEGRAM_WEBHOOK_SECRET: SECRET });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toMatch(/TELEGRAM_BOT_TOKEN/);
      expect((e as Error).message).not.toContain(TOKEN);
    }
  });

  it("uses DATABASE_URL for the system role unless DATABASE_SYSTEM_URL is set", () => {
    expect(loadConfig(valid).databaseSystemUrl).toBe(valid.DATABASE_URL);
    expect(loadConfig({ ...valid, DATABASE_SYSTEM_URL: "postgres://sys:p@h:5432/db" }).databaseSystemUrl).toBe("postgres://sys:p@h:5432/db");
    expect(() => loadConfig({ ...valid, DATABASE_SYSTEM_URL: "http://x" })).toThrow(/DATABASE_SYSTEM_URL/);
  });

  it("refuses to start when a required value is missing, naming the variable", () => {
    const rest: Record<string, string> = { ...valid };
    delete rest.DATABASE_URL;
    expect(() => loadConfig(rest)).toThrow(ConfigError);
    expect(() => loadConfig(rest)).toThrow(/DATABASE_URL/);
  });

  it("treats an empty string as not set", () => {
    expect(() => loadConfig({ ...valid, REDIS_URL: "" })).toThrow(/REDIS_URL/);
  });

  it("never prints a secret value in the error", () => {
    try {
      loadConfig({ ...valid, S3_SECRET_ACCESS_KEY: "super-secret-value", API_PORT: "not-a-port" });
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("super-secret-value");
      expect(String((e as Error).message)).toContain("API_PORT");
    }
  });

  it("rejects a malformed database url", () => {
    expect(() => loadConfig({ ...valid, DATABASE_URL: "mysql://x" })).toThrow(/DATABASE_URL/);
  });

  it("allows a pinned clock outside production and refuses it in production", () => {
    const pinned = "2026-04-06T10:00:00-05:00";
    expect(loadConfig({ ...valid, APP_CLOCK: pinned }).pinnedClock).toBe(pinned);
    expect(() => loadConfig({ ...valid, NODE_ENV: "production", AUTH_SECRET: SECRET, APP_CLOCK: pinned })).toThrow(/pinned clock/);
    expect(loadConfig({ ...valid, NODE_ENV: "production", AUTH_SECRET: SECRET, TOKEN_KEYS: PROD_KEYS }).isProduction).toBe(true);
    // (B11a) billing is off in production until a real provider (B11b); the fake and the test tools are refused
    expect(loadConfig({ ...valid, NODE_ENV: "production", AUTH_SECRET: SECRET, TOKEN_KEYS: PROD_KEYS }).billing.provider).toBe("off");
    expect(() => loadConfig({ ...valid, NODE_ENV: "production", AUTH_SECRET: SECRET, TOKEN_KEYS: PROD_KEYS, BILLING_PROVIDER: "fake" })).toThrow(/BILLING_PROVIDER/);
    expect(() => loadConfig({ ...valid, NODE_ENV: "production", AUTH_SECRET: SECRET, TOKEN_KEYS: PROD_KEYS, BILLING_DEV_TOOLS: "true" })).toThrow(/BILLING_DEV_TOOLS/);
  });

  it("AUTH_SECRET: a fixed dev-only value outside production, required (32+ characters) in production", () => {
    expect(loadConfig(valid).authSecret).toMatch(/^dev-only-/);
    expect(() => loadConfig({ ...valid, NODE_ENV: "production" })).toThrow(/AUTH_SECRET: required/);
    expect(() => loadConfig({ ...valid, AUTH_SECRET: "too-short" })).toThrow(/AUTH_SECRET/);
    expect(loadConfig({ ...valid, NODE_ENV: "production", AUTH_SECRET: SECRET, TOKEN_KEYS: PROD_KEYS }).authSecret).toBe(SECRET);
  });

  it("never puts a secret value in the error message", () => {
    try {
      loadConfig({ ...valid, AUTH_SECRET: "short-but-secret" });
    } catch (e) {
      expect((e as Error).message).not.toContain("short-but-secret");
    }
  });

  it("rejects a bad pinned clock value", () => {
    expect(() => loadConfig({ ...valid, APP_CLOCK: "yesterday" })).toThrow(/APP_CLOCK/);
  });
});

describe("TOKEN_KEYS (B7)", () => {
  const base = { APP_ORIGIN: "http://localhost:3100", DATABASE_URL: "postgres://u:p@h/db", REDIS_URL: "redis://h:6379", S3_ENDPOINT: "http://s3", S3_BUCKET: "b", S3_ACCESS_KEY_ID: "a", S3_SECRET_ACCESS_KEY: "s" };
  const key = (fill: number) => Buffer.alloc(32, fill).toString("base64");
  it("uses a dev key outside production and requires keys in production", () => {
    expect(loadConfig(base).tokenKeys[0].id).toBe("dev1");
    expect(() => loadConfig({ ...base, NODE_ENV: "production", AUTH_SECRET: "x".repeat(40) })).toThrow(/TOKEN_KEYS: required/);
  });
  it("parses keys newest first and refuses bad ones without printing them", () => {
    const keys = parseTokenKeys(`k2:${key(2)}, k1:${key(1)}`);
    expect(keys.map((k) => k.id)).toEqual(["k2", "k1"]);
    expect(keys[0].key.length).toBe(32);
    expect(() => parseTokenKeys("k1:c2hvcnQ=")).toThrow(/k1 must be 32 bytes/);
    expect(() => parseTokenKeys(`k1:${key(1)},k1:${key(2)}`)).toThrow(/unique/);
    try {
      parseTokenKeys("k1:c2hvcnQ=");
    } catch (e) {
      expect((e as Error).message).not.toContain("c2hvcnQ");
    }
  });
});

describe("AI config (A1)", () => {
  it("is off without a key; the caps default to $15 a month, $3 a day, $30 in total", () => {
    const c = loadConfig(valid);
    expect(c.ai.provider).toBe("off");
    expect(c.ai.caps).toEqual({ monthlyUsd: 15, dailyUsd: 3, globalMonthlyUsd: 30 });
  });
  it("turns Anthropic on with a key and both model ids; caps come from env", () => {
    const c = loadConfig({ ...valid, ANTHROPIC_API_KEY: "sk-test-value-0123456789abcdef", AI_MODEL_WRITER: "claude-haiku-5-5", AI_MODEL_FAST: "claude-haiku-5-5", AI_MONTHLY_CAP_USD: "5", AI_DAILY_CAP_USD: "1" });
    expect(c.ai).toMatchObject({ provider: "anthropic", models: { writer: "claude-haiku-5-5", fast: "claude-haiku-5-5" }, caps: { monthlyUsd: 5, dailyUsd: 1 } });
  });
  it("(2026-12-24) the research model comes from AI_MODEL_RESEARCH, else the writer's", () => {
    const base = { ...valid, ANTHROPIC_API_KEY: "sk-test-value-0123456789abcdef", AI_MODEL_WRITER: "claude-haiku-5-5", AI_MODEL_FAST: "claude-haiku-5-5" };
    expect(loadConfig({ ...base, AI_MODEL_RESEARCH: "claude-sonnet-5-6" }).ai.models.research).toBe("claude-sonnet-5-6");
    expect(loadConfig(base).ai.models.research).toBe("claude-haiku-5-5");
    expect(() => loadConfig({ ...base, AI_MODEL_RESEARCH: "bad id!" })).toThrow(ConfigError);
  });
  it("refuses a provider without its key or model ids, and the fake in production; the key is never in the message", () => {
    expect(() => loadConfig({ ...valid, ANTHROPIC_API_KEY: "sk-test-value-0123456789abcdef" })).toThrow(/AI_MODEL_WRITER and AI_MODEL_FAST/);
    expect(() => loadConfig({ ...valid, AI_PROVIDER: "openai", AI_MODEL_WRITER: "m-1", AI_MODEL_FAST: "m-1" })).toThrow(ConfigError);
    try {
      loadConfig({ ...valid, ANTHROPIC_API_KEY: "sk-test-value-0123456789abcdef" });
    } catch (e) {
      expect((e as Error).message).not.toContain("sk-test-value-0123456789abcdef");
    }
    expect(loadConfig({ ...valid, AI_PROVIDER: "off", ANTHROPIC_API_KEY: "sk-test-value-0123456789abcdef" }).ai.provider).toBe("off");
  });
  it("(V1) the video maker is off by default: no video engine config; VIDEO_MAKER_ENABLED turns it back on", () => {
    expect(loadConfig(valid).videoMaker).toBe(false);
    expect(loadConfig(valid).ai.video).toBeUndefined();
    for (const on of ["true", "on", "1"]) expect(loadConfig({ ...valid, VIDEO_MAKER_ENABLED: on }).videoMaker).toBe(true);
    for (const off of ["false", "off", "0"]) expect(loadConfig({ ...valid, VIDEO_MAKER_ENABLED: off }).ai.video).toBeUndefined();
    expect(() => loadConfig({ ...valid, VIDEO_MAKER_ENABLED: "maybe" })).toThrow(/VIDEO_MAKER_ENABLED/);
  });
  it("(A8) video (with VIDEO_MAKER_ENABLED): Remotion by default, render concurrency 1, no music without a folder; the fake refused in production", () => {
    const on = { ...valid, VIDEO_MAKER_ENABLED: "true" };
    expect(loadConfig(on).ai.video).toEqual({ renderer: "remotion", concurrency: 1, renderPriceUsd: 0, cpuPriceUsdPerHour: 0.05 });
    const v = loadConfig({ ...on, VIDEO_RENDERER: "ffmpeg", VIDEO_RENDER_CONCURRENCY: "2", MUSIC_LIBRARY_DIR: "/srv/music", REMOTION_BUNDLE_DIR: "/app/remotion", FFMPEG_PATH: "/usr/bin/ffmpeg", VIDEO_CPU_PRICE_USD_PER_HOUR: "0.1" }).ai.video!;
    expect(v).toEqual({ renderer: "ffmpeg", concurrency: 2, musicDir: "/srv/music", bundleDir: "/app/remotion", ffmpegPath: "/usr/bin/ffmpeg", renderPriceUsd: 0, cpuPriceUsdPerHour: 0.1 });
    expect(() => loadConfig({ ...valid, VIDEO_RENDERER: "nope" })).toThrow(/VIDEO_RENDERER/);
    expect(() => loadConfig({ ...valid, VIDEO_RENDER_CONCURRENCY: "0" })).toThrow(/VIDEO_RENDER_CONCURRENCY/);
    expect(() => loadConfig({ ...valid, NODE_ENV: "production", AUTH_SECRET: SECRET, TOKEN_KEYS: PROD_KEYS, VIDEO_RENDERER: "fake" })).toThrow(/VIDEO_RENDERER: fake is refused/);
  });

  it("(I1) the image engine is off by default: no image engine config (no Photoroom, scenes or image analysis) even with a cut-out key; IMAGE_ENGINE_ENABLED turns it back on", () => {
    const KEY = "sandbox_sk_pr_test_0123456789abcdef";
    expect(loadConfig(valid).imageEngine).toBe(false);
    expect(loadConfig(valid).ai.images).toBeUndefined();
    expect(loadConfig({ ...valid, CUTOUT_API_KEY: KEY, PRODUCT_ANALYSIS: "vision", SCENE_LIBRARY_DIR: "/srv/scenes" }).ai.images).toBeUndefined();
    for (const on of ["true", "on", "1"]) expect(loadConfig({ ...valid, IMAGE_ENGINE_ENABLED: on }).imageEngine).toBe(true);
    for (const off of ["false", "off", "0"]) expect(loadConfig({ ...valid, IMAGE_ENGINE_ENABLED: off, CUTOUT_API_KEY: KEY }).ai.images).toBeUndefined();
    expect(loadConfig({ ...valid, IMAGE_ENGINE_ENABLED: "true", CUTOUT_API_KEY: KEY }).ai.images!.cutout.provider).toBe("photoroom");
    expect(() => loadConfig({ ...valid, IMAGE_ENGINE_ENABLED: "maybe" })).toThrow(/IMAGE_ENGINE_ENABLED/);
  });

  it("(A7.5 browser test) product analysis: vision by default with a real AI model, code when AI is off or fake; the env overrides", () => {
    const valid = { ...validBase, IMAGE_ENGINE_ENABLED: "true" };
    const K = "sk-test-value-0123456789abcdef";
    const M = { AI_MODEL_WRITER: "model-writer", AI_MODEL_FAST: "model-fast" };
    expect(loadConfig(valid).ai.images!.analysis).toBe("code");
    expect(loadConfig({ ...valid, ...M, ANTHROPIC_API_KEY: K }).ai.images!.analysis).toBe("vision");
    expect(loadConfig({ ...valid, ...M, AI_PROVIDER: "openai", OPENAI_API_KEY: K }).ai.images!.analysis).toBe("vision");
    expect(loadConfig({ ...valid, AI_PROVIDER: "fake" }).ai.images!.analysis).toBe("code");
    expect(loadConfig({ ...valid, ...M, ANTHROPIC_API_KEY: K, PRODUCT_ANALYSIS: "code" }).ai.images!.analysis).toBe("code");
    expect(loadConfig({ ...valid, AI_PROVIDER: "fake", PRODUCT_ANALYSIS: "vision" }).ai.images!.analysis).toBe("vision");
  });

  it("(A7) images (with IMAGE_ENGINE_ENABLED): the library and no cut-out by default; Photoroom with its key; the fake refused in production; keys never in messages", () => {
    const valid = { ...validBase, IMAGE_ENGINE_ENABLED: "true" };
    expect(loadConfig(valid).ai.images).toMatchObject({ cutout: { provider: "off", priceUsd: 0.02 }, scene: { provider: "library", model: "gpt-image-2", quality: "medium", priceUsd: 0.04 } });
    const KEY = "sandbox_sk_pr_test_0123456789abcdef";
    const c = loadConfig({ ...valid, CUTOUT_API_KEY: KEY, CUTOUT_PRICE_USD: "0.05" }).ai.images!;
    expect(c.cutout).toEqual({ provider: "photoroom", apiKey: KEY, priceUsd: 0.05 });
    expect(loadConfig({ ...valid, CUTOUT_API_KEY: KEY, CUTOUT_PROVIDER: "off" }).ai.images!.cutout.provider).toBe("off");
    expect(() => loadConfig({ ...valid, CUTOUT_PROVIDER: "photoroom" })).toThrow(/CUTOUT_API_KEY/);
    expect(() => loadConfig({ ...valid, NODE_ENV: "production", AUTH_SECRET: SECRET, TOKEN_KEYS: PROD_KEYS, CUTOUT_PROVIDER: "fake" })).toThrow(/fake is refused/);
    expect(() => loadConfig({ ...valid, SCENE_PROVIDER: "openai" })).toThrow(/OPENAI_API_KEY/);
    const o = loadConfig({ ...valid, SCENE_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-value-0123456789abcdef", AI_SCENE_QUALITY: "high", SCENE_LIBRARY_DIR: "/srv/scenes" }).ai.images!;
    expect(o.scene).toMatchObject({ provider: "openai", quality: "high" });
    expect(o.libraryDir).toBe("/srv/scenes");
    try {
      loadConfig({ ...valid, CUTOUT_API_KEY: "short", CUTOUT_PRICE_USD: "x" });
    } catch (e) {
      expect((e as Error).message).not.toContain("short");
    }
  });
});
