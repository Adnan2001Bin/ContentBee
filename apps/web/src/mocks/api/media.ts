/* Mock media (B5 has the real one): same names as the real API (`api.media.upload` etc.). The demo has no storage, so
   an upload is read in the browser into a small copy kept in the demo database. Type and size are checked with the
   same rules the server uses (shared/rules/media). */
import { mediaError, type MediaKind } from "@contentbee/shared/rules/media";
import type { MediaAsset } from "@contentbee/shared/types";
import { getDb, nextId } from "../state";
import { ApiError, authWrite, read, write } from "./core";

/** The demo keeps only the newest files (they live in localStorage). */
const KEEP = 24;

/** A small copy of an image, read in the browser (the demo's "storage"). */
async function readSmall(file: File, kind: MediaKind): Promise<{ src: string; width: number | null; height: number | null }> {
  // No real browser (unit tests in jsdom can't decode images) or a video: keep a link to the file itself.
  const noDecoder = typeof document === "undefined" || /jsdom/i.test(typeof navigator === "undefined" ? "" : navigator.userAgent);
  if (noDecoder || kind === "video") return { src: typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "", width: null, height: null };
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new ApiError("This file doesn't look like an image.", "invalid"));
      i.src = url;
    });
    const w = img.naturalWidth || 256;
    const h = img.naturalHeight || 256;
    const s = Math.min(1, 640 / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    const ctx = c.getContext("2d");
    if (!ctx) throw new ApiError("We couldn't open this image.", "invalid");
    if (kind === "image") {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return { src: kind === "logo" ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.8), width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const mediaApi = {
  /** Uploads one file and checks it (real API: straight to storage, then type from the bytes, scan, re-encode). */
  upload: (file: File, kind: MediaKind) =>
    authWrite(async () => {
      const problem = mediaError(kind, { type: file.type, size: file.size });
      if (problem) throw new ApiError(problem, "invalid");
      const small = await readSmall(file, kind);
      const asset: MediaAsset = {
        id: nextId("md"),
        kind,
        status: "ready",
        name: file.name,
        mime: kind === "logo" ? "image/png" : file.type,
        bytes: file.size,
        width: small.width,
        height: small.height,
        src: small.src,
        thumb: small.src,
        rejectReason: null,
        createdAt: new Date(getDb().nowMs).toISOString(),
      };
      const db = getDb();
      db.media = [asset, ...(db.media ?? [])].slice(0, KEEP);
      return asset;
    }, "The upload didn't go through. Check your connection and try again."),
  get: (id: string) =>
    read("page", () => {
      const m = (getDb().media ?? []).find((x) => x.id === id);
      if (!m) throw new ApiError("That file no longer exists.", "not_found");
      return m;
    }, () => {
      throw new ApiError("That file no longer exists.", "not_found");
    }),
  /** The library: ready files, newest first. */
  list: (kind?: MediaKind) => read("page", () => (getDb().media ?? []).filter((m) => m.status === "ready" && (!kind || m.kind === kind)), () => []),
  remove: (id: string) =>
    write(() => {
      const db = getDb();
      if (!(db.media ?? []).some((m) => m.id === id)) throw new ApiError("That file no longer exists.", "not_found");
      db.media = (db.media ?? []).filter((m) => m.id !== id);
      return { id };
    }),
};
