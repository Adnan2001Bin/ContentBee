"use client";
/* A post in lists and the calendar: thumbnail, time, platforms, title, status edge (design-system post card). */
import { cn } from "cn";
import { FlaskConical, Sparkles, TrendingUp } from "lucide-react";
import type { ComponentProps } from "react";
import { PlatformStack } from "@/components/platform/platform-icon";
import { type ArtProduct } from "@/lib/product-art";
import { studioArt } from "@/components/studio/post-editor";
import { BRAND } from "@contentbee/shared/brand";
import type { ContentItem } from "@contentbee/shared/types";
import { POST_STATUS_META, StatusBadge } from "./status-badge";

/** (AWP) The mark on a post that ContentBee's automatic weekly plan made. */
export const AUTO_PLANNED = `Planned by ${BRAND.name}`;
/** (A9) The mark on the week's small experiment. */
export const EXPERIMENT = "Experiment";
/** (R3) The mark on the trend check's extra post (always for a person's approval). */
export const TREND_POST = "Trend check";

export function PostCard({
  post, products, when, compact = false, tag, className, ...props
}: { post: ContentItem; products: ArtProduct[]; when: string; compact?: boolean; tag?: string } & Omit<ComponentProps<"button">, "children">) {
  return (
    <button
      type="button"
      data-post={post.id}
      style={{ "--status-c": POST_STATUS_META[post.status].edge } as React.CSSProperties}
      className={cn(
        "relative flex w-full min-w-0 items-center overflow-hidden rounded-md border border-line bg-surface text-left shadow-xs transition-[transform,box-shadow] duration-(--d-base) ease-standard before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-(--status-c) hover:-translate-y-px hover:shadow-md",
        compact ? "gap-2 py-[7px] pr-2 pl-2.5" : "gap-2.5 p-2.5 pl-3",
        className,
      )}
      {...props}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
      <img src={studioArt(post, products, 0, undefined, true)} alt="" className={cn("shrink-0 rounded-[8px] object-cover", compact ? "size-8 rounded-[6px] max-lg:hidden" : "size-11")} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-1.5">
          <span className={cn("text-muted-foreground tabular-nums", compact ? "text-[11px]" : "text-xs")}>{when}</span>
          {tag && <span className="mr-auto ml-1 truncate rounded-[4px] bg-brand-tint-2 px-1.5 text-[10px] font-bold text-brand-text">{tag}</span>}
          {!compact && <PlatformStack ids={post.platforms} />}
        </span>
        <span className={cn("mt-0.5 flex min-w-0 items-center gap-1 font-semibold", compact ? "text-[12px]" : "text-sm")}>
          {/* (AWP) made by ContentBee's automatic weekly plan */}
          {compact && post.plan?.auto && !post.plan?.trend && <Sparkles className="size-3 shrink-0 text-ai-ink" aria-label={AUTO_PLANNED} role="img" />}
          {compact && post.plan?.experiment && <FlaskConical className="size-3 shrink-0 text-ai-ink" aria-label={EXPERIMENT} role="img" />}
          {compact && post.plan?.trend && <TrendingUp className="size-3 shrink-0 text-ai-ink" aria-label={TREND_POST} role="img" />}
          <span className="truncate">{post.title}</span>
        </span>
        {!compact && (
          <span className="mt-1 flex items-center justify-between gap-2">
            <StatusBadge status={post.status} changesRequested={post.changesRequested} />
            {post.plan?.trend ? <span className="mr-auto inline-flex items-center gap-1 truncate text-[11px] font-medium text-ai-ink"><TrendingUp className="size-3 shrink-0" aria-hidden />{TREND_POST}</span> : post.plan?.auto && <span className="mr-auto inline-flex items-center gap-1 truncate text-[11px] font-medium text-ai-ink"><Sparkles className="size-3 shrink-0" aria-hidden />{AUTO_PLANNED}</span>}
            {post.plan?.experiment && <span className={cn("inline-flex items-center gap-1 truncate text-[11px] font-medium text-ai-ink", !post.plan.auto && "mr-auto")}><FlaskConical className="size-3 shrink-0" aria-hidden />{EXPERIMENT}</span>}
            {post.score != null && <span className="type-micro text-muted-foreground tabular-nums">Q {post.score}</span>}
          </span>
        )}
      </span>
    </button>
  );
}
