/* Media (api.md §2.3, security.md §6, jobs.md §6): direct uploads to the object store and the checks after them.

   1. start: the type the browser claims and the size are checked, a `pending` row is made, and a presigned PUT
      (Content-Type in the signature, 10 minutes) is returned. The file never passes through the API.
   2. complete: the bytes are read back. The type comes from the content (magic bytes), the size is checked again,
      videos and photos are scanned (ClamAV when configured). (I1) A photo is kept exactly as uploaded: only its
      metadata is cut out of the file (EXIF place and camera, XMP, comments; the picture data stays byte for byte,
      packages/media/src/own-photo.ts), it must decode (bombs refused) and gets a thumbnail for the app. A logo (and,
      with IMAGE_ENGINE_ENABLED, a photo as before I1) is decoded and encoded again with sharp (EXIF gone, upright).
      Then `ready`, or `rejected` with the reason shown to the owner. The same file uploaded again is the first one.
   B5 runs step 2 in the request (images take well under a second); B7 moves it to the worker's `media` queue with
   the same functions. */
import { createHash } from "node:crypto";
import { uuidv7 } from "@contentbee/config";
import { mediaRepo, systemRepo, withSystem, withWorkspace, workspacesRepo, type ScopedTx } from "@contentbee/db";
import { keepAsUploaded, MediaGone, MediaRejected, platformVariant, processImage, publicLink, readOwnVideo, type Encoded } from "@contentbee/media";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import {
  EXT, MEDIA_RULES, PUBLIC_LINK_MINUTES, READ_URL_SECONDS, UPLOAD_URL_SECONDS, contentError, mediaError, sniffMime, storageKeys, type MediaKind,
} from "@contentbee/shared/rules/media";
import type { MediaAsset, ProductImage } from "@contentbee/shared/types";
import { HttpError } from "../errors";
import type { WorkspaceCtx } from "../plugins/contract";
import { audit, type ServiceDeps } from "./common";

type Row = mediaRepo.MediaRow;
const GONE = "That file no longer exists.";

/** Stable addresses for <img>: the API turns them into a short-lived signed URL (an <img> can't send X-Workspace). */
export const fileUrl = (ws: string, id: string, thumb = false) => `/v1/media/${id}/file?w=${ws}${thumb ? "&v=thumb" : ""}`;
/** (A7 browser test) A product photo's cut-out (kept next to the photo; served like its thumbnail). */
export const cutoutUrl = (ws: string, photoId: string) => `/v1/media/${photoId}/file?w=${ws}&v=cutout`;

export function toAsset(r: Row): MediaAsset {
  return {
    id: r.id,
    kind: r.kind as MediaAsset["kind"],
    status: r.status as MediaAsset["status"],
    name: r.name,
    mime: r.mime,
    bytes: r.bytes,
    width: r.width,
    height: r.height,
    src: fileUrl(r.workspaceId, r.id),
    thumb: fileUrl(r.workspaceId, r.id, true),
    rejectReason: r.rejectReason,
    createdAt: r.createdAt.toISOString(),
    ...(r.kind === "video" ? { seconds: r.durationMs != null ? Math.round(r.durationMs / 100) / 10 : null, codec: (r.info as { videoCodec?: string } | null)?.videoCodec ?? null } : {}),
  };
}

/** How a product or a post refers to a photo. */
export const toImageRef = (r: Row): ProductImage => ({ id: r.id, src: fileUrl(r.workspaceId, r.id), thumb: fileUrl(r.workspaceId, r.id, true), name: r.name, ...(r.width && r.height ? { width: r.width, height: r.height } : {}), ...(r.kind === "video" ? { kind: "video" as const, ...videoFacts(r) } : { bytes: r.bytes, mime: r.mime }) });

/** (V1) What FFmpeg read from an uploaded video (its length, size, type and codec), for the platform checks. */
function videoFacts(r: Row): { seconds?: number; bytes: number; mime: string; codec?: string } {
  const codec = (r.info as { videoCodec?: string } | null)?.videoCodec;
  return { ...(r.durationMs != null ? { seconds: Math.round(r.durationMs / 100) / 10 } : {}), bytes: r.bytes, mime: r.mime, ...(codec ? { codec } : {}) };
}

async function found(s: ScopedTx, id: string): Promise<Row> {
  const r = await mediaRepo.get(s, id);
  if (!r || r.parentId) throw new HttpError("not_found", GONE);
  return r;
}

export type StartInput = { kind: MediaKind; name: string; mime: string; bytes: number };

export async function start(deps: ServiceDeps, ctx: WorkspaceCtx, input: StartInput) {
  const problem = mediaError(input.kind, { type: input.mime, size: input.bytes });
  if (problem) throw new HttpError("invalid", problem, { file: input.bytes > MEDIA_RULES[input.kind].maxBytes ? "too_big" : "type" });
  const id = uuidv7();
  const key = storageKeys.upload(ctx.workspaceId, id);
  const row = await withWorkspace(deps.db, ctx.workspaceId, (s) =>
    mediaRepo.create(s, { id, kind: input.kind, source: "upload", storageKey: key, name: input.name, mime: input.mime, bytes: input.bytes, status: "pending", createdBy: ctx.member.id }),
  );
  const put = await deps.store.presignPut(key, { mime: input.mime, expiresIn: UPLOAD_URL_SECONDS });
  return {
    media: toAsset(row),
    upload: { url: put.url, method: "PUT" as const, headers: put.headers, expiresAt: new Date(Date.now() + UPLOAD_URL_SECONDS * 1000).toISOString() },
  };
}

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export async function complete(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<MediaAsset> {
  const ws = ctx.workspaceId;
  const row = await withWorkspace(deps.db, ws, (s) => found(s, id));
  if (row.status === "ready" || row.status === "scanning") return toAsset(row); // a second call (double click, retry)
  if (row.status === "rejected") throw new HttpError("invalid", row.rejectReason ?? "This file can't be used.");

  // Only one call processes a file.
  const claimed = await withWorkspace(deps.db, ws, (s) => mediaRepo.claim(s, id, "pending", "scanning"));
  if (!claimed) return toAsset((await withWorkspace(deps.db, ws, (s) => mediaRepo.get(s, id))) ?? row);

  const rawKey = row.storageKey;
  const kind = row.kind as MediaKind;
  const reject = async (reason: string): Promise<never> => {
    await withWorkspace(deps.db, ws, (s) => mediaRepo.update(s, id, { status: "rejected", rejectReason: reason }));
    await deps.store.delete([rawKey]).catch(() => {});
    throw new HttpError("invalid", reason, { file: "rejected" });
  };

  try {
    const head = await deps.store.head(rawKey);
    if (!head) {
      // The PUT hasn't arrived (or failed): the owner can try the upload again with the same link while it lasts.
      await withWorkspace(deps.db, ws, (s) => mediaRepo.update(s, id, { status: "pending" }));
      throw new HttpError("invalid", "We didn't receive the file. Please try again.", { file: "missing" });
    }
    const early = contentError(kind, sniffMime((await deps.store.getRange(rawKey, 4096)) ?? Buffer.alloc(0)), head.bytes);
    if (early) return await reject(early);

    const body = await deps.store.get(rawKey);
    if (!body) return await reject("We didn't receive the file. Please try again.");
    const mime = sniffMime(body)!;
    const late = contentError(kind, mime, body.length); // the object could have been replaced in between
    if (late) return await reject(late);

    const hash = sha256(body);
    const twin = await withWorkspace(deps.db, ws, (s) => mediaRepo.findDuplicate(s, hash, id));
    if (twin && twin.status === "ready" && twin.kind === kind) {
      // The same file again: keep the first one.
      await withWorkspace(deps.db, ws, (s) => mediaRepo.update(s, id, { status: "rejected", rejectReason: "duplicate", deletedAt: deps.clock.now() }));
      await deps.store.delete([rawKey]);
      return toAsset(twin);
    }

    let ready: Row | null;
    if (kind === "video") {
      if (deps.scanner.enabled) {
        const result = await deps.scanner.scan(body);
        if (!result.clean) return await reject("This file didn't pass the virus check, so it was deleted.");
      }
      // (V1) Videos are kept as uploaded: FFmpeg reads their length, size and codecs (for the platform checks) and
      // takes a cover frame as the thumbnail. Nothing about the video itself changes.
      const read = await readOwnVideo(body);
      const thumbId = uuidv7();
      const thumbKey = storageKeys.media(ws, thumbId, EXT[read.cover.mime] ?? "webp");
      await deps.store.put(thumbKey, read.cover.body, read.cover.mime);
      const { info } = read;
      ready = await withWorkspace(deps.db, ws, async (s) => {
        await mediaRepo.create(s, { id: thumbId, kind, source: "derived", parentId: id, purpose: "thumb", storageKey: thumbKey, name: row.name, mime: read.cover.mime, bytes: read.cover.body.length, width: read.cover.width, height: read.cover.height, status: "ready", createdBy: row.createdBy });
        return mediaRepo.update(s, id, { status: "ready", mime, bytes: body.length, sha256: hash, width: info.width, height: info.height, durationMs: Math.round(info.seconds * 1000), info: { videoCodec: info.videoCodec, audioCodec: info.audioCodec, rotation: info.rotation } });
      });
    } else {
      // (I1) photos are scanned like videos (a logo is re-made by sharp below, so nothing of the upload survives)
      if (kind === "image" && deps.scanner.enabled) {
        const result = await deps.scanner.scan(body);
        if (!result.clean) return await reject("This file didn't pass the virus check, so it was deleted.");
      }
      // (I1) a photo is kept as uploaded (metadata removed only); a logo is made fit for the brand kit
      const out = kind === "image" && !deps.imageEngine ? await keepAsUploaded(body) : await processImage(body, kind);
      const key = storageKeys.media(ws, id, EXT[out.main.mime]);
      const thumbId = uuidv7();
      const thumbKey = storageKeys.media(ws, thumbId, EXT[out.thumb.mime]);
      await deps.store.put(key, out.main.body, out.main.mime);
      await deps.store.put(thumbKey, out.thumb.body, out.thumb.mime);
      ready = await withWorkspace(deps.db, ws, async (s) => {
        await mediaRepo.create(s, { id: thumbId, kind, source: "derived", parentId: id, purpose: "thumb", storageKey: thumbKey, name: row.name, ...dims(out.thumb), status: "ready", createdBy: row.createdBy });
        return mediaRepo.update(s, id, { status: "ready", storageKey: key, ...dims(out.main), sha256: hash });
      });
      await deps.store.delete([rawKey]);
    }
    return toAsset(ready!);
  } catch (e) {
    if (e instanceof MediaRejected) return reject(e.message);
    if (!(e instanceof HttpError)) {
      // Our problem (storage down, a bug): the file goes back to pending so "complete" can be tried again.
      await withWorkspace(deps.db, ws, (s) => mediaRepo.update(s, id, { status: "pending" })).catch(() => {});
    }
    throw e;
  }
}

const dims = (e: Encoded) => ({ mime: e.mime, bytes: e.body.length, width: e.width, height: e.height });

export function get(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<MediaAsset> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => toAsset(await found(s, id)));
}

export function list(deps: ServiceDeps, ctx: WorkspaceCtx, q: { kind?: MediaKind; limit?: number }): Promise<MediaAsset[]> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => (await mediaRepo.listReady(s, q)).map(toAsset));
}

export function remove(deps: ServiceDeps, ctx: WorkspaceCtx, id: string): Promise<{ id: string }> {
  return withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const r = await found(s, id);
    const kit = await workspacesRepo.brandKit(s);
    if (kit && (kit.logoMediaId === id || kit.logoDarkMediaId === id)) throw new HttpError("conflict", "This is your logo. Choose another logo in the brand kit first.");
    await mediaRepo.softDelete(s, id, deps.clock.now());
    await audit(s, ctx, "media.removed", `Removed the file “${r.name || "untitled"}”`, { type: "media", id });
    return { id };
  });
}

/** Where the browser should read a file from now (a signed URL for a few minutes). */
export async function signedFile(deps: ServiceDeps, ctx: WorkspaceCtx, id: string, variant?: "thumb" | "cutout"): Promise<string> {
  const row = await withWorkspace(deps.db, ctx.workspaceId, async (s) => {
    const r = await found(s, id);
    if (r.status !== "ready") throw new HttpError("not_found", "This file isn't ready.");
    if (variant === "cutout") {
      const cut = await mediaRepo.derived(s, r.id, "cutout");
      if (!cut) throw new HttpError("not_found", "This photo has no cut-out yet.");
      return cut;
    }
    return (variant === "thumb" && (await mediaRepo.derived(s, r.id, "thumb"))) || r;
  });
  return deps.store.presignGet(row.storageKey, { expiresIn: READ_URL_SECONDS, filename: row.name || undefined });
}

/** The photos a product or post may use: ready originals of this workspace, in the order given. Anything else is refused.
 *  `videos` (BT1): a short video counts too (a software business's plan or feature may be shown in one). */
export async function readyImages(s: ScopedTx, ids: string[], o: { videos?: boolean } = {}): Promise<Row[]> {
  const unique = [...new Set(ids)];
  const rows = await mediaRepo.getMany(s, unique);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = unique.map((id) => byId.get(id));
  if (out.some((r) => !r || r.status !== "ready" || r.parentId || (r.kind === "video" && !o.videos))) {
    throw new HttpError("invalid", o.videos ? "A file isn't ready yet or was removed. Upload it again." : "A photo isn't ready yet or was removed. Upload it again.", { images: "not_ready" });
  }
  return out as Row[];
}

/* ---------- for publishing (B7/B8): temporary public links and platform copies ---------- */

/** A public link a platform can pull the file from while it lasts (architecture §15). Only the token's hash is stored. */
export async function createPublicLink(deps: ServiceDeps, workspaceId: string, mediaId: string, purpose = "publish", minutes = PUBLIC_LINK_MINUTES) {
  return publicLink(linkDeps(deps), workspaceId, mediaId, purpose, minutes).catch(asHttp);
}

const linkDeps = (deps: ServiceDeps) => ({ db: deps.db, store: deps.store, clock: deps.clock, appOrigin: deps.appOrigin });
const asHttp = (err: unknown): never => {
  if (err instanceof MediaGone) throw new HttpError("not_found", err.message);
  if (err instanceof MediaRejected) throw new HttpError("invalid", err.message);
  throw err;
};

/** Follows a public link: a signed storage URL while it lasts, then not_found. With `publicMediaStream` (a tunnel
 *  to a local stack, whose storage the platform can't reach) the file itself is sent. */
export async function publicFile(deps: ServiceDeps, token: string): Promise<string | { body: Buffer; mime: string }> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new HttpError("not_found", "This link has expired.");
  const hit = await withSystem(deps.db, (s) => systemRepo.mediaLinkByTokenHash(s, sha256(Buffer.from(token)), deps.clock.now()));
  if (!hit) throw new HttpError("not_found", "This link has expired.");
  if (deps.publicMediaStream) {
    const body = await deps.store.get(hit.storageKey);
    if (!body) throw new HttpError("not_found", "This link has expired.");
    return { body, mime: hit.mime };
  }
  return deps.store.presignGet(hit.storageKey, { expiresIn: 5 * 60 });
}

/** A copy of an image for one platform (ratio, type and size from its manifest), made once and kept as a derived file. */
export async function variantFor(deps: ServiceDeps, workspaceId: string, mediaId: string, platform: PlatformId): Promise<MediaAsset> {
  return toAsset(await platformVariant(linkDeps(deps), workspaceId, mediaId, platform).catch(asHttp));
}
