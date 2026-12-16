/* Markets and languages (specs/product/markets.md). The core product has no country in it:
   UI and logic read the workspace region, the language registry and market packs only. */
import type { PlatformId } from "../platforms/types";

export type MarketId = "global" | "bd" | "in" | "gulf";
export type LanguageCode = string; // BCP 47 primary tag, e.g. "en", "es"

export type Language = {
  code: LanguageCode;
  name: string;
  native: string;
  /** The AI can write and check captions in it. */
  captions: boolean;
  /** The interface is translated into it. */
  ui: boolean;
  rtl?: boolean;
  /** The market pack that brings it (if it needs one). */
  pack?: MarketId;
  /** (A4 fix) The regional variant the writer uses, by the workspace's country (ISO code), with a default for every
   *  other country: e.g. Spanish for a US shop is Latin American Spanish, not Spain's. Data, read by the prompts. */
  variants?: { default: string; byCountry?: Record<string, string> };
};

export type WorkspaceRegion = {
  market: MarketId;
  country: string;
  /** IANA time zone, e.g. "America/Chicago". */
  timezone: string;
  /** ISO 4217, e.g. "USD". */
  currency: string;
  /** BCP 47 locale for number and date formatting, e.g. "en-US". */
  locale: string;
  timeFormat: "24-hour" | "12-hour";
  weekStart: "monday" | "sunday" | "saturday";
};

export type WorkspaceLanguages = {
  captions: LanguageCode[];
  default: LanguageCode;
  perPlatform?: Partial<Record<PlatformId, LanguageCode>>;
};

/** "north"/"south": the hemisphere's seasons; "none": no winter/summer worth naming (near the equator). */
export type RegionSeasons = "north" | "south" | "none";

export type PaymentMethodId = "card" | "local_wallet" | "upi" | "bank_transfer";
export type HolidayCalendarId = "international" | "bd" | "in" | "gulf";

export type MarketPack = {
  id: MarketId;
  name: string;
  status: "enabled" | "beta" | "coming_soon" | "off";
  default?: boolean;
  languages: LanguageCode[];
  fonts?: { display: string; text: string; scriptClass?: "script-tall" };
  rtl?: boolean;
  currencies: string[];
  payments: PaymentMethodId[];
  calendar: HolidayCalendarId;
  researchSources: string[];
  formats?: { digits?: "latin" | "native" };
  rules?: string[];
  /** What the pack adds, in plain words (for Settings → Region & languages). */
  includes: string[];
  /** The countries a business can pick when this pack is on ("Where do you sell?"): currency, time zone and formats follow.
   *  `seasons` (A4 fix): which half of the world's seasons the country has (research checks season words with it).
   *  `weekend` (A5 re-test): its weekend days as best-time grid indexes (0 = Monday … 6 = Sunday; Saturday and Sunday
   *  when not set), for the starting-guess posting times (markets/best-times.ts). */
  regions: (Omit<WorkspaceRegion, "market"> & { seasons?: RegionSeasons; weekend?: number[] })[];
};
