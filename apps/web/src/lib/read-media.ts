/* What the browser reads from a file the owner adds before it is uploaded: a small copy to show at once, its main colour
   and, for a short video (BT1), the cover frame. The server reads the stored file itself; this is only for the screen
   (and for the demo, which has no storage). */
import { extractColors } from "@contentbee/shared/rules/brand-colors";
import { productColor } from "@contentbee/shared/rules/product-ai";

/** `still`: a small JPEG copy (a video: its cover frame, null when the browser can't make one). `url`: a video's own
 *  address, good while the page is open. */
export type FileRead = { still: string | null; color: string | null; url?: string };

type Drawable = { source: CanvasImageSource; width: number; height: number };

/** A copy of at most `max` pixels on its longer side, and the picture's main colour. */
function copyOf({ source, width, height }: Drawable, max: number): { still: string; color: string | null } {
  const s = Math.min(1, max / Math.max(width, height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width * s));
  c.height = Math.max(1, Math.round(height * s));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const small = document.createElement("canvas");
  small.width = small.height = 48;
  const sctx = small.getContext("2d", { willReadFrequently: true });
  let color: string | null = null;
  if (sctx) {
    sctx.imageSmoothingEnabled = false;
    sctx.drawImage(c, 0, 0, 48, 48);
    color = productColor(extractColors(sctx.getImageData(0, 0, 48, 48).data, 4));
  }
  return { still: c.toDataURL("image/jpeg", 0.82), color };
}

/** Reads a photo: a small copy (kept with the setup's draft) and its main colour. */
export async function readPhoto(file: File): Promise<FileRead> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error("We couldn't open this photo."));
      i.src = url;
    });
    return copyOf({ source: img, width: img.naturalWidth, height: img.naturalHeight }, 480);
  } catch {
    throw new Error("We couldn't open this photo.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Reads a short video: its cover frame and main colour. A video the browser can't play (another codec) still uploads:
 *  the server reads it, and the screen shows it without a cover until then. */
export async function readClip(file: File): Promise<FileRead> {
  const url = URL.createObjectURL(file);
  const v = document.createElement("video");
  v.muted = true;
  v.preload = "auto";
  try {
    await new Promise<void>((ok, fail) => {
      v.onloadeddata = () => ok();
      v.onerror = () => fail(new Error("no video"));
      window.setTimeout(() => fail(new Error("too slow")), 8000);
      v.src = url;
    });
    if (Number.isFinite(v.duration) && v.duration > 2) {
      v.currentTime = 1;
      await new Promise<void>((ok) => {
        v.onseeked = () => ok();
        window.setTimeout(ok, 1500);
      });
    }
    return { ...copyOf({ source: v, width: v.videoWidth || 480, height: v.videoHeight || 480 }, 480), url };
  } catch {
    return { still: null, color: null, url };
  }
}

/** Reads any file that may show a product (see shared `fileTypes`). */
export const readFile = (file: File): Promise<FileRead> => (file.type.startsWith("video/") ? readClip(file) : readPhoto(file));
