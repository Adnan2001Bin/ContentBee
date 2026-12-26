"use client";
/* Pieces of the post editor: the phone preview, the quality-gate list, and the hashtag input. */
import { AlertTriangle, Check, CircleX, Heart, MessageCircle, Send, Share2, ThumbsUp, X } from "lucide-react";
import { cn } from "cn";
import { useState, type KeyboardEvent } from "react";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Button } from "@/components/ui/button";
import { WorkspaceLogo } from "@/components/ui/misc";
import type { GateCheck, Fix } from "@contentbee/shared/rules/quality";
import type { PlatformManifest } from "@contentbee/shared/platforms/types";
import type { VideoOutput } from "@contentbee/shared/rules/video";
import { PostVideo } from "@/components/post/post-video";

export type PreviewFormat = "feed" | "reel" | "story";
export const PREVIEW_LABEL: Record<PreviewFormat, string> = { feed: "Feed", reel: "Reel", story: "Story" };

export function previewFormats(m: PlatformManifest): PreviewFormat[] {
  const f = m.formats;
  return [
    ...(f.includes("image") || f.includes("carousel") || f.includes("text") ? ["feed" as const] : []),
    ...(f.includes("reel") ? ["reel" as const] : []),
    ...(f.includes("story") ? ["story" as const] : []),
  ];
}

export function PhonePreview({
  m, format, image, video = null, caption, hashtags, account, logo, time, dark, lang, ratio = "4:5",
}: {
  m: PlatformManifest; format: PreviewFormat; image: string | null; ratio?: string;
  /** (A8 browser test) The post's video: it plays in the preview (its cover is the poster). */
  video?: Pick<VideoOutput, "src" | "coverSrc" | "mediaId"> | null; caption: string; hashtags: string[]; account: string;
  logo: { initials: string; color: string }; time: string; dark: boolean; lang: string;
}) {
  const [more, setMore] = useState(false);
  const text = caption + (hashtags.length ? `\n\n${hashtags.join(" ")}` : "");
  const tall = format !== "feed";
  const long = text.length > (m.text.hookChars ?? 125);
  return (
    <figure
      aria-label={`${m.name} ${PREVIEW_LABEL[format].toLowerCase()} preview`}
      className={cn("mx-auto flex w-full max-w-[300px] flex-col overflow-hidden rounded-[28px] border-[6px] border-ink shadow-md", dark ? "bg-[#121212] text-white" : "bg-white text-[#111]")}
      style={{ colorScheme: dark ? "dark" : "light" }}
    >
      <div className="flex items-center justify-between px-4 pt-2 pb-1 text-[11px] font-semibold"><span>{time}</span><span aria-hidden>●●●</span></div>
      {tall ? (
        <div className="relative aspect-[9/16] w-full overflow-hidden bg-black">
          {video ? <PostVideo video={video} label={`${m.name} ${PREVIEW_LABEL[format].toLowerCase()} video`} className="absolute inset-0 size-full" />
            // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
            : image && <img src={image} alt="" className="absolute inset-0 size-full object-cover" />}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 p-3 text-white">
            <WorkspaceLogo initials={logo.initials} color={logo.color} size="xs" className="rounded-full" />
            <span className="text-xs font-semibold drop-shadow">{account}</span>
          </div>
          {format === "reel" && (
            <figcaption lang={lang} className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-3 pt-10 text-xs whitespace-pre-line text-white line-clamp-4">{text}</figcaption>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 px-3 py-2">
            <WorkspaceLogo initials={logo.initials} color={logo.color} size="xs" className="rounded-full" />
            <span className="min-w-0 flex-1 truncate text-xs font-semibold">{account}</span>
            <PlatformIcon id={m.id} />
          </div>
          {video ? <PostVideo video={video} label={`${m.name} feed video`} className="w-full" style={{ aspectRatio: ratio.replace(":", " / ") }} />
            // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
            : image && <img src={image} alt="" className="w-full object-cover" style={{ aspectRatio: ratio.replace(":", " / ") }} />}
          <div className="flex gap-3 px-3 pt-2 opacity-80" aria-hidden>
            {m.text.linksClickable ? <><ThumbsUp className="size-4" /><MessageCircle className="size-4" /><Share2 className="size-4" /></> : <><Heart className="size-4" /><MessageCircle className="size-4" /><Send className="size-4" /></>}
          </div>
          <figcaption lang={lang} className={cn("px-3 pt-1.5 pb-3 text-xs leading-relaxed whitespace-pre-line", !more && "line-clamp-4")}>
            {text || <span className="opacity-60">The caption shows here.</span>}
          </figcaption>
          {long && !more && <button type="button" className="-mt-2 px-3 pb-3 text-left text-xs opacity-60 hover:underline" onClick={() => setMore(true)}>… more</button>}
        </>
      )}
    </figure>
  );
}

const ICON = { pass: Check, warn: AlertTriangle, fail: CircleX };
const TONE = { pass: "bg-ok-tint text-ok-ink", warn: "bg-warn-tint text-warn-ink", fail: "bg-danger-tint text-danger-ink" };

export function GateList({ checks, onFix, disabled, label = "Checks" }: { checks: GateCheck[]; onFix: (f: Fix) => void; disabled?: boolean; label?: string }) {
  return (
    <ul className="flex flex-col divide-y divide-line" aria-label={label}>
      {checks.map((c) => {
        const I = ICON[c.status];
        return (
          <li key={c.label} className="flex items-start gap-3 py-2.5">
            <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full", TONE[c.status])}><I className="size-3.5" aria-hidden /><span className="sr-only">{c.status === "pass" ? "Passed" : c.status === "warn" ? "Warning" : "Failed"}</span></span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{c.label}</div>
              {c.note && <div className="text-xs text-muted-foreground">{c.note}</div>}
            </div>
            {c.fix && c.status !== "pass" && (
              <Button size="xs" variant={c.status === "fail" ? "ink" : "ghost"} disabled={disabled} onClick={() => onFix(c.fix!)}>{c.fixLabel}</Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function HashtagInput({ tags, onChange, advised, platform, disabled }: { tags: string[]; onChange: (t: string[]) => void; advised: number; platform: string; disabled?: boolean }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const words = draft.split(/[\s,]+/).map((w) => w.replace(/^#*/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean);
    const next = [...tags];
    for (const w of words) if (!next.some((t) => t.toLowerCase() === `#${w}`.toLowerCase())) next.push(`#${w}`);
    onChange(next);
    setDraft("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); }
    else if (e.key === "Backspace" && !draft && tags.length) onChange(tags.slice(0, -1));
  };
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-sm font-semibold">
        <span id="tags-label">Hashtags</span>
        <span className="text-xs font-medium text-muted-foreground">{tags.length} of {advised} advised for {platform}</span>
      </div>
      <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2 py-1.5 focus-within:border-ink focus-within:shadow-focus" role="group" aria-labelledby="tags-label">
        {tags.map((t, i) => (
          <span key={t} className="inline-flex h-7 items-center gap-1 rounded-full bg-sunken pr-1 pl-2.5 text-[13px] font-medium">
            {t}
            <button type="button" disabled={disabled} className="grid size-5 place-items-center rounded-full enabled:hover:bg-line disabled:cursor-not-allowed disabled:opacity-45" aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((_, j) => j !== i))}><X className="size-3" aria-hidden /></button>
          </span>
        ))}
        <input
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          onBlur={() => draft.trim() && add()}
          placeholder="Add a hashtag"
          aria-label="Add a hashtag"
          className="h-7 min-w-[120px] flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
    </div>
  );
}
