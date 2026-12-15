"use client";
/* Live "business brain" preview: what the AI knows so far. Rows flash once when their step is first filled. */
import { useQuery } from "@tanstack/react-query";
import { Brain, Check, Image as ImageIcon, Send, Users } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Meter } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { formatMoney } from "@contentbee/shared/rules/format";
import { ROLES, ROLE_LABEL, primaryOf, readableOn } from "@contentbee/shared/rules/brand-colors";
import { aboutText, audienceText, initialsOf } from "@contentbee/shared/rules/onboarding";
import { productArt } from "@/lib/product-art";
import { languages } from "@contentbee/shared/markets/languages";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { useOb } from "./context";
import { TONE_ICONS } from "./tones";

/** The business's own first product (with the price the owner typed) for the fixed tone samples, or null. */
export function sampleProductOf(products: { name: string; price: number | null }[]) {
  const p = products.find((x) => x.name.trim());
  return p ? { name: p.name.trim(), price: p.price } : null;
}

export function useToneSamples() {
  const { draft } = useOb();
  const product = sampleProductOf(draft.products);
  return useQuery({
    queryKey: ["onboarding", "tones", draft.starterId, draft.country, product?.name ?? "", product?.price ?? null],
    queryFn: () => api.onboarding.toneSamples(draft.starterId, draft.country, product),
  });
}

/** Caption languages that have a sample (at most two side by side). */
export function sampleLangs(samples: Record<string, string> | undefined, langs: string[]): string[] {
  const l = langs.filter((c) => samples?.[c]).slice(0, 2);
  return l.length ? l : Object.keys(samples ?? {}).slice(0, 1);
}

export function brainProgress(d: ReturnType<typeof useOb>["draft"]) {
  const filled = {
    biz: !!d.name.trim(),
    brand: !!d.tone,
    prods: d.products.length > 0,
    acc: Object.keys(d.accounts).length > 0,
    tg: d.telegram,
    mode: Object.keys(d.modes).length > 0,
    plan: d.step >= 7,
  };
  return { filled, pct: Math.round((Object.values(filled).filter(Boolean).length / 7) * 100) };
}

export function BrainPreview({ className }: { className?: string }) {
  const { draft: d, data, region, owner } = useOb();
  const tones = useToneSamples();
  const { filled, pct } = brainProgress(d);
  const c0 = primaryOf(d.palette)?.hex;
  const c1 = d.palette.find((c) => c.role === "secondary" || c.role === "accent")?.hex ?? c0;
  const palette = [...d.palette].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
  const logoSrc = d.logo?.src;
  const tone = tones.data?.find((t) => t.key === d.tone);
  const audience = audienceText(d, data.ages);

  return (
    <section aria-label="Your business brain, live preview" className={cn("overflow-hidden rounded-xl border border-line bg-surface shadow-md", className)}>
      <div className="flex items-center gap-2.5 border-b border-line px-5 py-4">
        <span className="grid size-[30px] place-items-center rounded-[9px] bg-brand-tint-2 text-brand-text"><Brain className="size-4" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="type-card-title">Your business brain</div>
          <div className="type-micro text-muted-foreground">What the AI knows about you</div>
        </div>
        <Badge tone="ok"><span className="live-dot" aria-hidden />Live</Badge>
      </div>
      <div className="relative p-5">
        <div className="shop-band" style={{ background: c0 ? `linear-gradient(120deg, color-mix(in srgb, ${c0} 26%, var(--surface)), color-mix(in srgb, ${c1} 22%, var(--surface)))` : "linear-gradient(120deg, var(--brand-tint), var(--sunken))" }} />
        <div
          className={cn("relative mt-3.5 grid size-[60px] place-items-center overflow-hidden rounded-[18px] font-display text-[22px] font-bold shadow-[0_0_0_4px_var(--surface)]", logoSrc ? "bg-surface p-1.5 ring-1 ring-line" : !c0 && "border-[1.5px] border-dashed border-line-strong bg-sunken text-faint")}
          style={!logoSrc && c0 ? { background: c0, color: readableOn(c0) } : undefined}
          aria-hidden
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- local data URL from the file the owner picked */}
          {logoSrc ? <img src={logoSrc} alt="" className="size-full object-contain" /> : c0 ? initialsOf(d.name) : <ImageIcon className="size-5" />}
        </div>
        <div className="mt-3 font-display text-[22px] leading-7 font-semibold tracking-[-0.01em] break-words">{d.name.trim() || <span className="text-muted-foreground">Your shop name</span>}</div>
        <div className="text-sm text-muted-foreground">
          {data.starters.find((s) => s.id === d.starterId)?.label}
          {d.city.trim() && ` · ${d.city.trim()}`} · {region.country}
        </div>
        <p className="mt-2 line-clamp-2 text-sm text-ink-2">{aboutText(d) || <span className="text-muted-foreground">What makes your shop special…</span>}</p>
        {audience && (
          <p className="mt-1 flex items-start gap-1 text-xs text-muted-foreground">
            <Users className="mt-px size-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-2">{audience}</span>
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {d.captions.map((c) => (
            <LangTag key={c} title={languages.has(c) ? languages.get(c).name : c}>{c.toUpperCase()}</LangTag>
          ))}
          <LangTag title="Currency">{region.currency}</LangTag>
        </div>
      </div>
      <Row label="Colours and tone" done={filled.brand} wait="Waiting for step 2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5" aria-label="Brand colours">
            {palette.map((c) => <span key={c.hex} title={`${ROLE_LABEL[c.role]} ${c.hex}`} className={cn("size-7 rounded-lg shadow-[inset_0_0_0_1px_rgb(0_0_0/.08)]", c.role === "primary" && "ring-2 ring-ink ring-offset-2 ring-offset-surface")} style={{ background: c.hex }} />)}
          </div>
          {d.tone && <Badge tone="brand">{TONE_ICONS[d.tone]}{d.tone}</Badge>}
        </div>
        {tone && sampleLangs(tone.samples, d.captions).map((l) => (
          <div key={l} lang={l} className="mt-2 rounded-[12px_12px_12px_4px] bg-sunken px-3 py-2 text-[13px] leading-snug">{tone.samples[l]}</div>
        ))}
      </Row>
      <Row label="Products" done={filled.prods} wait="Waiting for step 3">
        <ul className="flex flex-col gap-2" aria-label="Products">
          {d.products.slice(0, 3).map((p) => {
            const src = p.images[0]?.src ?? (p.shape ? productArt({ id: p.key, color: p.color, shape: p.shape, tags: p.tags }) : null);
            return (
              <li key={p.key} className="flex items-center gap-2.5 text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element -- owner's photo or generated art */}
                {src ? <img src={src} alt="" className="size-9 shrink-0 rounded-[9px] object-cover" /> : <span className="size-9 shrink-0 rounded-[9px] bg-sunken" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.analyzing ? "Reading the photo…" : p.name.trim() || "Unnamed product"}</span>
                  <span className="block truncate text-xs text-muted-foreground">{p.category || "No category"}</span>
                </span>
                <span className={cn("text-xs tabular-nums", p.price == null ? "text-warn-ink" : "text-ink-2")}>{p.price == null ? "No price" : formatMoney(p.price, { currency: region.currency, locale: region.locale })}</span>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 text-xs text-muted-foreground">
          {d.products.length} {d.products.length === 1 ? "product" : "products"} · {d.products.reduce((n, p) => n + p.images.length, 0)} photos
          {d.products.length > 3 && ` · ${d.products.length - 3} more`}
        </div>
      </Row>
      <Row label="Accounts" done={filled.acc} wait="Waiting for step 4">
        <div className="flex flex-col gap-2">
          {(Object.keys(d.accounts) as PlatformId[]).map((pid) => (
            <div key={pid} className="flex items-center gap-2 text-sm">
              <PlatformIcon id={pid} size="sm" title={registry.manifest(pid).name} />
              <span className="min-w-0 flex-1 truncate">{d.accounts[pid]?.name}</span>
              <Badge tone="ok" dot>Connected</Badge>
            </div>
          ))}
        </div>
      </Row>
      <Row label="Approvals" done={filled.tg} wait="Waiting for step 5">
        <div className="flex items-center gap-2 text-sm">
          <Send className="size-4" aria-hidden />
          <span className="flex-1">Telegram linked{owner ? ` · ${owner.name.split(" ")[0]}` : ""}</span>
          {filled.mode && <ModeBadge modes={d.modes} />}
        </div>
      </Row>
      <div className="border-t border-line bg-sunken px-5 pt-3.5 pb-4">
        <div className="flex justify-between text-sm"><b>Brain {pct}% ready</b><span className="text-muted-foreground">{pct === 100 ? "All set" : "Keep going"}</span></div>
        <Meter value={Math.max(pct, 4)} label="Business brain ready" className="mt-2 h-1.5" />
      </div>
    </section>
  );
}

function ModeBadge({ modes }: { modes: Partial<Record<PlatformId, string>> }) {
  const vals = new Set(Object.values(modes));
  if (vals.size > 1) return <Badge tone="neutral">Mixed</Badge>;
  return vals.has("autopilot") ? <Badge tone="ai">Autopilot</Badge> : <Badge tone="brand">Approval</Badge>;
}

function LangTag({ children, title }: { children: ReactNode; title: string }) {
  return <span title={title} className="rounded-[5px] bg-sunken px-1.5 py-[3px] text-[10px] leading-none font-bold tracking-[.06em] text-muted-foreground">{children}</span>;
}

/** A row flashes a brand tint once when its step is first filled (the filled content mounts with the animation). */
function Row({ label, done, wait, children }: { label: string; done: boolean; wait: string; children: ReactNode }) {
  return (
    <div className="border-t border-line px-5 py-3.5">
      <div className="mb-2 flex items-center justify-between text-[11px] font-bold tracking-[.06em] text-muted-foreground uppercase">
        {label}
        {done && <Check className="size-3.5 text-ok" strokeWidth={2.5} aria-label="Done" />}
      </div>
      {done ? <div className="ob-fill -mx-2 rounded-md px-2">{children}</div> : <div className="flex h-[30px] items-center rounded-sm border-[1.5px] border-dashed border-line-strong px-2.5 text-xs text-muted-foreground">{wait}</div>}
    </div>
  );
}
