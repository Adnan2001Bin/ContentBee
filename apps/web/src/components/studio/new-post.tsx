"use client";
/* New post start (wireframe 10, empty state): let the AI write it, start from a product, or write it yourself.
   `?date=` (from the calendar) sets the day. Creating opens the editor on the new draft. */
import { useMutation } from "@tanstack/react-query";
import { PencilLine, Sparkles } from "lucide-react";
import { cn } from "cn";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { WriteBlockNote, useWriteGuard } from "@/components/billing/write-guard";
import { AiSteps, useSteps } from "@/components/ui/ai-steps";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useProducts, useRegionFmt } from "@/lib/api/hooks";
import { KIND_ICON, useKind } from "@/lib/kind";
import { productArt } from "@/lib/product-art";
import { shownPrice } from "@contentbee/shared/rules/business-kind";
import { isOutOfStock } from "@contentbee/shared/rules/brand-kit";

type Start = "ai" | "product" | "blank";
const AI_STEPS = ["Read your business brain", "Write the caption", "Pick an image", "Check quality"];

export function NewPost() {
  const router = useRouter();
  const products = useProducts();
  const fmt = useRegionFmt();
  const kind = useKind();
  const { words: w } = kind;
  const KindIcon = KIND_ICON[kind.id];
  const [start, setStart] = useState<Start | null>(null);
  const [brief, setBrief] = useState("");
  const [productId, setProductId] = useState<string | null>(null);
  const [date, setDate] = useState<string | undefined>();
  const [error, setError] = useState("");
  // (B11a fix 2) read-only or no card yet: every start says so at once (the server refuses it anyway)
  const { block } = useWriteGuard();
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get("date");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once after mount (no hydration mismatch)
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setDate(d);
  }, []);

  const create = useMutation({
    mutationFn: async (s: Start) => {
      const p = await api.posts.create({ start: s, brief, productId: productId ?? undefined, date });
      if (s === "blank") return p;
      // A2: the text engine writes it (every platform and caption language); the first draft stays if it can't.
      return api.posts.generate(p.id, { brief: s === "ai" ? brief : undefined }).catch(() => p);
    },
    onSuccess: (p) => { router.replace(`/app/studio/${p.id}`); toast(start === "blank" ? "New post started" : "The AI wrote a first draft", { icon: <Sparkles className="size-4" /> }); },
    onError: (e) => setError(e.message),
  });
  const step = useSteps(AI_STEPS.length, 450, create.isPending && start !== "blank");
  const go = (s: Start) => {
    setError("");
    if (block) return setError(block);
    if (s === "ai" && !brief.trim()) return setError("Say in a few words what the post is about.");
    if (s === "product" && !productId) return setError(`Pick a ${w.one}.`);
    create.mutate(s);
  };
  const inStock = (products.data ?? []).filter((p) => !kind.product.stock || !isOutOfStock(p));

  const CARDS: { key: Start; title: string; body: string; badge: React.ReactNode }[] = [
    { key: "ai", title: "Let the AI write it", body: "One line in, a full post out.", badge: <Badge tone="ai"><Sparkles aria-hidden />Fastest</Badge> },
    { key: "product", title: w.post.start, body: w.post.startText, badge: <Badge tone="brand"><KindIcon aria-hidden />{products.data ? `${inStock.length} ${w.many}` : w.name}</Badge> },
    { key: "blank", title: "Write it yourself", body: "Start with an empty post.", badge: <Badge><PencilLine aria-hidden />Blank</Badge> },
  ];

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div>
        <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">New post</div>
        <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">What do you want to post?</h1>
        <p className="mt-1 text-muted-foreground">Pick a starting point.{date && fmt ? ` It goes on ${fmt.date(date, { weekday: "long", day: "numeric", month: "long" })}.` : ""}</p>
      </div>
      <WriteBlockNote />
      <div role="radiogroup" aria-label="Starting point" className="grid gap-3 md:grid-cols-3">
        {CARDS.map((c) => (
          <button key={c.key} type="button" role="radio" aria-checked={start === c.key} onClick={() => { setStart(c.key); setError(""); }}
            className={cn("flex flex-col items-start gap-2 rounded-lg border-2 bg-surface p-5 text-left transition-colors hover:border-ink-2", start === c.key ? "border-ink shadow-md" : "border-line", c.key === "product" && !kind.known && "invisible")}>
            {c.badge}
            <span className="mt-1 text-[17px] font-semibold">{c.title}</span>
            <span className="text-sm text-muted-foreground">{c.body}</span>
          </button>
        ))}
      </div>

      {start && (
        <Card pad="lg" className="flex flex-col gap-4">
          {create.isPending && start !== "blank" ? (
            <div role="status" aria-label="Writing your post" className="flex flex-col gap-3">
              <div className="font-semibold">The AI is writing your post…</div>
              <AiSteps steps={AI_STEPS} current={step} />
            </div>
          ) : (
            <>
              {start === "ai" && (
                <label className="flex flex-col gap-1.5 text-sm font-semibold">What is the post about?
                  <textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={3} maxLength={200} autoFocus
                    placeholder={w.post.brief}
                    className="rounded-md border border-line-strong bg-surface px-3.5 py-3 text-[15px] font-normal outline-none focus:border-ink focus-visible:shadow-glow" />
                </label>
              )}
              {start === "product" && (
                <div>
                  <div className="mb-2 text-sm font-semibold" id="pick-h">Pick a {w.one}</div>
                  <div role="radiogroup" aria-labelledby="pick-h" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                    {inStock.map((p) => (
                      <button key={p.id} type="button" role="radio" aria-checked={productId === p.id} onClick={() => setProductId(p.id)}
                        className={cn("flex flex-col overflow-hidden rounded-md border-2 bg-surface text-left", productId === p.id ? "border-ink" : "border-line hover:border-ink-2")}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                        <img src={productArt(p)} alt="" className="aspect-square w-full object-cover" />
                        <span className="truncate px-2.5 pt-2 text-sm font-semibold">{p.name}</span>
                        <span className="px-2.5 pb-2 text-xs text-muted-foreground">{fmt && (shownPrice(p, fmt.region, kind.id) || p.category)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {start === "blank" && <p className="text-sm text-muted-foreground">You get an empty post with your brand hashtags. The quality check still runs before it can be sent.</p>}
              {error && <Alert tone="danger">{error}</Alert>}
              <div className="flex justify-end">
                <Button onClick={() => go(start)} loading={create.isPending}>
                  {start === "blank" ? <><PencilLine aria-hidden />Start writing</> : <><Sparkles aria-hidden />Write it with AI</>}
                </Button>
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
