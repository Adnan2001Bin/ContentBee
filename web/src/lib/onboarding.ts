/* Plain helpers shared by the onboarding screens and the (mock) API, so both describe the business the same way. */
import type { OnboardingDraft } from "@/mocks/types";

export function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?"
  );
}

/** "Online shop · Latest trends · Free delivery" */
export function aboutText(d: Pick<OnboardingDraft, "special">): string {
  return d.special.join(" · ");
}

/** "Women · 18–34 · Students, Office workers". Ages are joined into one range in list order. */
export function audienceText(d: Pick<OnboardingDraft, "who" | "ages" | "buyers">, allAges: string[]): string {
  const ages = allAges.filter((a) => d.ages.includes(a));
  let range = "";
  if (ages.length === 1) range = ages[0];
  else if (ages.length > 1) {
    const first = ages[0].split("–")[0].replace(/^Under\s*/, "<").trim();
    const last = ages[ages.length - 1].split("–").pop() ?? "";
    range = `${first}–${last}`.replace(/–(\d+)\+$/, "+").replace(/^(\d+)–\+$/, "$1+");
  }
  return [d.who, range, d.buyers.join(", ")].filter(Boolean).join(" · ");
}
