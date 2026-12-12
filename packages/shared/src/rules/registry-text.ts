/* Fills registry placeholders in static text (plans, FAQ): platform names from the platform registry, caption languages
   from the language registry. Content never names a platform or language itself. */
import { languages } from "../markets/languages";
import { registry } from "../platforms/registry";

export function fillRegistryText(s: string): string {
  const caption = languages.captionLanguages().map((l) => l.name);
  return s
    .replace("{enabledPlatforms}", registry.enabled().map((p) => p.name).join(" and "))
    .replace("{comingSoonPlatforms}", registry.comingSoon().slice(0, 3).map((p) => p.name).join(", "))
    .replace("{captionLanguageCount}", String(caption.length))
    .replace("{captionLanguages}", new Intl.ListFormat("en", { type: "conjunction" }).format(caption));
}
