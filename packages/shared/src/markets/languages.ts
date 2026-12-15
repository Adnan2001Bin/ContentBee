import type { Language, LanguageCode } from "./types";
import { languageFacts, type LanguageFacts } from "./language-facts";

/* Language registry. First release: interface in English only; captions in 8 languages (Bangla added 2026-12-12).
   Languages that need their own script, fonts or right-to-left layout come with a market pack. */
const LANGUAGES: Language[] = [
  {
    code: "en",
    name: "English",
    native: "English",
    captions: true,
    ui: true,
    variants: { default: "International English", byCountry: { US: "American English (US spelling)", GB: "British English (UK spelling)", AU: "Australian English", CA: "Canadian English", IE: "British English (UK spelling)", NZ: "New Zealand English", IN: "Indian English" } },
  },
  {
    code: "es",
    name: "Spanish",
    native: "Español",
    captions: true,
    ui: false,
    // Spain's "vosotros" forms only for Spain; everywhere else (Latin America, the US) "ustedes".
    variants: { default: "Latin American Spanish (use \"ustedes\", never \"vosotros/vosotras\" forms)", byCountry: { ES: "Spanish as written in Spain (\"vosotros\" forms are fine)", MX: "Mexican Spanish (use \"ustedes\", never \"vosotros/vosotras\" forms)" } },
  },
  { code: "fr", name: "French", native: "Français", captions: true, ui: false, variants: { default: "French as written in France", byCountry: { CA: "Canadian French (Québec)", BE: "Belgian French", CH: "Swiss French" } } },
  { code: "de", name: "German", native: "Deutsch", captions: true, ui: false, variants: { default: "German as written in Germany", byCountry: { AT: "Austrian German", CH: "Swiss German spelling (ss instead of ß)" } } },
  { code: "pt", name: "Portuguese", native: "Português", captions: true, ui: false, variants: { default: "Brazilian Portuguese", byCountry: { PT: "European Portuguese (Portugal)", AO: "European Portuguese", MZ: "European Portuguese" } } },
  { code: "it", name: "Italian", native: "Italiano", captions: true, ui: false },
  { code: "nl", name: "Dutch", native: "Nederlands", captions: true, ui: false },
  { code: "bn", name: "Bangla", native: "বাংলা", captions: true, ui: false },
  { code: "hi", name: "Hindi", native: "हिन्दी", captions: false, ui: false, pack: "in" },
  { code: "ar", name: "Arabic", native: "العربية", captions: false, ui: false, rtl: true, pack: "gulf" },
];

export const languages = {
  list(): Language[] {
    return [...LANGUAGES];
  },
  /** Languages the AI can write captions in today. */
  captionLanguages(): Language[] {
    return LANGUAGES.filter((l) => l.captions);
  },
  /** Languages the interface is translated into. */
  uiLanguages(): Language[] {
    return LANGUAGES.filter((l) => l.ui);
  },
  get(code: LanguageCode): Language {
    const l = LANGUAGES.find((x) => x.code === code);
    if (!l) throw new Error(`Unknown language: ${code}`);
    return l;
  },
  /** (A4 fix) The regional variant to write in for a workspace in this country (ISO code from the region's locale),
   *  or null when the language has none listed. */
  variantFor(code: LanguageCode, country: string | undefined): string | null {
    const v = LANGUAGES.find((x) => x.code === code)?.variants;
    if (!v) return null;
    return (country && v.byCountry?.[country.toUpperCase()]) || v.default;
  },
  has(code: LanguageCode): boolean {
    return LANGUAGES.some((x) => x.code === code);
  },
  /** (A3) The words the fact rules look for in this language (offers, colours), or null when it has none yet. */
  facts(code: LanguageCode): LanguageFacts | null {
    return languageFacts(code);
  },
};
