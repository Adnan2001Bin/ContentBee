// Build configuration rules for the extension (X1). Pure: the build script and the unit tests use it.
// A production build talks only to an https API origin (wss for the socket); localhost is allowed only in dev builds.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export const DEFAULT_DEV_ORIGIN = "http://localhost:4000";

/**
 * @param {{ mode: "production" | "dev", apiOrigin?: string, publicKey?: string }} o
 * @returns {{ mode: string, apiOrigin: string, wsOrigin: string, hostPermission: string, publicKey: string | null }}
 */
export function resolveConfig(o) {
  const mode = o.mode === "dev" ? "dev" : "production";
  const raw = (o.apiOrigin ?? "").trim() || (mode === "dev" ? DEFAULT_DEV_ORIGIN : "");
  if (!raw) throw new Error("EXTENSION_API_ORIGIN is required for a production build (for example https://app.example.com).");
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`EXTENSION_API_ORIGIN is not a URL: ${raw}`);
  }
  if (u.username || u.password) throw new Error("EXTENSION_API_ORIGIN must not contain a user name or password.");
  if ((u.pathname && u.pathname !== "/") || u.search || u.hash) throw new Error("EXTENSION_API_ORIGIN must be an origin only (no path, query or hash).");
  const local = LOCAL_HOSTS.has(u.hostname) || u.hostname.endsWith(".localhost");
  if (mode === "production") {
    if (u.protocol !== "https:") throw new Error("A production build needs an https EXTENSION_API_ORIGIN.");
    if (local || u.hostname.endsWith(".local")) throw new Error("A production build can't point at localhost. Use build:dev (or --dev) for local testing.");
  } else {
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("A dev build allows http only for localhost; anything else must be https.");
  }
  const apiOrigin = u.origin;
  const wsOrigin = apiOrigin.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  const publicKey = (o.publicKey ?? "").trim() || null;
  if (publicKey && !/^[A-Za-z0-9+/=]{100,1000}$/.test(publicKey)) throw new Error("EXTENSION_PUBLIC_KEY must be the base64 public key (no PEM header).");
  return { mode, apiOrigin, wsOrigin, hostPermission: `${apiOrigin}/*`, publicKey };
}

/**
 * The brand's words and colours in a static file (texts, popup page and styles): {{name}}, {{extension}}, … An unknown
 * word stops the build, so a typing mistake never reaches the popup.
 * @param {string} text
 * @param {typeof import("../../../packages/shared/src/brand").BRAND} brand
 */
export function fillBrand(text, brand) {
  const { colors } = brand;
  const words = {
    name: brand.name, extension: brand.extension, code: brand.code,
    primary: colors.primary, accent: colors.accent, ink: colors.ink, background: colors.background,
    darkPrimary: colors.dark.primary, darkInk: colors.dark.ink, darkBackground: colors.dark.background,
  };
  return text.replace(/\{\{(\w+)\}\}/g, (_, word) => {
    if (!(word in words)) throw new Error(`Unknown brand word {{${word}}}.`);
    return words[word];
  });
}

/** The manifest (its name and description are the `ext…` texts of _locales). `store` = the Chrome Web Store package
 *  (never has `key`). */
export function manifestFor(cfg, version, { store = false, brand }) {
  const m = {
    manifest_version: 3,
    name: "__MSG_extName__",
    short_name: brand.name,
    description: "__MSG_extDescription__",
    version,
    version_name: cfg.mode === "dev" ? `${version} dev` : version,
    default_locale: "en",
    minimum_chrome_version: "116",
    icons: { 16: "icons/icon16.png", 32: "icons/icon32.png", 48: "icons/icon48.png", 128: "icons/icon128.png" },
    action: { default_popup: "popup.html", default_title: "__MSG_extName__", default_icon: { 16: "icons/icon16.png", 32: "icons/icon32.png" } },
    background: { service_worker: "background.js", type: "module" },
    // debugger: only to keep the extension's own job tab rendering while it is behind other windows (owner decision
    // 2026-12-22; three Emulation/Page commands, see src/tabs.ts).
    // background (R0, owner decision 2026-12-22): the browser starts at sign-in and keeps running with its windows
    // closed (when "Continue running background apps" is on), so posts go out without an open window.
    permissions: ["storage", "alarms", "scripting", "debugger", "background"],
    host_permissions: ["https://*.facebook.com/*", "https://*.instagram.com/*", "https://*.linkedin.com/*", cfg.hostPermission],
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
  };
  if (cfg.publicKey && !store) m.key = cfg.publicKey;
  return m;
}
