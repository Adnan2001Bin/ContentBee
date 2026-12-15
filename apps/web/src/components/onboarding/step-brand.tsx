"use client";
/* Onboarding step 2 · brand: logo, brand colours with roles, a live post preview and the voice. */
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Check, Copy, ImageUp, Loader2, Pencil, Plus, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { cn } from "cn";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import {
  MAX_PALETTE, ROLES, ROLE_HINT, ROLE_LABEL, assignRoles, colorError, colorLabel, contrast, extractColors, hasColor, hasTransparency,
  normalizeHex, previewColors, primaryOf, readableOn, suggestRole, withPrimary, type BrandColor, type ColorRole,
} from "@contentbee/shared/rules/brand-colors";
import { initialsOf } from "@contentbee/shared/rules/onboarding";
import { productArt } from "@/lib/product-art";
import type { DraftLogo } from "@contentbee/shared/types";
import { useOb } from "./context";
import { AiHint, BrandVoice, Section, StepHead } from "./steps-profile";

const LOGO_TYPES: Record<string, string> = { "image/png": "PNG", "image/jpeg": "JPG", "image/svg+xml": "SVG", "image/webp": "WebP" };
const MAX_LOGO = 2 * 1024 * 1024;

export function StepBrand() {
  const [finding, setFinding] = useState(false);
  return (
    <>
      <StepHead step={2} name="Brand" title="Your look and your voice" lead="ContentBee uses these on every image, video and caption it makes for you." />
      <div className="flex flex-col gap-8">
        <LogoSection onColors={setFinding} />
        <ColoursSection finding={finding} setFinding={setFinding} />
        <PreviewSection />
        <BrandVoice />
      </div>
    </>
  );
}

/* ---------- logo ---------- */

/** Reads a logo file in the browser: data URL, size and the colours in it. */
async function readLogo(file: File): Promise<{ logo: DraftLogo; colors: string[] }> {
  const type = LOGO_TYPES[file.type];
  if (!type) throw new Error("Use a PNG, JPG, SVG or WebP file.");
  if (file.size > MAX_LOGO) throw new Error("That file is over 2 MB. Please pick a smaller one.");
  const src = await new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(new Error("We couldn't read that file."));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((ok, fail) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => fail(new Error("That file doesn't look like an image."));
    i.src = src;
  });
  let colors: string[] = [];
  let transparent = type === "SVG";
  try {
    // a small copy with the logo's own shape, so empty margins don't count as transparent
    const w = img.naturalWidth || 64;
    const h = img.naturalHeight || 64;
    const s = 64 / Math.max(w, h);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.imageSmoothingEnabled = false; // no blended edge pixels
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const px = ctx.getImageData(0, 0, c.width, c.height).data;
      colors = extractColors(px, 5);
      transparent = transparent || hasTransparency(px);
    }
  } catch {
    /* some SVGs can't be read back: no colours, the logo still works */
  }
  return { logo: { name: file.name, type, width: img.naturalWidth, height: img.naturalHeight, bytes: file.size, src, transparent }, colors };
}

function LogoSection({ onColors }: { onColors: (busy: boolean) => void }) {
  const { draft: d, set } = useOb();
  const input = useRef<HTMLInputElement>(null);
  const darkInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const switchId = useId();
  const logo = d.logo ?? null;

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const read = await readLogo(file);
      const saved = await api.onboarding.uploadLogo(read.logo, file);
      return { logo: saved, colors: read.colors };
    },
    onMutate: (file) => {
      setError(null);
      setPending(file.name);
    },
    onSuccess: ({ logo: l, colors }) => {
      set({ logo: l });
      onColors(true);
      window.setTimeout(() => {
        set((cur) => {
          if (!cur.palette.length) return { palette: assignRoles(colors), suggested: [] };
          return { suggested: colors.filter((c) => !hasColor(cur.palette, c)) };
        });
        onColors(false);
      }, 700);
    },
    onError: (e) => setError(e.message),
    onSettled: () => setPending(null),
  });

  const dark = useMutation({
    mutationFn: async (file: File) => api.onboarding.uploadLogo((await readLogo(file)).logo, file),
    onSuccess: (l) => set((cur) => (cur.logo ? { logo: { ...cur.logo, darkSrc: l.src, ...(l.mediaId ? { darkMediaId: l.mediaId } : {}) } } : {})),
    onError: (e) => setError(e.message),
  });

  const pick = (file?: File | null) => file && upload.mutate(file);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    pick(e.dataTransfer.files?.[0]);
  };

  return (
    <Section title="Logo" hint="Used on your branded images and videos." aside={logo && !pending ? <Badge tone="ok" dot>Uploaded</Badge> : undefined}>
      <input ref={input} type="file" accept={Object.keys(LOGO_TYPES).join(",")} className="sr-only" tabIndex={-1} aria-label="Logo file" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={darkInput} type="file" accept={Object.keys(LOGO_TYPES).join(",")} className="sr-only" tabIndex={-1} aria-label="Logo file for dark backgrounds" onChange={(e) => { const f = e.target.files?.[0]; if (f) dark.mutate(f); e.target.value = ""; }} />
      <div className="rounded-lg border border-line bg-surface">
        {pending ? (
          <div className="flex flex-col gap-3 p-4" role="status" aria-live="polite">
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-md bg-sunken text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{pending}</div>
                <div className="text-xs text-muted-foreground">Uploading and reading your colours…</div>
              </div>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full w-2/3 animate-pulse rounded-full bg-brand" /></div>
          </div>
        ) : !logo ? (
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={onDrop}
            className={cn("m-3 flex flex-col items-center gap-2 rounded-md border-[1.5px] border-dashed border-line-strong px-4 py-8 text-center transition-colors", drag && "border-brand bg-brand-tint")}
          >
            <span className="grid size-11 place-items-center rounded-full bg-sunken text-ink-2"><ImageUp className="size-5" aria-hidden /></span>
            <p className="text-sm font-semibold">Drop your logo here or <button type="button" className="text-brand-text underline underline-offset-4 outline-none focus-visible:shadow-glow" onClick={() => input.current?.click()}>browse</button></p>
            <p className="text-xs text-muted-foreground">PNG, JPG, SVG or WebP · up to 2 MB · a transparent background works best</p>
          </div>
        ) : (
          <div className="flex flex-col gap-4 p-4" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
            <div className={cn("grid grid-cols-2 gap-3 rounded-md transition-shadow", drag && "shadow-glow")}>
              <LogoTile bg="light" logo={logo} />
              <LogoTile bg="dark" logo={logo} />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="min-w-0 flex-1 basis-56">
                <div className="truncate text-[15px] font-semibold">{logo.name}</div>
                <div className="text-xs text-muted-foreground tabular-nums">
                  {logo.type} · {logo.width && logo.height ? `${logo.width} × ${logo.height} px` : "Vector"} · {formatBytes(logo.bytes)}
                  {logo.transparent && " · Transparent background"}
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => input.current?.click()}>
                  <RefreshCw aria-hidden />
                  Replace
                </Button>
                <Button variant="quiet" size="sm" onClick={() => { set({ logo: null, suggested: [] }); toast("Logo removed. Your initials are used until you add one."); }}>
                  <Trash2 aria-hidden />
                  Remove
                </Button>
              </div>
            </div>
            {logo.src && !logo.transparent && (
              <p className="flex items-start gap-1.5 rounded-md bg-sunken px-3 py-2 text-xs text-ink-2">
                <AlertTriangle className="mt-px size-3.5 shrink-0 text-warn-ink" aria-hidden />
                Your logo has a solid background. A transparent PNG or SVG sits more cleanly on photos.
              </p>
            )}
            <div className="text-xs text-muted-foreground">
              {logo.darkSrc ? (
                <span className="flex flex-wrap items-center gap-x-2">
                  A separate version is used on dark backgrounds.
                  <button type="button" className="font-medium text-ink underline underline-offset-4" onClick={() => set((cur) => (cur.logo ? { logo: { ...cur.logo, darkSrc: null } } : {}))}>Remove it</button>
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-x-2">
                  Optional:
                  <button type="button" className="font-medium text-ink underline underline-offset-4" onClick={() => darkInput.current?.click()}>add a version for dark backgrounds</button>
                </span>
              )}
            </div>
          </div>
        )}
        <div className="flex items-start gap-3 border-t border-line px-4 py-3.5">
          <Switch id={switchId} checked={d.logoAuto} onCheckedChange={(v) => set({ logoAuto: v })} className="mt-0.5" />
          <label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer">
            <span className="block text-sm font-medium">Automatically include logo in generated graphics</span>
            <span className="block text-xs text-muted-foreground">You can still turn it on or off for each post later.</span>
          </label>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
    </Section>
  );
}

function LogoMark({ logo, size = 64, dark = false }: { logo: DraftLogo | null; size?: number; dark?: boolean }) {
  const { draft: d } = useOb();
  const src = dark ? (logo?.darkSrc ?? logo?.src) : logo?.src;
  const primary = primaryOf(d.palette)?.hex ?? "#E8B23A";
  if (src)
    // eslint-disable-next-line @next/next/no-img-element -- local data URL from the file the owner picked
    return <img src={src} alt="" style={{ width: size, height: size }} className="object-contain" />;
  return (
    <span className="grid place-items-center rounded-[22%] font-display font-bold" style={{ width: size, height: size, fontSize: size * 0.34, background: primary, color: readableOn(primary) }}>
      {initialsOf(d.name)}
    </span>
  );
}

function LogoTile({ bg, logo }: { bg: "light" | "dark"; logo: DraftLogo }) {
  return (
    <figure className={cn("flex flex-col items-center gap-2 rounded-md px-3 pt-5 pb-3", bg === "light" ? "border border-line bg-[#F7F3EC]" : "bg-[#232129]")}>
      <LogoMark logo={logo} size={64} dark={bg === "dark"} />
      <figcaption className={cn("text-xs font-medium", bg === "light" ? "text-[#5B5866]" : "text-white/80")}>{bg === "light" ? "Light background" : "Dark background"}</figcaption>
    </figure>
  );
}

/* ---------- colours ---------- */

function ColoursSection({ finding, setFinding }: { finding: boolean; setFinding: (b: boolean) => void }) {
  const { draft: d, set, starter } = useOb();
  const [open, setOpen] = useState<number | "new" | null>(null);
  const full = d.palette.length >= MAX_PALETTE;

  const findInLogo = () => {
    setFinding(true);
    window.setTimeout(() => {
      // the demo logo's colours are the business type's colours; an uploaded logo's were read when it was picked
      const found = d.logo?.src ? d.suggested : starter.colors;
      const fresh = found.map((c) => normalizeHex(c) ?? c).filter((c) => !hasColor(d.palette, c));
      set({ suggested: fresh });
      setFinding(false);
      if (!fresh.length) toast("All the colours in your logo are already in your palette.", { icon: <Check className="size-4" /> });
    }, 700);
  };
  const accept = (hex: string) =>
    set((cur) => {
      if (cur.palette.length >= MAX_PALETTE) {
        toast.error(`Up to ${MAX_PALETTE} colours. Remove one first.`);
        return {};
      }
      if (hasColor(cur.palette, hex)) return { suggested: cur.suggested.filter((c) => c !== hex) };
      return { palette: [...cur.palette, { hex, role: suggestRole(cur.palette, hex) }], suggested: cur.suggested.filter((c) => c !== hex) };
    });
  const acceptAll = () =>
    set((cur) => {
      const palette = [...cur.palette];
      for (const hex of cur.suggested) if (palette.length < MAX_PALETTE && !hasColor(palette, hex)) palette.push({ hex, role: suggestRole(palette, hex) });
      return { palette, suggested: [] };
    });

  return (
    <Section
      title="Brand colours"
      hint="Choose the colours that represent your brand. Tap a colour to edit it."
      aside={<Badge tone="ok">{d.palette.length} {d.palette.length === 1 ? "colour" : "colours"}</Badge>}
    >
      <div className="rounded-lg border border-line bg-surface p-4">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3" role="list" aria-label="Your colour palette">
          {d.palette.map((c, i) => (
            <div key={`${c.hex}-${i}`} role="listitem">
              <ColorEditor index={i} open={open === i} onOpenChange={(o) => setOpen(o ? i : null)}>
                <ColorCard swatch={c} label={colorLabel(d.palette, i)} selected={open === i} />
              </ColorEditor>
            </div>
          ))}
          {!full && (
            <div role="listitem">
              <ColorEditor index={-1} open={open === "new"} onOpenChange={(o) => setOpen(o ? "new" : null)}>
                <button type="button" className={cn("flex h-full min-h-[118px] w-full flex-col items-center justify-center gap-1.5 rounded-md border-[1.5px] border-dashed border-line-strong text-sm font-medium text-muted-foreground outline-none transition-colors hover:border-brand hover:text-ink focus-visible:shadow-glow", open === "new" && "border-brand text-ink")}>
                  <Plus className="size-4" aria-hidden />
                  Add colour
                </button>
              </ColorEditor>
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5">
          <span className="text-xs text-muted-foreground">{full ? `That's the most a palette can hold (${MAX_PALETTE}).` : "Only Primary is required. Add the other roles if you have them."}</span>
          <Button variant="quiet" size="sm" onClick={findInLogo} disabled={finding} className="text-ai-ink">
            {finding ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
            Found in your logo
          </Button>
        </div>

        {(finding || d.suggested.length > 0) && (
          <div className="mt-3 rounded-md border border-ai-tint-2 bg-ai-tint/60 p-3.5" aria-live="polite">
            {finding ? (
              <div className="flex items-center gap-2.5 text-sm text-ai-ink" role="status">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Finding the colours in your logo…
                <span className="ml-auto flex gap-1.5" aria-hidden>{[0, 1, 2, 3].map((i) => <span key={i} className="size-6 animate-pulse rounded-md bg-ai-tint-2" />)}</span>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <AiHint>Suggested from your logo</AiHint>
                  <div className="flex gap-1.5">
                    <Button variant="quiet" size="sm" onClick={() => set({ suggested: [] })}>Dismiss all</Button>
                    <Button variant="ghost" size="sm" onClick={acceptAll} disabled={full}>Add all</Button>
                  </div>
                </div>
                <ul className="mt-2.5 flex flex-wrap gap-2">
                  {d.suggested.map((hex) => (
                    <li key={hex} className="flex items-center gap-2 rounded-full border border-line bg-surface py-1 pr-1 pl-1.5">
                      <span className="size-6 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/.1)]" style={{ background: hex }} aria-hidden />
                      <span className="font-mono text-xs">{hex}</span>
                      <button type="button" aria-label={`Add ${hex}`} onClick={() => accept(hex)} disabled={full} className="grid size-7 place-items-center rounded-full text-ok-ink outline-none hover:bg-ok-tint focus-visible:shadow-glow disabled:opacity-40"><Check className="size-3.5" aria-hidden /></button>
                      <button type="button" aria-label={`Dismiss ${hex}`} onClick={() => set((cur) => ({ suggested: cur.suggested.filter((c) => c !== hex) }))} className="grid size-7 place-items-center rounded-full text-muted-foreground outline-none hover:bg-sunken focus-visible:shadow-glow"><X className="size-3.5" aria-hidden /></button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </Section>
  );
}

function ColorCard({ swatch: color, label, selected, ...props }: { swatch: BrandColor; label: string; selected: boolean } & React.ComponentProps<"button">) {
  const primary = color.role === "primary";
  return (
    <button
      type="button"
      aria-label={`Edit ${label}${color.name?.trim() ? ` (${ROLE_LABEL[color.role]})` : ""} colour, ${color.hex}`}
      className={cn(
        "group flex w-full flex-col gap-2 rounded-md border border-line bg-surface p-1.5 text-left outline-none transition-[border-color,box-shadow] hover:border-line-strong focus-visible:shadow-glow",
        primary && "border-ink shadow-[0_0_0_1px_var(--ink)] hover:border-ink",
        selected && "border-brand shadow-[0_0_0_2px_var(--brand)] hover:border-brand",
      )}
      {...props}
    >
      <span className="relative block h-16 rounded-[10px] shadow-[inset_0_0_0_1px_rgb(0_0_0/.08)]" style={{ background: color.hex }}>
        {primary && <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-surface text-ink shadow-xs"><Check className="size-3" strokeWidth={3} aria-hidden /></span>}
      </span>
      <span className="flex items-end justify-between gap-1 px-1 pb-0.5">
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-semibold">{label}</span>
          <span className="block font-mono text-[11px] text-muted-foreground">{color.name?.trim() ? `${ROLE_LABEL[color.role]} · ` : ""}{color.hex}</span>
        </span>
        <Pencil className="mb-0.5 size-3.5 shrink-0 text-faint transition-colors group-hover:text-ink" aria-hidden />
      </span>
    </button>
  );
}

/** Edits one colour (index ≥ 0) or adds a new one (index −1) in a small popover. */
function ColorEditor({ index, open, onOpenChange, children }: { index: number; open: boolean; onOpenChange: (o: boolean) => void; children: React.ReactElement }) {
  const { draft: d, set } = useOb();
  const cur = index >= 0 ? d.palette[index] : undefined;
  const isNew = !cur;
  const id = useId();
  const [hex, setHex] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<ColorRole>("accent");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    const start = cur?.hex ?? nextColor(d.palette);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the form starts from the colour each time it opens
    setHex(start);
    setName(cur?.name ?? "");
    setRole(cur?.role ?? suggestRole(d.palette, start));
    setTouched(false);
    // only when it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const norm = normalizeHex(hex);
  const error = colorError(d.palette, hex, index);
  const shown = norm ?? cur?.hex ?? "#FFFFFF";
  const oldPrimary = d.palette.findIndex((c, j) => c.role === "primary" && j !== index);
  const lockedPrimary = cur?.role === "primary";

  const save = () => {
    setTouched(true);
    if (error || !norm) return;
    set((s) => {
      const next: BrandColor = { hex: norm, role, ...(name.trim() ? { name: name.trim() } : {}) };
      let palette = isNew ? [...s.palette, next] : s.palette.map((c, j) => (j === index ? next : c));
      const at = isNew ? palette.length - 1 : index;
      if (role === "primary") palette = withPrimary(palette, at);
      else if (!palette.some((c) => c.role === "primary")) palette = withPrimary(palette, 0);
      return { palette, suggested: s.suggested.filter((c) => !hasColor(palette, c)) };
    });
    onOpenChange(false);
  };
  const remove = () => {
    if (!cur) return;
    set((s) => {
      let palette = s.palette.filter((_, j) => j !== index);
      if (cur.role === "primary" && palette.length) {
        palette = withPrimary(palette, 0);
        toast(`${colorLabel(palette, 0)} (${palette[0].hex}) is now your primary colour.`);
      }
      return { palette };
    });
    onOpenChange(false);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown);
      toast(`Copied ${shown}`);
    } catch {
      toast.error("Couldn't copy. Select the value and copy it instead.");
    }
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-[min(320px,calc(100vw-24px))] gap-3.5 p-4" aria-label={isNew ? "Add a brand colour" : "Edit brand colour"} onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold">{isNew ? "Add a brand colour" : "Edit brand colour"}</h3>
          <button type="button" aria-label="Close" onClick={() => onOpenChange(false)} className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-sunken"><X className="size-4" aria-hidden /></button>
        </div>
        <div className="flex h-16 items-end justify-end rounded-md p-2 shadow-[inset_0_0_0_1px_rgb(0_0_0/.08)]" style={{ background: shown }}>
          <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums" style={{ background: readableOn(shown), color: shown }}>
            Text {contrast(shown, readableOn(shown)).toFixed(1)}:1
          </span>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-ink-2">Colour name <span className="font-normal text-muted-foreground">(optional)</span></span>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={ROLE_LABEL[role]} maxLength={24} className="h-9" />
        </label>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-hex`} className="text-xs font-medium text-ink-2">HEX value</label>
          <div className={cn("flex h-9 items-center gap-2 rounded-sm border border-line-strong bg-surface pr-1 pl-1.5 focus-within:border-brand-600", touched && error && "border-danger")}>
            <span className="relative size-6 shrink-0 overflow-hidden rounded-[6px] shadow-[inset_0_0_0_1px_rgb(0_0_0/.12)]" style={{ background: shown }}>
              <input type="color" aria-label="Colour picker" value={shown.toLowerCase()} onChange={(e) => setHex(e.target.value.toUpperCase())} className="absolute inset-0 size-full cursor-pointer opacity-0" />
            </span>
            <input
              id={`${id}-hex`}
              value={hex}
              onChange={(e) => setHex(e.target.value.toUpperCase())}
              onBlur={() => { setTouched(true); if (norm) setHex(norm); }}
              onKeyDown={(e) => e.key === "Enter" && save()}
              spellCheck={false}
              maxLength={7}
              aria-invalid={touched && !!error}
              aria-describedby={`${id}-err`}
              className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
            />
            <button type="button" aria-label="Copy HEX value" onClick={copy} className="grid size-7 place-items-center rounded-[6px] text-muted-foreground hover:bg-sunken hover:text-ink"><Copy className="size-3.5" aria-hidden /></button>
          </div>
          <p id={`${id}-err`} role={touched && error ? "alert" : undefined} className="min-h-4 text-xs text-danger-ink">{touched && error ? error : ""}</p>
        </div>
        <label className="-mt-2 flex flex-col gap-1.5">
          <span className="text-xs font-medium text-ink-2">Colour role</span>
          <NativeSelect value={role} onChange={(e) => setRole(e.target.value as ColorRole)} disabled={lockedPrimary} className="[&_select]:h-9 [&_select]:text-sm">
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </NativeSelect>
          <span className="text-xs text-muted-foreground">
            {lockedPrimary
              ? "To change this, make another colour the primary."
              : role === "primary" && oldPrimary >= 0
                ? `${colorLabel(d.palette, oldPrimary)} (${d.palette[oldPrimary].hex}) stops being primary.`
                : ROLE_HINT[role]}
          </span>
        </label>
        <div className="flex items-center gap-2 pt-1">
          {!isNew && d.palette.length > 1 && (
            <Button variant="quiet" size="sm" onClick={remove} className="mr-auto text-danger-ink" aria-label={`Remove ${cur.hex}`}>
              <Trash2 aria-hidden />
              Remove
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)} className={cn((isNew || d.palette.length <= 1) && "ml-auto")}>Cancel</Button>
          <Button size="sm" onClick={save}>Save colour</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A starting colour for "Add colour" that isn't in the palette yet. */
function nextColor(palette: BrandColor[]): string {
  const pool = ["#11837B", "#3F6FD8", "#E8B23A", "#7A4FD0", "#D9534F", "#2B2A33", "#F6E7DC"];
  return pool.find((c) => !hasColor(palette, c)) ?? "#3FA7A0";
}

/* ---------- live preview ---------- */

function PreviewSection() {
  const { draft: d, fmt } = useOb();
  const pc = previewColors(d.palette);
  // The business's own first product (never an example product it doesn't sell); without one, just its name.
  const product = d.products.find((p) => p.name.trim()) ?? null;
  const lang = d.captions[0] ?? "en";
  const support = product ? [product.category, product.price != null ? fmt.money(product.price) : ""].filter(Boolean).join(" · ") : "";
  const art = product?.shape ? productArt({ id: `pv-${product.key}`, color: product.color, shape: product.shape, tags: product.tags }, { bg: pc.primary }) : null;
  const readable = contrast(pc.text, pc.bg) >= 4.5 && contrast(pc.onPrimary, pc.primary) >= 3;

  return (
    <Section title="Brand preview" hint="How your colours look on a generated post. It updates as you edit.">
      <figure className="overflow-hidden rounded-lg border border-line" aria-label="Example post in your brand colours">
        <div className="grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_168px] sm:items-center sm:p-6" style={{ background: pc.bg, color: pc.text }}>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              {d.logoAuto && <LogoMark logo={d.logo ?? null} size={30} />}
              <span className="rounded-full px-2.5 py-1 text-[11px] font-bold tracking-[.04em] uppercase" style={{ background: pc.accent, color: pc.onAccent }}>New</span>
            </div>
            <p className="mt-3 font-display text-[22px] leading-tight font-semibold tracking-[-0.01em] break-words">{product?.name.trim() || d.name.trim() || "Your shop"}</p>
            {support && <p lang={lang} className="mt-1.5 line-clamp-2 text-sm opacity-80">{support}</p>}
            <span className="mt-4 inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold" style={{ background: pc.primary, color: pc.onPrimary }}>Learn more</span>
          </div>
          {art && (
            // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
            <img src={art} alt="" className="aspect-square w-full rounded-[14px] object-cover max-sm:hidden" />
          )}
        </div>
        <figcaption className="flex items-start gap-2 border-t border-line bg-surface px-4 py-2.5 text-xs text-ink-2">
          {readable && !pc.notes.length ? <Check className="mt-px size-3.5 shrink-0 text-ok" aria-hidden /> : <AlertTriangle className="mt-px size-3.5 shrink-0 text-warn-ink" aria-hidden />}
          <span>{pc.notes[0] ?? (readable ? "Text and buttons are easy to read in these colours." : "Some text may be hard to read. ContentBee adjusts it on your posts.")}</span>
        </figcaption>
      </figure>
    </Section>
  );
}

/** "48 KB", "1.2 MB". */
function formatBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}
