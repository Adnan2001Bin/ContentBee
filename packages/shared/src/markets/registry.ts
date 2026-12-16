import { languages } from "./languages";
import type { Language, MarketId, MarketPack, RegionSeasons, WorkspaceRegion } from "./types";

/* Market packs are plug-ins, like platforms. Global is the default; local packs are added when there are clients there. */
const PACKS: MarketPack[] = [
  {
    id: "global",
    name: "Global",
    status: "enabled",
    default: true,
    languages: ["en", "es", "fr", "de", "pt", "it", "nl", "bn"],
    currencies: [], // any ISO 4217 currency
    payments: ["card"],
    calendar: "international",
    researchSources: ["Google Trends (workspace region)", "Public competitor profiles"],
    includes: ["Captions in 7 languages", "Any currency for your products", "International holiday calendar", "Card payments"],
    regions: [
      { country: "United States", timezone: "America/Chicago", currency: "USD", locale: "en-US", timeFormat: "24-hour", weekStart: "monday", seasons: "north" },
      { country: "United Kingdom", timezone: "Europe/London", currency: "GBP", locale: "en-GB", timeFormat: "24-hour", weekStart: "monday", seasons: "north" },
      { country: "Canada", timezone: "America/Toronto", currency: "CAD", locale: "en-CA", timeFormat: "12-hour", weekStart: "sunday", seasons: "north" },
      { country: "Australia", timezone: "Australia/Sydney", currency: "AUD", locale: "en-AU", timeFormat: "12-hour", weekStart: "monday", seasons: "south" },
      { country: "Germany", timezone: "Europe/Berlin", currency: "EUR", locale: "de-DE", timeFormat: "24-hour", weekStart: "monday", seasons: "north" },
      { country: "Spain", timezone: "Europe/Madrid", currency: "EUR", locale: "es-ES", timeFormat: "24-hour", weekStart: "monday", seasons: "north" },
      { country: "Mexico", timezone: "America/Mexico_City", currency: "MXN", locale: "es-MX", timeFormat: "12-hour", weekStart: "sunday", seasons: "north" },
    ],
  },
  {
    id: "bd",
    name: "Bangladesh",
    status: "coming_soon",
    languages: ["bn"],
    fonts: { display: "Anek Bangla", text: "Noto Sans Bengali", scriptClass: "script-tall" },
    currencies: ["BDT"],
    payments: ["local_wallet", "card"],
    calendar: "bd",
    researchSources: [],
    formats: { digits: "native" },
    includes: ["Bangla captions and interface", "BDT prices", "Local wallets", "Local holidays and research sources"],
    regions: [],
  },
  {
    id: "in",
    name: "India",
    status: "coming_soon",
    languages: ["hi"],
    currencies: ["INR"],
    payments: ["upi", "card"],
    calendar: "in",
    researchSources: [],
    includes: ["Hindi captions", "INR prices", "UPI payments", "Festival calendar"],
    regions: [],
  },
  {
    id: "gulf",
    name: "Gulf (Arabic)",
    status: "coming_soon",
    languages: ["ar"],
    rtl: true,
    currencies: ["AED", "SAR"],
    payments: ["card"],
    calendar: "gulf",
    researchSources: [],
    includes: ["Arabic captions, right-to-left layout", "AED / SAR prices", "Regional holidays"],
    regions: [],
  },
];

export const markets = {
  list(): MarketPack[] {
    return [...PACKS];
  },
  enabled(): MarketPack[] {
    return PACKS.filter((p) => p.status === "enabled" || p.status === "beta");
  },
  get(id: MarketId): MarketPack {
    const p = PACKS.find((x) => x.id === id);
    if (!p) throw new Error(`Unknown market pack: ${id}`);
    return p;
  },
  default(): MarketPack {
    return PACKS.find((p) => p.default) ?? PACKS[0];
  },
  /** The countries a business can choose, from every enabled pack (the region service, api.md §2.2 regions.list). */
  regions(): WorkspaceRegion[] {
    return markets.enabled().flatMap((p) => p.regions.map(({ seasons: _s, weekend: _w, ...r }) => ({ market: p.id, ...r })));
  },
  /** (A4 fix) Which seasons a country has, from its pack's region: "north" or "south" of the equator, or "none" (no
   *  winter/summer worth naming). Null when no enabled pack knows the country (research then checks no season words). */
  seasonsFor(country: string): RegionSeasons | null {
    for (const p of markets.enabled()) {
      const r = p.regions.find((x) => x.country === country);
      if (r) return r.seasons ?? null;
    }
    return null;
  },
  /** The region for a country, or null if no enabled pack offers it. */
  regionFor(country: string): WorkspaceRegion | null {
    return markets.regions().find((r) => r.country === country) ?? null;
  },
  /** Caption languages a workspace may choose: those of its enabled packs that the AI supports. */
  captionLanguagesFor(ids: MarketId[]): Language[] {
    const codes = new Set(ids.map((id) => markets.get(id)).filter((p) => p.status !== "coming_soon").flatMap((p) => p.languages));
    return languages.captionLanguages().filter((l) => codes.has(l.code));
  },
};
