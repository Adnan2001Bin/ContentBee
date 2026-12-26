"use client";
/* Onboarding step 2 · voice: the tone every caption is written in, with a sample caption. The logo and the brand colours
   aren't asked here (owner 2026-12-24): only the image engine uses them, and Brand kit shows them while it is on. */
import { cn } from "cn";
import { sampleLangs } from "@/components/brand/brain-card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { BRAND } from "@contentbee/shared/brand";
import { languages } from "@contentbee/shared/markets/languages";
import { sampleProductOf, useToneSamples } from "./brain-preview";
import { useOb } from "./context";
import { Section, StepHead } from "./steps-profile";
import { TONE_DESC, TONE_ICONS } from "./tones";

export function StepBrand() {
  const { data, draft: d, set } = useOb();
  const tones = useToneSamples();
  const sample = tones.data?.find((t) => t.key === d.tone) ?? tones.data?.[0];
  const product = sampleProductOf(d.products);
  return (
    <>
      <StepHead step={2} name="Voice" title="How your posts should sound" lead={`${BRAND.name} writes every caption in this voice. You can change it later in Business brain.`} />
      <Section title="Tone of voice" hint="Try one to see a sample caption.">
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
    </>
  );
}
