import type { Language, LanguageCode } from "./types";
import { languageFacts, type LanguageFacts } from "./language-facts";

/* Language registry. First release: interface in English only; captions in 8 languages (Bangla added 2026-12-12).
   Languages that need their own script, fonts or right-to-left layout come with a market pack. */
const LANGUAGES: Language[] = [
  { code: "en", name: "English", native: "English", captions: true, ui: true },
  { code: "es", name: "Spanish", native: "Español", captions: true, ui: false },
  { code: "fr", name: "French", native: "Français", captions: true, ui: false },
  { code: "de", name: "German", native: "Deutsch", captions: true, ui: false },
  { code: "pt", name: "Portuguese", native: "Português", captions: true, ui: false },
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
  has(code: LanguageCode): boolean {
    return LANGUAGES.some((x) => x.code === code);
  },
  /** (A3) The words the fact rules look for in this language (offers, colours), or null when it has none yet. */
  facts(code: LanguageCode): LanguageFacts | null {
    return languageFacts(code);
  },
};
