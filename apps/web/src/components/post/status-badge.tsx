import { BadgeCheck, Gauge, Sparkles } from "lucide-react";
import { cn } from "cn";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import type { PostStatus, ResearchLabel as ResearchLabelKind } from "@contentbee/shared/types";

/* Post lifecycle colours (design-system §1.4). Waiting for a person is the brand's orange, never its teal: teal means
   approved. */
export const POST_STATUS_META: Record<PostStatus, { label: string; tone: NonNullable<BadgeProps["tone"]>; edge: string }> = {
  idea: { label: "Idea", tone: "slate", edge: "var(--slate)" },
  draft: { label: "Draft", tone: "neutral", edge: "var(--faint)" },
  review: { label: "In review", tone: "spark", edge: "var(--spark)" },
  approved: { label: "Approved", tone: "teal", edge: "var(--teal)" },
  scheduled: { label: "Scheduled", tone: "info", edge: "var(--info)" },
  publishing: { label: "Publishing", tone: "info", edge: "var(--info)" },
  published: { label: "Published", tone: "ok", edge: "var(--ok)" },
  failed: { label: "Failed", tone: "danger", edge: "var(--danger)" },
  reconnect: { label: "Needs reconnect", tone: "warn", edge: "var(--warn)" },
};

export function StatusBadge({ status, changesRequested = false, className }: { status: PostStatus; changesRequested?: boolean; className?: string }) {
  if (changesRequested && (status === "review" || status === "draft"))
    return (
      <Badge tone="warn" dot className={className}>
        Changes requested
      </Badge>
    );
  const m = POST_STATUS_META[status];
  return (
    <Badge tone={m.tone} dot className={cn(status === "publishing" && "publishing-stripe", className)}>
      {m.label}
    </Badge>
  );
}

/* Research labels (design-system §1.5): never present an AI suggestion as fact. */
const RL = {
  verified: { label: "Verified", icon: BadgeCheck, cls: "bg-ok-tint text-ok-ink" },
  estimated: { label: "Estimated", icon: Gauge, cls: "bg-info-tint text-info-ink" },
  ai: { label: "AI suggestion", icon: Sparkles, cls: "bg-ai-tint text-ai-ink" },
} as const;

export function ResearchLabel({ kind, className }: { kind: ResearchLabelKind; className?: string }) {
  const { label, icon: Icon, cls } = RL[kind];
  return (
    <span className={cn("inline-flex h-[22px] items-center gap-[5px] rounded-xs px-2 text-[11px] leading-none font-bold tracking-[.04em] uppercase", cls, className)}>
      <Icon className="size-[13px]" strokeWidth={2} aria-hidden />
      {label}
    </span>
  );
}
