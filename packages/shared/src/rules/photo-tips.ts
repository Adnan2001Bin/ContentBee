/* (A8 re-test 3) The tip by a product's photo upload: what photos make the best videos. The words come from the
   language registry (`photoTips` in markets/language-facts.ts), so a language a market pack adds brings its own. */
import { languageFacts } from "../markets/language-facts";

export type PhotoTips = { title: string; items: string[] };

/** The language the tips fall back to when a language has none (the registry's source language). */
const FALLBACK = "en";

/** The photo tips in this language (a regional tag such as "pt-BR" reads its base language), else the fallback's. */
export function photoTipsFor(lang: string | null | undefined): PhotoTips {
  const code = (lang ?? "").toLowerCase();
  return languageFacts(code)?.photoTips ?? languageFacts(code.split("-")[0])?.photoTips ?? languageFacts(FALLBACK)!.photoTips!;
}
