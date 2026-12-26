"use client";
/* Onboarding wizard (pages.md #4, wireframe 04): 7 steps with a live business-brain preview. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Bookmark, Brain, Check, Sparkles } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ui/misc";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { WriteBlockNote } from "@/components/billing/write-guard";
import { api } from "@/lib/api";
import { useClock, useMembers, useWorkspace, useWriteBlock } from "@/lib/api/hooks";
import { BRAND } from "@contentbee/shared/brand";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import type { OnboardingDraft } from "@contentbee/shared/types";
import { BrainPreview, brainProgress } from "./brain-preview";
import { OnboardingProvider, STEP_COUNT, fillUpTo, newDraft, upgradeDraft, useOb, type ObData } from "./context";
import { StepBrand } from "./step-brand";
import { StepProducts } from "./step-products";
import { StepBusiness } from "./steps-profile";
import { StepConnect, StepMode, StepPlan, StepTelegram } from "./steps-launch";

/** (step 3's note and name are the words of what the business sells) */
const FOOT_NOTE: Record<number, string> = {
  1: "About 6 minutes in total",
  2: "You can change the voice any time",
  4: "We never ask for your password",
  5: "Optional, but makes approving easy",
  6: "Last step before your plan",
};

export function OnboardingFlow() {
  const ob = useQuery({ queryKey: ["onboarding"], queryFn: api.onboarding.get, staleTime: Infinity });
  const regions = useQuery({ queryKey: ["regions"], queryFn: api.regions.list, staleTime: Infinity });
  const ws = useWorkspace();
  const members = useMembers();
  const clock = useClock();
  const [initial, setInitial] = useState<OnboardingDraft | null>(null);
  // (B11a) a new owner adds a card (the free trial) before onboarding
  const router = useRouter();
  const needsCard = ws.data?.access?.state === "checkout";
  useEffect(() => {
    if (needsCard) router.replace("/start");
  }, [needsCard, router]);

  // (no setup while the plan page is due: the flow would put its step back in the address)
  const ready = !needsCard && ob.data && regions.data && ws.data && clock.data && (members.data || members.isError);
  useEffect(() => {
    if (!ready || initial || !ob.data || !ws.data) return;
    const fromUrl = Number(new URLSearchParams(window.location.search).get("step"));
    const saved = ob.data.draft ? upgradeDraft(ob.data.draft) : null;
    const base = saved ?? newDraft(ob.data as ObData, ws.data);
    const step = fromUrl >= 1 && fromUrl <= STEP_COUNT ? fromUrl : base.step;
    const k = ob.data.starters.find((s) => s.id === base.starterId) ?? ob.data.starters[0];
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the draft is built once, after the data arrives
    setInitial({ ...fillUpTo(base, step, k, ws.data), step });
  }, [ready, initial, ob.data, ws.data]);

  if (ob.isError || regions.isError || ws.isError)
    return (
      <Frame>
        <div className="mx-auto max-w-[560px] px-4 py-16">
          <ErrorState title="We couldn't open setup" body={(ob.error ?? regions.error ?? ws.error)?.message} onRetry={() => { void ob.refetch(); void regions.refetch(); void ws.refetch(); }} />
        </div>
      </Frame>
    );
  if (!initial || !ob.data || !regions.data || !ws.data || !clock.data)
    return (
      <Frame>
        <div className="mx-auto grid max-w-[1200px] gap-8 px-4 py-9 md:px-8 lg:grid-cols-[minmax(0,1fr)_380px]" role="status" aria-busy="true" aria-label="Loading setup">
          <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-8">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-8 w-80 max-w-full" />
            <div className="mt-4 grid gap-4 md:grid-cols-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[66px]" />)}</div>
            <Skeleton className="h-24" />
          </div>
          <Skeleton className="h-[520px] max-lg:hidden" />
        </div>
      </Frame>
    );

  return (
    <OnboardingProvider data={ob.data as ObData} workspace={ws.data} owner={members.data?.find((m) => m.role === "owner") ?? members.data?.[0]} regions={regions.data} nowWall={clock.data.wall} initial={initial}>
      <Wizard />
    </OnboardingProvider>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-x-clip">
      <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden"><div className="dawn-glow -top-[360px] -right-[380px] opacity-[.14] dark:opacity-[.09]" /></div>
      {children}
    </div>
  );
}

function Wizard() {
  const { data, draft: d, set, starter, workspace } = useOb();
  const router = useRouter();
  const qc = useQueryClient();
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  const [tried, setTried] = useState<Record<number, boolean>>({});
  const [brainOpen, setBrainOpen] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const step = d.step;
  const { pct } = brainProgress(d);
  const { step: products } = businessKind(starter.id).words;
  const names = data.steps.map((s, i) => (i === 2 ? products.name : s));
  const title = names[step - 1];

  const save = useMutation({
    mutationFn: () => api.onboarding.saveDraft(d),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["onboarding"] });
      toast("Saved. You can finish setting up any time.", { icon: <Bookmark className="size-4" /> });
      router.push("/app");
    },
    onError: (e) => toast.error(e.message),
  });

  // Every change is kept as a draft, so leaving or refreshing the page loses nothing. A workspace that refuses changes
  // (its plan ended) sends nothing: the note above the step says why. Any other failure is told, never dropped silently.
  const block = useWriteBlock();
  useEffect(() => {
    if (block) return;
    const t = window.setTimeout(() => {
      api.onboarding.autosave(d).catch((e: Error) => toast.error("Your last change isn't saved", { id: "ob-autosave", description: e.message }));
    }, 400);
    return () => window.clearTimeout(t);
  }, [d, block]);

  useEffect(() => {
    const u = new URL(window.location.href);
    u.searchParams.set("step", String(step));
    window.history.replaceState(null, "", u);
    document.title = `${title} · Set up · ${BRAND.name}`;
  }, [step, title]);

  const blocked = (n: number): boolean => {
    if (n === 1) return !d.name.trim();
    return false;
  };
  const goTo = (n: number) => {
    if (n < 1 || n > STEP_COUNT) return;
    if (n > step && blocked(step)) {
      setTried((t) => ({ ...t, [step]: true }));
      toast.error("Add your business name to continue");
      return;
    }
    setDir(n < step ? "back" : "fwd");
    set((cur) => {
      const next = fillUpTo({ ...cur, step: n }, n, starter, workspace);
      return next;
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.setTimeout(() => top.current?.focus({ preventScroll: true }), 50);
  };
  const skip = (step === 3 && !d.products.length) || (step === 4 && !Object.keys(d.accounts).length) || (step === 5 && !d.telegram);
  const final = step === STEP_COUNT;

  return (
    <Frame>
      <header className="sticky top-0 z-30 flex flex-wrap items-center gap-3 border-b border-line bg-[color-mix(in_srgb,var(--paper)_84%,transparent)] px-4 py-2.5 backdrop-blur-[16px] md:flex-nowrap md:gap-6 md:px-8 md:py-3.5">
        <Link href="/" aria-label={`${BRAND.name} home`} className="rounded-sm"><Logo className="max-lg:hidden" /><Logo markOnly className="lg:hidden" /></Link>
        <nav aria-label="Setup steps" className="flex flex-1 items-center justify-center max-md:hidden">
          <ol className="flex items-center">
            {names.map((s, i) => {
              const n = i + 1;
              const st = n < step ? "done" : n === step ? "on" : "";
              return (
                <li key={s} className="flex items-center">
                  {i > 0 && <span className="ob-link mx-0.5 max-lg:w-3" data-done={n <= step} aria-hidden />}
                  <button
                    type="button"
                    onClick={() => goTo(n)}
                    disabled={n > step}
                    aria-current={n === step ? "step" : undefined}
                    aria-label={`Step ${n}: ${s}${st === "done" ? ", done" : ""}`}
                    className={cn("flex items-center gap-2 rounded-sm px-1.5 py-1 text-[13px] font-medium whitespace-nowrap text-muted-foreground hover:text-ink disabled:cursor-default disabled:hover:text-muted-foreground", st === "done" && "text-ink-2", st === "on" && "font-semibold text-ink")}
                  >
                    <span className={cn("grid size-[26px] place-items-center rounded-full bg-line-strong text-xs font-bold text-ink-2 transition-colors duration-(--d-base)", st === "done" && "bg-ink text-paper", st === "on" && "bg-brand text-brand-on")}>
                      {st === "done" ? <Check className="size-[13px]" strokeWidth={2.6} aria-hidden /> : n}
                    </span>
                    <span className={cn(st !== "on" && "max-xl:hidden")}>{s}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="min-w-0 flex-1 truncate text-[13px] font-semibold md:hidden">
          Step {step} of {STEP_COUNT} · <span className="text-muted-foreground">{title}</span>
        </div>
        <Button variant="ghost" size="sm" className="lg:hidden" onClick={() => setBrainOpen(true)} aria-label={`Business brain preview, ${pct}% ready`}>
          <Brain aria-hidden />
          <span className="max-sm:hidden">Preview · {pct}%</span>
        </Button>
        {!final && (
          <Button variant="quiet" size="sm" onClick={() => save.mutate()} loading={save.isPending} aria-label="Save and finish later">
            <Bookmark aria-hidden />
            <span className="max-lg:hidden">Save and finish later</span>
          </Button>
        )}
        <div className="order-5 grid w-full grid-cols-7 gap-1 md:hidden" aria-hidden>
          {names.map((s, i) => <i key={s} className={cn("h-1 rounded bg-line-strong transition-colors", i + 1 < step && "bg-ink", i + 1 === step && "bg-brand")} />)}
        </div>
      </header>

      <div className={cn("relative z-[1] mx-auto grid max-w-[1200px] items-start gap-6 px-3 pt-4 pb-6 md:px-6 md:pt-7 md:pb-16 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-8 xl:px-8 xl:pt-9", final && "max-w-[1120px] lg:grid-cols-1 xl:grid-cols-1")}>
        <main id="main" className={cn("rounded-lg border border-line bg-surface px-[18px] pt-[22px] shadow-md md:rounded-xl md:px-8 md:pt-8", final && "overflow-hidden pb-8")}>
          {block && <div className="mb-6"><WriteBlockNote /></div>}
          <div ref={top} tabIndex={-1} className="outline-none" key={step} >
            <div className="ob-pane" data-dir={dir}>
              {step === 1 && <StepBusiness nameError={!!tried[1] && !d.name.trim()} />}
              {step === 2 && <StepBrand />}
              {step === 3 && <StepProducts />}
              {step === 4 && <StepConnect />}
              {step === 5 && <StepTelegram />}
              {step === 6 && <StepMode />}
              {step === 7 && <StepPlan onDone={() => toast("Your workspace is ready", { icon: <Sparkles className="size-4" /> })} />}
            </div>
          </div>
          {!final && (
            <div className="sticky bottom-0 z-20 -mx-[18px] mt-6 flex items-center gap-2.5 rounded-b-lg border-t border-line bg-[color-mix(in_srgb,var(--surface)_86%,transparent)] px-4 py-3 backdrop-blur-[16px] md:static md:-mx-8 md:mt-7 md:rounded-b-xl md:px-8 md:py-4">
              <Button variant="ghost" onClick={() => goTo(step - 1)} className={cn("max-md:w-12 max-md:px-0", step === 1 && "invisible")} aria-label="Back">
                <ArrowLeft aria-hidden />
                <span className="max-md:hidden">Back</span>
              </Button>
              <span className="type-micro flex-1 text-center text-muted-foreground max-md:hidden">{step === 3 ? products.footNote : FOOT_NOTE[step]}</span>
              {skip && <Button variant="quiet" className="max-md:px-2.5" onClick={() => goTo(step + 1)}>Skip for now</Button>}
              <Button size="lg" className="max-md:min-w-0 max-md:flex-1" onClick={() => goTo(step + 1)}>
                {step === 6 ? "Make my first plan" : "Continue"}
                {step === 6 ? <Sparkles aria-hidden /> : <ArrowRight aria-hidden />}
              </Button>
            </div>
          )}
        </main>
        {!final && (
          <aside className="sticky top-[92px] max-lg:hidden" aria-label="Live preview">
            <BrainPreview />
          </aside>
        )}
      </div>

      <Sheet open={brainOpen} onOpenChange={setBrainOpen}>
        <SheetContent side="right" className="w-[min(420px,100vw)] overflow-y-auto p-0 sm:max-w-[420px]">
          <SheetHeader className="px-5 pt-5">
            <span className="type-eyebrow">Live preview</span>
            <SheetTitle>Your business brain</SheetTitle>
            <SheetDescription className="sr-only">What the AI knows about your business so far.</SheetDescription>
          </SheetHeader>
          <BrainPreview className="m-4 mt-0 shadow-none" />
        </SheetContent>
      </Sheet>
    </Frame>
  );
}
