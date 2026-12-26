import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BRAND } from "@contentbee/shared/brand";
// @ts-expect-error plain .mjs build helper (no types)
import { fillBrand, manifestFor, resolveConfig } from "./config.mjs";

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
    const m = manifestFor(c, "1.2.3", { brand: BRAND });
    expect(m.permissions).toEqual(["storage", "alarms", "scripting", "debugger", "background"]);
    expect(m.host_permissions).toEqual(["https://*.facebook.com/*", "https://*.instagram.com/*", "https://*.linkedin.com/*", "https://app.example.com/*"]);
    expect(m.minimum_chrome_version).toBe("116");
    expect(m.key).toBe(key);
    expect(manifestFor(c, "1.2.3", { store: true, brand: BRAND }).key).toBeUndefined();
    expect(m.content_scripts).toBeUndefined();
    expect(m.version).toBe("1.2.3");
  });
});

describe("the brand in the built files (BR1)", () => {
  const file = (name: string) => fillBrand(readFileSync(new URL(`../static/${name}`, import.meta.url), "utf8"), BRAND) as string;

  it("fills in the name, the code's letters and the colours; an unknown word stops the build", () => {
    expect(fillBrand("{{extension}} by {{name}}: {{code}}-XXXX {{primary}}", BRAND)).toBe(`${BRAND.extension} by ${BRAND.name}: ${BRAND.code}-XXXX ${BRAND.colors.primary}`);
    expect(() => fillBrand("{{nmae}}", BRAND)).toThrow(/Unknown brand word {{nmae}}/);
  });

  it("every text, the popup page and its styles are complete, and the store's length limits hold", () => {
    const texts = JSON.parse(file("_locales/en/messages.json")) as Record<string, { message: string }>;
    expect(texts.extName.message).toBe("TrendBerry Publisher");
    expect(texts.extDescription.message).toContain(BRAND.name);
    expect(texts.extDescription.message.length).toBeLessThanOrEqual(132);
    // Chrome names the extension itself in this bar
    expect(texts.debuggerNotice.message).toContain(`'${BRAND.extension} started debugging this browser'`);
    const page = file("popup.html"), styles = file("popup.css");
    expect(page).toContain(`<title>${BRAND.name}</title>`);
    expect(page).toContain(`placeholder="${BRAND.code}-XXXX-XXXX"`);
    expect(styles).toContain(`--brand: ${BRAND.colors.primary}`);
    for (const built of [JSON.stringify(texts), page, styles]) expect(built).not.toContain("{{");
    const m = manifestFor(resolveConfig({ mode: "dev" }), "1.2.3", { brand: BRAND });
    expect(m.short_name).toBe(BRAND.name);
    expect(m.short_name.length).toBeLessThanOrEqual(12);
  });
});
