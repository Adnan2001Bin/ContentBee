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
  /** The countries a business can pick when this pack is on ("Where do you sell?"): currency, time zone and formats follow. */
  regions: Omit<WorkspaceRegion, "market">[];
};
