"use client";
/* Onboarding steps 1–3: business, brand, products. */
import { Check, Plus, Sparkles } from "lucide-react";
import { cn } from "cn";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { assignRoles } from "@contentbee/shared/rules/brand-colors";
import { formatTimeZoneName } from "@contentbee/shared/rules/format";
import { languages } from "@contentbee/shared/markets/languages";
import { markets } from "@contentbee/shared/markets/registry";
import { sampleLangs, sampleProductOf, useToneSamples } from "./brain-preview";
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

export function AiHint({ children = "AI" }: { children?: ReactNode }) {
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

  const changeKind = (kid: string) => {
    const next = data.starters.find((s) => s.id === kid);
    if (!next) return;
    set((cur) => ({
      starterId: next.id,
      // only replace what the owner hasn't changed (it still holds the previous example)
      name: !cur.name.trim() || cur.name === starter.name ? next.name : cur.name,
      palette: cur.palette.length && cur.palette.map((c) => c.hex).join() === assignRoles(starter.colors).map((c) => c.hex).join() ? assignRoles(next.colors) : cur.palette,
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
      </div>

      <WebsiteReader onUse={(w) => {
        const special = w.special.filter((v) => !d.special.includes(v)).slice(0, Math.max(0, 4 - d.special.length));
        const buyers = w.buyers.filter((v) => !d.buyers.includes(v));
        setExtra((e) => ({ special: [...e.special, ...special.filter((v) => !starter.special.includes(v) && !e.special.includes(v))], buyers: [...e.buyers, ...buyers.filter((v) => !starter.buyers.includes(v) && !e.buyers.includes(v))] }));
        set((cur) => ({
          website: w.url,
          ...(w.about ? { about: w.about } : {}),
          special: [...cur.special, ...special].slice(0, 4),
          buyers: [...cur.buyers, ...buyers],
          ...(w.who ? { who: w.who } : {}),
          ...(w.ages.length ? { ages: w.ages } : {}),
          ...(w.tone ? { tone: w.tone } : {}),
        }));
        toast("Added what we found. Change anything that isn't right.", { icon: <Sparkles className="size-4" /> });
      }} />

      <div className="mt-7 flex flex-col gap-7">
        <Section
          title="Languages for your captions"
          hint="The first one you pick is the default. You can change this later in Settings."
          aside={<Counter>{d.captions.length} selected</Counter>}
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Languages for your captions">
            {capLangs.map((l) => (
              <Tile key={l.code} on={d.captions.includes(l.code)} onClick={() => toggleLang(l.code)} sub={[l.native !== l.name ? l.name : "", d.captions[0] === l.code ? "Default" : ""].filter(Boolean).join(" · ") || undefined} lang={l.code}>
                {l.native}
              </Tile>
            ))}
          </div>
        </Section>

        <Section title="What makes your shop special?" hint="Pick up to 4. The AI leans on these in your captions." aside={<Counter>{d.special.length} of 4</Counter>}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="What makes your shop special">
            {[...starter.special, ...extra.special].map((v) => <Tile key={v} on={d.special.includes(v)} onClick={() => toggle("special", v)}>{v}</Tile>)}
            <AddOwn label="Add your own reason" onAdd={(v) => addOwn("special", v)} />
          </div>
        </Section>

        <Section title="Who buys from you?" hint="Helps the AI choose the words, images and times that suit them.">
          <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface">
            <AudRow label="Mostly">
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Mostly">
                {data.who.map((w) => <Tile key={w} radio on={d.who === w} onClick={() => set({ who: w })} center>{w}</Tile>)}
              </div>
            </AudRow>
            <AudRow label="Age">
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" role="group" aria-label="Age">
                {data.ages.map((v) => <Tile key={v} on={d.ages.includes(v)} onClick={() => toggle("ages", v)} center>{v}</Tile>)}
              </div>
            </AudRow>
            <AudRow label="Type">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Type of buyer">
                {[...starter.buyers, ...extra.buyers].map((v) => <Tile key={v} on={d.buyers.includes(v)} onClick={() => toggle("buyers", v)}>{v}</Tile>)}
                <AddOwn label="Add your own buyer type" onAdd={(v) => addOwn("buyers", v)} />
              </div>
            </AudRow>
          </div>
        </Section>
      </div>
    </>
  );
}

export function Section({ title, hint, aside, children }: { title: string; hint?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-[13px] text-muted-foreground">{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Counter({ children }: { children: ReactNode }) {
  return <span className="shrink-0 rounded-full bg-sunken px-2.5 py-1 text-xs font-medium text-muted-foreground tabular-nums">{children}</span>;
}

function AudRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid items-center gap-2 p-3.5 md:grid-cols-[72px_minmax(0,1fr)] md:gap-4">
      <span className="text-sm font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** An equal-size option in a grid: checkbox look for multi-pick, radio look when `radio`. */
function Tile({
  on, onClick, children, sub, lang, center, radio,
}: { on: boolean; onClick: () => void; children: ReactNode; sub?: string; lang?: string; center?: boolean; radio?: boolean }) {
  return (
    <button
      type="button"
      role={radio ? "radio" : undefined}
      aria-checked={radio ? on : undefined}
      aria-pressed={radio ? undefined : on}
      onClick={onClick}
      className={cn(
        "flex min-h-11 min-w-0 items-center gap-2.5 rounded-md border border-line bg-surface px-3 py-2 text-left text-sm font-medium text-ink-2 transition-colors duration-(--d-fast) outline-none hover:border-line-strong hover:text-ink focus-visible:shadow-glow",
        on && "border-brand bg-brand-tint text-ink hover:border-brand",
        center && "justify-center px-2 text-center"
      )}
    >
      {!center && (
        <span aria-hidden className={cn("grid size-[18px] shrink-0 place-items-center border border-line-strong bg-surface text-brand-on", radio ? "rounded-full" : "rounded-[5px]", on && "border-brand bg-brand")}>
          {on && <Check className="size-3" strokeWidth={3} />}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block leading-snug [overflow-wrap:anywhere]" lang={lang}>{children}</span>
        {sub && <span className="block truncate text-[11px] font-normal text-muted-foreground">{sub}</span>}
      </span>
    </button>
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
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        className="flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-dashed border-line-strong px-3 text-sm font-medium text-muted-foreground transition-colors outline-none hover:border-brand hover:text-ink focus-visible:shadow-glow [&_svg]:size-4"
      >
        <Plus aria-hidden />
        Add your own
      </button>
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
      className="min-h-11 w-full min-w-0 rounded-md border border-brand bg-surface px-3 text-sm outline-none focus-visible:shadow-glow"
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
/** Step 2's voice picker and sample captions (the logo and colours are in step-brand.tsx). */
export function BrandVoice() {
  const { data, draft: d, set } = useOb();
  const tones = useToneSamples();
  const sample = tones.data?.find((t) => t.key === d.tone) ?? tones.data?.[0];
  const product = sampleProductOf(d.products);
  return (
        <Section title="How should your posts sound?" hint="The AI writes every caption in this voice. Try one to see a sample.">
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
              <span className="text-[11px] font-semibold text-muted-foreground">Example of the tone</span>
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
        </Section>
  );
}

type WebsiteFound = Awaited<ReturnType<typeof readSite>>;
type Job = Awaited<ReturnType<typeof api.ai.job>>;

/** Starts the reading job and waits for its result (the job route; a page with live updates refetches sooner). */
async function readSite(url: string) {
  let job: Job = await api.onboarding.readWebsite(url);
  for (let i = 0; i < 60 && (job.status === "queued" || job.status === "running"); i++) {
    await new Promise((r) => setTimeout(r, 1000));
    job = await api.ai.job(job.id);
  }
  if (job.status !== "done") throw new Error(job.error ?? "We couldn't read that website. Fill in the answers yourself.");
  return job.result as { url: string; about: string; special: string[]; buyers: string[]; who: string | null; ages: string[]; tone: string | null };
}

/** (A1) "Your website (optional)": the AI reads the business's own page and suggests answers; nothing changes until
 *  the owner presses "Use these". */
function WebsiteReader({ onUse }: { onUse: (w: WebsiteFound) => void }) {
  const { draft: d, set } = useOb();
  const id = useId();
  const [found, setFound] = useState<WebsiteFound | null>(null);
  const read = useMutation({
    mutationFn: () => readSite(d.website ?? ""),
    onSuccess: (w) => setFound(w),
    onError: (e) => toast.error(e.message),
  });
  const empty = found && !found.about && !found.special.length && !found.buyers.length && !found.who && !found.ages.length && !found.tone;
  return (
    <div className="mt-4 flex flex-col gap-3">
      <Field label="Your website (optional)" htmlFor={`${id}-web`} hint="We can read it and suggest answers below. You check every one.">
        <div className="flex gap-2">
          <Input id={`${id}-web`} value={d.website ?? ""} placeholder="yourshop.com" inputMode="url" autoComplete="url" onChange={(e) => { set({ website: e.target.value }); setFound(null); }} />
          <Button variant="secondary" loading={read.isPending} disabled={!(d.website ?? "").trim()} onClick={() => read.mutate()}>
            <Sparkles aria-hidden />
            Read it
          </Button>
        </div>
      </Field>
      {found && (
        <div role="status" className="flex flex-col gap-2 rounded-lg border border-ai/30 bg-ai-tint p-3.5 text-sm">
          {empty ? (
            <p>We couldn&apos;t find answers on that page. Fill them in below.</p>
          ) : (
            <>
              <p className="font-medium">From your website</p>
              {found.about && <p className="text-muted-foreground">{found.about}</p>}
              <ul className="list-disc pl-5 text-muted-foreground">
                {found.special.length > 0 && <li>Special: {found.special.join(", ")}</li>}
                {found.buyers.length > 0 && <li>Buyers: {found.buyers.join(", ")}</li>}
                {found.who && <li>Mostly: {found.who}{found.ages.length ? ` · ${found.ages.join(", ")}` : ""}</li>}
                {found.tone && <li>Tone: {found.tone}</li>}
              </ul>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => { onUse(found); setFound(null); }}>Use these</Button>
                <Button size="sm" variant="ghost" onClick={() => setFound(null)}>Not now</Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
