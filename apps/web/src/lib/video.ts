/* The video studio's options when the engine is off (A8 re-test 3): with a file made before it was turned off, the
   video can't change any more, so its options are locked and nothing says "Re-render to apply"; without a file the
   options change the scene preview only, and the line next to "Saved" says so. */

export type StudioEditing = {
  /** The options (template, text style, music, subtitles) can't be changed. */
  locked: boolean;
  /** Why, for the options' tooltip and screen readers. */
  why: string | null;
  /** The line next to the cloud icon. */
  saved: string;
};

export const ENGINE_OFF_LOCKED = "Video making is off here, so this video can't change. It can still go on the post.";

export function studioEditing(o: { engine?: "on" | "off"; hasFile: boolean; stale: boolean }): StudioEditing {
  if (o.engine === "off" && o.hasFile) return { locked: true, why: ENGINE_OFF_LOCKED, saved: "Saved" };
  if (o.engine === "off") return { locked: false, why: null, saved: "Saved · Preview only: video making is off here" };
  return { locked: false, why: null, saved: o.stale ? "Saved · Re-render to apply" : "Saved" };
}
