"use client";
/* Business brain · Brand kit: tone with a sample caption, caption languages, banned words, hashtags. The logo and the shop
   colours (with a live post preview) only show while the server's image engine is on: nothing else uses them (owner
   2026-12-24). They stay saved either way. */
import { useQuery } from "@tanstack/react-query";
import { Plus, Settings2, Sparkles, Upload, X } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { TONE_DESC, TONE_ICONS } from "@/components/onboarding/tones";
import { api } from "@/lib/api";
import { useMe } from "@/lib/api/hooks";
import { useOfferedLanguage } from "@/lib/api/use-system-settings";
import { imageEngineOn } from "@/lib/own-photo";
import { COLOR_ROLES, MAX_COLORS, colorsError, normalizeTag, tagError, type TagKind } from "@contentbee/shared/rules/brand-kit";
import { kindOf } from "@/lib/kind";
import { shownPrice } from "@contentbee/shared/rules/business-kind";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import { MEDIA_RULES, mediaError } from "@contentbee/shared/rules/media";
import { can } from "@contentbee/shared/rules/roles";
import { productArt } from "@/lib/product-art";
import { languages } from "@contentbee/shared/markets/languages";
import { markets } from "@contentbee/shared/markets/registry";
import type { LogoOnPosts, Workspace } from "@contentbee/shared/types";
import type { SaveFn } from "./brand-page";
import { TileCard } from "./fields";
import { useWorkspaceToneSamples } from "./use-tone-samples";

const LOGO_OPTIONS: { value: LogoOnPosts; label: string }[] = [
  { value: "never", label: "Never" },
  { value: "corner", label: "Small, corner" },
  { value: "big", label: "Big" },
];

export function KitTab({ ws, save }: { ws: Workspace; save: SaveFn }) {
  const [brand, setBrand] = useState(ws.brand);
  const [langs, setLangs] = useState(ws.languages);
  const [logoOn, setLogoOn] = useState(ws.logoOnPosts);
  const [sampleLang, setSampleLang] = useState(ws.languages.default);
  const [colorErr, setColorErr] = useState<string | null>(null);
  const toneList = useQuery({ queryKey: ["onboarding"], queryFn: api.onboarding.get, staleTime: Infinity });
  const { sample, tones } = useWorkspaceToneSamples(ws);
  const kind = kindOf(ws.category);
  // (BT1) a plan's price with its billing period; a plan or feature without a price shows none
  const samplePrice = sample ? shownPrice(sample, ws.region, kind.id) : "";
  const c = brand.colors;
  const tone = tones.data?.find((t) => t.key.toLowerCase() === brand.tone.toLowerCase()) ?? tones.data?.[0];

  const setBrandPart = (patch: Partial<Workspace["brand"]>, opts?: { now?: boolean }) => {
    const next = { ...brand, ...patch };
    if (patch.colors) {
      const err = colorsError(patch.colors);
      setColorErr(err);
      if (err) return;
    }
    setBrand(next);
    save({ brand: next, ...(patch.colors ? { color: patch.colors[0] } : {}) }, opts);
  };
  const setLanguages = (next: Workspace["languages"]) => {
    setLangs(next);
    if (!next.captions.includes(sampleLang)) setSampleLang(next.default);
    save({ languages: next });
  };
  const offered = useOfferedLanguage(ws.languages.captions);
  const canAdd = markets.captionLanguagesFor(ws.markets).filter((l) => offered(l) && !langs.captions.includes(l.code));

  /* logo: uploaded as media (real API: checked and turned into a PNG on the server), then saved to the brand kit */
  const logoInput = useRef<HTMLInputElement>(null);
  // the logo is part of the workspace settings: only people who manage the workspace can change it (the API agrees)
  const canManage = can(useMe().data?.role, "manage");
  const [logoBusy, setLogoBusy] = useState(false);
  const replaceLogo = async (file?: File | null) => {
    if (!file) return;
    const bad = mediaError("logo", { type: file.type, size: file.size });
    if (bad) return void toast.error(bad);
    setLogoBusy(true);
    try {
      const m = await api.media.upload(file, "logo");
      setBrandPart({ logo: { id: m.id, src: m.src, thumb: m.thumb, name: m.name } }, { now: true }); // a file: save at once, not after the typing delay
      toast("Logo replaced", { icon: <Upload className="size-4" /> });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLogoBusy(false);
    }
  };
  const logoMark = (dark: boolean) => {
    const l = dark ? (brand.logoDark ?? brand.logo) : brand.logo;
    const label = `${workspaceLabel(ws.name)} logo on a ${dark ? "dark" : "light"} background`;
    // eslint-disable-next-line @next/next/no-img-element -- the uploaded logo (signed address)
    if (l?.src) return <img src={l.src} alt={label} className="max-h-16 max-w-[70%] object-contain" />;
    return <span className={cn("grid size-16 place-items-center rounded-[18px] font-display text-2xl font-bold text-white", dark && "shadow-[0_0_0_2px_rgb(255_255_255/.15)]")} style={{ background: c[0] }} aria-label={label} role="img">{ws.initials}</span>;
  };

  return (
    <div className="grid gap-4 @4xl:grid-cols-12">
      {imageEngineOn(ws) && (
        <>
          <TileCard
            title="Logo"
            className="@4xl:col-span-4"
            action={<Button variant="quiet" size="sm" loading={logoBusy} disabled={!canManage} title={canManage ? undefined : "Only the owner can change the logo."} onClick={() => logoInput.current?.click()}><Upload aria-hidden />Replace</Button>}
          >
            <input ref={logoInput} type="file" accept={MEDIA_RULES.logo.mimes.join(",")} className="sr-only" tabIndex={-1} aria-label="New logo file" onChange={(e) => { void replaceLogo(e.target.files?.[0]); e.target.value = ""; }} />
            <div className="grid gap-2.5">
              <div className="grid aspect-[16/7] place-items-center rounded-md border border-line bg-[#F4F9F8]">{logoMark(false)}</div>
              <div className="grid aspect-[16/7] place-items-center rounded-md" style={{ background: c[2] ?? "#2B2A33" }}>{logoMark(true)}</div>
            </div>
            <div className="mt-4 flex flex-col gap-1.5">
              <span className="text-sm font-semibold" id="logo-on-posts">Logo on post images</span>
              <Segmented label="Logo on post images" size="sm" value={logoOn} onChange={(v) => { setLogoOn(v); save({ logoOnPosts: v }); }} options={LOGO_OPTIONS} />
            </div>
          </TileCard>

          <TileCard
            title={kind.words.kit.colours}
            sub="Tap a colour to change it."
            className="@4xl:col-span-8"
            action={<span className="inline-flex items-center gap-1 rounded-xs bg-ai-tint px-2 py-1 text-[11px] font-bold tracking-[.04em] text-ai-ink uppercase"><Sparkles className="size-3.5" aria-hidden />From your logo</span>}
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(110px,1fr))]">
              {c.map((col, i) => (
                <div key={i} className="group relative overflow-hidden rounded-md border border-line bg-surface transition-[transform,box-shadow] duration-(--d-base) hover:-translate-y-0.5 hover:shadow-md focus-within:shadow-focus">
                  <label className="block cursor-pointer">
                    <span className="block h-[84px]" style={{ background: col }} />
                    <input
                      type="color"
                      value={col.toLowerCase()}
                      aria-label={`${COLOR_ROLES[i] ?? "Extra"} colour, ${col.toUpperCase()}`}
                      className="absolute inset-0 h-[84px] w-full cursor-pointer opacity-0"
                      onChange={(e) => setBrandPart({ colors: c.map((x, j) => (j === i ? e.target.value.toUpperCase() : x)) })}
                    />
                    <span className="block px-2.5 py-2">
                      <span className="block text-sm font-semibold">{COLOR_ROLES[i] ?? "Extra"}</span>
                      <span className="type-micro text-muted-foreground tabular-nums">{col.toUpperCase()}</span>
                    </span>
                  </label>
                  {i >= COLOR_ROLES.length && (
                    <button type="button" onClick={() => setBrandPart({ colors: c.filter((_, j) => j !== i) })} aria-label={`Remove ${col.toUpperCase()}`} className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-surface/90 text-ink-2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100">
                      <X className="size-3.5" aria-hidden />
                    </button>
                  )}
                </div>
              ))}
              {c.length < MAX_COLORS && (
                <label className="relative grid min-h-[130px] cursor-pointer place-items-center rounded-md border-[1.5px] border-dashed border-line-strong text-muted-foreground hover:border-brand hover:text-ink focus-within:shadow-focus">
                  <Plus aria-hidden />
                  <input type="color" aria-label="Add a colour" defaultValue="#3FA7A0" className="absolute inset-0 cursor-pointer opacity-0" onChange={(e) => setBrandPart({ colors: [...c, e.target.value.toUpperCase()] })} />
                </label>
              )}
            </div>
            {colorErr && <p className="mt-2 text-sm text-danger-ink" role="alert">{colorErr}</p>}
            <div className="mt-4.5 grid items-center gap-4 rounded-md bg-sunken p-3.5 sm:grid-cols-[150px_minmax(0,1fr)]">
              {sample ? (
                <div className="relative aspect-[4/5] overflow-hidden rounded-[10px] transition-colors duration-(--d-base)" style={{ background: c[1] ?? c[0] }}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                  <img src={productArt(sample, { bg: c[1] ?? c[0] })} alt={`Sample post with ${sample.name}`} className="size-full object-cover" />
                  {samplePrice && <span className="absolute bottom-2 left-2 rounded-[7px] px-2 py-1 text-xs font-bold text-white transition-colors duration-(--d-base)" style={{ background: c[0] }}>{samplePrice}</span>}
                  {logoOn !== "never" && (
                    <span className={cn("absolute top-2 right-2 grid place-items-center rounded-[6px] font-display font-bold text-white transition-all", logoOn === "big" ? "size-9 text-xs" : "size-[22px] text-[9px]")} style={{ background: c[0] }}>{ws.initials}</span>
                  )}
                </div>
              ) : (
                <Skeleton className="aspect-[4/5]" />
              )}
              <div>
                <div className="text-sm font-semibold">How your colours look on a post</div>
                <p className="mt-1 text-sm text-muted-foreground">{kind.words.kit.unchanged}</p>
                <div className="mt-3 flex gap-1.5" aria-hidden>{c.map((x, i) => <span key={i} className="size-[18px] rounded-[5px] shadow-[inset_0_0_0_1px_rgb(0_0_0/.1)]" style={{ background: x }} />)}</div>
              </div>
            </div>
          </TileCard>
        </>
      )}

      <TileCard
        title="Tone of voice"
        className="@4xl:col-span-7"
        action={langs.captions.length > 1 ? (
          <Segmented label="Sample caption language" size="sm" value={sampleLang} onChange={setSampleLang} options={langs.captions.map((l) => ({ value: l, label: languages.has(l) ? languages.get(l).native : l }))} />
        ) : undefined}
      >
        <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Tone of voice">
          {(toneList.data?.tones ?? []).map((t) => {
            const on = brand.tone.toLowerCase() === t.key.toLowerCase();
            return (
              <button key={t.key} type="button" role="radio" aria-checked={on} onClick={() => setBrandPart({ tone: t.key })} className={cn("flex items-center gap-3 rounded-lg border border-line bg-surface p-3.5 text-left transition-colors duration-(--d-fast) hover:border-line-strong", on && "border-brand bg-brand-tint")}>
                <span className={cn("grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-sunken [&_svg]:size-5", on && "bg-brand text-brand-on")}>{TONE_ICONS[t.key]}</span>
                <span><span className="type-card-title block">{t.key}</span><span className="type-micro text-muted-foreground">{TONE_DESC[t.key]}</span></span>
              </button>
            );
          })}
        </div>
        <div className="mt-3.5 overflow-hidden rounded-lg border border-line">
          <div className="flex items-center gap-2.5 border-b border-line bg-sunken px-3 py-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
            {sample && <img src={productArt(sample)} alt="" className="size-[30px] rounded-[8px] object-cover" />}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Sample caption</div>
              {sample && <div className="type-micro text-muted-foreground">{[sample.name, samplePrice].filter(Boolean).join(" · ")}</div>}
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-ai-ink"><Sparkles className="size-3" aria-hidden />AI</span>
          </div>
          <div className="min-h-[76px] px-4 py-3.5 text-[15px]" aria-live="polite">
            {tone ? (
              <span key={`${tone.key}-${sampleLang}`} lang={sampleLang} className="block animate-in duration-200 fade-in slide-in-from-bottom-1">
                {tone.samples[sampleLang] ?? tone.samples[langs.default] ?? Object.values(tone.samples)[0]}
              </span>
            ) : (
              <Skeleton className="h-12" />
            )}
          </div>
        </div>
      </TileCard>

      <TileCard title="Words" className="@4xl:col-span-5">
        <div className="mb-2 text-sm font-semibold">Caption languages</div>
        <div className="mb-5 flex flex-wrap gap-1.5" role="group" aria-label="Caption languages">
          {langs.captions.map((code) => {
            const l = languages.has(code) ? languages.get(code) : null;
            const isDefault = code === langs.default;
            return (
              <span key={code} lang={code} title={l?.name} className="inline-flex h-[30px] items-center gap-1.5 rounded-full border border-ink bg-ink px-3 text-[13px] font-medium text-paper">
                {l?.native ?? code}
                {isDefault ? (
                  <span className="text-[11px] opacity-70">Default</span>
                ) : (
                  <button
                    type="button"
                    aria-label={`Remove ${l?.name ?? code}`}
                    className="-mr-1.5 grid size-5 place-items-center rounded-full hover:bg-white/20"
                    onClick={() => { setLanguages({ ...langs, captions: langs.captions.filter((x) => x !== code) }); toast(`${l?.name ?? code} removed from caption languages`); }}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                )}
              </span>
            );
          })}
          <Popover>
            <PopoverTrigger asChild>
              <Chip className="border-dashed"><Plus aria-hidden />Add language</Chip>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-60 p-1.5">
              {canAdd.length ? canAdd.map((l) => (
                <button key={l.code} type="button" className="flex w-full items-center gap-2 rounded-sm px-2.5 py-2 text-left text-sm hover:bg-sunken" onClick={() => { setLanguages({ ...langs, captions: [...langs.captions, l.code] }); toast(`${l.name} added to caption languages`); }}>
                  <span className="flex-1" lang={l.code}>{l.native}</span>
                  <span className="type-micro text-muted-foreground">{l.name}</span>
                </button>
              )) : <p className="px-2.5 py-2 text-sm text-muted-foreground">All available languages are on.</p>}
              <Link href="/app/settings?tab=region" className="mt-1 flex items-center gap-2 rounded-sm border-t border-line px-2.5 py-2 text-sm hover:bg-sunken"><Settings2 className="size-4" aria-hidden />All language settings</Link>
            </PopoverContent>
          </Popover>
        </div>
        <TagList kind="banned" label="Banned words" placeholder="Add a word…" list={brand.banned} onChange={(banned) => setBrandPart({ banned })} />
        <TagList kind="hashtags" label="Your hashtags" placeholder="#Add" list={brand.hashtags} onChange={(hashtags) => setBrandPart({ hashtags })} className="mt-5" />
      </TileCard>
    </div>
  );
}

function TagList({ kind, label, placeholder, list, onChange, className }: { kind: TagKind; label: string; placeholder: string; list: string[]; onChange: (l: string[]) => void; className?: string }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const inputId = `tags-${kind}`;
  const add = () => {
    const err = tagError(kind, value, list);
    setError(err);
    if (err) return;
    const v = normalizeTag(kind, value);
    onChange([...list, v]);
    setFresh(v);
    setValue("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add();
    } else if (e.key === "Backspace" && !value && list.length) {
      onChange(list.slice(0, -1));
    }
  };
  return (
    <div className={className}>
      <div className="mb-2 flex items-center justify-between">
        <label htmlFor={inputId} className="text-sm font-semibold">{label}</label>
        <span className="grid h-5 min-w-5 place-items-center rounded-full bg-sunken px-1.5 text-[11px] font-bold tabular-nums">{list.length}</span>
      </div>
      <div className={cn("flex flex-wrap items-center gap-1.5 rounded-sm border border-line-strong bg-surface p-2 transition-[border-color,box-shadow] focus-within:border-brand-strong focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_22%,transparent)]", error && "border-danger")}>
        <ul className="contents" aria-label={label}>
          {list.map((t) => (
            <li key={t} className={cn("inline-flex h-7 items-center gap-1 rounded-full pr-1.5 pl-2.5 text-[13px] font-medium", kind === "banned" ? "bg-danger-tint text-danger-ink" : "bg-info-tint text-info-ink", t === fresh && "animate-in duration-200 zoom-in-90")}>
              {t}
              <button type="button" onClick={() => onChange(list.filter((x) => x !== t))} aria-label={`Remove ${t}`} className="grid size-5 place-items-center rounded-full opacity-70 hover:opacity-100">
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <input
          id={inputId}
          value={value}
          placeholder={placeholder}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `${inputId}-err` : undefined}
          onChange={(e) => { setValue(e.target.value); setError(null); }}
          onKeyDown={onKey}
          onBlur={() => value.trim() && add()}
          className="h-7 min-w-[120px] flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
        />
      </div>
      {error && <p id={`${inputId}-err`} className="mt-1 text-xs text-danger-ink" role="alert">{error}</p>}
    </div>
  );
}
