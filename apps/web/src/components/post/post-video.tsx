"use client";
/* (A8 browser test) A post's video wherever the post shows big (editor, previews, the calendar sheet, approvals): the
   real MP4 with its cover as the poster, muted and inline, played with the controls. Thumbnails use the cover (studioArt). */
import { cn } from "cn";
import type { ContentItem } from "@contentbee/shared/types";
import { videoInUse } from "@contentbee/shared/rules/posts";
import type { VideoOutput } from "@contentbee/shared/rules/video";

/** The video the post uses (after "Use video"), with a file to play; else null. */
export function postVideo(p: Partial<Pick<ContentItem, "media" | "video">>): (VideoOutput & { src: string }) | null {
  const v = videoInUse({ media: p.media, video: p.video });
  return v?.src ? (v as VideoOutput & { src: string }) : null;
}

export function PostVideo({ video, label = "Post video", className, style }: { video: Pick<VideoOutput, "src" | "coverSrc" | "mediaId">; label?: string; className?: string; style?: React.CSSProperties }) {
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
