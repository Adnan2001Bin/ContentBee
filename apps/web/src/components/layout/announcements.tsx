"use client";
/* (AD2) Messages from ContentBee staff on top of every page (Admin → Settings → Announcements): the API sends only the
   ones meant for this workspace now, the most urgent first, at most three. Closing one hides it in this browser; it comes
   back when staff change what it says. Plain text only. */
import { useSyncExternalStore } from "react";
import { CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { cn } from "cn";
import { useAnnouncements } from "@/lib/api/hooks";
import { ANNOUNCEMENT_LEVEL_LABELS, announcementKey, type AnnouncementLevel } from "@contentbee/shared/rules/announcements";

const KEY = "cb.announcements.closed";
/** Enough for years of messages; the oldest are forgotten first. */
const KEPT = 50;
const listeners = new Set<() => void>();
/** For this visit only, in a browser that keeps nothing. */
let memory = "[]";

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? "[]";
  } catch {
    return memory;
  }
}
function keysOf(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function close(key: string) {
  memory = JSON.stringify([...keysOf(read()).filter((k) => k !== key), key].slice(-KEPT));
  try {
    localStorage.setItem(KEY, memory);
  } catch {
    // kept in memory
  }
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

const LOOK: Record<AnnouncementLevel, { box: string; ink: string; icon: typeof Info }> = {
  info: { box: "border-info/40 bg-info-tint", ink: "text-info-ink", icon: Info },
  warning: { box: "border-warn/40 bg-warn-tint", ink: "text-warn-ink", icon: TriangleAlert },
  critical: { box: "border-danger/40 bg-danger-tint", ink: "text-danger-ink", icon: CircleAlert },
};

/** One banner; without `onClose` it can't be closed (the preview while staff write it). */
export function AnnouncementBox({ level, text, onClose, className }: { level: AnnouncementLevel; text: string; onClose?: () => void; className?: string }) {
  const { box, ink, icon: Icon } = LOOK[level];
  return (
    <div role={!onClose ? undefined : level === "critical" ? "alert" : "status"} data-testid="announcement" className={cn("flex items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-sm", box, className)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", ink)} aria-hidden />
      <span className="min-w-0 flex-1 break-words">
        <span className="sr-only">{ANNOUNCEMENT_LEVEL_LABELS[level]}: </span>
        {text}
      </span>
      {onClose && (
        <button type="button" aria-label="Close this message" onClick={onClose} className="-my-0.5 grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-ink/10 hover:text-ink focus-visible:shadow-focus">
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

export function Announcements() {
  const list = useAnnouncements().data;
  const closed = useSyncExternalStore(subscribe, read, () => null);
  if (!list?.length || closed === null) return null;
  const hidden = new Set(keysOf(closed));
  return list.filter((a) => !hidden.has(announcementKey(a))).map((a) => <AnnouncementBox key={a.id} level={a.level} text={a.text} onClose={() => close(announcementKey(a))} className="mb-4" />);
}
