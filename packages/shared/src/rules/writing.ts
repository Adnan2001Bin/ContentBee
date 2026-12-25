/* (LI1) Platforms with their own way of writing (the manifest's `writing`): longer texts in another tone, written in the
   same AI call as the others. Everything that handles a post's texts asks here, so no platform is named anywhere: the
   writer and the reviewer (their prompts), an edit in the editor, and the Telegram chat. A change typed in the chat is
   made on the text it shows and saved on every platform version; a platform with its own way of writing keeps a text of
   its own, so the same change is made on that one too. Pure functions. */
import type { PlatformId } from "../platforms/types";
import { registry } from "../platforms/registry";

export type OwnWriting = { id: PlatformId; name: string; tone: string };

/** The platforms among these with their own way of writing, and how. None = everything stays as for any other post. */
export const ownWriting = (platforms: readonly string[]): OwnWriting[] =>
  [...new Set(platforms)].flatMap((id) => {
    const m = registry.has(id) ? registry.manifest(id) : null;
    return m?.writing ? [{ id: m.id, name: m.name, tone: m.writing.tone }] : [];
  });

/** One platform version's words, per caption language. */
export type VersionTexts = { platform: PlatformId; captions: Readonly<Record<string, string>> };
/** A post's words per platform version (a version without its own has the post's). */
export const versionTexts = (p: { platforms: readonly PlatformId[]; captions: Readonly<Record<string, string>>; versions?: Partial<Record<PlatformId, { captions: Readonly<Record<string, string>> }>> | null }): VersionTexts[] =>
  p.platforms.map((platform) => ({ platform, captions: p.versions?.[platform]?.captions ?? p.captions }));
/** Platform versions that share one text. */
export type TextGroup = { platforms: PlatformId[]; text: string };

/** The versions that share a text in one language, for a change made once per text. The first group holds the text the
 *  chat shows (the first version's). As before, the usual platforms go together even when their texts differ a little;
 *  one with its own way of writing stands alone, unless its text is the shown one (or it has none yet). */
export function textGroups(versions: readonly VersionTexts[], lang: string): TextGroup[] {
  const own = new Set(ownWriting(versions.map((v) => v.platform)).map((w) => w.id));
  const groups = new Map<string, TextGroup>();
  let first: TextGroup | null = null;
  for (const v of versions) {
    const text = v.captions[lang] ?? "";
    const way = own.has(v.platform) ? v.platform : "";
    const g: TextGroup | undefined = first && (!text.trim() || text.trim() === first.text.trim()) ? first : groups.get(way);
    if (g) g.platforms.push(v.platform);
    else {
      const made: TextGroup = { platforms: [v.platform], text };
      groups.set(way, made);
      first ??= made;
    }
  }
  return [...groups.values()];
}

/** The texts of a post besides the one shown, with their platforms (a Telegram preview shows them too: the person
 *  approves what goes out). None unless a platform on the post has its own way of writing. */
export const otherTexts = (versions: readonly VersionTexts[], lang: string): TextGroup[] => textGroups(versions, lang).slice(1).filter((g) => g.text.trim());

/* ---------- Undo in the chat ---------- */

/** What Undo needs to give every version back what it had: the shown version's texts by language and, for a version
 *  whose texts were others, its own under "platform/language". */
export function undoTexts(versions: readonly VersionTexts[]): Record<string, string> {
  const shown = versions[0]?.captions ?? {};
  const out: Record<string, string> = { ...shown };
  for (const v of versions.slice(1)) {
    const langs = [...new Set([...Object.keys(shown), ...Object.keys(v.captions)])];
    if (langs.some((l) => (v.captions[l] ?? "") !== (shown[l] ?? ""))) for (const [l, text] of Object.entries(v.captions)) out[`${v.platform}/${l}`] = text;
  }
  return out;
}

/** One version's texts from an `undoTexts` (one stored before LI1 has the shown texts only: every version gets them). */
export function undoneTexts(undo: Readonly<Record<string, string>>, platform: string): Record<string, string> {
  const own = Object.entries(undo).filter(([k]) => k.startsWith(`${platform}/`));
  return Object.fromEntries(own.length ? own.map(([k, text]) => [k.slice(platform.length + 1), text]) : Object.entries(undo).filter(([k]) => !k.includes("/")));
}
