"use client";
/* Onboarding steps 1–3: business, brand, products. */
import { useMutation } from "@tanstack/react-query";
import { Check, ImagePlus, Package, Plus, Sparkles, Trash2, Upload } from "lucide-react";
import { cn } from "cn";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, Chip } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { initialsOf } from "@/lib/onboarding";
import { productArt } from "@/lib/product-art";
import { formatTimeZoneName } from "@/lib/format";
import { languages } from "@/markets/languages";
import { markets } from "@/markets/registry";
import type { DraftProduct } from "@/mocks/types";
import { sampleLangs, useToneSamples } from "./brain-preview";
import { defaultPicks, productsFrom, useOb } from "./context";
import { TONE_DESC, TONE_ICONS } from "./tones";

export function StepHead({ step, name, title, lead }: { step: number; name: string; title: string; lead: string }) {
  return (
    <div className="mb-6">
      <span className="type-eyebrow">Step {step} of 7 · {name}</span>
      <h1 className="type-h3 mt-1.5">{title}</h1>
      <p className="mt-1.5 max-w-[560px] text-muted-foreground">{lead}</p>
    </div>
  );
}

function Field({ label, htmlFor, hint, children, className }: { label: ReactNode; htmlFor?: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {htmlFor ? <label htmlFor={htmlFor} className="text-sm font-semibold">{label}</label> : <span className="text-sm font-semibold">{label}</span>}
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

function AiHint({ children = "AI" }: { children?: ReactNode }) {
  return <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-ai-ink"><Sparkles className="size-3" aria-hidden />{children}</span>;
}

/* ---------- step 1 · business ---------- */
export function StepBusiness({ nameError }: { nameError: boolean }) {
  const { data, draft: d, set, starter, regions, region, fmt, workspace } = useOb();
  const id = useId();
  const [extra, setExtra] = useState<{ special: string[]; buyers: string[] }>(() => ({
    special: d.special.filter((v) => !starter.special.includes(v)),
    buyers: d.buyers.filter((v) => !starter.buyers.includes(v)),
  }));
  const capLangs = markets.captionLanguagesFor(workspace.markets);
  const soon = languages.list().filter((l) => !l.captions);

  const changeKind = (kid: string) => {
    const next = data.starters.find((s) => s.id === kid);
    if (!next) return;
    set((cur) => ({
      starterId: next.id,
      // only replace what the owner hasn't changed (it still holds the previous example)
      name: !cur.name.trim() || cur.name === starter.name ? next.name : cur.name,
      colors: cur.colors.length && cur.colors.join() === starter.colors.join() ? [...next.colors] : cur.colors,
      mainColor: cur.colors.join() === starter.colors.join() ? 0 : cur.mainColor,
      products: cur.products.length ? productsFrom(next, false) : cur.products,
      ...defaultPicks(next, data),
    }));
    setExtra({ special: [], buyers: [] });
    toast(`Examples updated for ${next.label}`, { icon: <Sparkles className="size-4" /> });
  };

  const toggle = (group: "special" | "ages" | "buyers", v: string) =>
    set((cur) => {
      const list = cur[group];
      if (list.includes(v)) return { [group]: list.filter((x) => x !== v) };
      if (group === "special" && list.length >= 4) {
        toast("Pick up to 4. Tap one to remove it first.");
        return {};
      }
      return { [group]: [...list, v] };
    });

  const addOwn = (group: "special" | "buyers", v: string) => {
    const val = v.trim();
    if (!val) return;
    const all = [...(group === "special" ? starter.special : starter.buyers), ...extra[group]];
    if (!all.includes(val)) setExtra((e) => ({ ...e, [group]: [...e[group], val] }));
    set((cur) => (cur[group].includes(val) || (group === "special" && cur.special.length >= 4) ? {} : { [group]: [...cur[group], val] }));
  };

  const toggleLang = (code: string) =>
    set((cur) => {
      if (cur.captions.includes(code)) {
        if (cur.captions.length === 1) {
          toast("Pick at least one language");
          return {};
        }
        return { captions: cur.captions.filter((c) => c !== code) };
      }
      return { captions: [...cur.captions, code] };
    });

  return (
    <>
      <StepHead step={1} name="Business" title="Tell us about your business" lead="Plain words are best. The AI reads this first." />
      <div className="grid gap-x-[18px] gap-y-4 md:grid-cols-2">
        <Field label="Business name" htmlFor={`${id}-name`} hint={nameError ? <span className="text-danger-ink">Add your business name to continue</span> : undefined}>
          <Input id={`${id}-name`} value={d.name} aria-invalid={nameError || undefined} onChange={(e) => set({ name: e.target.value })} autoComplete="organization" />
        </Field>
        <Field label="What do you sell?" htmlFor={`${id}-kind`}>
          <NativeSelect id={`${id}-kind`} value={d.starterId} onChange={(e) => changeKind(e.target.value)}>
            {data.starters.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Where do you sell?" htmlFor={`${id}-country`} hint={`Prices in ${region.currency} · ${formatTimeZoneName(fmt.at(fmt.nowWall), region)}`}>
          <NativeSelect id={`${id}-country`} value={d.country} onChange={(e) => set({ country: e.target.value })}>
            {regions.map((r) => <option key={r.country} value={r.country}>{r.country}</option>)}
          </NativeSelect>
        </Field>
        <Field label="City" htmlFor={`${id}-city`}>
          <Input id={`${id}-city`} value={d.city} onChange={(e) => set({ city: e.target.value })} autoComplete="address-level2" />
        </Field>
        <Field label="Languages for your captions" className="md:col-span-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Languages for your captions">
            {capLangs.map((l) => {
              const on = d.captions.includes(l.code);
              return (
                <Chip key={l.code} selected={on} onClick={() => toggleLang(l.code)} title={l.name} lang={l.code}>
                  {on && <Check aria-hidden />}
                  {l.native}
                  {d.captions[0] === l.code && <span className="text-[11px] opacity-70">Default</span>}
                </Chip>
              );
            })}
            {soon.map((l) => <Chip key={l.code} soon title={l.pack ? `Comes with the ${markets.get(l.pack).name} market pack` : undefined}>{l.name} (soon)</Chip>)}
          </div>
        </Field>
        <Field label={<>What makes your shop special? <span className="text-xs font-medium text-muted-foreground">Pick up to 4</span></>} className="md:col-span-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="What makes your shop special">
            {[...starter.special, ...extra.special].map((v) => <PickChip key={v} on={d.special.includes(v)} onClick={() => toggle("special", v)}>{v}</PickChip>)}
            <AddOwn label="Add your own reason" onAdd={(v) => addOwn("special", v)} />
          </div>
        </Field>
        <Field label="Who buys from you?" className="md:col-span-2">
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3.5">
            <AudRow label="Mostly">
              <Segmented label="Mostly" value={d.who} onChange={(v) => set({ who: v })} options={data.who.map((w) => ({ value: w, label: w }))} />
            </AudRow>
            <AudRow label="Age">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Age">
                {data.ages.map((v) => <PickChip key={v} on={d.ages.includes(v)} onClick={() => toggle("ages", v)}>{v}</PickChip>)}
              </div>
            </AudRow>
            <AudRow label="Type">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Type of buyer">
                {[...starter.buyers, ...extra.buyers].map((v) => <PickChip key={v} on={d.buyers.includes(v)} onClick={() => toggle("buyers", v)}>{v}</PickChip>)}
                <AddOwn label="Add your own buyer type" onAdd={(v) => addOwn("buyers", v)} />
              </div>
            </AudRow>
          </div>
        </Field>
      </div>
    </>
  );
}

function AudRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid items-center gap-1.5 md:grid-cols-[64px_minmax(0,1fr)] md:gap-3">
      <span className="text-sm text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function PickChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Chip selected={on} onClick={onClick}>
      {on && <Check aria-hidden />}
      {children}
    </Chip>
  );
}

function AddOwn({ label, onAdd }: { label: string; onAdd: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) ref.current?.focus();
  }, [open]);
  if (!open)
    return (
      <Chip className="border-dashed" onClick={() => setOpen(true)} aria-label={label}>
        <Plus aria-hidden />
        Add your own
      </Chip>
    );
  const done = (save: boolean) => {
    if (save && ref.current) onAdd(ref.current.value);
    setOpen(false);
  };
  return (
    <input
      ref={ref}
      aria-label={label}
      placeholder="Type and press Enter"
      maxLength={32}
      className="h-[30px] w-40 rounded-full border border-brand bg-surface px-3 text-[13px] outline-none"
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          done(true);
        }
        if (e.key === "Escape") done(false);
      }}
      onBlur={() => done(true)}
    />
  );
}

/* ---------- step 2 · brand ---------- */
export function StepBrand() {
  const { data, draft: d, set, starter } = useOb();
  const tones = useToneSamples();
  const sample = tones.data?.find((t) => t.key === d.tone) ?? tones.data?.[0];
  const product = starter.products.find((p) => p.id === starter.sample) ?? starter.products[0];
  const main = d.colors[d.mainColor];
  const file = `${(d.name.toLowerCase().replace(/[^a-z0-9]+/g, "") || "logo")}-logo.png`;

  return (
    <>
      <StepHead step={2} name="Brand" title="Your look and your voice" lead="Used on your images and captions." />
      <div className="flex flex-col gap-6">
        <Field label="Logo">
          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-line bg-sunken p-3.5">
            <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-[18px] font-display text-[22px] font-bold text-white" style={{ background: main ?? "var(--line-strong)" }}>{initialsOf(d.name)}</span>
            <div className="min-w-0 flex-1">
              <div className="type-card-title truncate">{file}</div>
              <div className="type-micro text-muted-foreground">512 × 512 · uploaded just now</div>
              <div className="mt-2 h-[5px] max-w-[220px] rounded-full bg-ok" />
            </div>
            <Button variant="ghost" size="sm" onClick={() => toast("Demo: pick a new logo file", { icon: <Upload className="size-4" /> })}>
              <Upload aria-hidden />
              Replace
            </Button>
          </div>
        </Field>
        <Field label={<span className="flex items-center justify-between gap-2">Your shop colours <AiHint>Found in your logo</AiHint></span>} hint="Tap a colour to make it the main one.">
          <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Main colour">
            {d.colors.map((c, i) => (
              <button
                key={`${c}-${i}`}
                type="button"
                role="radio"
                aria-checked={i === d.mainColor}
                aria-label={`${c}${i === d.mainColor ? ", main colour" : ""}`}
                onClick={() => set({ mainColor: i })}
                className="group flex flex-col items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums"
              >
                <span
                  className={cn("size-[52px] rounded-[14px] shadow-[inset_0_0_0_1px_rgb(0_0_0/.08)] transition-transform duration-(--d-base) group-hover:-translate-y-0.5", i === d.mainColor && "shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--ink)]")}
                  style={{ background: c }}
                />
                {i === d.mainColor ? "Main" : c}
              </button>
            ))}
            <label className="relative grid size-[52px] cursor-pointer place-items-center overflow-hidden rounded-[14px] border-[1.5px] border-dashed border-line-strong text-muted-foreground focus-within:shadow-glow" title="Add a colour">
              <Plus aria-hidden />
              <input
                type="color"
                aria-label="Add a colour"
                defaultValue="#3fa7a0"
                className="absolute inset-0 cursor-pointer opacity-0"
                onChange={(e) => {
                  const v = e.target.value.toUpperCase();
                  set((cur) => (cur.colors.length >= 6 ? (toast("Up to 6 colours"), {}) : { colors: [...cur.colors, v] }));
                }}
              />
            </label>
          </div>
        </Field>
        <Field label="How should your posts sound?">
          <div className="grid gap-2.5 md:grid-cols-2" role="radiogroup" aria-label="Tone of voice">
            {data.tones.map((t) => {
              const on = d.tone === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set({ tone: t.key })}
                  className={cn("flex items-start gap-3 rounded-lg border border-line bg-surface p-3.5 text-left transition-colors duration-(--d-fast) hover:border-line-strong", on && "border-brand bg-brand-tint")}
                >
                  <span className={cn("grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-sunken [&_svg]:size-5", on && "bg-brand text-brand-on")}>{TONE_ICONS[t.key]}</span>
                  <span>
                    <span className="type-card-title block">{t.key}</span>
                    <span className="text-sm text-muted-foreground">{TONE_DESC[t.key]}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-3.5 rounded-lg border border-line bg-[linear-gradient(180deg,var(--surface),var(--sunken))] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Sample caption{product ? ` · ${product.name}` : ""}</span>
              <AiHint>Written by AI</AiHint>
            </div>
            {tones.isError ? (
              <ErrorState title="We couldn't write the samples" onRetry={() => tones.refetch()} />
            ) : !sample ? (
              <div className="mt-2.5 grid gap-3 md:grid-cols-2"><Skeleton className="h-20" /><Skeleton className="h-20 max-md:hidden" /></div>
            ) : (
              <div className="mt-2.5 grid gap-3 md:grid-cols-2" aria-live="polite">
                {sampleLangs(sample.samples, d.captions).map((l) => (
                  <div key={`${sample.key}-${l}`} lang={l} className="animate-in rounded-[14px_14px_14px_4px] border border-line bg-surface px-3.5 py-3 text-sm duration-200 fade-in">
                    <span className="rounded-[5px] bg-sunken px-1.5 py-[3px] text-[10px] leading-none font-bold tracking-[.06em] text-muted-foreground" title={languages.has(l) ? languages.get(l).name : l}>{l.toUpperCase()}</span>
                    <div className="mt-2">{sample.samples[l]}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Field>
      </div>
    </>
  );
}

/* ---------- step 3 · products ---------- */
export function StepProducts({ priceErrors }: { priceErrors: boolean }) {
  const { draft: d, set, starter, region, analysed, setAnalysed } = useOb();
  const [busyFrom, setBusyFrom] = useState<number | null>(null);
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);
  const timers = useRef<number[]>([]);
  const newN = useRef(0);
  const cats = [...new Set([...starter.products.map((p) => p.category), ...d.products.map((p) => p.category)])].concat("Other").filter((c, i, a) => a.indexOf(c) === i);

  const analyse = useMutation({
    mutationFn: () => api.onboarding.analysePhotos(d.starterId),
    onMutate: () => setBusyFrom(0),
    onSuccess: () => {
      const items = productsFrom(starter, false);
      set({ products: items });
      // the AI fills each product in turn
      items.forEach((_, i) => timers.current.push(window.setTimeout(() => setBusyFrom(i + 1 >= items.length ? null : i + 1), 600 + i * 500)));
      setAnalysed(true);
    },
    onError: () => setBusyFrom(null),
  });
  const { mutate: runAnalyse } = analyse;

  useEffect(() => {
    if (!analysed && !d.products.length) runAnalyse();
    const t = timers.current;
    return () => t.forEach((x) => window.clearTimeout(x));
    // read the photos once, when the step opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (key: string, patch: Partial<DraftProduct>) => set((cur) => ({ products: cur.products.map((p) => (p.key === key ? { ...p, ...patch } : p)) }));
  const remove = (key: string) => {
    const i = d.products.findIndex((p) => p.key === key);
    const gone = d.products[i];
    set((cur) => ({ products: cur.products.filter((p) => p.key !== key) }));
    toast(`${gone.name || "Product"} removed`, {
      action: { label: "Undo", onClick: () => set((cur) => ({ products: [...cur.products.slice(0, i), gone, ...cur.products.slice(i)] })) },
    });
  };
  const addRow = () => {
    newN.current += 1;
    const key = `new-${Date.now()}-${newN.current}`;
    set((cur) => ({ products: [...cur.products, { key, name: "", category: cats[0], price: null, detail: "", color: starter.colors[0] ?? "#999999", shape: null, tags: [], confirmed: [] }] }));
    window.setTimeout(() => document.getElementById(`${key}-name`)?.focus(), 30);
  };
  const addPhoto = (p: DraftProduct) => {
    const src = starter.products[(newN.current + d.products.indexOf(p)) % Math.max(1, starter.products.length)];
    if (!src) return;
    setPhotoBusy(p.key);
    toast("Demo: photo added. The AI is filling the empty fields.", { icon: <ImagePlus className="size-4" /> });
    timers.current.push(
      window.setTimeout(() => {
        update(p.key, { shape: src.shape, color: starter.colors[3] ?? src.color, category: p.category || src.category, name: p.name || `New ${src.name}`, tags: src.tags.slice(0, 1), confirmed: [] });
        setPhotoBusy(null);
      }, 1100)
    );
  };
  const busy = analyse.isPending || busyFrom != null;

  return (
    <>
      <StepHead step={3} name="Products" title="Add a few products to start" lead="Drop a few photos. The AI fills in the details; you check them." />
      <button
        type="button"
        onClick={() => {
          toast("Demo: 3 photos chosen", { icon: <ImagePlus className="size-4" /> });
          analyse.mutate();
        }}
        disabled={busy}
        className="flex w-full flex-wrap items-center gap-4 rounded-lg border-[1.5px] border-dashed border-line-strong bg-sunken px-5 py-4 text-left transition-colors hover:border-brand disabled:opacity-70"
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface text-ink-2 shadow-xs"><ImagePlus aria-hidden /></span>
        <span className="min-w-[60%] flex-1 text-sm text-muted-foreground">
          <b className="text-ink">Drop product photos here</b> or <u>browse</u>
          <br />
          <span className="text-xs">JPG or PNG · up to 10 at a time</span>
        </span>
        <Badge tone={busy ? "info" : d.products.length ? "ok" : "neutral"} dot>
          {busy ? "Reading photos…" : `${d.products.length} ${d.products.length === 1 ? "product" : "products"}`}
        </Badge>
      </button>
      <Alert tone="ai" icon={<Sparkles className="text-ai-ink" />} className="mt-4">
        <b>Check what the AI filled in.</b> Prices are never guessed: please type them.
      </Alert>
      {analyse.isError && <ErrorState title="We couldn't read the photos" body={analyse.error.message} onRetry={() => analyse.mutate()} />}
      <div className="mt-4 flex flex-col gap-3" aria-busy={busy || undefined}>
        {!busy && !d.products.length && !analyse.isError && (
          <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong p-5 text-sm text-muted-foreground">
            <Package className="size-4" aria-hidden /> No products yet. Drop photos above or add one by hand.
          </div>
        )}
        {analyse.isPending && [0, 1, 2].map((i) => <ProductSkeleton key={i} />)}
        {d.products.map((p, i) =>
          busyFrom != null && i >= busyFrom ? (
            <ProductSkeleton key={p.key} art={p.shape ? productArt({ id: p.key, color: p.color, shape: p.shape, tags: p.tags }) : undefined} />
          ) : (
            <ProductRow
              key={p.key}
              p={p}
              cats={cats}
              currency={region.currency}
              locale={region.locale}
              busy={photoBusy === p.key}
              priceError={priceErrors && !!p.name.trim() && p.price == null}
              onChange={(patch) => update(p.key, patch)}
              onRemove={() => remove(p.key)}
              onPhoto={() => addPhoto(p)}
            />
          )
        )}
      </div>
      {!busy && (
        <button type="button" onClick={addRow} className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-lg border-[1.5px] border-dashed border-line-strong font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-surface hover:text-ink">
          <Plus aria-hidden />
          Add a product
        </button>
      )}
    </>
  );
}

function ProductSkeleton({ art }: { art?: string }) {
  return (
    <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-3 rounded-lg border border-line bg-surface p-3 md:grid-cols-[92px_minmax(0,1fr)] md:gap-4 md:p-3.5">
      <div className="relative size-16 overflow-hidden rounded-md bg-sunken md:size-[92px]">
        {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
        {art && <img src={art} alt="" className="size-full object-cover" />}
        <span className="ob-scan" aria-hidden />
      </div>
      <div className="flex flex-col gap-2 pt-1">
        <Skeleton className="h-[34px]" />
        <div className="flex gap-2"><Skeleton className="h-[26px] flex-1" /><Skeleton className="h-[26px] flex-1" /></div>
        <span className="flex items-center gap-1 text-xs text-ai-ink"><Sparkles className="size-3.5" aria-hidden /> Looking at the photo…</span>
      </div>
    </div>
  );
}

function ProductRow({
  p, cats, currency, locale, busy, priceError, onChange, onRemove, onPhoto,
}: {
  p: DraftProduct; cats: string[]; currency: string; locale: string; busy: boolean; priceError: boolean;
  onChange: (patch: Partial<DraftProduct>) => void; onRemove: () => void; onPhoto: () => void;
}) {
  const ok = p.tags.length > 0 && p.tags.every((t) => p.confirmed.includes(t));
  const label = p.name.trim() || "new product";
  return (
    <div className={cn("relative grid grid-cols-[64px_minmax(0,1fr)] gap-3 rounded-lg border border-line bg-surface p-3 transition-colors md:grid-cols-[92px_minmax(0,1fr)] md:gap-4 md:p-3.5", ok && "border-[color-mix(in_srgb,var(--ok)_45%,var(--line))]", !p.shape && "border-dashed")}>
      {p.shape ? (
        <div className="relative size-16 overflow-hidden rounded-md md:size-[92px]">
          {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
          <img src={productArt({ id: p.key, color: p.color, shape: p.shape, tags: p.tags })} alt={`Photo of ${label}`} className="size-full object-cover" />
          {busy && <span className="ob-scan" aria-hidden />}
        </div>
      ) : (
        <button type="button" onClick={onPhoto} disabled={busy} aria-label={`Add a photo of ${label}`} className="relative flex size-16 flex-col items-center justify-center gap-1 overflow-hidden rounded-md border-[1.5px] border-dashed border-line-strong text-muted-foreground hover:border-brand hover:text-ink md:size-[92px]">
          <ImagePlus className="size-[22px]" aria-hidden />
          <span className="text-[11px] leading-tight">Add photo</span>
          {busy && <span className="ob-scan" aria-hidden />}
        </button>
      )}
      <Button variant="quiet" size="icon-sm" className="absolute top-2 right-2" onClick={onRemove} aria-label={`Remove ${label}`} title="Remove">
        <Trash2 aria-hidden />
      </Button>
      <div className="min-w-0">
        <div className="grid grid-cols-2 gap-2 pr-9 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <label className="col-span-2 flex flex-col gap-1 md:col-span-1">
            <span className="flex items-center justify-between text-xs text-muted-foreground">Name {p.shape && <AiHint />}</span>
            <Input id={`${p.key}-name`} value={p.name} placeholder="Product name" onChange={(e) => onChange({ name: e.target.value })} className="h-9 text-sm" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="flex items-center justify-between text-xs text-muted-foreground">Category {p.shape && <AiHint />}</span>
            <select value={p.category} onChange={(e) => onChange({ category: e.target.value })} className="h-9 rounded-sm border border-line-strong bg-surface px-2 text-sm outline-none focus-visible:border-brand-600">
              {cats.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Price ({currency})</span>
            <Input
              inputMode="decimal"
              value={p.price == null ? "" : String(p.price)}
              placeholder={new Intl.NumberFormat(locale).format(0)}
              aria-invalid={priceError || undefined}
              onChange={(e) => {
                const raw = e.target.value.replace(",", ".").replace(/[^\d.]/g, "");
                onChange({ price: raw === "" ? null : Number(raw) });
              }}
              className="h-9 text-sm tabular-nums"
            />
          </label>
        </div>
        {priceError && <p className="mt-1 text-xs text-danger-ink">Type the price. ContentBee never guesses prices.</p>}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-xs text-muted-foreground">Tags</span>
          {!p.tags.length && <span className="text-xs text-muted-foreground">Added after the photo</span>}
          {p.tags.map((t) => {
            const on = p.confirmed.includes(t);
            return (
              <Chip
                key={t}
                tone={on ? undefined : "ai"}
                selected={on}
                className={cn("h-[26px] px-2.5 text-xs", on && "border-transparent bg-ok-tint text-ok-ink hover:border-transparent hover:bg-ok-tint hover:text-ok-ink")}
                onClick={() => onChange({ confirmed: on ? p.confirmed.filter((x) => x !== t) : [...p.confirmed, t] })}
                aria-label={`${t}: ${on ? "confirmed" : "suggested by AI"}`}
              >
                {on ? <Check aria-hidden /> : <Sparkles aria-hidden />}
                {t}
              </Chip>
            );
          })}
          {p.detail && <span className="ml-auto text-xs text-muted-foreground">{p.detail}</span>}
        </div>
      </div>
    </div>
  );
}
