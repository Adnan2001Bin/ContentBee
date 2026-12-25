/* Query keys for the public marketing content. A plain module (not "use client") so the server page can prefetch
   with the same keys the components read. */
export const showcaseKey = ["marketing", "showcase"] as const;
/** (AD2) One answer names the caption languages that are on: other languages, another entry. */
export const faqKey = (captions: readonly string[]) => ["marketing", "faq", ...captions] as const;
export const automationKey = ["marketing", "automation"] as const;
export const plansKey = ["marketing", "plans"] as const;
