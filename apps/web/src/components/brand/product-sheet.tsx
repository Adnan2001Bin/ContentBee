"use client";
/* Add / edit a product. New products start from a photo the AI reads (real API: the owner's own first photo; mock: an
   example photo); prices are never guessed. (BT1) What a product has follows what the business sells: a shop's sizes,
   stock and colour, or a plan's or feature's link, billing period and what it does, shown by screenshots or a short
   video. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ImagePlus, Loader2, PackageX, Play, Plus, ShieldCheck, Sparkles, Trash2, X } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { GuardedButton, GuardedFields } from "@/components/billing/write-guard";
import { PlatformStack } from "@/components/platform/platform-icon";
import { StatusBadge } from "@/components/post/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { qk } from "@/lib/api/hooks";
import { capital, kindOf } from "@/lib/kind";
import { imageEngineOn } from "@/lib/own-photo";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";
import { BRAND } from "@contentbee/shared/brand";
import { isOutOfStock, productError } from "@contentbee/shared/rules/brand-kit";
import { BILLING_LABEL, LINK_LABEL, linkProblem, type KindWords } from "@contentbee/shared/rules/business-kind";
import { MEDIA_RULES, mediaError } from "@contentbee/shared/rules/media";
import { colorName as colorWord, fileError, isVideoFile, MAX_IMAGES } from "@contentbee/shared/rules/product-ai";
import { postArt, productArt, stillOf } from "@/lib/product-art";
import { useMediaQuery } from "@/lib/use-media";
import { languages } from "@contentbee/shared/markets/languages";
import type { BillingPeriod, ContentItem, LinkKind, Product, ProductImage, Workspace } from "@contentbee/shared/types";
import { cutoutNote, SANDBOX_NOTE, type CutoutChoice, type PhotoCutout } from "@contentbee/shared/rules/images";
import { Field, Textarea } from "./fields";
import { PhotoTips } from "./photo-tips";

type Draft = Omit<Product, "id" | "price"> & { price: number | null };
/** Real API (A1): the AI reads the owner's own first photo; the mock starts from an example photo. */
const realPhotos = modeForArea("products", readApiModeEnv()) === "real";
const EMPTY: Draft = { name: "", category: "", price: null, sizes: "", stock: null, color: "#D9D4CB", shape: "", tags: [], confirmedTags: [], names: {}, promote: true };

export function ProductSheet({
  open, ws, categories, usedIn, products, onClose, onDelete, deleting,
}: {
  open: Product | "new" | null; ws: Workspace; categories: string[]; usedIn: ContentItem[]; products: Product[];
  onClose: () => void; onDelete: (p: Product) => void; deleting: boolean;
}) {
  const wide = useMediaQuery("(min-width: 761px)");
  const isNew = open === "new";
  return (
    <Sheet open={!!open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={wide ? "right" : "bottom"} className="w-full gap-0 p-0 data-[side=right]:w-[min(520px,100vw)] data-[side=right]:sm:max-w-[520px]">
        {open && <ProductForm key={isNew ? "new" : open.id} product={isNew ? null : open} ws={ws} categories={categories} usedIn={usedIn} products={products} onClose={onClose} onDelete={onDelete} deleting={deleting} />}
      </SheetContent>
    </Sheet>
  );
}

function ProductForm({
  product, ws, categories, usedIn, products, onClose, onDelete, deleting,
}: {
  product: Product | null; ws: Workspace; categories: string[]; usedIn: ContentItem[]; products: Product[];
  onClose: () => void; onDelete: (p: Product) => void; deleting: boolean;
}) {
  const id = useId();
  const qc = useQueryClient();
  const engineOn = imageEngineOn(ws);
  const kind = kindOf(ws.category);
  const { words: w, product: has } = kind;
  const { one: pic } = w.file;
  const [d, setD] = useState<Draft>(() => (product ? { ...EMPTY, ...product, ...(has.price === "optional" && product.priceKnown === false ? { price: null } : {}), confirmedTags: product.confirmedTags ?? product.tags.slice(0, 1), names: product.names ?? {} } : EMPTY));
  const [tried, setTried] = useState(false);
  /** (A7 browser test) What the AI really filled in from the photo, so the note claims only that. */
  const [aiFilled, setAiFilled] = useState<string[] | null>(null);
  /** (A8: A7 follow-up) The photo wasn't read because the AI budget is used up: the sheet says why the name is empty. */
  const [readCapped, setReadCapped] = useState<string | null>(null);
  /** (A8: A7 follow-up) The cut-out choice is saved at once; Cancel puts back the choice the sheet opened with. */
  const choiceUndo = useRef(new Map<string, CutoutChoice | null>());
  const cancel = () => {
    for (const [mediaId, choice] of choiceUndo.current) void api.products.setCutoutChoice(mediaId, choice).then(() => qc.invalidateQueries({ queryKey: qk.products })).catch(() => {});
    choiceUndo.current.clear();
    onClose();
  };
  const [newTag, setNewTag] = useState("");
  const shot = useRef(0);
  const photoRead = useRef(false);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const err = productError({ name: d.name, price: d.price, stock: d.stock, url: d.url }, kind.id);
  const oos = has.stock && isOutOfStock(d);
  const extraLangs = ws.languages.captions.filter((c) => c !== ws.languages.default);
  const cats = [...new Set([...categories, d.category, "Other"].filter(Boolean))];

  const read = useMutation({
    mutationFn: (mediaId?: string) => api.products.analysePhoto(shot.current++, mediaId),
    // Only product fields go into the draft (the AI's notes, like how sure it is, are not saved). Never a price or stock.
    onSuccess: (s) => {
      const { name, category, sizes, color, shape, tags, description, colorName } = s as typeof s & { description?: string; colorName?: string };
      // The colour the AI read in words ("mid blue") is kept and shown (A3 fix: it showed a tag instead).
      setD((x) => ({ ...x, name: x.name || name, category: x.category || category, sizes: x.sizes || sizes, color, colorName: colorName?.trim() || colorWord(color), shape, tags, confirmedTags: [], ...(description && !x.description ? { description } : {}) }));
      setAiFilled([name?.trim() && "name", category?.trim() && "category", tags?.length && "tags", has.look && (colorName?.trim() || color) && "colour"].filter((f): f is string => !!f));
      if ((s as { unsure?: boolean }).unsure) toast(`We weren't sure about this ${pic}. Please check the details.`);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "plan_limit") return setReadCapped(e.message);
      toast.error(e.message);
    },
  });
  const { mutate: readPhoto } = read;

  /* photos: each one uploads on its own (real API: straight to storage, then checked and re-encoded) */
  const photos = d.images ?? [];
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const addPhotos = async (files: FileList | null) => {
    const list = Array.from(files ?? []).slice(0, Math.max(0, MAX_IMAGES - photos.length - uploading));
    const bad = list.map((f) => (has.video ? fileError(f, kind.id) : mediaError("image", { type: f.type, size: f.size }))).find(Boolean);
    if (bad) return void toast.error(bad);
    setUploading((n) => n + list.length);
    await Promise.all(
      list.map(async (f) => {
        try {
          const video = has.video && isVideoFile(f);
          const m = await api.media.upload(f, video ? "video" : "image");
          setD((x) => ({ ...x, images: [...(x.images ?? []), { id: m.id, src: m.src, thumb: m.thumb, name: m.name, ...(video ? { kind: "video" as const } : {}) }] }));
          // Real API: a new product is read from its first real photo (the AI sees it; metered and capped).
          if (realPhotos && !product && !photoRead.current) {
            photoRead.current = true;
            readPhoto(m.id);
          }
        } catch (e) {
          toast.error(`${f.name}: ${(e as Error).message}`);
        } finally {
          setUploading((n) => n - 1);
        }
      }),
    );
  };
  const started = useRef(false);
  // The mock (demo) starts a new product from an example photo (once, also under Strict Mode); the real API waits for
  // the owner's own photo (above).
  useEffect(() => {
    if (product || started.current || realPhotos) return;
    started.current = true;
    readPhoto(undefined);
  }, [product, readPhoto]);

  const saveM = useMutation({
    mutationFn: async () => {
      // (BT1) a plan or feature without a price of its own says so: posts then never mention one
      const input = { ...d, price: d.price ?? 0, ...(has.price === "optional" ? { priceKnown: d.price != null } : {}), shape: d.shape || (has.stock ? "tunic" : has.art), promote: d.promote };
      return product ? api.products.update(product.id, input) : api.products.create(input);
    },
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: qk.products });
      toast(product ? w.item.saved : `${p.name} added`, { icon: <Check className="size-4" /> });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });

  const submit = () => {
    setTried(true);
    if (err) return;
    saveM.mutate();
  };
  const addTag = () => {
    const t = newTag.trim().toLowerCase();
    if (!t || d.tags.includes(t)) return setNewTag("");
    set({ tags: [...d.tags, t], confirmedTags: [...(d.confirmedTags ?? []), t] });
    setNewTag("");
  };
  const img = d.shape ? productArt({ id: product?.id ?? `new-${d.name}`, color: d.color, shape: d.shape, tags: d.tags }) : null;
  const priceErr = tried && has.price === "required" && (d.price == null || Number.isNaN(d.price));
  const linkErr = tried && has.links.length > 0 ? linkProblem(d.url) : null;

  return (
    <>
      <SheetHeader className="border-b border-line px-5 py-4">
        <span className="type-eyebrow">{product ? w.item.edit : w.item.new}</span>
        <SheetTitle>{d.name || (read.isPending ? w.item.readingTitle : w.item.new)}</SheetTitle>
        <SheetDescription className="sr-only">{product ? `Change the details of ${product.name}` : `Add a ${w.one} to your business brain`}</SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-5"><GuardedFields>
        {!product && !read.isPending && d.shape && <Alert tone="ai" icon={<Sparkles className="text-ai-ink" />}>{filledNote(aiFilled, w.item.ai)}</Alert>}
        {!product && !read.isPending && !d.shape && readCapped && <Alert tone="warn" icon={<Sparkles />}><b>{w.item.ai.capped}</b> {readCapped} {w.item.ai.yourself}</Alert>}
        {!product && realPhotos && !read.isPending && !d.shape && (
          <Alert tone="ai" icon={<Sparkles className="text-ai-ink" />}><b>{w.item.ai.wait}</b> {w.item.ai.waitText}</Alert>
        )}
        {product && oos && (
          <Alert tone="warn" icon={<PackageX />}><b>Out of stock.</b> {BRAND.name} will not promote it. Add stock to use it in posts again.</Alert>
        )}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-semibold" id={`${id}-photos`}>{w.item.files}</span>
            {photos.length > 1 && <span className="text-xs text-muted-foreground">The first {pic} is the main one. Click a {pic} to make it the main one.</span>}
          </div>
          <PhotoTips kind={kind.id} className="mb-2.5" />
          <input ref={fileInput} type="file" multiple accept={[...MEDIA_RULES.image.mimes, ...(has.video ? MEDIA_RULES.video.mimes : [])].join(",")} className="sr-only" tabIndex={-1} aria-label={w.item.filesInput} onChange={(e) => { void addPhotos(e.target.files); e.target.value = ""; }} />
          <div className="flex flex-wrap gap-2.5" role="group" aria-labelledby={`${id}-photos`}>
            {photos.length > 0 ? (
              photos.map((im, i) => (
                <span key={im.id} className="group relative size-24">
                  <button type="button" onClick={() => i > 0 && set({ images: [im, ...photos.filter((x) => x.id !== im.id)] })} aria-label={i === 0 ? `Main ${pic}: ${im.name}` : `Make ${im.name} the main ${pic}`} className={cn("relative size-24 overflow-hidden rounded-md border-2", i === 0 ? "border-ink" : "border-transparent hover:border-line-strong")}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded photo (signed address) */}
                    {(im.kind !== "video" || stillOf(im)) && <img src={im.thumb ?? im.src ?? ""} alt={`${capital(pic)} of ${d.name || `the ${w.one}`}`} className="size-full object-cover" />}
                    {im.kind === "video" && <span className="absolute bottom-1.5 left-1.5 grid size-5 place-items-center rounded-full bg-black/60 text-white"><Play className="size-3 fill-current" aria-hidden /><span className="sr-only">Video</span></span>}
                  </button>
                  <button type="button" aria-label={`Remove ${pic} ${i + 1}`} onClick={() => set({ images: photos.filter((x) => x.id !== im.id) })} className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-surface text-ink-2 shadow-xs hover:text-danger-ink"><X className="size-3.5" aria-hidden /></button>
                </span>
              ))
            ) : img ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                <img src={img} alt={`${capital(pic)} of ${d.name || `the ${w.one}`}`} className="size-24 rounded-md object-cover" />
                <span className="size-24 overflow-hidden rounded-md">
                  {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                  <img src={img} alt="" className="size-full translate-y-[8%] scale-150 object-cover" />
                </span>
              </>
            ) : (
              <span className="relative grid size-24 place-items-center overflow-hidden rounded-md bg-sunken text-muted-foreground">
                {read.isPending ? <><Sparkles className="size-5 text-ai-ink" aria-hidden /><span className="ob-scan" aria-hidden /><span className="sr-only" role="status">{w.item.readingTitle.replace("…", "")}</span></> : <ImagePlus aria-hidden />}
              </span>
            )}
            {uploading > 0 && (
              <span className="grid size-24 place-items-center rounded-md bg-sunken text-muted-foreground" role="status">
                <Loader2 className="size-5 animate-spin" aria-hidden /><span className="sr-only">Uploading {uploading} {uploading === 1 ? w.step.unit.one : w.step.unit.many}</span>
              </span>
            )}
            {photos.length + uploading < MAX_IMAGES && (
              <button type="button" onClick={() => fileInput.current?.click()} className="grid size-24 place-items-center rounded-md border-[1.5px] border-dashed border-line-strong text-muted-foreground hover:border-brand hover:text-ink" aria-label={w.item.addFiles}>
                <Plus aria-hidden />
              </button>
            )}
          </div>
          {/* (I1 fix round 1) the engine's promise only while the engine is on; off, the photos are posted as uploaded */}
          <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground" data-testid="photo-promise"><ShieldCheck className="size-4" aria-hidden />{engineOn && has.look
            ? "AI images keep your product recognisably the same: its shape, colours, label and details. We may adjust its light and shine to fit the scene."
            : w.item.promise}</p>
          {/* (I1) the cut-out check belongs to the image engine (off by default) */}
          {photos[0] && engineOn && has.look && <CutoutCheck key={photos[0].id} photo={photos[0]} onChoose={(mediaId, before) => { if (!choiceUndo.current.has(mediaId)) choiceUndo.current.set(mediaId, before); }} />}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Name" htmlFor={`${id}-name`} className="col-span-2" error={tried && !d.name.trim() ? w.item.nameError : null}>
            <Input id={`${id}-name`} value={d.name} placeholder={has.links.length ? w.item.nameExample : undefined} onChange={(e) => set({ name: e.target.value })} aria-invalid={(tried && !d.name.trim()) || undefined} />
          </Field>
          {extraLangs.map((code) => {
            const l = languages.has(code) ? languages.get(code) : null;
            return (
              <Field key={code} label={`Name in ${l?.name ?? code}`} htmlFor={`${id}-name-${code}`} className="col-span-2">
                <Input id={`${id}-name-${code}`} lang={code} value={d.names?.[code] ?? ""} placeholder="The AI translates it. Type your own to override." onChange={(e) => set({ names: { ...d.names, [code]: e.target.value } })} />
              </Field>
            );
          })}
          <Field label="Category" htmlFor={`${id}-cat`}>
            <NativeSelect id={`${id}-cat`} value={d.category || cats[0]} onChange={(e) => set({ category: e.target.value })}>
              {cats.map((c) => <option key={c}>{c}</option>)}
            </NativeSelect>
          </Field>
          <Field label={`${w.item.price} (${ws.region.currency})`} htmlFor={`${id}-price`} error={priceErr ? "Please type the price. We never guess it." : null} hint={has.price === "optional" ? w.item.priceHint : undefined}>
            <Input
              id={`${id}-price`}
              inputMode="decimal"
              value={d.price == null ? "" : String(d.price)}
              placeholder={has.price === "required" ? "Type the price" : "No price"}
              aria-invalid={priceErr || undefined}
              onChange={(e) => {
                const raw = e.target.value.replace(",", ".").replace(/[^\d.]/g, "");
                set({ price: raw === "" ? null : Number(raw) });
              }}
              className="tabular-nums"
            />
          </Field>
          {has.billing.length > 0 && (
            <Field label={w.item.billing} htmlFor={`${id}-billing`}>
              <NativeSelect id={`${id}-billing`} value={(d.price && d.billingPeriod) || ""} disabled={!d.price} onChange={(e) => set({ billingPeriod: (e.target.value || null) as BillingPeriod | null })}>
                <option value="">Not set</option>
                {has.billing.map((b) => <option key={b} value={b}>{BILLING_LABEL[b]}</option>)}
              </NativeSelect>
            </Field>
          )}
          {has.links.length > 0 && (
            <>
              <Field label={w.item.linkOpens} htmlFor={`${id}-opens`}>
                <NativeSelect id={`${id}-opens`} value={d.linkKind ?? ""} onChange={(e) => set({ linkKind: (e.target.value || null) as LinkKind | null })}>
                  <option value="">Not set</option>
                  {has.links.map((l) => <option key={l} value={l}>{LINK_LABEL[l]}</option>)}
                </NativeSelect>
              </Field>
              <Field label={w.item.link} htmlFor={`${id}-url`} className="col-span-2" error={linkErr} hint={w.item.linkHint}>
                <Input id={`${id}-url`} type="url" inputMode="url" value={d.url ?? ""} placeholder="https://" aria-invalid={!!linkErr || undefined} onChange={(e) => set({ url: e.target.value })} />
              </Field>
              <Field label={w.item.description} htmlFor={`${id}-desc`} className="col-span-2">
                <Textarea id={`${id}-desc`} rows={3} value={d.description ?? ""} placeholder={w.item.descriptionExample} onChange={(e) => set({ description: e.target.value })} />
              </Field>
            </>
          )}
          {has.sizes && <Field label="Sizes" htmlFor={`${id}-sizes`}>
            <Input id={`${id}-sizes`} value={d.sizes} onChange={(e) => set({ sizes: e.target.value })} />
          </Field>}
          {/* Three states: empty = not counted (unknown, still promoted), a number = in stock, 0 = out of stock. */}
          {has.stock && <Field label="In stock" htmlFor={`${id}-stock`} error={tried && err?.startsWith("Stock") ? err : null} hint="Leave empty if you don't count it. 0 means out of stock.">
            <Input
              id={`${id}-stock`}
              inputMode="numeric"
              value={d.stock == null ? "" : String(d.stock)}
              placeholder="Not counted"
              onChange={(e) => {
                const raw = e.target.value.replace(/[^\d]/g, "");
                set({ stock: raw === "" ? null : Number(raw) });
              }}
              className="tabular-nums"
            />
          </Field>}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">Tags</span>
            <span className="flex items-center gap-1 text-xs text-ai-ink"><Sparkles className="size-3.5" aria-hidden />Suggested by AI · tap ✓ to confirm</span>
          </div>
          <ul className="flex flex-wrap items-center gap-1.5" aria-label="Tags">
            {d.tags.map((t) => {
              const ok = d.confirmedTags?.includes(t);
              return (
                <li key={t} className={cn("inline-flex h-7 items-center gap-1 rounded-full pr-1 pl-2.5 text-[13px] font-medium transition-colors duration-(--d-fast)", ok ? "bg-ok-tint text-ok-ink" : "bg-ai-tint text-ai-ink")}>
                  {ok ? <Check className="size-3.5" aria-hidden /> : <Sparkles className="size-3.5" aria-hidden />}
                  {t}
                  {!ok && (
                    <button type="button" className="grid size-5 place-items-center rounded-full hover:bg-white/40" aria-label={`Confirm ${t}`} onClick={() => set({ confirmedTags: [...(d.confirmedTags ?? []), t] })}>
                      <Check className="size-3.5" aria-hidden />
                    </button>
                  )}
                  <button type="button" className="grid size-5 place-items-center rounded-full hover:bg-white/40" aria-label={`Remove ${t}`} onClick={() => set({ tags: d.tags.filter((x) => x !== t), confirmedTags: d.confirmedTags?.filter((x) => x !== t) })}>
                    <X className="size-3.5" aria-hidden />
                  </button>
                </li>
              );
            })}
            <li>
              <input
                aria-label="Add a tag"
                placeholder="+ Tag"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }}
                onBlur={addTag}
                className="h-7 w-24 rounded-full border border-line-strong bg-surface px-3 text-[13px] outline-none focus:border-brand-strong"
              />
            </li>
          </ul>
        </div>

        {d.shape && has.look && (
          <div>
            <div className="mb-2 text-sm font-semibold">Colour</div>
            <div className="flex items-center gap-2.5 text-sm">
              <span className="size-7 rounded-lg shadow-[inset_0_0_0_1px_rgb(0_0_0/.1)]" style={{ background: d.color }} aria-hidden />
              <span>{d.colorName?.trim() || colorWord(d.color)}</span>
              <span className="ml-auto inline-flex items-center gap-1 rounded-xs bg-ai-tint px-2 py-1 text-[11px] font-bold tracking-[.04em] text-ai-ink uppercase"><Sparkles className="size-3" aria-hidden />Detected</span>
            </div>
          </div>
        )}

        <label className="flex items-center justify-between gap-3 rounded-md bg-sunken p-3.5">
          <span>
            <span className="block text-sm font-semibold">{w.item.promote}</span>
            <span className="type-micro text-muted-foreground">{oos ? "Turns on again when stock is above 0 (or not counted)" : "The AI may plan posts about it"}</span>
          </span>
          <Switch checked={!oos && d.promote !== false} disabled={oos} onCheckedChange={(v) => set({ promote: v })} />
        </label>

        {usedIn.length > 0 && (
          <div>
            <div className="mb-2 text-sm font-semibold">Used in {usedIn.length} {usedIn.length === 1 ? "post" : "posts"}</div>
            <ul className="flex flex-col gap-2">
              {usedIn.slice(0, 3).map((p) => (
                <li key={p.id}>
                  <Link href={`/app/studio/${p.id}`} className="flex items-center gap-3 rounded-md border border-line p-2.5 hover:border-line-strong hover:bg-sunken">
                    {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                    <img src={postArt(p, products)} alt="" className="size-10 rounded-[8px] object-cover" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{p.title}</span>
                      <span className="flex items-center gap-1.5"><PlatformStack ids={p.platforms} /><StatusBadge status={p.status} changesRequested={p.changesRequested} /></span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </GuardedFields></div>
      <SheetFooter className="flex-row items-center gap-2 border-t border-line px-5 py-3.5">
        {product && (
          <GuardedButton variant="danger-ghost" className="mr-auto" onClick={() => onDelete(product)} loading={deleting}>
            <Trash2 aria-hidden />Delete
          </GuardedButton>
        )}
        <Button variant="ghost" className={cn(!product && "ml-auto")} onClick={cancel}>Cancel</Button>
        <GuardedButton onClick={submit} loading={saveM.isPending} disabled={read.isPending || uploading > 0}>{product ? "Save" : w.item.add}</GuardedButton>
      </SheetFooter>
    </>
  );
}

/** (A7 browser test) Only what the AI really filled in is claimed (a photo it couldn't read leaves the name empty). */
function filledNote(filled: string[] | null, t: KindWords["item"]["ai"]) {
  const say = (s: string) => s.replace("{fields}", filled!.length > 1 ? `${filled!.slice(0, -1).join(", ")} and ${filled!.at(-1)}` : filled![0]);
  if (!filled?.length) return <><b>{t.unread}</b> {t.yourself}</>;
  if (!filled.includes("name")) return <><b>{say(t.noName)}</b> {t.noNameText}</>;
  return <><b>{say(t.filled)}</b> {t.check}</>;
}

/** (A7 browser test) "Is this only your product?": the main photo's cut-out and the owner's choice for every image made
 *  from it (the app, Autopilot and Telegram all follow it). The cut-out is made once on request and kept. */
function CutoutCheck({ photo, onChoose }: { photo: ProductImage; /** the choice before the first change (Cancel undoes it) */ onChoose?: (mediaId: string, before: CutoutChoice | null) => void }) {
  const qc = useQueryClient();
  const id = useId();
  const [view, setView] = useState<PhotoCutout | null>(photo.cutout ?? null);
  const make = useMutation({
    mutationFn: () => api.products.photoCutout(photo.id),
    onSuccess: (v) => setView(v),
    onError: (e) => toast.error(e.message),
  });
  const choose = useMutation({
    mutationFn: (choice: CutoutChoice | null) => api.products.setCutoutChoice(photo.id, choice),
    // the radio moves at once; a failed save puts it back
    onMutate: (choice) => {
      const before = view;
      onChoose?.(photo.id, before?.choice ?? null);
      setView((v) => ({ ...(v ?? { mediaId: photo.id, src: null, edges: null, sides: [], suggested: null, available: true }), choice, uses: choice ?? v?.suggested ?? "cutout" }));
      return { before };
    },
    onError: (e, _c, ctx) => {
      setView(ctx?.before ?? null);
      toast.error(e.message);
    },
    onSuccess: (v) => {
      setView(v);
      void qc.invalidateQueries({ queryKey: qk.products });
      toast(v.uses === "framed" ? "Images show this photo framed" : "Images use the cut-out", { icon: <Check className="size-4" /> });
    },
  });
  const uses = view?.uses ?? "cutout";
  return (
    <div className="mt-3 rounded-md border border-line p-3" data-testid="cutout-check" role="group" aria-labelledby={`${id}-q`}>
      <div className="flex gap-3">
        {view?.src ? (
          // a checkerboard shows what is see-through around the cut-out
          <span className="size-40 shrink-0 overflow-hidden rounded-md border border-line max-sm:size-32 bg-[conic-gradient(#e5e5e5_25%,#fff_0_50%,#e5e5e5_0_75%,#fff_0)] bg-[length:12px_12px]">
            {/* eslint-disable-next-line @next/next/no-img-element -- the photo's cut-out (signed address) */}
            <img src={view.src} alt="The cut-out of your main photo" className="size-full object-contain" />
          </span>
        ) : null}
        <div className="min-w-0 flex-1 text-sm">
          <p id={`${id}-q`} className="font-semibold">{view?.src ? "Is this only your product?" : "How images show this photo"}</p>
          <p className="mt-0.5 text-xs text-muted-foreground" data-testid="cutout-note">{view?.note ?? cutoutNote(view ?? { sides: [], choice: null, src: null })}</p>
          {view?.sandbox && view.src && <p className="mt-0.5 text-xs text-muted-foreground">{SANDBOX_NOTE}</p>}
          {!view?.src && (view?.available ?? true) && !view?.note && (
            <Button size="sm" variant="ghost" className="mt-1.5 -ml-2" onClick={() => make.mutate()} loading={make.isPending}><Sparkles aria-hidden />See the cut-out</Button>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm" role="radiogroup" aria-label="How images show this photo">
        {(["cutout", "framed"] as const).map((c) => (
          <label key={c} className="flex cursor-pointer items-center gap-2">
            <input type="radio" name={`${id}-use`} className="size-4 accent-ink" checked={uses === c} onChange={() => choose.mutate(c)} />
            {c === "cutout" ? (view?.src ? "Yes, only my product" : "Use the cut-out") : view?.src ? "No, show my whole photo" : "Show this photo framed"}
          </label>
        ))}
        {view?.choice && (
          <button type="button" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-ink" disabled={choose.isPending} onClick={() => choose.mutate(null)}>Let the edge check decide</button>
        )}
      </div>
    </div>
  );
}
