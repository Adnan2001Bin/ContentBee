import { languages } from "./languages";
import type { Language, MarketId, MarketPack } from "./types";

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
  /** Caption languages a workspace may choose: those of its enabled packs that the AI supports. */
  captionLanguagesFor(ids: MarketId[]): Language[] {
    const codes = new Set(ids.map((id) => markets.get(id)).filter((p) => p.status !== "coming_soon").flatMap((p) => p.languages));
    return languages.captionLanguages().filter((l) => codes.has(l.code));
  },
};
