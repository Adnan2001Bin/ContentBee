"use client";
/* Business brain · Products: search, category and stock filters, grid or table, out-of-stock note, add / edit / delete in a
   drawer. (BT1) A software business's plans and features have no stock or sizes: their link and price show instead. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ban, ChevronRight, ImagePlus, Images, LayoutGrid, List, PackageX, Pencil, Plus, Search } from "lucide-react";
import { cn } from "cn";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, Chip } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { qk, usePosts, useProducts } from "@/lib/api/hooks";
import { capital, kindOf } from "@/lib/kind";
import { GuardedButton, useWriteGuard } from "@/components/billing/write-guard";
import { isOutOfStock, stockLevel } from "@contentbee/shared/rules/brand-kit";
import { LINK_LABEL, shownPrice } from "@contentbee/shared/rules/business-kind";
import { productArt } from "@/lib/product-art";
import type { Product, Workspace } from "@contentbee/shared/types";
import { LoadError } from "./brand-page";
import { ProductSheet } from "./product-sheet";

type StockFilter = "all" | "in" | "low" | "out";

export function ProductsTab({ ws }: { ws: Workspace }) {
  const products = useProducts();
  const posts = usePosts();
  const qc = useQueryClient();
  const kind = kindOf(ws.category);
  const { words: w, product: has } = kind;
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [stock, setStock] = useState<StockFilter>("all");
  const [view, setView] = useState<"grid" | "table">("grid");
  const [open, setOpen] = useState<Product | "new" | null>(null);
  // (B11a fix 2) read-only: adding a product says why instead of opening (a product still opens, to look)
  const { block, guard } = useWriteGuard();
  const addProduct = guard(() => setOpen("new"));
  const all = useMemo(() => products.data ?? [], [products.data]);
  const cats = useMemo(() => [...new Set(all.map((p) => p.category))], [all]);
  const used = (id: string) => posts.data?.filter((p) => p.productId === id) ?? [];
  const list = all.filter(
    (p) =>
      (cat === "All" || p.category === cat) &&
      (!has.stock || stock === "all" || stockLevel(p) === stock || (stock === "in" && stockLevel(p) !== "out")) &&
      (!q.trim() || `${p.name} ${p.tags.join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()))
  );
  const out = has.stock ? all.filter(isOutOfStock) : [];
  const level = (p: Product) => (has.stock ? stockLevel(p) : null);
  // a shop's price as before; a plan's with its billing period, "Free", or nothing when it has no price of its own
  const price = (p: Product) => shownPrice(p, ws.region, kind.id);
  const clear = () => { setQ(""); setCat("All"); setStock("all"); };

  const remove = useMutation({
    mutationFn: (p: Product) => api.products.remove(p.id),
    onSuccess: (_, p) => {
      const index = all.findIndex((x) => x.id === p.id);
      void qc.invalidateQueries({ queryKey: qk.products });
      setOpen(null);
      toast(`${p.name} deleted`, {
        action: { label: "Undo", onClick: () => void api.products.restore(p, index).then(() => qc.invalidateQueries({ queryKey: qk.products })) },
      });
    },
    onError: (e) => toast.error(e.message),
  });

  if (products.isError) return <LoadError onRetry={() => void products.refetch()} />;
  if (products.isPending)
    return (
      <div className="grid grid-cols-2 gap-4 @lg:grid-cols-3 @4xl:grid-cols-4" aria-busy="true" aria-label={`Loading ${w.many}`}>
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[4/5]" />)}
      </div>
    );

  return (
    <>
      {!all.length ? (
        <section className="rounded-xl border border-line bg-surface px-6 py-14 text-center shadow-sm">
          <svg className="mx-auto mb-3 h-20 w-24" viewBox="0 0 96 80" aria-hidden><path d="M48 8l20 11.5v23L48 54 28 42.5v-23z" fill="var(--brand-tint-2)" stroke="var(--brand)" strokeWidth="2" /><path d="M41 26 q7 5 14 0 l6 4 -3 5 -3 -1 v14 h-14 v-14 l-3 1 -3 -5z" fill="var(--surface)" stroke="var(--ink-2)" strokeWidth="1.6" strokeLinejoin="round" /><path d="M24 50l10 6v12l-10 6-10-6V56z" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="2" /><path d="M72 50l10 6v12l-10 6-10-6V56z" fill="var(--sunken)" stroke="var(--line-strong)" strokeWidth="2" /></svg>
          <h2 className="type-section-title">{w.tab.first}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{w.tab.firstText}</p>
          <button type="button" onClick={addProduct} aria-disabled={block ? true : undefined} title={block ?? undefined} className="mx-auto mt-4 flex w-[min(460px,100%)] flex-col items-center gap-1 rounded-lg border-[1.5px] border-dashed border-line-strong bg-sunken px-5 py-6 text-sm text-muted-foreground transition-colors not-aria-disabled:hover:border-brand aria-disabled:cursor-not-allowed aria-disabled:opacity-50">
            <ImagePlus className="mb-1 size-7 text-ink-2" aria-hidden />
            <b className="text-ink">{w.tab.drop}</b>
            {w.tab.dropHint}
          </button>
        </section>
      ) : (
        <>
          <div className="mb-4.5 flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${all.length} ${all.length === 1 ? w.one : w.many}`} aria-label={`Search ${w.many}`} className="h-[38px] pl-9" />
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
              {["All", ...cats].map((c) => (
                <Chip key={c} selected={cat === c} onClick={() => setCat(c)} aria-pressed={cat === c}>
                  {c}
                  {c !== "All" && <span className="opacity-60">{all.filter((p) => p.category === c).length}</span>}
                </Chip>
              ))}
            </div>
            {has.stock && (
              <NativeSelect aria-label="Stock" value={stock} onChange={(e) => setStock(e.target.value as StockFilter)} className="h-[38px] w-auto">
                <option value="all">All stock</option>
                <option value="in">In stock</option>
                <option value="low">Low (under 10)</option>
                <option value="out">Out of stock</option>
              </NativeSelect>
            )}
            <span className="flex-1" />
            <Segmented
              label="View"
              size="sm"
              value={view}
              onChange={setView}
              options={[
                { value: "grid", label: <><LayoutGrid className="size-4" aria-hidden /><span className="max-md:sr-only">Grid</span></> },
                { value: "table", label: <><List className="size-4" aria-hidden /><span className="max-md:sr-only">Table</span></> },
              ]}
            />
            <GuardedButton variant="ghost" size="icon" className="max-md:hidden" aria-label={`Bulk upload ${w.file.many}`} title={`Bulk upload ${w.file.many}`} onClick={() => toast(`Demo: choose up to 20 ${w.file.many}`, { icon: <Images className="size-4" /> })}>
              <Images aria-hidden />
            </GuardedButton>
            <GuardedButton onClick={addProduct}><Plus aria-hidden />{w.item.add}</GuardedButton>
          </div>

          {out.length > 0 && stock !== "out" && (
            <Alert tone="warn" icon={<PackageX />} className="mb-4" action={<Button variant="quiet" size="sm" onClick={() => setStock("out")}>Show them</Button>}>
              <b>{out.length} {out.length === 1 ? "product is" : "products are"} out of stock</b> and won&apos;t be promoted.
            </Alert>
          )}

          {!list.length ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line-strong px-6 py-12 text-center">
              <h2 className="type-card-title">{w.tab.none}</h2>
              <p className="text-sm text-muted-foreground">Try another category or clear the search.</p>
              <Button variant="ghost" size="sm" onClick={clear}>Clear filters</Button>
            </div>
          ) : view === "grid" ? (
            <ul className="grid grid-cols-2 gap-3 @lg:grid-cols-3 @lg:gap-4 @4xl:grid-cols-4" aria-label={w.name}>
              {list.map((p) => {
                const lvl = level(p);
                const n = used(p.id).length;
                return (
                  <li key={p.id} className="animate-in duration-200 fade-in">
                    <button
                      type="button"
                      onClick={() => setOpen(p)}
                      aria-label={`Edit ${p.name}`}
                      className={cn("group flex size-full flex-col overflow-hidden rounded-lg border border-line bg-surface text-left shadow-xs transition-[transform,box-shadow] duration-(--d-base) hover:-translate-y-0.5 hover:shadow-md", lvl === "out" && "bg-sunken shadow-none")}
                    >
                      <span className="relative block aspect-square">
                        {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                        <img src={productArt(p)} alt="" className={cn("size-full object-cover", lvl === "out" && "opacity-55 grayscale-[.85]")} />
                        {has.stock && <StockBadge p={p} className="absolute top-2.5 left-2.5" />}
                        <span className="absolute top-2.5 right-2.5 grid size-8 -translate-y-1 place-items-center rounded-[10px] bg-surface/90 opacity-0 transition-[opacity,transform] duration-(--d-base) group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100" aria-hidden>
                          <Pencil className="size-4" />
                        </span>
                      </span>
                      <span className="flex flex-col gap-1 px-3.5 pt-3 pb-3.5">
                        <span className="type-card-title truncate">{p.name}</span>
                        <span className="flex items-baseline justify-between gap-2">
                          {price(p) ? <span className="text-lg font-[650] tracking-[-0.01em] tabular-nums">{price(p)}</span> : <span className="text-sm text-muted-foreground">No price</span>}
                          <span className="type-micro text-muted-foreground">{has.sizes ? p.sizes : p.linkKind ? LINK_LABEL[p.linkKind] : ""}</span>
                        </span>
                        {lvl === "out" ? (
                          <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-muted-foreground"><Ban className="size-3.5" aria-hidden />Never promoted while out of stock</span>
                        ) : (
                          <span className="type-micro text-muted-foreground">{p.category} · {n ? `in ${n} ${n === 1 ? "post" : "posts"}` : "not in posts yet"}</span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
              <table className="w-full min-w-[720px] text-sm">
                <caption className="sr-only">{w.name}</caption>
                <thead className="border-b border-line bg-sunken text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="w-14 px-3 py-2.5"><span className="sr-only">{capital(w.file.one)}</span></th>
                    <th className="px-3 py-2.5 font-semibold">{w.item.title}</th>
                    <th className="px-3 py-2.5 font-semibold">Category</th>
                    <th className="px-3 py-2.5 font-semibold">Price</th>
                    {has.sizes && <th className="px-3 py-2.5 font-semibold">Sizes</th>}
                    {has.stock && <th className="px-3 py-2.5 font-semibold">Stock</th>}
                    {has.links.length > 0 && <th className="px-3 py-2.5 font-semibold">{w.item.linkOpens}</th>}
                    <th className="px-3 py-2.5 font-semibold">In posts</th>
                    <th className="w-10"><span className="sr-only">Edit</span></th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((p) => {
                    const lvl = level(p);
                    return (
                      <tr key={p.id} className={cn("border-b border-line last:border-0 hover:bg-sunken", lvl === "out" && "text-muted-foreground")}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                        <td className="px-3 py-2"><img src={productArt(p)} alt="" className={cn("size-10 rounded-[8px] object-cover", lvl === "out" && "grayscale")} /></td>
                        <td className="px-3 py-2"><div className="font-semibold text-ink">{p.name}</div><div className="type-micro text-muted-foreground">{p.tags.slice(0, 2).join(" · ")}</div></td>
                        <td className="px-3 py-2">{p.category}</td>
                        <td className="px-3 py-2 font-semibold tabular-nums">{price(p) || "–"}</td>
                        {has.links.length > 0 && <td className="px-3 py-2">{p.linkKind ? LINK_LABEL[p.linkKind] : "–"}</td>}
                        {has.sizes && <td className="px-3 py-2">{p.sizes}</td>}
                        {has.stock && <td className="px-3 py-2">
                          {lvl === "out" || lvl === "unknown" ? <StockBadge p={p} /> : (
                            <span className="flex items-center gap-2">
                              <span className="h-1.5 w-16 overflow-hidden rounded-full bg-sunken" aria-hidden><span className="block h-full rounded-full" style={{ width: `${Math.min(100, (p.stock ?? 0) * 2.2)}%`, background: lvl === "low" ? "var(--warn)" : "var(--ok)" }} /></span>
                              <span className="tabular-nums">{p.stock}</span>
                            </span>
                          )}
                        </td>}
                        <td className="px-3 py-2 tabular-nums">{used(p.id).length}</td>
                        <td className="px-2 py-2">
                          <Button variant="quiet" size="icon-sm" onClick={() => setOpen(p)} aria-label={`Edit ${p.name}`}><ChevronRight aria-hidden /></Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <ProductSheet
        open={open}
        ws={ws}
        categories={cats}
        usedIn={open && open !== "new" ? used(open.id) : []}
        products={all}
        onClose={() => setOpen(null)}
        onDelete={(p) => remove.mutate(p)}
        deleting={remove.isPending}
      />
    </>
  );
}

function StockBadge({ p, className }: { p: Product; className?: string }) {
  const lvl = stockLevel(p);
  if (lvl === "out") return <Badge tone="danger" dot className={className}>Out of stock</Badge>;
  if (lvl === "unknown") return <Badge dot className={cn("bg-surface/90 text-ink", className)}>Stock not set</Badge>;
  if (lvl === "low") return <Badge tone="warn" dot className={className}>Only {p.stock} left</Badge>;
  return <Badge tone="ok" dot className={cn("bg-surface/90 text-ink", className)}>{p.stock} in stock</Badge>;
}
