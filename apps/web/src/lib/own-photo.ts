/* (I1, own images) The web's view of the image engine flag and of what a post still needs from the owner.
   The server says whether its image engine is on (`workspace.imageEngine`, from IMAGE_ENGINE_ENABLED); the mock and
   anything that doesn't say run with it off, like production. The rules themselves live in shared/rules/own-photo.ts. */
import { registry } from "@contentbee/shared/platforms/registry";
import { ownPhotosOf, photoWarnings, postMediaNeed, textPostNote, textPostPlan, type MediaNeed, type PhotoWarning } from "@contentbee/shared/rules/own-photo";
import type { ContentItem, Workspace } from "@contentbee/shared/types";

/** Whether the server's image engine makes images (off unless the server says it is on). */
export const imageEngineOn = (ws: Pick<Workspace, "imageEngine"> | null | undefined) => ws?.imageEngine === true;

const manifest = (id: Parameters<typeof registry.manifest>[0]) => registry.manifest(id);

/** What the post still needs from the owner (the server's word when it sent one). */
export function needOf(p: ContentItem, ws: Pick<Workspace, "imageEngine"> | null | undefined): MediaNeed | null {
  if (p.mediaNeed !== undefined) return p.mediaNeed ?? null;
  return postMediaNeed(p, imageEngineOn(ws), manifest);
}

/** Each platform's photo rules the post's photos don't meet (empty while the image engine is on). */
export function warningsOf(p: ContentItem, ws: Pick<Workspace, "imageEngine"> | null | undefined): PhotoWarning[] {
  if (imageEngineOn(ws)) return [];
  return photoWarnings(p.platforms, p.format, ownPhotosOf(p.media), manifest);
}

/** "Approve as text post": which platforms keep the post, and the sentence that says so. */
export function textPostOf(p: ContentItem): { ok: boolean; note: string; keep: string[]; skip: string[] } {
  const plan = textPostPlan(p.platforms, manifest);
  return { ok: plan.keep.length > 0, note: textPostNote(plan, (id) => manifest(id).name), keep: plan.keep, skip: plan.skip };
}
