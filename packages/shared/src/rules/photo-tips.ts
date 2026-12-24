/* (A8 re-test 3) The tip by a product's photo upload: what photos make the best posts. The words come from the
   language registry (`photoTips` in markets/language-facts.ts), so a language a market pack adds brings its own. */
import { languageFacts } from "../markets/language-facts";
import type { ProductKind } from "../types";

export type PhotoTips = { title: string; items: string[] };

/** The language the tips fall back to when a language has none (the registry's source language). */
const FALLBACK = "en";

/** The photo tips in this language (a regional tag such as "pt-BR" reads its base language), else the fallback's.
 *  (BT1) `kind`: a software business gets the tips for screenshots. */
export function photoTipsFor(lang: string | null | undefined, kind: ProductKind = "goods"): PhotoTips {
  const code = (lang ?? "").toLowerCase();
  const tips = (c: string) => (kind === "software" ? languageFacts(c)?.software?.tips : languageFacts(c)?.photoTips);
  return tips(code) ?? tips(code.split("-")[0]) ?? tips(FALLBACK)!;
}
