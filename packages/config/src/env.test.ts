import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig, parseTokenKeys } from "./env";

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

describe("loadConfig", () => {
  it("reads a valid environment and applies defaults", () => {
    const c = loadConfig(valid);
    expect(c.env).toBe("development");
    expect(c.api).toEqual({ host: "0.0.0.0", port: 4000 });
    expect(c.storage.forcePathStyle).toBe(false);
    expect(c.pinnedClock).toBeUndefined();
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
