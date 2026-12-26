"use client";
/* Studio media picker: upload a photo or pick one from the workspace's library (uploads and product photos).
   Uploads go through api.media (real API: straight to storage, then checked and re-encoded on the server).
   (V1) With `videos`, the owner's own video too (MP4, MOV or WebM): stored as uploaded, read by FFmpeg on the server
   for its length, shape and codec, with a cover frame. ContentBee never edits it. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ImageIcon, Images, Play, Upload } from "lucide-react";
import { cn } from "cn";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useKind } from "@/lib/kind";
import { stillOf } from "@/lib/product-art";
import { BRAND } from "@contentbee/shared/brand";
import { MEDIA_RULES, mediaError } from "@contentbee/shared/rules/media";
import type { MediaAsset, ProductImage } from "@contentbee/shared/types";

const LIBRARY = ["media", "library"] as const;
export const toImageRef = (m: MediaAsset): ProductImage => ({
  id: m.id, src: m.src, thumb: m.thumb, name: m.name, ...(m.width && m.height ? { width: m.width, height: m.height } : {}),
  // (I1) a photo's size and type too: the editor checks it against each platform before saving
  ...(m.kind === "video" ? { kind: "video" as const, bytes: m.bytes, mime: m.mime, ...(m.seconds ? { seconds: m.seconds } : {}), ...(m.codec ? { codec: m.codec } : {}) } : { bytes: m.bytes, mime: m.mime }),
});

/** "Upload" and "Library" buttons. `onPick` gets the chosen photo (or, with `videos`, the owner's video). */
export function MediaPicker({ onPick, disabled, videos = false, label }: { onPick: (img: ProductImage) => void; disabled?: boolean; videos?: boolean; label?: string }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const upload = async (file?: File | null) => {
    if (!file) return;
    const kind = videos && file.type.startsWith("video/") ? "video" : "image";
    const bad = mediaError(kind, { type: file.type, size: file.size });
    if (bad) return void toast.error(kind === "image" && videos ? `Use a JPG, PNG or WebP photo, or an MP4, MOV or WebM video.` : bad);
    setBusy(true);
    try {
      const m = await api.media.upload(file, kind);
      void qc.invalidateQueries({ queryKey: LIBRARY });
      onPick(toImageRef(m));
      if (kind === "video") toast("Video added", { description: `${BRAND.name} checks it for each platform and posts it as it is.`, icon: <Check className="size-4" /> });
      // (I1) the owner's photo goes out exactly as uploaded (only its metadata is removed)
      else toast("Photo added", { description: `${BRAND.name} posts it exactly as you uploaded it.`, icon: <Check className="size-4" /> });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input ref={input} type="file" accept={[...MEDIA_RULES.image.mimes, ...(videos ? MEDIA_RULES.video.mimes : [])].join(",")} className="sr-only" tabIndex={-1} aria-label={videos ? "Photo or video to upload" : "Photo to upload"} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      <Button size="sm" variant="quiet" disabled={disabled} loading={busy} onClick={() => input.current?.click()}><Upload aria-hidden />{label ?? "Upload"}</Button>
      <Button size="sm" variant="quiet" disabled={disabled} onClick={() => setOpen(true)}><Images aria-hidden />Library</Button>
      <LibraryDialog open={open} onOpenChange={setOpen} videos={videos} onPick={(img) => { onPick(img); setOpen(false); }} />
    </>
  );
}

function LibraryDialog({ open, onOpenChange, onPick, videos }: { open: boolean; onOpenChange: (o: boolean) => void; onPick: (img: ProductImage) => void; videos?: boolean }) {
  const lib = useQuery({ queryKey: [...LIBRARY, videos ? "all" : "image"], queryFn: async () => [...(await api.media.list("image")), ...(videos ? await api.media.list("video") : [])], enabled: open });
  const products = useQuery({ queryKey: ["media", "product-photos"], queryFn: () => api.products.list(), enabled: open });
  const { library, libraryEmpty } = useKind().words.post;
  const [pick, setPick] = useState<ProductImage | null>(null);
  // Uploaded files first, then product photos that aren't in the list already.
  const seen = new Set<string>();
  // (BT1) a plan's or feature's short video only where a post may take a video
  const items: ProductImage[] = [...(lib.data ?? []).map(toImageRef), ...(products.data ?? []).flatMap((p) => p.images ?? [])].filter((im) => !!im.src && (videos || im.kind !== "video") && !seen.has(im.id) && !!seen.add(im.id));
  const loading = lib.isPending || products.isPending;

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setPick(null); }}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{videos ? "Your photos and videos" : "Your photos"}</DialogTitle>
          <DialogDescription>{videos ? `Photos and videos you uploaded, and ${library}.` : `Photos you uploaded and ${library}.`}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}</div>
        ) : lib.isError ? (
          <p className="text-sm text-danger-ink" role="alert">{lib.error.message}</p>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-md bg-sunken px-4 py-10 text-center">
            <ImageIcon className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-sm font-semibold">No photos yet</p>
            <p className="text-xs text-muted-foreground">Upload a photo, or {libraryEmpty} in the business brain.</p>
          </div>
        ) : (
          <div role="radiogroup" aria-label="Photos" className="grid max-h-[50vh] grid-cols-3 gap-2.5 overflow-y-auto p-0.5 sm:grid-cols-4">
            {items.map((im) => (
              <button key={im.id} type="button" role="radio" aria-checked={pick?.id === im.id} aria-label={im.name || (im.kind === "video" ? "Video" : "Photo")} onClick={() => setPick(im)} onDoubleClick={() => onPick(im)}
                className={cn("relative aspect-square overflow-hidden rounded-md border-2", pick?.id === im.id ? "border-brand-strong shadow-glow" : "border-transparent hover:border-line-strong")}>
                {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded photo (signed address) */}
                {(im.kind !== "video" || stillOf(im)) && <img src={im.thumb ?? im.src ?? ""} alt="" className="size-full object-cover" loading="lazy" />}
                {im.kind === "video" && <span className="absolute bottom-1.5 left-1.5 grid size-5 place-items-center rounded-full bg-black/60 text-white"><Play className="size-3 fill-current" aria-hidden /><span className="sr-only">Video</span></span>}
                {pick?.id === im.id && <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-brand text-brand-on"><Check className="size-3.5" aria-hidden /></span>}
              </button>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!pick} onClick={() => pick && onPick(pick)}>{pick?.kind === "video" ? "Use this video" : "Use this photo"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
