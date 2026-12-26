"use client";
/* (A8 browser test) A post's video wherever the post shows big (editor, previews, the calendar sheet, approvals): the
   real file with its cover as the poster, muted and inline, played with the controls. Thumbnails use the cover (studioArt).
   (V1) Usually the owner's own uploaded video: ContentBee doesn't make videos (the video maker is switched off).
   (A8 re-test) The post's video is the render in use; a newer one is offered with NewVideoReady. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Clapperboard } from "lucide-react";
import { cn } from "cn";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { BRAND } from "@contentbee/shared/brand";
import type { ContentItem } from "@contentbee/shared/types";
import { videoInUse } from "@contentbee/shared/rules/posts";
import { durationText, shapeName } from "@contentbee/shared/rules/own-video";
import type { VideoOutput } from "@contentbee/shared/rules/video";

/** A video to play wherever the post shows big: (V1) the owner's own uploaded video, or (A8, only made with the
 *  video maker switched on) the engine's render the post uses. `own`: the owner's file, posted as uploaded. */
export type PlayableVideo = { src: string; coverSrc?: string; mediaId: string; label: string; width?: number; height?: number; seconds?: number; own: boolean; failed: boolean };

/** The video the post uses, with a file to play; else null. */
export function postVideo(p: Partial<Pick<ContentItem, "media" | "video">>): PlayableVideo | null {
  const v = videoInUse({ media: p.media, video: p.video });
  if (v?.src) return { src: v.src, ...(v.coverSrc ? { coverSrc: v.coverSrc } : {}), mediaId: v.mediaId, label: v.label, width: v.width, height: v.height, seconds: v.seconds, own: false, failed: v.check?.status === "fail" };
  const own = p.media?.find((m) => m.kind === "video");
  if (!own?.src) return null;
  return {
    src: own.src,
    ...(own.thumb ? { coverSrc: own.thumb } : {}),
    mediaId: own.id,
    label: `Your own video${own.seconds ? ` · ${durationText(own.seconds)}` : ""}${own.width && own.height ? ` · ${shapeName(own.width, own.height)}` : ""}. ${BRAND.name} posts it as you uploaded it.`,
    ...(own.width ? { width: own.width } : {}),
    ...(own.height ? { height: own.height } : {}),
    ...(own.seconds ? { seconds: own.seconds } : {}),
    own: true,
    failed: false,
  };
}

export function PostVideo({ video, label = "Post video", className, style }: { video: { src?: string; coverSrc?: string; mediaId: string }; label?: string; className?: string; style?: React.CSSProperties }) {
  return (
    <video
      key={video.mediaId}
      src={video.src}
      poster={video.coverSrc}
      controls
      muted
      playsInline
      preload="none"
      aria-label={label}
      data-testid="post-video"
      className={cn("bg-black object-contain", className)}
      style={style}
    />
  );
}

/** (A8 re-test) A newer render than the post's video ("New video" made it): the post keeps its video until a person
 *  uses the new one; "Keep the current one" throws the new one away on the server, so every page agrees. */
export function NewVideoReady({ postId, video, canEdit, onDone }: { postId: string; video: Pick<VideoOutput, "src" | "coverSrc" | "mediaId" | "label">; canEdit: boolean; onDone?: () => void }) {
  const qc = useQueryClient();
  const done = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ["posts"] });
    void qc.invalidateQueries({ queryKey: ["post", postId] });
    void qc.invalidateQueries({ queryKey: ["video", postId] });
    onDone?.();
    toast(msg, { icon: <Clapperboard className="size-4" /> });
  };
  const use = useMutation({ mutationFn: () => api.video.use(postId), onSuccess: () => done("The new video is on the post"), onError: (e) => toast.error(e.message) });
  const keep = useMutation({ mutationFn: () => api.video.keep(postId), onSuccess: () => done("Kept the current video"), onError: (e) => toast.error(e.message) });
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-md bg-sunken p-3.5" role="status" aria-live="polite" aria-label="New video" data-testid="new-video-ready">
      <span className="text-sm font-semibold">New video ready: use it?</span>
      <span className="text-xs text-muted-foreground">The post keeps its current video until you use the new one.</span>
      {video.src && <PostVideo video={video} label="The new video" className="mx-auto aspect-[9/16] w-full max-w-[220px] rounded-md" />}
      <span className="text-xs text-muted-foreground">{video.label}</span>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => use.mutate()} loading={use.isPending} disabled={keep.isPending}><Check aria-hidden />Use the new video</Button>
          <Button size="sm" variant="ghost" onClick={() => keep.mutate()} loading={keep.isPending} disabled={use.isPending}>Keep the current one</Button>
        </div>
      )}
    </div>
  );
}
