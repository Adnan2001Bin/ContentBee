"use client";
import {
  Bell, Check, ChevronDown, CircleCheck, CircleX, Clock, Globe, MapPin, Menu, Moon, Pause, Play, Plus, Search, Send, Settings2, Sparkles, Sun,
  TriangleExclamationPoint, Workflow, MessageCircle, TrendingDown, ImagePlus,
} from "lucide-react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { GuardedButton, useWriteGuard } from "@/components/billing/write-guard";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd, WorkspaceLogo } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useClock, useMarkNotificationsRead, useNotifications, usePause, useResume, useStopped, useWorkspace } from "@/lib/api/hooks";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import { formatTime, formatTimeZoneName, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { pauseOptions, pauseUntil, type PauseKind } from "@contentbee/shared/rules/region";
import { STOPPED_LABEL } from "@contentbee/shared/rules/workspace-state";
import { languages } from "@contentbee/shared/markets/languages";
import type { Notification } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";
import { SearchDialog } from "./search-dialog";

/* Top bar (design-system §7): search (Ctrl K), mode chip, Create, notifications, language & region, theme.
   Mobile: menu, client badge, mode chip, notifications. */
export function Topbar({ onMenu }: { onMenu: () => void }) {
  const ws = useWorkspace();
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2.5 border-b border-line bg-[color-mix(in_srgb,var(--paper)_82%,transparent)] px-4 backdrop-blur-[16px] md:h-[60px] md:px-6">
      <Button variant="quiet" size="icon-sm" className="md:hidden" onClick={onMenu} aria-label="Menu">
        <Menu />
      </Button>
      {ws.data && (
        <span
          title="You are working in this workspace"
          className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-full bg-sunken pr-2.5 pl-1 text-xs font-semibold"
        >
          <WorkspaceLogo initials={ws.data.initials} color={ws.data.color} size="xs" />
          <span className="truncate md:max-lg:hidden">{workspaceLabel(ws.data.name)}</span>
        </span>
      )}
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="hidden h-9 w-[300px] max-w-[34vw] items-center gap-2 rounded-sm border border-line bg-surface px-3 text-sm text-muted-foreground transition-colors hover:border-line-strong md:flex max-lg:w-[180px]"
      >
        <Search className="size-4" aria-hidden />
        <span className="truncate">Search posts{ws.isPending ? "" : `, ${businessKind(ws.data?.category).words.many}`}…</span>
        <Kbd className="ml-auto whitespace-nowrap max-lg:hidden">Ctrl K</Kbd>
      </button>
      <span className="flex-1" />
      <ModeChip />
      <GuardedButton asChild size="sm" className="max-md:hidden">
        <Link href="/app/studio/new">
          <Plus aria-hidden />
          Create
        </Link>
      </GuardedButton>
      <NotificationsButton />
      <RegionButton />
      <ThemeButton />
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
    </header>
  );
}

function ModeChip() {
  const ws = useWorkspace();
  const clock = useClock();
  const pause = usePause();
  const resume = useResume();
  const stopped = useStopped();
  const { block, fix } = useWriteGuard();
  const [open, setOpen] = useState(false);
  if (!ws.data) return null;
  const enabled = registry.enabled({ switches: ws.data.features });
  const modes = [...new Set(enabled.map((p) => ws.data.modes[p.id] ?? "approval"))];
  const label = modes.map((m) => (m === "autopilot" ? "Autopilot" : "Approval")).join(" · ");
  const paused = ws.data.pausedUntil != null;
  // nothing goes out (the plan ended, no card yet, suspended): the chip says that, not "Approval" or "Active"
  const off = stopped && STOPPED_LABEL[stopped];

  const pauseFor = (kind: PauseKind) => {
    setOpen(false);
    if (!clock.data) return;
    pause.mutate(pauseUntil(kind, clock.data.wall, ws.data.region), { onSuccess: () => toast("Posting paused. Nothing will publish until you resume.") });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={off ? `${off}: nothing goes out. See why` : paused ? "Posting is paused. Change mode" : `Mode: ${label}. Change mode`}
          className="inline-flex h-[34px] items-center gap-2 rounded-full whitespace-nowrap border border-line bg-surface px-3 text-[13px] font-semibold transition-colors hover:border-line-strong"
        >
          <span className={cn("size-2 rounded-full", off ? "bg-faint" : paused ? "bg-warn shadow-[0_0_0_3px_var(--warn-t)]" : "bg-ok shadow-[0_0_0_3px_var(--ok-t)]")} />
          <span className="max-lg:hidden">{off ?? (paused ? "Paused" : label)}</span>
          <span className="lg:hidden">{off ?? (paused ? "Paused" : "Active")}</span>
          <ChevronDown className="size-4" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] gap-0.5">
        <div className="px-2.5 py-1.5 text-[13px] text-muted-foreground">Mode per platform</div>
        {enabled.map((p) => {
          const auto = ws.data.modes[p.id] === "autopilot";
          return (
            <div key={p.id} className="flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm">
              <PlatformIcon id={p.id} />
              <span className="flex-1">{p.name}</span>
              <Badge tone={auto ? "ai" : "brand"}>{auto ? "Autopilot" : "Approval"}</Badge>
            </div>
          );
        })}
        <hr className="my-1.5 border-line" />
        {block ? (
          <div className="flex flex-col items-start gap-2 px-2.5 py-1.5 text-sm text-ink-2">
            {block}
            {fix && <Button asChild size="sm"><Link href={fix.href} onClick={() => setOpen(false)}>{fix.label}</Link></Button>}
          </div>
        ) : paused ? (
          <MenuButton icon={<Play />} onClick={() => resume.mutate(undefined, { onSuccess: () => toast("Posting resumed.") })}>
            Resume posting
          </MenuButton>
        ) : (
          <>
            <div className="px-2.5 py-1 text-[13px] text-muted-foreground">Pause all posting</div>
            {clock.data && pauseOptions(ws.data.region, clock.data.wall).map((o) => <MenuButton key={o.kind} icon={<Pause />} onClick={() => pauseFor(o.kind)}>{o.label}</MenuButton>)}
          </>
        )}
        <Link href="/app/automation" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-ink-2 hover:bg-sunken hover:text-ink">
          <Workflow className="size-[18px]" aria-hidden />
          Automation rules
        </Link>
      </PopoverContent>
    </Popover>
  );
}

function MenuButton({ icon, children, onClick }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-sm text-ink-2 hover:bg-sunken hover:text-ink [&_svg]:size-[18px]">
      {icon}
      {children}
    </button>
  );
}

const N_META: Record<Notification["kind"], { icon: React.ReactNode; tone: string }> = {
  approval_waiting: { icon: <Clock />, tone: "bg-brand-tint-2 text-brand-text" },
  publishing: { icon: <Send />, tone: "bg-info-tint text-info-ink" },
  token_expiring: { icon: <TriangleExclamationPoint />, tone: "bg-warn-tint text-warn-ink" },
  publish_failed: { icon: <CircleX />, tone: "bg-danger-tint text-danger-ink" },
  published: { icon: <CircleCheck />, tone: "bg-ok-tint text-ok-ink" },
  posts_planned: { icon: <Sparkles />, tone: "bg-ai-tint text-ai-ink" },
  trends_stopped: { icon: <TriangleExclamationPoint />, tone: "bg-warn-tint text-warn-ink" },
  comment_new: { icon: <MessageCircle />, tone: "bg-brand-tint-2 text-brand-text" },
  rhythm_drop: { icon: <TrendingDown />, tone: "bg-warn-tint text-warn-ink" },
  // (I1) a post needs the owner's photo or video
  media_needed: { icon: <ImagePlus />, tone: "bg-warn-tint text-warn-ink" },
};

function NotificationsButton() {
  const list = useNotifications();
  const ws = useWorkspace();
  const markRead = useMarkNotificationsRead();
  const unread = (list.data ?? []).filter((n) => !n.read).length;
  const region = ws.data?.region;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="quiet" size="icon-sm" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} className="relative">
          <Bell />
          {unread > 0 && <span aria-hidden className="absolute top-1.5 right-[7px] size-[7px] rounded-full bg-brand shadow-[0_0_0_2px_var(--paper)]" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] max-w-[calc(100vw-16px)] gap-0.5">
        <div className="flex items-center justify-between px-2.5 py-1.5">
          <b className="text-[13px]">Notifications</b>
          <Button variant="quiet" size="sm" disabled={!unread} onClick={() => markRead.mutate()}>
            Mark all read
          </Button>
        </div>
        {(list.data ?? []).length === 0 && <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">You&apos;re all caught up.</p>}
        <ul className="flex max-h-[360px] flex-col overflow-y-auto">
          {(list.data ?? []).map((n) => (
            <li key={n.id} className={cn("flex items-center gap-2.5 rounded-sm px-2.5 py-2", !n.read && "bg-brand-tint")}>
              <span className={cn("grid size-7 shrink-0 place-items-center rounded-full [&_svg]:size-4", N_META[n.kind].tone)}>{N_META[n.kind].icon}</span>
              <span className="flex-1 text-[13px] text-ink-2">{n.text}</span>
              {region && <span className="type-micro text-muted-foreground tabular-nums">{formatTime(wallTimeToInstant(n.at, region.timezone), region)}</span>}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function RegionButton() {
  const ws = useWorkspace();
  const clock = useClock();
  if (!ws.data) return null;
  const r = ws.data.region;
  const caption = ws.data.languages.captions.map((c) => languages.get(c).native).join(" · ");
  const tzName = clock.data ? formatTimeZoneName(new Date(clock.data.iso), r) : r.timezone;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="quiet" size="sm" className="max-md:hidden" aria-label="Language and region">
          <Globe aria-hidden />
          {ws.data.languages.default.toUpperCase()}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[290px] gap-0.5">
        <div className="px-2.5 py-1.5 text-[13px] text-muted-foreground">Interface language</div>
        {languages.uiLanguages().map((l) => (
          <div key={l.code} className="flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm">
            <span className="flex-1">{l.native}</span>
            <Check className="size-4" aria-hidden />
          </div>
        ))}
        <p className="px-2.5 pb-1.5 type-micro text-muted-foreground">More interface languages come later.</p>
        <hr className="my-1.5 border-line" />
        <div className="px-2.5 py-1.5 text-[13px] text-muted-foreground">Caption languages</div>
        <div className="flex items-center gap-2.5 px-2.5 py-2 text-sm">
          <span className="flex-1">{caption}</span>
          <span className="type-micro text-muted-foreground">default {languages.get(ws.data.languages.default).name}</span>
        </div>
        <div className="flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-ink-2">
          <MapPin className="size-4" aria-hidden />
          {r.country} · {r.currency} · {tzName}
        </div>
        <Link href="/app/settings?tab=region" className="flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-ink-2 hover:bg-sunken hover:text-ink">
          <Settings2 className="size-[18px]" aria-hidden />
          Region and languages
        </Link>
      </PopoverContent>
    </Popover>
  );
}

function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the theme is only known after mount
  useEffect(() => setMounted(true), []);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <Button variant="quiet" size="icon-sm" className="max-md:hidden" aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={() => setTheme(dark ? "light" : "dark")}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}
