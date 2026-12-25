/* Fills registry placeholders in static text (plans, FAQ): platform names from the platform registry, caption languages
   from the language registry. Content never names a platform or language itself. */
import { languages } from "../markets/languages";
import { registry } from "../platforms/registry";

/** Platforms' names in a sentence ("A", "A and B", "A, B, and C"). An id the registry doesn't know stays as it is. */
export const platformNames = (ids: readonly string[], lang?: string | null): string =>
  new Intl.ListFormat(lang ?? "en", { type: "conjunction" }).format(ids.map((id) => (registry.has(id) ? registry.manifest(id).name : id)));

/** The names of the platforms people can use now, joined as a sentence part (the plans' feature line says the same). */
export const enabledPlatformNames = (type: "conjunction" | "disjunction" = "conjunction"): string => new Intl.ListFormat("en", { type }).format(registry.enabled().map((p) => p.name));

/** The placeholders a text may use (the plan editor refuses any other one, rules/plan-edit.ts). */
export const REGISTRY_TOKENS = ["{enabledPlatforms}", "{comingSoonPlatforms}", "{captionLanguageCount}", "{captionLanguages}"] as const;

/** `captionCodes` (AD2): the caption languages that are on (staff can switch one off); default: every one the AI writes. */
export function fillRegistryText(s: string, captionCodes?: readonly string[]): string {
  const caption = languages.captionLanguages().filter((l) => !captionCodes || captionCodes.includes(l.code)).map((l) => l.name);
  return s
    .replace("{enabledPlatforms}", enabledPlatformNames())
    .replace("{comingSoonPlatforms}", registry.comingSoon().slice(0, 3).map((p) => p.name).join(", "))
    .replace("{captionLanguageCount} languages", caption.length === 1 ? "1 language" : `${caption.length} languages`)
    .replace("{captionLanguageCount}", String(caption.length))
    .replace("{captionLanguages}", new Intl.ListFormat("en", { type: "conjunction" }).format(caption));
}
