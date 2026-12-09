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
import { aboutText, audienceText, initialsOf } from "@/lib/onboarding";
import { productArt } from "@/lib/product-art";
import { languages } from "@/markets/languages";
import { registry } from "@/platforms/registry";
import type { PlatformId } from "@/platforms/types";
import { useOb } from "./context";
import { TONE_ICONS } from "./tones";

export function useToneSamples() {
  const { draft } = useOb();
  return useQuery({ queryKey: ["onboarding", "tones", draft.starterId, draft.country], queryFn: () => api.onboarding.toneSamples(draft.starterId, draft.country) });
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
  const c0 = d.colors[d.mainColor];
  const c1 = d.colors.find((_, i) => i !== d.mainColor) ?? c0;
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
          className={cn("relative mt-3.5 grid size-[60px] place-items-center rounded-[18px] font-display text-[22px] font-bold text-white shadow-[0_0_0_4px_var(--surface)]", !c0 && "border-[1.5px] border-dashed border-line-strong bg-sunken text-faint")}
          style={c0 ? { background: c0 } : undefined}
          aria-hidden
        >
          {c0 ? initialsOf(d.name) : <ImageIcon className="size-5" />}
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
          <div className="flex gap-1.5">{d.colors.map((c) => <span key={c} className="size-7 rounded-lg shadow-[inset_0_0_0_1px_rgb(0_0_0/.08)]" style={{ background: c }} />)}</div>
          {d.tone && <Badge tone="brand">{TONE_ICONS[d.tone]}{d.tone}</Badge>}
        </div>
        {tone && sampleLangs(tone.samples, d.captions).map((l) => (
          <div key={l} lang={l} className="mt-2 rounded-[12px_12px_12px_4px] bg-sunken px-3 py-2 text-[13px] leading-snug">{tone.samples[l]}</div>
        ))}
      </Row>
      <Row label="Products" done={filled.prods} wait="Waiting for step 3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {d.products.filter((p) => p.shape).slice(0, 4).map((p) => (
              // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
              <img key={p.key} src={productArt({ id: p.key, color: p.color, shape: p.shape as string, tags: p.tags })} alt="" className="size-11 rounded-[10px] object-cover" />
            ))}
          </div>
          <span className="text-sm text-muted-foreground">{d.products.length} {d.products.length === 1 ? "product" : "products"}</span>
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
