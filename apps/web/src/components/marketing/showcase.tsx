"use client";
/* Demo data for the marketing illustrations (hero, weekly loop, features, approve).
   Everything comes from the mock API, so the pictures always match the demo workspace, its region and its languages. */
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { formatMoney, formatTime, formatWeekday, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { postArt, productArt } from "@/lib/product-art";
import { languages } from "@contentbee/shared/markets/languages";
import type { Language } from "@contentbee/shared/markets/types";
import type { ContentItem, Product, Workspace } from "@contentbee/shared/types";
import { POST_STATUS_META } from "@/components/post/status-badge";
import { PlatformStack } from "@/components/platform/platform-icon";

import { loadShowcase } from "./public-data";
export { loadShowcase };

export type Showcase = Awaited<ReturnType<typeof loadShowcase>>;

import { showcaseKey } from "./keys";
export { showcaseKey };
export function useShowcase() {
  // Static content: the landing page sends it in the HTML (built once), so it never needs a refetch.
  return useQuery({ queryKey: showcaseKey, queryFn: loadShowcase, staleTime: Infinity });
}

export const isShowcaseEmpty = (d: Showcase) => d.posts.length === 0 || d.products.length === 0 || !d.hero;

/* ---------- helpers bound to the workspace region ---------- */
export function fmt(ws: Workspace) {
  const r = ws.region;
  return {
    time: (wall: string) => formatTime(wallTimeToInstant(wall, r.timezone), r),
    weekday: (date: string) => formatWeekday(wallTimeToInstant(`${date}T12:00`, r.timezone), r),
    money: (n: number) => formatMoney(n, { currency: r.currency, locale: r.locale }),
  };
}

export function captionLangs(ws: Workspace): Language[] {
  return ws.languages.captions.filter((c) => languages.has(c)).map((c) => languages.get(c));
}

export function productById(d: Showcase, id: string | null | undefined): Product | undefined {
  return id ? d.products.find((p) => p.id === id) : undefined;
}
export const artFor = (d: Showcase, p: ContentItem) => postArt(p, d.products);
export const productImg = (p: Product | undefined, bg?: string) => (p ? productArt(p, { bg }) : "");

/** The 7 days starting today (workspace wall dates), each with its posts. */
export function weekOf(d: Showcase, days = 7) {
  const today = d.clock.wall.slice(0, 10);
  const start = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(start + i * 864e5).toISOString().slice(0, 10);
    return { date, day: Number(date.slice(8, 10)), today: i === 0, posts: d.posts.filter((p) => p.scheduledAt.startsWith(date)) };
  });
}

/* ---------- small illustration pieces ---------- */
export function WinBar({ url }: { url: string }) {
  return (
    <div className="win-bar" aria-hidden>
      <i className="d" />
      <i className="d" />
      <i className="d" />
      <span className="win-url">
        <Lock className="size-3" />
        {url}
      </span>
      <span className="w-[46px]" />
    </div>
  );
}

export function WeekGrid({ d, withImg = true, days = 7, className }: { d: Showcase; withImg?: boolean; days?: number; className?: string }) {
  const f = fmt(d.workspace);
  return (
    <div className={cn("wk", className)} style={{ gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))` }}>
      {weekOf(d, days).map((day) => (
        <div key={day.date} className={cn("wk-col", day.today && "today")}>
          {/* on today's teal column the quiet grey is too faint (4.4:1): both words take the brand's text colour */}
          <div className={cn("flex items-baseline justify-between px-1 pt-0.5 pb-1 text-[11px]", day.today ? "text-brand-text" : "text-muted-foreground")}>
            <span>{f.weekday(day.date)}</span>
            <b className={cn("font-display text-base leading-none font-bold", !day.today && "text-ink")}>{day.day}</b>
          </div>
          {day.posts.map((p, j) => (
            <div key={p.id} className="mc" style={{ ["--status-c" as string]: POST_STATUS_META[p.status].edge }}>
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] text-muted-foreground tabular-nums">{f.time(p.scheduledAt)}</span>
                <PlatformStack ids={p.platforms} />
              </div>
              <div className="mt-[3px] line-clamp-2 text-[11px] leading-[1.3] font-semibold">{p.title}</div>
              {/* eslint-disable-next-line @next/next/no-img-element -- generated art */}
              {withImg && j < 2 && p.productId && <img src={artFor(d, p)} alt="" />}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A box that keeps the space of an illustration while its data loads (or when there is none). */
export function ArtPlaceholder({ className, children }: { className?: string; children?: ReactNode }) {
  return <div className={cn("berry-bg grid place-items-center rounded-xl border border-dashed border-line bg-sunken text-sm text-muted-foreground", className)}>{children}</div>;
}
