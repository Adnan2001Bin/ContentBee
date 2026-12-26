/* The brand (BR1, owner 2026-12-26): the one place for what customers read and see as "us" — the product's name, its
   lines, colours, logo files and addresses. The web app, the emails, Telegram, the browser extension, the reports and
   the AI prompts all take them from here, so a rename is this file plus the logo files (specs/design/design-system.md §0).

   Not the brand, and never renamed with it: the @contentbee/* packages, the database and its roles, env and Docker
   names, cookies, storage keys and request headers. No customer reads them, and changing them would sign people out or
   lose data. `src/__tests__/brand-guard.test.ts` in apps/web keeps the old name out of everything a customer reads.

   Pure data: no I/O. The web theme (apps/web/src/app/globals.css) has the same colours as CSS tokens; a test compares. */

const NAME = "TrendBerry";
const DOMAIN = "trendberry.tech";

export const BRAND = {
  /** The product's name, everywhere a person reads it. */
  name: NAME,
  /** The line under the logo. */
  tagline: "Plan • Create • Grow",
  /** What it is, after the name: "TrendBerry, your AI social media assistant". */
  description: "your AI social media assistant",
  domain: DOMAIN,
  url: `https://${DOMAIN}`,
  /** Who did it, in the activity log, when it was the AI or our own support staff and not someone on the team. */
  ai: `${NAME} AI`,
  support: `${NAME} support`,
  /** In the names of files a person downloads ("trendberry-weekly-report-….pdf"). */
  slug: "trendberry",
  /** The two letters in front of the short codes a person types (linking Telegram, pairing a browser). Two letters
   *  that start no word: the bot reads a message as a code when it fits one (rules/telegram.ts). */
  code: "TB",
  email: {
    /** The name an inbox shows. */
    senderName: NAME,
    sender: `hello@${DOMAIN}`,
    support: `support@${DOMAIN}`,
  },
  /** The browser extension's name in the browser and in the Chrome Web Store. */
  extension: `${NAME} Publisher`,
  /** The demo's Telegram bot (the real one's username is TELEGRAM_BOT_USERNAME). */
  demoBot: `${NAME}Bot`,
  /** "Harbour Teal". The scale, tints and neutrals around these are the web theme's (globals.css). */
  colors: {
    primary: "#0E6B6B",
    accent: "#F29E4C",
    ink: "#142629",
    background: "#F4F9F8",
    dark: { primary: "#5CC2B8", ink: "#E4F0EE", background: "#0D191B" },
  },
  /** Files the web app serves (apps/web/public). `dark`: on a dark background. `wordmark`: the mark and the name, for
   *  small sizes; `full` also has the tagline. */
  logo: {
    mark: { light: "/brand/mark.svg", dark: "/brand/mark-dark.svg" },
    wordmark: { light: "/brand/wordmark.svg", dark: "/brand/wordmark-dark.svg" },
    full: { light: "/brand/logo.svg", dark: "/brand/logo-dark.svg" },
    /** The white mark on a teal tile: home screens, the bot's picture. */
    app: "/brand/app-icon.svg",
    /** Email programs don't show SVG: the full logo as a PNG (840 × 189, shown at 210 × 47). */
    email: "/brand/logo-email.png",
  },
} as const;

/** The one-line description as its own sentence start: "Your AI social media assistant". */
export const BRAND_LINE = BRAND.description.charAt(0).toUpperCase() + BRAND.description.slice(1);
