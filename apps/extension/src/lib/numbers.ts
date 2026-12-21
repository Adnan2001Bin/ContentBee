/* Reading counts the way the platforms show them: "1,234", "1.2K", "3M", "12.5k", "1 234". English formats only
   (the drivers refuse other UI languages before they read numbers). */

const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };

/** "1.2K" → 1200, "3,456" → 3456, "1M" → 1000000; null when the text holds no count. */
export function parseCount(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = /(\d{1,3}(?:[,\s\u00a0\u202f]\d{3})+|\d+(?:\.\d+)?)\s*([kmb])?(?![a-z])/i.exec(text.trim());
  if (!m) return null;
  const digits = m[1].replace(/[,\s\u00a0\u202f]/g, "");
  const n = Number.parseFloat(digits);
  if (!Number.isFinite(n)) return null;
  const mult = m[2] ? SUFFIX[m[2].toLowerCase()] : 1;
  return Math.round(n * mult);
}

/** The first count a pattern captures (group 1) in a text, or null. */
export function countBy(text: string, pattern: RegExp): number | null {
  const m = pattern.exec(text);
  return m ? parseCount(m[1]) : null;
}
