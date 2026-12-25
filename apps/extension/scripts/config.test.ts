import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs build helper (no types)
import { manifestFor, resolveConfig } from "./config.mjs";

describe("build config", () => {
  it("production needs an https origin and refuses localhost or http", () => {
    expect(() => resolveConfig({ mode: "production" })).toThrow(/required/);
    expect(() => resolveConfig({ mode: "production", apiOrigin: "http://app.example.com" })).toThrow(/https/);
    expect(() => resolveConfig({ mode: "production", apiOrigin: "https://localhost:4000" })).toThrow(/localhost/);
    expect(() => resolveConfig({ mode: "production", apiOrigin: "https://127.0.0.1" })).toThrow(/localhost/);
    expect(() => resolveConfig({ mode: "production", apiOrigin: "https://app.example.com/v1" })).toThrow(/origin only/);
    const c = resolveConfig({ mode: "production", apiOrigin: "https://app.example.com" });
    expect(c).toMatchObject({ apiOrigin: "https://app.example.com", wsOrigin: "wss://app.example.com", hostPermission: "https://app.example.com/*" });
  });
  it("dev allows http only for localhost", () => {
    expect(resolveConfig({ mode: "dev" }).wsOrigin).toBe("ws://localhost:4000");
    expect(resolveConfig({ mode: "dev", apiOrigin: "http://127.0.0.1:4100" }).apiOrigin).toBe("http://127.0.0.1:4100");
    expect(() => resolveConfig({ mode: "dev", apiOrigin: "http://staging.example.com" })).toThrow();
    expect(resolveConfig({ mode: "dev", apiOrigin: "https://staging.example.com" }).wsOrigin).toBe("wss://staging.example.com");
  });
  it("the manifest has the minimum permissions; the store package never carries a key", () => {
    const key = "A".repeat(200);
    const c = resolveConfig({ mode: "production", apiOrigin: "https://app.example.com", publicKey: key });
    const m = manifestFor(c, "1.2.3");
    expect(m.permissions).toEqual(["storage", "alarms", "scripting", "debugger", "background"]);
    expect(m.host_permissions).toEqual(["https://*.facebook.com/*", "https://*.instagram.com/*", "https://*.linkedin.com/*", "https://app.example.com/*"]);
    expect(m.minimum_chrome_version).toBe("116");
    expect(m.key).toBe(key);
    expect(manifestFor(c, "1.2.3", { store: true }).key).toBeUndefined();
    expect(m.content_scripts).toBeUndefined();
    expect(m.version).toBe("1.2.3");
  });
});
