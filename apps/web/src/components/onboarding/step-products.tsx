"use client";
/* Onboarding step 3 · products: upload photos, the AI suggests the details, the owner reviews every product. */
import { PhotoTips } from "@/components/brand/photo-tips";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, Copy, ImagePlus, Images, Loader2, Package, PenLine, Plus, RefreshCw, RotateCcw, Search, Sparkles, Trash2, X } from "lucide-react";
import { cn } from "cn";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { extractColors } from "@contentbee/shared/rules/brand-colors";
import { productArt } from "@/lib/product-art";
import {
  AVAILABILITY, MAX_BATCH, aiFilledFields, MAX_IMAGES, PHOTO_TYPES, STATUS_LABEL, missingText, photoError, productColor, productStatus, type Availability, type ProductStatus,
} from "@contentbee/shared/rules/product-ai";
import type { DraftProduct, ProductImage } from "@contentbee/shared/types";
import type { PhotoGroup } from "@contentbee/shared/rules/onboarding-content";
import { manualProduct, productsFrom, useOb } from "./context";
import { AiHint, StepHead } from "./steps-profile";

/* ---------- photos ---------- */

type Photo = { src: string; color: string | null };

/** Reads a photo in the browser: a small JPEG copy (kept with the draft) and its main colour. */
async function readPhoto(file: File): Promise<Photo> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error("We couldn't open this photo."));
      i.src = url;
    });
    const s = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("We couldn't open this photo.");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const small = document.createElement("canvas");
    small.width = small.height = 48;
    const sctx = small.getContext("2d", { willReadFrequently: true });
    let color: string | null = null;
    if (sctx) {
      sctx.imageSmoothingEnabled = false;
      sctx.drawImage(c, 0, 0, 48, 48);
      color = productColor(extractColors(sctx.getImageData(0, 0, 48, 48).data, 4));
    }
    return { src: c.toDataURL("image/jpeg", 0.82), color };
  } finally {
    URL.revokeObjectURL(url);
  }
}

let seq = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${++seq}`;

/** `stored`: the uploaded photo (real API: its media id and address; the demo keeps the small copy instead). */
type TrayItem = { id: string; file: File; status: "uploading" | "done" | "error"; error?: string; retry: boolean; photo?: Photo; stored?: ProductImage };

/** The photo as the draft keeps it: the stored file's address when there is one, else the small copy read here. */
const asImage = (stored: ProductImage, photo: Photo): ProductImage => ({ ...stored, src: stored.src ?? photo.src });

/* ---------- step ---------- */

export function StepProducts() {
  const { draft: d, set, starter, region } = useOb();
  const [tray, setTray] = useState<TrayItem[]>([]);
  const [grouping, setGrouping] = useState<"separate" | "one" | null>(null);
  const [failed, setFailed] = useState<string[] | null>(null);
  const [drag, setDrag] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const cats = [...new Set([...starter.products.map((p) => p.category), ...d.products.map((p) => p.category).filter(Boolean), "Other"])];
  const update = (key: string, patch: Partial<DraftProduct> | ((p: DraftProduct) => Partial<DraftProduct>)) =>
    set((cur) => ({ products: cur.products.map((p) => (p.key === key ? { ...p, ...(typeof patch === "function" ? patch(p) : patch) } : p)) }));

  /* upload: every photo is read and uploaded on its own, so one failure doesn't stop the rest */
  const uploadOne = async (item: TrayItem) => {
    setTray((t) => t.map((x) => (x.id === item.id ? { ...x, status: "uploading", error: undefined } : x)));
    try {
      const photo = await readPhoto(item.file);
      const stored = await api.onboarding.uploadPhoto(item.file);
      setTray((t) => t.map((x) => (x.id === item.id ? { ...x, status: "done", photo, stored } : x)));
    } catch (e) {
      setTray((t) => t.map((x) => (x.id === item.id ? { ...x, status: "error", retry: true, error: (e as Error).message } : x)));
    }
  };
  const addFiles = (list: FileList | File[] | null | undefined) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const room = MAX_BATCH - tray.length;
    const take = files.slice(0, Math.max(0, room));
    setNotice(files.length > take.length ? `Up to ${MAX_BATCH} photos at a time. We kept the first ${take.length}.` : null);
    const items: TrayItem[] = take.map((file) => {
      const err = photoError(file);
      return { id: uid("ph"), file, status: err ? "error" : "uploading", error: err ?? undefined, retry: false };
    });
    setTray((t) => [...t, ...items]);
    setGrouping(null);
    items.filter((i) => i.status === "uploading").forEach((i) => void uploadOne(i));
  };

  const recognise = useMutation({
    mutationFn: (groups: PhotoGroup[]) => api.onboarding.recognisePhotos(d.starterId, groups, d.products.filter((p) => !p.analyzing).length),
    onSuccess: (found) => {
      setFailed(null);
      // the AI fills the products one after another
      found.forEach((f, i) =>
        timers.current.push(
          window.setTimeout(() => {
            update(f.key, (p) => ({
              analyzing: false,
              // The "AI" badge only on fields the AI filled: not on empty answers, not on what the owner already typed.
              ai: { ...f.ai, fields: f.ai.fields.filter((k) => aiFilledFields(f, p).includes(k)) },
              name: p.name || f.name,
              category: p.category || f.category,
              description: p.description || f.description,
              tags: p.tags.length ? p.tags : f.tags,
              color: f.color,
              shape: f.shape,
            }));
          }, 350 + i * 450)
        )
      );
    },
    onError: (_, groups) => {
      const keys = groups.map((g) => g.key);
      set((cur) => ({ products: cur.products.map((p) => (keys.includes(p.key) ? { ...p, analyzing: false } : p)) }));
      setFailed(keys);
    },
  });

  const analyseTray = () => {
    const ready = tray.filter((t) => t.status === "done" && t.photo);
    if (!ready.length) return;
    const toImage = (t: TrayItem): ProductImage => asImage(t.stored ?? { id: t.id, src: null, name: t.file.name }, t.photo!);
    const asOne = ready.length > 1 && grouping === "one";
    const groups = asOne ? [ready] : ready.map((t) => [t]);
    const fresh: DraftProduct[] = groups.map((g) => ({ ...manualProduct(uid("pr"), "", g[0].photo!.color ?? "#999999"), source: "ai", analyzing: true, images: g.map(toImage) }));
    set((cur) => ({ products: [...cur.products, ...fresh] }));
    setTray([]);
    setGrouping(null);
    setNotice(null);
    recognise.mutate(fresh.map((p) => ({ key: p.key, color: p.color, mediaIds: p.images.map((im) => im.id) })));
  };

  const examples = useMutation({
    mutationFn: () => api.onboarding.analysePhotos(d.starterId),
    onMutate: () => set({ products: productsFrom(starter, false).map((p) => ({ ...p, analyzing: true })) }),
    onSuccess: () => {
      productsFrom(starter, false).forEach((p, i) => timers.current.push(window.setTimeout(() => update(p.key, { analyzing: false }), 500 + i * 450)));
    },
    onError: () => set({ products: [] }),
  });

  const remove = (key: string) => {
    const i = d.products.findIndex((p) => p.key === key);
    const gone = d.products[i];
    set((cur) => ({ products: cur.products.filter((p) => p.key !== key) }));
    toast(`${gone.name || "Product"} deleted`, { action: { label: "Undo", onClick: () => set((cur) => ({ products: [...cur.products.slice(0, i), gone, ...cur.products.slice(i)] })) } });
  };
  const duplicate = (key: string) => {
    const i = d.products.findIndex((p) => p.key === key);
    const src = d.products[i];
    const copy: DraftProduct = { ...structuredClone(src), key: uid("pr"), catalogueId: undefined, name: src.name ? `${src.name} (copy)` : "", analyzing: false };
    set((cur) => ({ products: [...cur.products.slice(0, i + 1), copy, ...cur.products.slice(i + 1)] }));
    toast("Product duplicated. Change what's different, like the colour or price.");
  };
  const addManual = () => {
    const p = manualProduct(uid("pr"), cats[0] ?? "Other", starter.colors[0] ?? "#999999");
    set((cur) => ({ products: [...cur.products, p] }));
    window.setTimeout(() => document.getElementById(`${p.key}-name`)?.focus(), 30);
  };
  /** Photos added to a product. A product typed by hand gets its empty fields suggested from the first photo. */
  const addImages = async (p: DraftProduct, files: FileList | null, replace?: string) => {
    const list = Array.from(files ?? []);
    const bad = list.map(photoError).find(Boolean);
    if (bad) return toast.error(bad);
    const room = replace ? 1 : MAX_IMAGES - p.images.length;
    if (room <= 0) return toast.error(`Up to ${MAX_IMAGES} photos per product.`);
    try {
      const photos = await Promise.all(
        list.slice(0, room).map(async (f) => {
          const photo = await readPhoto(f);
          return { ...photo, image: asImage(await api.onboarding.uploadPhoto(f), photo) };
        }),
      );
      const imgs = photos.map((ph) => ph.image);
      update(p.key, (cur) => ({ images: replace ? cur.images.map((im) => (im.id === replace ? imgs[0] : im)) : [...cur.images, ...imgs] }));
      if (!replace && !p.images.length && !p.ai) {
        update(p.key, { analyzing: true });
        recognise.mutate([{ key: p.key, color: photos[0].color, mediaIds: imgs.map((im) => im.id) }]);
      }
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    addFiles(e.dataTransfer.files);
  };
  const doneCount = tray.filter((t) => t.status === "done").length;
  const uploading = tray.some((t) => t.status === "uploading");
  const photos = d.products.reduce((n, p) => n + p.images.length, 0);
  const unpriced = d.products.filter((p) => !p.analyzing && p.name.trim() && p.price == null).length;
  const busyExamples = examples.isPending;

  return (
    <>
      <StepHead step={3} name="Products" title="Let's get to know your products" lead="Upload product photos. AI will help identify their details, and you can review everything before saving." />

      <section className="flex flex-col gap-3" aria-labelledby="ob-upload">
        <div className="flex items-end justify-between gap-3">
          <h2 id="ob-upload" className="text-[15px] font-semibold">Upload products</h2>
          <Badge tone={d.products.length ? "ok" : "neutral"} dot>{d.products.length} {d.products.length === 1 ? "product" : "products"} · {photos} {photos === 1 ? "photo" : "photos"}</Badge>
        </div>
        <input ref={input} type="file" multiple accept={Object.keys(PHOTO_TYPES).join(",")} className="sr-only" tabIndex={-1} aria-label="Product photos" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
          className={cn("flex flex-col items-center gap-2 rounded-lg border-[1.5px] border-dashed border-line-strong bg-sunken/60 px-4 py-7 text-center transition-colors", drag && "border-brand bg-brand-tint")}
        >
          <span className="grid size-12 place-items-center rounded-xl bg-surface text-ink-2 shadow-xs"><Images className="size-5" aria-hidden /></span>
          <p className="text-[15px] font-semibold">Drop product photos here</p>
          <p className="text-sm text-muted-foreground">
            or <button type="button" onClick={() => input.current?.click()} className="font-medium text-ink underline underline-offset-4 outline-none focus-visible:shadow-glow">browse files</button> · JPG, PNG, WebP
          </p>
          <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-ink-2 shadow-xs">Up to {MAX_BATCH} photos at a time</span>
        </div>
        <PhotoTips />
        {notice && <p role="status" className="text-xs text-warn-ink">{notice}</p>}

        {tray.length > 0 && (
          <div className="rounded-lg border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">{uploading ? "Uploading photos…" : `${doneCount} of ${tray.length} ${tray.length === 1 ? "photo" : "photos"} ready`}</span>
              <Button variant="quiet" size="sm" onClick={() => { setTray([]); setNotice(null); }}>Clear</Button>
            </div>
            <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2.5" aria-label="Photos to add">
              {tray.map((t) => <TrayThumb key={t.id} t={t} onRetry={() => void uploadOne(t)} onRemove={() => setTray((x) => x.filter((y) => y.id !== t.id))} />)}
            </ul>
            {doneCount > 1 && (
              <fieldset className="mt-4">
                <legend className="text-sm font-semibold">Are these photos of different products?</legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How to add these photos">
                  <GroupChoice on={grouping === "separate"} onClick={() => setGrouping("separate")} title={`${doneCount} different products`} sub="Each photo shows a different product." />
                  <GroupChoice on={grouping === "one"} onClick={() => setGrouping("one")} title="One product" sub="Front, back, side or lifestyle photos of the same product." />
                </div>
              </fieldset>
            )}
            <div className="mt-4 flex justify-end">
              <Button onClick={analyseTray} disabled={!doneCount || uploading || (doneCount > 1 && !grouping)}>
                <Sparkles aria-hidden />
                {doneCount > 1 && grouping === "one" ? "Add 1 product" : `Add ${doneCount || ""} ${doneCount === 1 ? "product" : "products"}`.replace("  ", " ")}
              </Button>
            </div>
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-md border border-ai-tint-2 bg-ai-tint/50 px-3.5 py-3 text-sm">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-ai-ink" aria-hidden />
          <p>
            <b>AI product recognition.</b> AI suggests names, categories and what it can see in the photo. It never guesses prices, stock, sizes or codes. Review everything before you continue.
          </p>
        </div>
      </section>

      <section className="mt-8 flex flex-col gap-3" aria-labelledby="ob-review">
        <div className="flex items-end justify-between gap-3">
          <h2 id="ob-review" className="text-[15px] font-semibold">Review product details</h2>
          {unpriced > 0 && <span className="text-xs text-warn-ink">{unpriced} without a price</span>}
        </div>
        {failed && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-danger/30 bg-danger-tint px-3.5 py-3 text-sm text-danger-ink">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">We couldn&apos;t read the photos. You can try again or fill in the details yourself.</span>
            <Button variant="ghost" size="sm" loading={recognise.isPending} onClick={() => {
              const groups = d.products.filter((p) => failed.includes(p.key)).map((p) => ({ key: p.key, color: p.color, mediaIds: p.images.map((im) => im.id) }));
              set((cur) => ({ products: cur.products.map((p) => (failed.includes(p.key) ? { ...p, analyzing: true } : p)) }));
              recognise.mutate(groups);
            }}>
              <RotateCcw aria-hidden />
              Try again
            </Button>
          </div>
        )}
        {examples.isError && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-danger/30 bg-danger-tint px-3.5 py-3 text-sm text-danger-ink">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">{examples.error.message}</span>
            <Button variant="ghost" size="sm" onClick={() => examples.mutate()}><RotateCcw aria-hidden />Try again</Button>
          </div>
        )}
        {!d.products.length && !busyExamples ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong px-4 py-8 text-center">
            <Package className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-sm font-semibold">No products yet</p>
            <p className="max-w-[420px] text-sm text-muted-foreground">Upload photos above, add a product by hand, or skip this step and add products later.</p>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => examples.mutate()}>
                <Sparkles aria-hidden />
                Use example photos
              </Button>
              <Button variant="quiet" size="sm" onClick={addManual}>
                <PenLine aria-hidden />
                Add by hand
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {d.products.map((p, i) => (
              <ProductCard
                key={p.key}
                p={p}
                n={i + 1}
                cats={cats}
                currency={region.currency}
                locale={region.locale}
                onChange={(patch) => update(p.key, patch)}
                onDelete={() => remove(p.key)}
                onDuplicate={() => duplicate(p.key)}
                onImages={(files, replace) => void addImages(p, files, replace)}
              />
            ))}
            <button type="button" onClick={addManual} className="flex flex-col items-center justify-center gap-1 rounded-lg border-[1.5px] border-dashed border-line-strong py-5 text-center transition-colors hover:border-brand hover:bg-surface">
              <span className="flex items-center gap-2 font-semibold"><Plus className="size-4" aria-hidden />Add another product</span>
              <span className="text-xs text-muted-foreground">You can add more products later.</span>
            </button>
          </div>
        )}
      </section>
    </>
  );
}

function TrayThumb({ t, onRetry, onRemove }: { t: TrayItem; onRetry: () => void; onRemove: () => void }) {
  const [preview] = useState(() => (t.status !== "error" || t.retry ? URL.createObjectURL(t.file) : null));
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  return (
    <li className={cn("relative flex flex-col gap-1.5 rounded-md border border-line p-1.5", t.status === "error" && "border-danger/40 bg-danger-tint")}>
      <div className="relative aspect-square overflow-hidden rounded-[8px] bg-sunken">
        {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the picked file */}
        {preview && <img src={t.photo?.src ?? preview} alt="" className="size-full object-cover" />}
        {t.status === "error" && <span className="absolute inset-0 grid place-items-center text-danger-ink"><AlertTriangle className="size-5" aria-hidden /></span>}
      </div>
      <span className="truncate text-[11px] text-muted-foreground" title={t.file.name}>{t.file.name}</span>
      {t.status === "uploading" && <span className="h-1 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label={`Uploading ${t.file.name}`}><span className="block h-full w-2/3 animate-pulse rounded-full bg-brand" /></span>}
      {t.status === "done" && <span className="flex items-center gap-1 text-[11px] text-ok-ink"><Check className="size-3" aria-hidden />Uploaded</span>}
      {t.status === "error" && (
        <span className="flex flex-col gap-1 text-[11px] text-danger-ink">
          {t.error}
          {t.retry && <button type="button" onClick={onRetry} className="self-start font-semibold underline underline-offset-2">Retry</button>}
        </span>
      )}
      <button type="button" aria-label={`Remove ${t.file.name}`} onClick={onRemove} className="absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-full bg-surface/95 text-ink-2 shadow-xs hover:text-ink"><X className="size-3.5" aria-hidden /></button>
    </li>
  );
}

function GroupChoice({ on, onClick, title, sub }: { on: boolean; onClick: () => void; title: string; sub: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} className={cn("flex items-start gap-2.5 rounded-md border border-line px-3.5 py-3 text-left transition-colors hover:border-line-strong", on && "border-brand bg-brand-tint")}>
      <span aria-hidden className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] border-line-strong", on && "border-brand-600")}>{on && <span className="size-2 rounded-full bg-brand-600" />}</span>
      <span><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{sub}</span></span>
    </button>
  );
}

/* ---------- product card ---------- */

const STATUS_TONE: Record<ProductStatus, "info" | "ok" | "warn" | "neutral"> = { analyzing: "info", ready: "ok", attention: "warn", manual: "neutral" };

function ProductCard({
  p, n, cats, currency, locale, onChange, onDelete, onDuplicate, onImages,
}: {
  p: DraftProduct; n: number; cats: string[]; currency: string; locale: string;
  onChange: (patch: Partial<DraftProduct>) => void; onDelete: () => void; onDuplicate: () => void; onImages: (files: FileList | null, replace?: string) => void;
}) {
  const id = useId();
  const [more, setMore] = useState(!!(p.sizes || p.colors || p.availability || p.url || p.sku));
  const status = productStatus(p);
  const label = p.name.trim() || `product ${n}`;
  const ai = (f: string) => !!p.ai?.fields.includes(f);
  const num = String(n).padStart(2, "0");
  const symbol = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((x) => x.type === "currency")?.value ?? currency;

  return (
    <article aria-labelledby={`${id}-t`} aria-busy={p.analyzing || undefined} className={cn("rounded-lg border border-line bg-surface p-4 md:p-5", status === "attention" && "border-[color-mix(in_srgb,var(--warn)_40%,var(--line))]")}>
      <header className="flex flex-wrap items-center gap-2">
        <h3 id={`${id}-t`} className="min-w-0 flex-1 truncate text-[15px] font-semibold whitespace-nowrap">
          Product {num}
          {p.name.trim() && <span className="font-normal text-muted-foreground max-sm:hidden"> · {p.name.trim()}</span>}
        </h3>
        <Badge tone={STATUS_TONE[status]} dot={status !== "analyzing"}>
          {status === "analyzing" && <Loader2 className="size-3 animate-spin" aria-hidden />}
          {STATUS_LABEL[status]}
        </Badge>
        <div className="flex">
          <Button variant="quiet" size="icon-sm" onClick={onDuplicate} disabled={p.analyzing} aria-label={`Duplicate ${label}`} title="Duplicate"><Copy aria-hidden /></Button>
          <Button variant="quiet" size="icon-sm" onClick={onDelete} aria-label={`Delete ${label}`} title="Delete"><Trash2 aria-hidden /></Button>
        </div>
      </header>

      <div className="mt-4 grid gap-4 sm:grid-cols-[156px_minmax(0,1fr)]">
        <Gallery p={p} label={label} onImages={onImages} onChange={onChange} />
        <div className="flex min-w-0 flex-col gap-3">
          {p.analyzing ? (
            <div className="flex flex-col gap-3" role="status">
              <span className="flex items-center gap-1.5 text-sm text-ai-ink"><Sparkles className="size-4" aria-hidden />AI is identifying the product…</span>
              <Skeleton className="h-[42px]" />
              <div className="grid grid-cols-2 gap-3"><Skeleton className="h-[42px]" /><Skeleton className="h-[42px]" /></div>
              <Skeleton className="h-16" />
            </div>
          ) : (
            <>
              <Field label="Product name" ai={ai("name")} htmlFor={`${p.key}-name`}>
                <Input id={`${p.key}-name`} value={p.name} placeholder="e.g. Cotton summer tunic" onChange={(e) => onChange({ name: e.target.value, ai: p.ai && { ...p.ai, fields: p.ai.fields.filter((f) => f !== "name") } })} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Category" ai={ai("category")}>
                  <CategoryPicker value={p.category} cats={cats} label={label} onChange={(category) => onChange({ category, ai: p.ai && { ...p.ai, fields: p.ai.fields.filter((f) => f !== "category") } })} />
                </Field>
                <Field label={`Price (${currency})`} htmlFor={`${p.key}-price`}>
                  <div className={cn("flex h-[42px] items-center rounded-sm border border-line-strong bg-surface focus-within:border-brand-600", p.price == null && "border-warn/60")}>
                    <span className="pl-3 text-sm text-muted-foreground" aria-hidden>{symbol}</span>
                    <input
                      id={`${p.key}-price`}
                      inputMode="decimal"
                      value={p.price == null ? "" : String(p.price)}
                      placeholder="Add price"
                      aria-describedby={p.price == null ? `${p.key}-price-hint` : undefined}
                      onChange={(e) => {
                        const raw = e.target.value.replace(",", ".").replace(/[^\d.]/g, "");
                        onChange({ price: raw === "" ? null : Number(raw) });
                      }}
                      className="h-full min-w-0 flex-1 bg-transparent px-2 text-[15px] tabular-nums outline-none"
                    />
                  </div>
                  {p.price == null && <span id={`${p.key}-price-hint`} className="text-xs text-warn-ink">Type the price. ContentBee never guesses prices.</span>}
                </Field>
              </div>
            </>
          )}
        </div>
      </div>

      {!p.analyzing && (
        <div className="mt-4 flex flex-col gap-4">
          {p.ai && (
            <div className="rounded-md bg-sunken p-3.5">
              <div className="flex items-center justify-between gap-2">
                <AiHint>AI detected</AiHint>
                <span className="text-[11px] text-muted-foreground">Edit anything that&apos;s wrong</span>
              </div>
              <div className="mt-2.5 grid gap-2.5 sm:grid-cols-3">
                <MiniField label="Product type" value={p.ai.type} onChange={(v) => onChange({ ai: { ...p.ai!, type: v } })} />
                <MiniField label="Colour" value={p.ai.colorName} onChange={(v) => onChange({ ai: { ...p.ai!, colorName: v } })} swatch={p.color} />
                <MiniField label="Material" value={p.ai.material ?? ""} placeholder="Can't tell from the photo" onChange={(v) => onChange({ ai: { ...p.ai!, material: v || null } })} />
              </div>
              {p.ai.material && <p className="mt-2 text-[11px] text-muted-foreground">A photo can&apos;t confirm what a product is made of. Please check the material.</p>}
            </div>
          )}

          <Tags p={p} label={label} onChange={onChange} />

          <Field label="Product description" ai={ai("description")} htmlFor={`${p.key}-desc`}>
            <textarea
              id={`${p.key}-desc`}
              value={p.description}
              rows={2}
              placeholder="What would a customer want to know?"
              onChange={(e) => onChange({ description: e.target.value, ai: p.ai && { ...p.ai, fields: p.ai.fields.filter((f) => f !== "description") } })}
              className="min-h-[64px] w-full resize-y rounded-sm border border-line-strong bg-surface px-3 py-2 text-[15px] outline-none focus-visible:border-brand-600 focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand-500)_22%,transparent)]"
            />
          </Field>

          <div className="rounded-md border border-line">
            <button type="button" aria-expanded={more} aria-controls={`${id}-more`} onClick={() => setMore((m) => !m)} className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm font-medium outline-none focus-visible:shadow-glow">
              More product details
              <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
                Optional
                <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden />
              </span>
            </button>
            <div id={`${id}-more`} hidden={!more} className="grid gap-3 border-t border-line p-3.5 sm:grid-cols-2">
              <Field label="Available sizes" htmlFor={`${p.key}-sizes`}><Input id={`${p.key}-sizes`} value={p.sizes} placeholder="e.g. S, M, L, XL" onChange={(e) => onChange({ sizes: e.target.value })} /></Field>
              <Field label="Available colours" htmlFor={`${p.key}-colors`}><Input id={`${p.key}-colors`} value={p.colors} placeholder="e.g. Pink, White" onChange={(e) => onChange({ colors: e.target.value })} /></Field>
              <Field label="Stock availability" htmlFor={`${p.key}-stock`}>
                <NativeSelect id={`${p.key}-stock`} value={p.availability} onChange={(e) => onChange({ availability: e.target.value as Availability })}>
                  {AVAILABILITY.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                </NativeSelect>
              </Field>
              <Field label="SKU / product code" htmlFor={`${p.key}-sku`}><Input id={`${p.key}-sku`} value={p.sku} placeholder="Optional" onChange={(e) => onChange({ sku: e.target.value })} /></Field>
              <div className="sm:col-span-2">
                <Field label="Product URL" htmlFor={`${p.key}-url`}><Input id={`${p.key}-url`} type="url" inputMode="url" value={p.url} placeholder="https://" onChange={(e) => onChange({ url: e.target.value })} /></Field>
              </div>
            </div>
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {p.ai ? <><Sparkles className="size-3.5 text-ai-ink" aria-hidden />AI-suggested · Review before saving</> : <><PenLine className="size-3.5" aria-hidden />Entered by you</>}
            </span>
            <span className={cn("font-medium", status === "attention" ? "text-warn-ink" : "text-ok-ink")}>{missingText(p) || "Details ready"}</span>
          </footer>
        </div>
      )}
    </article>
  );
}

function Field({ label, ai, htmlFor, children }: { label: string; ai?: boolean; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="flex items-center justify-between gap-2">
        {htmlFor ? <label htmlFor={htmlFor} className="text-[13px] font-medium text-ink-2">{label}</label> : <span className="text-[13px] font-medium text-ink-2">{label}</span>}
        {ai && <AiHint />}
      </span>
      {children}
    </div>
  );
}

function MiniField({ label, value, placeholder, swatch, onChange }: { label: string; value: string; placeholder?: string; swatch?: string; onChange: (v: string) => void }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      <span className="flex h-9 items-center gap-2 rounded-sm border border-line bg-surface px-2.5 focus-within:border-brand-600">
        {swatch && <span className="size-4 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/.12)]" style={{ background: swatch }} aria-hidden />}
        <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint" />
      </span>
    </label>
  );
}

function Gallery({ p, label, onImages, onChange }: { p: DraftProduct; label: string; onImages: (f: FileList | null, replace?: string) => void; onChange: (patch: Partial<DraftProduct>) => void }) {
  const add = useRef<HTMLInputElement>(null);
  const rep = useRef<HTMLInputElement>(null);
  const main = p.images[0];
  const art = p.shape ? productArt({ id: p.key, color: p.color, shape: p.shape, tags: p.tags }) : null;
  const srcOf = (im: ProductImage) => im.src ?? art;
  const accept = Object.keys(PHOTO_TYPES).join(",");
  return (
    <div className="flex flex-col gap-2">
      <input ref={add} type="file" multiple accept={accept} className="sr-only" tabIndex={-1} aria-label={`More photos of ${label}`} onChange={(e) => { onImages(e.target.files); e.target.value = ""; }} />
      <input ref={rep} type="file" accept={accept} className="sr-only" tabIndex={-1} aria-label={`New main photo of ${label}`} onChange={(e) => { if (main) onImages(e.target.files, main.id); e.target.value = ""; }} />
      {main && srcOf(main) ? (
        <div className="relative aspect-square w-full overflow-hidden rounded-md border border-line bg-sunken max-sm:w-44">
          {/* eslint-disable-next-line @next/next/no-img-element -- owner's photo (data URL) or generated example art */}
          <img src={srcOf(main)!} alt={`Photo of ${label}`} className="size-full object-cover" />
          {p.analyzing && <span className="ob-scan" aria-hidden />}
          <div className="absolute inset-x-1.5 bottom-1.5 flex gap-1">
            <button type="button" onClick={() => rep.current?.click()} aria-label={`Replace main photo of ${label}`} className="flex h-7 flex-1 items-center justify-center gap-1 rounded-[8px] bg-surface/95 text-[11px] font-semibold shadow-xs hover:bg-surface"><RefreshCw className="size-3" aria-hidden />Replace</button>
            <button type="button" onClick={() => onChange({ images: p.images.slice(1) })} aria-label={`Remove main photo of ${label}`} className="grid size-7 place-items-center rounded-[8px] bg-surface/95 text-ink-2 shadow-xs hover:bg-surface hover:text-danger-ink"><Trash2 className="size-3.5" aria-hidden /></button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => add.current?.click()} className="flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-md border-[1.5px] border-dashed max-sm:w-44 border-line-strong text-muted-foreground hover:border-brand hover:text-ink">
          <ImagePlus className="size-6" aria-hidden />
          <span className="text-xs font-medium">Add photos</span>
          <span className="sr-only">of {label}</span>
        </button>
      )}
      {p.images.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`Photos of ${label}`}>
          {p.images.map((im, i) => (
            <li key={im.id} className="group relative">
              <button
                type="button"
                onClick={() => i > 0 && onChange({ images: [im, ...p.images.filter((x) => x.id !== im.id)] })}
                aria-label={i === 0 ? `Main photo of ${label}` : `Make photo ${i + 1} the main photo of ${label}`}
                aria-current={i === 0 || undefined}
                className={cn("block size-10 overflow-hidden rounded-[8px] border border-line outline-none focus-visible:shadow-glow", i === 0 && "border-ink shadow-[0_0_0_1px_var(--ink)]")}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- owner's photo or example art */}
                {srcOf(im) && <img src={srcOf(im)!} alt="" className="size-full object-cover" />}
              </button>
              {i > 0 && (
                <button type="button" aria-label={`Remove photo ${i + 1} of ${label}`} onClick={() => onChange({ images: p.images.filter((x) => x.id !== im.id) })} className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-surface text-ink-2 opacity-0 shadow-xs transition-opacity group-hover:opacity-100 focus-visible:opacity-100"><X className="size-3" aria-hidden /></button>
              )}
            </li>
          ))}
          {p.images.length < MAX_IMAGES && (
            <li>
              <button type="button" onClick={() => add.current?.click()} aria-label={`Add more photos of ${label}`} title="Add front, back or lifestyle photos" className="grid size-10 place-items-center rounded-[8px] border border-dashed border-line-strong text-muted-foreground hover:border-brand hover:text-ink"><Plus className="size-4" aria-hidden /></button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Searchable category list; typing a name that isn't there adds it as a new category. */
function CategoryPicker({ value, cats, label, onChange }: { value: string; cats: string[]; label: string; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const list = (cats.includes(value) || !value ? cats : [value, ...cats]).filter((c) => c.toLowerCase().includes(q.trim().toLowerCase()));
  const clean = q.trim().replace(/\s+/g, " ");
  const canAdd = clean && !cats.some((c) => c.toLowerCase() === clean.toLowerCase());
  const pick = (c: string) => {
    onChange(c);
    setOpen(false);
    setQ("");
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Category of ${label}: ${value || "not chosen"}`} className="flex h-[42px] w-full items-center justify-between gap-2 rounded-sm border border-line-strong bg-surface px-3 text-left text-[15px] outline-none focus-visible:border-brand-600 aria-expanded:border-brand-600">
          <span className={cn("truncate", !value && "text-faint")}>{value || "Choose a category"}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-[240px] gap-1 p-1.5">
        <div className="flex items-center gap-2 border-b border-line px-2 pb-1.5">
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (list[0] && (!canAdd || list[0].toLowerCase() === clean.toLowerCase())) pick(list[0]);
                else if (canAdd) pick(clean.charAt(0).toUpperCase() + clean.slice(1));
              }
            }}
            aria-label="Search or add a category"
            placeholder="Search or add a category"
            maxLength={32}
            className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
        </div>
        <div role="listbox" aria-label="Categories" className="max-h-56 overflow-y-auto py-1">
          {list.map((c) => (
            <button key={c} type="button" role="option" aria-selected={c === value} onClick={() => pick(c)} className="flex w-full items-center justify-between rounded-sm px-2.5 py-2 text-left text-sm hover:bg-sunken aria-selected:font-semibold">
              {c}
              {c === value && <Check className="size-4" aria-hidden />}
            </button>
          ))}
          {!list.length && !canAdd && <p className="px-2.5 py-2 text-sm text-muted-foreground">No categories match.</p>}
        </div>
        {canAdd ? (
          <button type="button" onClick={() => pick(clean.charAt(0).toUpperCase() + clean.slice(1))} className="flex items-center gap-2 rounded-sm border-t border-line px-2.5 py-2 text-left text-sm font-medium text-brand-text hover:bg-sunken">
            <Plus className="size-4" aria-hidden />
            Add new category &ldquo;{clean}&rdquo;
          </button>
        ) : (
          <p className="border-t border-line px-2.5 py-2 text-xs text-muted-foreground">Type a name to add a new category.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Tags({ p, label, onChange }: { p: DraftProduct; label: string; onChange: (patch: Partial<DraftProduct>) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-2">Product tags</span>
        {p.tags.some((t) => !p.confirmed.includes(t)) && <span className="text-[11px] text-muted-foreground">Tap an AI tag to confirm it</span>}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {p.tags.map((t) => {
          const on = p.confirmed.includes(t);
          return (
            <span key={t} className={cn("inline-flex h-[28px] items-center rounded-full text-xs", on ? "bg-ok-tint text-ok-ink" : "bg-ai-tint text-ai-ink")}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ confirmed: on ? p.confirmed.filter((x) => x !== t) : [...p.confirmed, t] })}
                aria-label={`${t}: ${on ? "confirmed" : "suggested by AI, tap to confirm"}`}
                className="inline-flex h-full items-center gap-1 rounded-l-full pr-1 pl-2.5 font-medium outline-none focus-visible:shadow-glow [&_svg]:size-3.5"
              >
                {on ? <Check aria-hidden /> : <Sparkles aria-hidden />}
                {t}
              </button>
              <button type="button" aria-label={`Remove tag ${t} from ${label}`} onClick={() => onChange({ tags: p.tags.filter((x) => x !== t), confirmed: p.confirmed.filter((x) => x !== t) })} className="grid h-full place-items-center rounded-r-full pr-2 pl-1 opacity-70 outline-none hover:opacity-100 focus-visible:shadow-glow [&_svg]:size-3">
                <X aria-hidden />
              </button>
            </span>
          );
        })}
        <AddTag label={`Add a tag to ${label}`} onAdd={(t) => !p.tags.includes(t) && onChange({ tags: [...p.tags, t], confirmed: [...p.confirmed, t] })} />
      </div>
    </div>
  );
}

function AddTag({ label, onAdd }: { label: string; onAdd: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) ref.current?.focus();
  }, [open]);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} aria-label={label} className="inline-flex h-[28px] items-center gap-1 rounded-full border border-dashed border-line-strong px-2.5 text-xs font-medium text-muted-foreground outline-none hover:border-brand hover:text-ink focus-visible:shadow-glow [&_svg]:size-3.5">
        <Plus aria-hidden />
        Add tag
      </button>
    );
  const done = (save: boolean) => {
    const v = ref.current?.value.trim().replace(/^#/, "").toLowerCase();
    if (save && v) onAdd(v);
    setOpen(false);
  };
  return (
    <input
      ref={ref}
      aria-label={label}
      placeholder="e.g. cotton"
      maxLength={24}
      className="h-[28px] w-28 rounded-full border border-brand bg-surface px-2.5 text-xs outline-none"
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
