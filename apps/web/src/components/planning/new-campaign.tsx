"use client";
/* New campaign drawer: 1 what it's about, 2 products and platforms, 3 the AI's plan (reorder or remove, then create).
   (BT1) The types, goals and texts are those of what the business sells: a shop's sale and restock, a software
   business's launch, free trial and webinar (shared fixtures/business-kinds.ts). */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowRight, ArrowUp, BadgePercent, CalendarHeart, Check, Gift, Hourglass, PackageCheck, PenLine, Presentation, Puzzle, Rocket, Sparkles, Tag, X, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Field, Textarea } from "@/components/brand/fields";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { AiSteps, useSteps } from "@/components/ui/ai-steps";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, Chip } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { BerryLoader } from "@/components/ui/states";
import { api, type CampaignInput } from "@/lib/api";
import { qk, useAccounts, useProducts, useRegionFmt, useWorkPlatforms, useWorkspace } from "@/lib/api/hooks";
import { kindOf } from "@/lib/kind";
import type { CampaignType, ProposedPost } from "@contentbee/shared/rules/campaign-plan";
import { productArt } from "@/lib/product-art";
import { addDays } from "@contentbee/shared/rules/region";
import { useMediaQuery } from "@/lib/use-media";
import { registry } from "@contentbee/shared/platforms/registry";
import { FORMAT_LABEL, type PlatformId } from "@contentbee/shared/platforms/types";
import type { SequenceStep, Workspace } from "@contentbee/shared/types";
import { campaignProblem } from "@contentbee/shared/rules/posts";
import { businessWords } from "@contentbee/shared/rules/facts";
import { isOutOfStock } from "@contentbee/shared/rules/brand-kit";
import { planNote } from "@contentbee/shared/rules/strategy";

export const TYPE_ICON: Record<CampaignType, LucideIcon> = {
  Sale: Tag, "New arrivals": Sparkles, Holiday: CalendarHeart, Giveaway: Gift, Restock: PackageCheck, "Something else": PenLine,
  Launch: Rocket, "New feature": Puzzle, "Free trial": Hourglass, Discount: BadgePercent, "Webinar or event": Presentation,
};
export const STEP_TONE: Record<SequenceStep, string> = {
  Teaser: "bg-slate-tint text-slate-ink",
  Launch: "bg-brand-tint-2 text-brand-text",
  Showcase: "bg-ai-tint text-ai-ink",
  Reminder: "bg-info-tint text-info-ink",
  "Last chance": "bg-danger-tint text-danger-ink",
};
const PLAN_STEPS = ["Choosing the order", "Picking the best times"];

export function NewCampaignSheet({ open, type, name, onClose }: { open: boolean; type?: CampaignType; name?: string; onClose: () => void }) {
  const wide = useMediaQuery("(min-width: 761px)");
  const ws = useWorkspace().data;
  // the platforms picked at the start are the workspace's own: the drawer opens once its accounts are known
  const accounts = useAccounts();
  // a type from a link or an idea card counts only when this kind of business has it
  const types = kindOf(ws?.category).campaigns.types;
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={wide ? "right" : "bottom"} className="w-full gap-0 p-0 data-[side=right]:w-[min(580px,100vw)] data-[side=right]:sm:max-w-[580px] max-md:max-h-[94dvh]">
        {open && ws && (accounts.data || accounts.isError) && <Wizard key={ws.category} ws={ws} initialType={type && types.includes(type) ? type : types[0]} initialName={name ?? ""} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function Wizard({ ws, initialType, initialName, onClose }: { ws: Workspace; initialType: CampaignType; initialName: string; onClose: () => void }) {
  const id = useId();
  const kind = kindOf(ws.category);
  const { words: w, campaigns: has } = kind;
  const AI_STEPS = [w.campaign.reading, ...PLAN_STEPS];
  const fmt = useRegionFmt();
  const products = useProducts();
  const qc = useQueryClient();
  const router = useRouter();
  const enabled = useWorkPlatforms();
  const today = fmt?.today ?? "";
  const [step, setStep] = useState(1);
  const [tried, setTried] = useState(false);
  const [input, setInput] = useState<CampaignInput>(() => ({
    type: initialType, name: initialName, goal: has.goals[0], start: "", end: "", productIds: [], platforms: enabled.map((m) => m.id), notes: "",
  }));
  const [plan, setPlan] = useState<ProposedPost[]>([]);
  const set = (patch: Partial<CampaignInput>) => setInput((x) => ({ ...x, ...patch }));
  // dates default to next week, from the demo clock
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fill the dates once the clock has loaded
    if (today && !input.start) setInput((x) => ({ ...x, start: addDays(today, 7), end: addDays(today, 17) }));
  }, [today, input.start]);

  const errors1 = {
    name: !input.name.trim() ? "Give the campaign a name." : null,
    dates: !input.start || !input.end ? "Pick the dates." : input.start < today ? "The campaign can't start in the past." : input.end < input.start ? "The end date must be on or after the start date." : null,
    // A3 fix: a giveaway is an offer the owner sets; the AI writes only the prize and entry rules given here.
    prize: input.type === "Giveaway" && !input.giveaway?.prize.trim() ? "Add the prize." : null,
    enter: input.type === "Giveaway" && !input.giveaway?.howToEnter.trim() ? "Say how people enter." : null,
  };
  const give = input.giveaway ?? { prize: "", howToEnter: "" };
  const errors2 = {
    // (BT1) what the type itself needs (a free trial needs a plan people can try) shows here, not after "Plan it"
    products: !input.productIds.length ? w.campaign.pick : input.platforms.length && !errors1.name && !errors1.dates ? campaignProblem(input, today, enabled.map((m) => m.id), { ...businessWords(ws), products: products.data ?? [] }) : null,
    platforms: !input.platforms.length ? "Pick at least one platform." : null,
  };

  const propose = useMutation({ mutationFn: (i: CampaignInput) => api.campaigns.propose(i), onSuccess: setPlan, onError: (e) => toast.error(e.message) });
  const ticks = useSteps(AI_STEPS.length, 800, step === 3 && !plan.length && !propose.isError);
  const create = useMutation({
    mutationFn: () => api.campaigns.create(input, plan),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: qk.campaigns });
      void qc.invalidateQueries({ queryKey: ["posts"] });
      toast(`“${c.name}” created as a draft · ${c.slots} posts`, { icon: <Sparkles className="size-4" /> });
      onClose();
      router.push(`/app/campaigns/${c.id}`);
    },
    onError: (e) => toast.error(e.message),
  });

  const { mutate: runPropose, reset: resetPropose } = propose;
  useEffect(() => {
    if (step === 3 && ticks >= AI_STEPS.length && !plan.length) runPropose(input);
    // input is fixed while on step 3
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, ticks, plan.length, runPropose]);

  const next = () => {
    setTried(true);
    if (step === 1 && (errors1.name || errors1.dates || errors1.prize || errors1.enter)) return;
    if (step === 2 && (errors2.products || errors2.platforms)) return;
    if (step === 3) return create.mutate();
    setTried(false);
    if (step === 2) { setPlan([]); resetPropose(); }
    setStep(step + 1);
  };
  /** (A5 re-test, DECISIONS) Each step stays on its date with its role (a launch on the start date, a last chance on
   *  the end date), so a post moves only among posts of the same step: it swaps places with the nearest one before or
   *  after it (its product, title, format and reason go with it; the dates and times stay). */
  const sameStep = (i: number, dir: -1 | 1) => {
    for (let j = i + dir; j >= 0 && j < plan.length; j += dir) if (plan[j].step === plan[i].step) return j;
    return -1;
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = sameStep(i, dir);
    if (j < 0) return;
    setPlan((ps) => {
      const out = [...ps];
      const a = { ...out[i] }, b = { ...out[j] };
      out[i] = { ...b, date: a.date, hour: a.hour, step: a.step };
      out[j] = { ...a, date: b.date, hour: b.hour, step: b.step };
      return out;
    });
  };
  const pickable = (products.data ?? []);
  const titles = ["What's it about?", w.campaign.step, "The AI's plan"];

  return (
    <>
      <SheetHeader className="border-b border-line px-5 py-4">
        <span className="type-eyebrow">New campaign · step {step} of 3</span>
        <SheetTitle>{titles[step - 1]}</SheetTitle>
        <SheetDescription className="sr-only">Plan a short series of posts with one goal. You approve every post.</SheetDescription>
        <div className="mt-2 flex gap-1.5" aria-hidden>{[1, 2, 3].map((n) => <i key={n} className={cn("h-1 flex-1 rounded-full bg-line transition-colors duration-(--d-base)", n <= step && "bg-brand")} />)}</div>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-5">
        {step === 1 && (
          <>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">Type</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Type">
                {has.types.map((t) => {
                  const Icon = TYPE_ICON[t];
                  const on = input.type === t;
                  return (
                    <button key={t} type="button" role="radio" aria-checked={on} onClick={() => set({ type: t })} className={cn("flex items-center gap-2 rounded-md border border-line-strong px-3 py-2.5 text-left text-sm font-medium transition-colors duration-(--d-fast) hover:border-ink-2", on && "border-brand-strong bg-brand-tint shadow-[inset_0_0_0_1px_var(--brand-strong)]")}>
                      <Icon className="size-5 shrink-0" aria-hidden />{t}
                    </button>
                  );
                })}
              </div>
              {has.hints[input.type] && <p className="mt-2 text-xs text-muted-foreground" data-testid="type-hint">{has.hints[input.type]}</p>}
            </fieldset>
            <Field label="Name" htmlFor={`${id}-name`} error={tried ? errors1.name : null}>
              <Input id={`${id}-name`} value={input.name} placeholder={has.nameExample} onChange={(e) => set({ name: e.target.value })} aria-invalid={(tried && !!errors1.name) || undefined} />
            </Field>
            <Field label="Goal" htmlFor={`${id}-goal`}>
              <NativeSelect id={`${id}-goal`} value={input.goal} onChange={(e) => set({ goal: e.target.value })}>{has.goals.map((g) => <option key={g}>{g}</option>)}</NativeSelect>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Starts" htmlFor={`${id}-start`} error={tried ? errors1.dates : null}>
                <Input id={`${id}-start`} type="date" min={today} value={input.start} onChange={(e) => set({ start: e.target.value })} />
              </Field>
              <Field label="Ends" htmlFor={`${id}-end`}>
                <Input id={`${id}-end`} type="date" min={input.start || today} value={input.end} onChange={(e) => set({ end: e.target.value })} />
              </Field>
            </div>
            {input.type === "Giveaway" && (
              <fieldset className="flex flex-col gap-3 rounded-lg border border-line p-3">
                <legend className="px-1 text-sm font-semibold">Giveaway details</legend>
                <p className="text-xs text-muted-foreground">The AI writes only what you set here. The last day to enter is the campaign&apos;s end date.</p>
                <Field label="Prize" htmlFor={`${id}-prize`} error={tried ? errors1.prize : null}>
                  <Input id={`${id}-prize`} value={give.prize} placeholder={w.campaign.prize} onChange={(e) => set({ giveaway: { ...give, prize: e.target.value } })} aria-invalid={(tried && !!errors1.prize) || undefined} />
                </Field>
                <Field label="How to enter" htmlFor={`${id}-enter`} error={tried ? errors1.enter : null}>
                  <Input id={`${id}-enter`} value={give.howToEnter} placeholder="e.g. follow us and tag a friend in the comments" onChange={(e) => set({ giveaway: { ...give, howToEnter: e.target.value } })} aria-invalid={(tried && !!errors1.enter) || undefined} />
                </Field>
              </fieldset>
            )}
          </>
        )}
        {step === 2 && (
          <>
            <fieldset>
              <legend className="flex w-full items-center justify-between text-sm font-semibold">{w.name} <span className="text-xs font-normal text-muted-foreground">{input.productIds.length} picked</span></legend>
              <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label={w.name}>
                {pickable.map((p) => {
                  const on = input.productIds.includes(p.id);
                  const oos = kind.product.stock && isOutOfStock(p);
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        disabled={oos}
                        title={oos ? "Out of stock" : undefined}
                        onClick={() => set({ productIds: on ? input.productIds.filter((x) => x !== p.id) : [...input.productIds, p.id] })}
                        className={cn("relative block w-full overflow-hidden rounded-md border border-line text-left transition-[box-shadow] duration-(--d-fast) disabled:cursor-not-allowed disabled:opacity-45", on && "border-brand-strong shadow-[0_0_0_2px_var(--brand-strong)]")}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                        <img src={productArt(p)} alt="" className="aspect-square w-full object-cover" />
                        {on && <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-brand text-brand-on"><Check className="size-3" strokeWidth={3} aria-hidden /></span>}
                        <span className="block truncate px-2 py-1.5 text-xs font-medium">{p.name}{oos && <span className="sr-only"> (out of stock)</span>}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className={cn("mt-1.5 text-xs", tried && errors2.products ? "font-medium text-danger-ink" : "text-muted-foreground")} role={tried && errors2.products ? "alert" : undefined}>
                {tried && errors2.products ? errors2.products : w.campaign.pickNone}
              </p>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">Post on</legend>
              <div className="flex flex-wrap gap-2">
                {enabled.map((m) => {
                  const on = input.platforms.includes(m.id);
                  return <Chip key={m.id} selected={on} onClick={() => set({ platforms: on ? input.platforms.filter((x) => x !== m.id) : [...input.platforms, m.id as PlatformId] })}><PlatformIcon id={m.id} />{m.name}</Chip>;
                })}
                {registry.comingSoon().map((m) => <Chip key={m.id} soon title="Coming soon"><PlatformIcon id={m.id} />{m.name}</Chip>)}
              </div>
              {tried && errors2.platforms && <p role="alert" className="mt-1.5 text-xs font-medium text-danger-ink">{errors2.platforms}</p>}
            </fieldset>
            <Field label="Anything else the AI should know? (optional)" htmlFor={`${id}-notes`}>
              <Textarea id={`${id}-notes`} rows={3} value={input.notes} placeholder={has.notesExample} onChange={(e) => set({ notes: e.target.value })} />
            </Field>
          </>
        )}
        {step === 3 && (
          !plan.length ? (
            <div className="flex flex-col items-center gap-4 py-8 text-center">
              <BerryLoader label="Planning your campaign" />
              <div className="type-section-title">Planning your campaign…</div>
              <AiSteps steps={AI_STEPS} current={ticks} className="min-w-[260px] text-left" />
              {propose.isError && <Button variant="ghost" onClick={() => runPropose(input)}>Try again</Button>}
            </div>
          ) : (
            <>
              <Alert tone="ai" icon={<Sparkles className="text-ai-ink" />}><b>Here&apos;s the plan.</b> Each step keeps its date. Swap posts of the same step, or remove posts. Nothing goes out until you approve it.{planNote(plan) && <> <span data-testid="plan-note">{planNote(plan)}</span></>}</Alert>
              <ol className="flex flex-col gap-2" aria-label="Proposed posts">
                {plan.map((p, i) => {
                  const prod = pickable.find((x) => x.id === p.productId);
                  return (
                    <li key={`${p.step}-${p.title}-${i}`} className="flex animate-in items-center gap-2.5 rounded-md border border-line bg-surface p-2 fill-mode-both duration-300 fade-in slide-in-from-bottom-1" style={{ animationDelay: `${i * 40}ms` }}>
                      <span className="flex flex-col">
                        <Button variant="quiet" size="icon-xs" aria-label={`Swap “${p.title}” with the ${p.step.toLowerCase()} post before it`} title={sameStep(i, -1) < 0 ? `No earlier ${p.step.toLowerCase()} post to swap with` : undefined} disabled={sameStep(i, -1) < 0} onClick={() => move(i, -1)}><ArrowUp aria-hidden /></Button>
                        <Button variant="quiet" size="icon-xs" aria-label={`Swap “${p.title}” with the ${p.step.toLowerCase()} post after it`} title={sameStep(i, 1) < 0 ? `No later ${p.step.toLowerCase()} post to swap with` : undefined} disabled={sameStep(i, 1) < 0} onClick={() => move(i, 1)}><ArrowDown aria-hidden /></Button>
                      </span>
                      <span className={cn("min-w-[84px] rounded-[6px] px-1.5 py-1 text-center text-[11px] font-bold", STEP_TONE[p.step])}>{p.step}</span>
                      {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
                      {prod && <img src={productArt(prod)} alt="" className="size-10 shrink-0 rounded-[8px] object-cover max-sm:hidden" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{p.title}</span>
                        <span className="text-xs text-muted-foreground">{fmt ? `${fmt.date(p.date)} · ${fmt.time(`${p.date}T${String(p.hour).padStart(2, "0")}:00`)}` : p.date} · {FORMAT_LABEL[p.format]}</span>
                        {p.why && <span className="mt-0.5 block text-xs text-muted-foreground"><span className="font-semibold text-ink">Why: </span>{p.why}</span>}
                      </span>
                      <Button variant="quiet" size="icon-sm" aria-label={`Remove “${p.title}”`} disabled={plan.length === 1} onClick={() => setPlan((ps) => ps.filter((_, k) => k !== i))}><X aria-hidden /></Button>
                    </li>
                  );
                })}
              </ol>
            </>
          )
        )}
      </div>
      <SheetFooter className="flex-row items-center gap-2 border-t border-line px-5 py-3.5">
        <Button variant="ghost" className={cn("mr-auto", step === 1 && "invisible")} onClick={() => { setTried(false); setStep(Math.max(1, step - 1)); }}>Back</Button>
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={next} disabled={step === 3 && !plan.length} loading={create.isPending}>
          {step === 1 ? <>Continue<ArrowRight aria-hidden /></> : step === 2 ? <><Sparkles aria-hidden />Plan it with AI</> : plan.length ? <><Sparkles aria-hidden />Create {plan.length} posts</> : "Planning…"}
        </Button>
      </SheetFooter>
    </>
  );
}
