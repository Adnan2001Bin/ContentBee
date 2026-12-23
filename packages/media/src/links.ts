/* Files for platforms that pull media (B8, architecture §15): a copy in the platform's ratio, type and size (made once
   and kept as a derived file), and a short-lived public link to it. Only the link token's hash is stored. Used by the
   worker's publish job (Prepare) and by the API. */
import { createHash, randomBytes } from "node:crypto";
import type { Clock } from "@contentbee/config";
import { uuidv7 } from "@contentbee/config";
import { mediaRepo, withWorkspace, type Db } from "@contentbee/db";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { EXT, MB, PUBLIC_LINK_MINUTES, closestRatio, storageKeys } from "@contentbee/shared/rules/media";
import { imageVariant, MediaRejected } from "./process";
import type { ObjectStore } from "./store";

export type MediaLinkDeps = { db: Db; store: ObjectStore; clock: Clock; appOrigin: string };
type Row = mediaRepo.MediaRow;

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** The longest side of the Retry "Smaller image" copy. */
export const SMALLER_EDGE = 1080;

export class MediaGone extends Error {
  constructor(message = "That file no longer exists.") {
    super(message);
    this.name = "MediaGone";
  }
}

/** A public link to a ready file (30 minutes by default). */
export async function publicLink(d: MediaLinkDeps, workspaceId: string, mediaId: string, purpose = "publish", minutes = PUBLIC_LINK_MINUTES) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(d.clock.now().getTime() + minutes * 60_000);
  await withWorkspace(d.db, workspaceId, async (s) => {
    const r = await mediaRepo.get(s, mediaId);
    if (!r || r.status !== "ready") throw new MediaGone("This file isn't ready.");
    await mediaRepo.createLink(s, { tokenHash: sha256(Buffer.from(token)), mediaId, purpose, expiresAt });
  });
  return { url: `${d.appOrigin}/v1/public/media/${token}`, expiresAt };
}

/** The image as one platform should get it: cropped to the closest ratio the manifest allows, in a type it takes and
 *  under its size limit (`smaller` = longest side 1080 px). Made once per purpose and kept. */
export async function platformVariant(d: MediaLinkDeps, workspaceId: string, mediaId: string, platform: string, smaller = false): Promise<Row> {
  const rule = registry.manifest(platform as PlatformId).media.image;
  if (!rule) throw new MediaRejected(`${registry.manifest(platform as PlatformId).name} doesn't take images.`);
  const src = await withWorkspace(d.db, workspaceId, (s) => mediaRepo.get(s, mediaId));
  if (!src || src.parentId) throw new MediaGone();
  if (src.status !== "ready" || src.kind === "video" || !src.width || !src.height) throw new MediaRejected("This file isn't a ready image.");
  const ratio = closestRatio(src.width, src.height, rule.ratios);
  const purpose = `${platform}_${ratio.replace(/[:.]/g, "x")}${smaller ? "_small" : ""}`;
  const have = await withWorkspace(d.db, workspaceId, (s) => mediaRepo.derived(s, mediaId, purpose));
  if (have) return have;
  const body = await d.store.get(src.storageKey);
  if (!body) throw new MediaGone();
  const out = await imageVariant(body, { ratio, types: rule.types, maxBytes: rule.maxMB * MB, ...(smaller ? { maxEdge: SMALLER_EDGE } : {}) });
  const id = uuidv7();
  const key = storageKeys.media(workspaceId, id, EXT[out.mime]);
  await d.store.put(key, out.body, out.mime);
  return withWorkspace(d.db, workspaceId, (s) =>
    mediaRepo.create(s, { id, kind: src.kind, source: "derived", parentId: mediaId, purpose, storageKey: key, name: src.name, mime: out.mime, bytes: out.body.length, width: out.width, height: out.height, status: "ready", createdBy: src.createdBy }),
  );
}

/** The engine's MediaLinks: videos go as they are (V1). (I1) `asUploaded` (the image engine is off, the default):
 *  photos go as they are too, the stored file byte for byte (never cropped, resized or re-encoded; "Smaller image"
 *  doesn't exist); the platform's rules were checked before publishing. Otherwise (A7) images go as the platform's
 *  copy (cropped to its closest ratio, its type and size). */
export function createMediaLinks(d: MediaLinkDeps, o: { asUploaded?: boolean } = {}) {
  return {
    async url(workspaceId: string, mediaId: string, platform: string, opts: { smaller: boolean }) {
      const src = await withWorkspace(d.db, workspaceId, (s) => mediaRepo.get(s, mediaId));
      if (!src) throw new MediaGone();
      if (o.asUploaded && (src.parentId || src.status !== "ready")) throw new MediaGone("This photo isn't ready.");
      const target = o.asUploaded || src.kind === "video" || !registry.manifest(platform as PlatformId).media.image ? src : await platformVariant(d, workspaceId, mediaId, platform, opts.smaller);
      return (await publicLink(d, workspaceId, target.id, `publish_${platform}`)).url;
    },
  };
}
