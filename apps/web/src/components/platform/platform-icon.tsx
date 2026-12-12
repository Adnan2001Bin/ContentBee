import { cn } from "cn";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId, PlatformManifest } from "@contentbee/shared/platforms/types";

/* Platform icon, chip and stack. Everything (name, icon, colour, status) comes from the registry. */
const SIZES = { sm: "size-5 rounded-[6px] [&_svg]:size-3", md: "size-8 rounded-[9px] [&_svg]:size-4", lg: "size-11 rounded-md [&_svg]:size-6" };

export function PlatformIcon({ id, size = "sm", className, title }: { id: PlatformId; size?: keyof typeof SIZES; className?: string; title?: string }) {
  const m = registry.manifest(id);
  const soon = m.status === "coming_soon" || m.status === "off";
  return (
    <span
      role="img"
      aria-label={title ?? (soon ? `${m.name} (coming soon)` : m.name)}
      title={title ?? (soon ? `${m.name} · Coming soon` : m.name)}
      data-platform={m.id}
      className={cn("inline-grid shrink-0 place-items-center text-white", SIZES[size], soon && "opacity-50 grayscale", className)}
      style={{ background: m.iconBackground ?? m.color }}
    >
      <PlatformGlyph manifest={m} />
    </span>
  );
}

export function PlatformGlyph({ manifest, className }: { manifest: PlatformManifest; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d={manifest.icon} />
    </svg>
  );
}

export function PlatformStack({ ids, size = "sm" }: { ids: PlatformId[]; size?: keyof typeof SIZES }) {
  return (
    <span className="flex">
      {ids.map((id, i) => (
        <PlatformIcon key={id} id={id} size={size} className={cn("shadow-[0_0_0_2px_var(--surface)]", i > 0 && "-ml-[5px]")} />
      ))}
    </span>
  );
}

/** Filter/selection chip. Coming-soon platforms are dashed, greyed and not clickable. */
export function PlatformChip({
  id,
  selected = false,
  onToggle,
  className,
}: {
  id: PlatformId;
  selected?: boolean;
  onToggle?: (id: PlatformId) => void;
  className?: string;
}) {
  const m = registry.manifest(id);
  const soon = m.status === "coming_soon" || m.status === "off";
  return (
    <button
      type="button"
      disabled={soon}
      aria-pressed={soon ? undefined : selected}
      onClick={() => onToggle?.(id)}
      className={cn(
        "inline-flex h-[30px] items-center gap-1.5 rounded-full border border-line-strong bg-surface pr-3 pl-1.5 text-[13px] font-medium text-ink-2 transition-colors duration-(--d-fast) ease-standard hover:border-ink-2 hover:text-ink",
        selected && !soon && "border-ink bg-ink text-paper hover:border-ink hover:text-paper",
        soon && "cursor-not-allowed border-dashed opacity-55 hover:border-line-strong hover:text-ink-2",
        className
      )}
    >
      <PlatformIcon id={id} size="sm" className="size-[18px]" title="" />
      {m.name}
      {soon && <span className="text-[11px] font-semibold text-muted-foreground">Soon</span>}
    </button>
  );
}
