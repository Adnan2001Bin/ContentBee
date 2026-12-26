"use client";
/* Billing (wireframe 19, B11a): the plan and its state (free trial and days left, active, payment due, ending,
   read-only), the next charge, payment method (changed on the payment provider's page), usage this period with the
   limit's three choices (upgrade, a top-up pack, or wait for the reset), invoices, change plan (an upgrade pays the
   difference now, a downgrade waits for the period's end), cancel and resume. ContentBee's own prices are in the
   billing currency from the plan data, never the shop's currency; (AD2) the plan card shows what this customer pays (the
   price they signed up with, also when the plan's price changed since). Card details are only ever entered on the
   payment provider's page. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, CreditCard, Download, FileText, FlaskConical, Globe, Lock, Pencil, PlusCircle, Receipt, Sparkles } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Meter } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { useCan, useRegionFmt } from "@/lib/api/hooks";
import { useSystemSettings } from "@/lib/api/use-system-settings";
import { BRAND } from "@contentbee/shared/brand";
import { formatMoney } from "@contentbee/shared/rules/format";
import { GATE_LABELS, isUpgrade, READ_ONLY_DAYS, trialRefusedText, yearlyOffer } from "@contentbee/shared/rules/billing";
import type { PlanId } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";

type Data = Awaited<ReturnType<typeof api.billing.get>>;
type Cycle = "month" | "year";

function download(name: string, text: string, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

const KIND_LABEL = { subscription: "Plan", proration: "Upgrade (rest of period)", topup: "Top-up pack" } as const;
type Invoice = Data["invoices"][number];
/** (AD2) What was paid back of an invoice, in words ("" when nothing). */
const refundText = (v: Invoice, money: (n: number) => string) => (!v.refunded ? "" : v.refunded >= v.amount ? "Refunded" : `${money(v.refunded)} refunded`);

export function BillingPage() {
  const qc = useQueryClient();
  const fmt = useRegionFmt();
  const params = useSearchParams();
  const canManage = useCan("manage");
  const q = useQuery({ queryKey: ["billing"], queryFn: api.billing.get });
  const offer = useSystemSettings().trial;
  const router = useRouter();
  const pathname = usePathname();
  const [changing, setChanging] = useState(false);
  const [resubscribe, setResubscribe] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [editEmail, setEditEmail] = useState<string | null>(null);
  const done = () => { void qc.invalidateQueries({ queryKey: ["billing"] }); void qc.invalidateQueries({ queryKey: ["workspace"] }); void qc.invalidateQueries({ queryKey: ["audit"] }); void qc.invalidateQueries({ queryKey: ["notifications"] }); };
  const fail = (e: Error) => toast.error(e.message);
  const cancel = useMutation({ mutationFn: (undo: boolean) => api.billing.cancel(undo), onSuccess: (_b, undo) => { done(); setCancelling(false); toast(undo ? "Your plan stays active" : "Your plan ends at the end of this period"); }, onError: fail });
  const email = useMutation({ mutationFn: (v: string) => api.billing.setEmail(v), onSuccess: () => { done(); setEditEmail(null); toast("Billing email saved"); }, onError: fail });
  const portal = useMutation({ mutationFn: () => api.billing.portal(), onSuccess: (r) => window.location.assign(r.url), onError: fail });
  const startNow = useMutation({ mutationFn: () => api.billing.startNow(), onSuccess: () => { done(); toast.success("Your plan has started"); }, onError: fail });
  const topup = useMutation({ mutationFn: (pack: string) => api.billing.topup(pack), onSuccess: (r) => { done(); toast.success(`${r.posts} posts added`, { description: "They're used after your plan's posts and carry over." }); }, onError: fail });

  useEffect(() => {
    if (params.get("checkout") === "done") toast.success("Thank you. Your plan is set up.");
    if (params.get("card") === "updated") toast.success("Card updated");
  }, [params]);
  // (fix 5) ?resubscribe=1 (the read-only banner and notices) opens Resubscribe; ?upgrade=1 (a locked feature's "See
  // plans") opens Change plan. Read on every change of the URL, so the banner's link works on this page too; the flag
  // is then taken off the URL so the next click opens it again.
  const state = q.data?.state;
  useEffect(() => {
    const wantsResub = params.get("resubscribe") === "1";
    const wantsPlans = params.get("upgrade") === "1";
    if ((!wantsResub && !wantsPlans) || !state) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a dialog opened by a link's URL flag (then removed)
    if (state === "read_only") setResubscribe(true);
    else if (state !== "checkout") setChanging(true);
    const rest = new URLSearchParams(params.toString());
    rest.delete("resubscribe");
    rest.delete("upgrade");
    router.replace(rest.size ? `${pathname}?${rest}` : pathname, { scroll: false });
  }, [params, state, pathname, router]);

  const head = <PageHeader title="Billing" sub="Your plan, usage and invoices." />;
  if (q.isError) return <>{head}<Card pad="lg"><ErrorState title="We couldn't load billing" body="Your plan is still active." onRetry={() => q.refetch()} /></Card></>;
  if (!q.data || !fmt) return <>{head}<div role="status" aria-busy="true" aria-label="Loading billing" className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-56" /><Skeleton className="h-56" /><Skeleton className="h-64 lg:col-span-2" /></div></>;
  const d = q.data;
  const money = (n: number) => formatMoney(n, d.billing);
  const day = (date: string) => fmt.date(date, { day: "numeric", month: "long", year: "numeric" });
  const cur = d.plans.find((p) => p.id === d.currentPlan)!;
  const yearly = d.billing.cycle === "year";
  const dialog = <ChangePlan open={changing} onOpenChange={setChanging} data={d} money={money} day={day} />;
  const resub = <Resubscribe open={resubscribe} onOpenChange={setResubscribe} data={d} money={money} />;

  if (d.state === "checkout")
    return (
      <>{head}
        <Card pad="lg" className="berry-bg flex flex-col items-start gap-2">
          <Badge tone="brand">No plan yet</Badge>
          <h2 className="mt-1 font-heading text-3xl font-semibold">{d.trialAvailable ? `Start your ${offer.days}-day free trial` : "Pick a plan"}</h2>
          <p className="text-muted-foreground">{d.trialAvailable ? "Add a card to start. Nothing is charged until the trial ends." : d.trialRefused ? trialRefusedText(d.trialRefused) : "This workspace already had its free trial."}</p>
          <Button asChild className="mt-3" disabled={!canManage}><Link href="/start">Choose a plan</Link></Button>
        </Card>
      </>
    );

  const trial = d.trial;
  const status =
    d.state === "read_only" ? <Badge tone="danger" dot>Read-only</Badge>
    : d.state === "past_due" ? <Badge tone="warn" dot>Payment due</Badge>
    : d.billing.cancelAt ? <Badge tone="warn" dot>Ends {day(d.billing.cancelAt)}</Badge>
    : trial ? <Badge tone="brand" dot>Free trial</Badge>
    : <Badge tone="ok" dot>Active · paid</Badge>;
  const limitReached = d.state !== "read_only" && d.posts.left <= 0;
  const resetsOn = d.period?.end ?? d.billing.renewsOn;

  return (
    <>
      {head}
      {d.state === "read_only" && (
        <Card pad="lg" role="alert" className="mb-4 flex flex-wrap items-center gap-3 border-line-strong">
          <Lock className="size-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1"><b className="block">Your plan has ended. This workspace is read-only{d.readOnlyUntil ? ` until ${day(d.readOnlyUntil)}` : ""}.</b><span className="text-sm text-muted-foreground">You can look at everything and export it, but nothing is planned, written or published. Resubscribing brings it all back. After {READ_ONLY_DAYS} days the workspace may be deleted.</span></div>
          <Button onClick={() => setResubscribe(true)} disabled={!canManage}>Resubscribe</Button>
        </Card>
      )}
      {d.state === "past_due" && (
        <Card pad="lg" role="alert" className="mb-4 flex flex-wrap items-center gap-3 border-warn/40 bg-warn-tint">
          <AlertTriangle className="size-5 shrink-0 text-warn-ink" aria-hidden />
          <div className="min-w-0 flex-1"><b className="block">Your last payment didn&apos;t go through.</b><span className="text-sm text-muted-foreground">Update your card{d.graceUntil ? ` by ${day(d.graceUntil)}` : ""} to keep posting. After that, the workspace becomes read-only.</span></div>
          <Button onClick={() => portal.mutate()} loading={portal.isPending} disabled={!canManage}><CreditCard aria-hidden />Update card</Button>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card pad="lg" className="flex flex-col gap-4" role="region" aria-labelledby="plan-h">
          <div className="flex items-center justify-between"><h2 id="plan-h" className="text-[17px] font-semibold">Current plan</h2>{status}</div>
          <div>
            <div className="font-heading text-3xl font-semibold">{cur.name}</div>
            <p className="text-sm text-muted-foreground">{cur.for}</p>
            <p className="mt-2 text-sm"><b className="text-lg tabular-nums">{money(d.price)}</b><span className="text-muted-foreground"> / {yearly ? "year" : "month"}</span></p>
          </div>
          {trial && (
            <div className="rounded-md border border-brand-tint-2 bg-brand-tint p-3.5 text-sm" role="status">
              <b className="font-heading text-2xl">{trial.daysLeft} day{trial.daysLeft === 1 ? "" : "s"} left</b> <span className="text-muted-foreground">in your free trial</span>
              <p className="mt-1 text-muted-foreground">{d.billing.cancelAt ? `It ends on ${day(trial.endsOn)}. Nothing will be charged.` : `First charge: ${money(trial.chargeAmount)} on ${day(trial.chargeOn)}. We'll remind you ${new Intl.ListFormat("en", { type: "conjunction" }).format(offer.remindDays.map((n) => `${n} ${n === 1 ? "day" : "days"}`))} before.`}</p>
            </div>
          )}
          <dl className="grid grid-cols-2 gap-3 rounded-md bg-sunken p-3.5 text-sm">
            <div><dt className="text-xs text-muted-foreground">{d.state === "read_only" ? "Ended on" : d.billing.cancelAt ? "Ends on" : trial ? "Trial ends" : "Renews on"}</dt><dd className="font-semibold">{day(d.billing.cancelAt ?? trial?.endsOn ?? d.billing.renewsOn)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Next charge</dt><dd className="font-semibold tabular-nums">{d.nextCharge ? `${money(d.nextCharge.amount)} on ${day(d.nextCharge.on)}` : "None"}</dd></div>
            {d.pendingPlan && <div className="col-span-2"><dt className="text-xs text-muted-foreground">Changes to</dt><dd className="font-semibold">{d.plans.find((p) => p.id === d.pendingPlan!.plan)?.name} on {day(d.pendingPlan.on)}</dd></div>}
          </dl>
          {d.state !== "read_only" && (
            <div className="mt-auto flex flex-wrap gap-2">
              <Button onClick={() => setChanging(true)} disabled={!canManage}>Change plan</Button>
              {trial && !d.billing.cancelAt && <Button variant="ghost" onClick={() => startNow.mutate()} loading={startNow.isPending} disabled={!canManage}>Start my plan now</Button>}
              {d.billing.cancelAt
                ? <Button variant="ghost" onClick={() => cancel.mutate(true)} loading={cancel.isPending} disabled={!canManage}>Keep {cur.name}</Button>
                : <Button variant="danger-ghost" onClick={() => setCancelling(true)} disabled={!canManage}>{trial ? "Cancel trial" : "Cancel plan"}</Button>}
            </div>
          )}
        </Card>

        <Card pad="lg" className="flex flex-col gap-4" role="region" aria-labelledby="pay-h">
          <div className="flex items-center justify-between"><h2 id="pay-h" className="text-[17px] font-semibold">Payment method</h2><Badge>{d.billing.provider}</Badge></div>
          {d.billing.method && (
            <div className="flex items-center gap-3 rounded-md border border-line p-3">
              <span className="grid size-9 place-items-center rounded-sm bg-sunken"><CreditCard className="size-4" aria-hidden /></span>
              <span className="min-w-0 flex-1"><b className="block text-sm">{d.billing.method.label}</b><span className="text-xs text-muted-foreground">Expires {d.billing.method.exp}</span></span>
              <Badge tone="brand">Default</Badge>
            </div>
          )}
          <Button variant="ghost" className="self-start" disabled={!canManage || !d.billing.method} loading={portal.isPending} onClick={() => portal.mutate()}><CreditCard aria-hidden />{d.billing.method ? "Update card" : "Add card"}</Button>
          <div className="flex flex-col gap-3 border-t border-line pt-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Billing email</span>
              {editEmail === null ? (
                <span className="flex min-w-0 items-center gap-1"><b className="truncate">{d.billing.email}</b><Button size="icon-xs" variant="quiet" aria-label="Change billing email" disabled={!canManage} onClick={() => setEditEmail(d.billing.email)}><Pencil aria-hidden /></Button></span>
              ) : (
                <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); email.mutate(editEmail); }}>
                  <Input aria-label="Billing email" type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} className="h-8 w-52 text-sm" autoFocus />
                  <Button size="sm" type="submit" loading={email.isPending}>Save</Button>
                </form>
              )}
            </div>
            <div className="flex justify-between gap-4"><span className="text-muted-foreground">Tax</span><span className="text-right">{d.billing.taxNote}</span></div>
            <div className="flex items-start gap-2 text-muted-foreground"><Globe className="mt-0.5 size-4 shrink-0" aria-hidden />{d.billing.localNote}</div>
          </div>
        </Card>

        <Card pad="lg" className="flex flex-col gap-4 lg:col-span-2" role="region" aria-labelledby="use-h">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="use-h" className="text-[17px] font-semibold">{trial ? "Free trial usage" : "Usage this period"}</h2><span className="text-sm text-muted-foreground">{trial ? `Until ${day(trial.endsOn)}` : `Resets on ${day(resetsOn)}`}</span></div>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[...d.usage, ...(trial ? [{ key: "Research runs", ...trial.researchRuns }, { key: "Week plans", ...trial.weekPlans }] : [])].map((u) => {
              const pct = u.of > 0 ? Math.min(100, (u.used / u.of) * 100) : 100;
              const low = pct >= 80 && u.of > 1;
              return (
                <div key={u.key} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-sm"><b>{u.key}</b><span className="tabular-nums"><b>{u.used}</b> <span className="text-muted-foreground">of {u.of}</span></span></div>
                  <Meter value={pct} tone={pct >= 100 ? "danger" : low ? "warn" : "brand"} label={`${u.key}: ${u.used} of ${u.of}`} />
                  {u.key === "Posts" && d.posts.topup > 0 && <span className="text-xs text-muted-foreground">{d.posts.plan} in your plan + {d.posts.topup} from top-ups ({d.posts.fromTopup} used)</span>}
                  {low && pct < 100 && <span className="text-xs text-warn-ink">{u.of - u.used} left</span>}
                </div>
              );
            })}
          </div>
          {limitReached && (
            <div role="alert" className="flex flex-col gap-3 rounded-md border border-danger/40 bg-danger-tint p-4 text-sm">
              <b className="flex items-center gap-2"><AlertTriangle className="size-4" aria-hidden />All {d.posts.plan + d.posts.topup} posts are used. New posts and plans are paused; approved posts still go out.</b>
              <div className="flex flex-wrap gap-2">
                {trial ? <Button size="sm" onClick={() => startNow.mutate()} loading={startNow.isPending} disabled={!canManage}>Start my plan now</Button> : <Button size="sm" onClick={() => setChanging(true)} disabled={!canManage}>Upgrade</Button>}
                <span className="self-center text-muted-foreground">or add a pack below, or wait until {day(trial ? trial.endsOn : resetsOn)}.</span>
              </div>
            </div>
          )}
          {d.state !== "read_only" && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4 text-sm">
              <span className="mr-1 text-muted-foreground">Need more posts this period?</span>
              {d.topups.map((t) => (
                <Button key={t.id} size="sm" variant="ghost" disabled={!canManage || d.state === "past_due"} loading={topup.isPending && topup.variables === t.id} onClick={() => topup.mutate(t.id)}>
                  <PlusCircle aria-hidden />{t.posts} posts · {money(t.price)}
                </Button>
              ))}
              <span className="text-xs text-muted-foreground">One-time. Used after your plan&apos;s posts; unused ones carry over.</span>
            </div>
          )}
        </Card>

        <Card pad="none" className="relative overflow-hidden lg:col-span-2" role="region" aria-labelledby="inv-h">
          <div className="flex flex-wrap items-center justify-between gap-2 p-5 pb-3">
            <div><h2 id="inv-h" className="text-[17px] font-semibold">Invoices</h2><p className="text-sm text-muted-foreground">Receipts in {d.billing.currency}</p></div>
            <Button size="sm" variant="ghost" disabled={!d.invoices.length} onClick={() => download(`${BRAND.slug}-invoices.csv`, ["Invoice,Date,For,Amount,Refunded,Currency,Status", ...d.invoices.map((v) => `${v.id},${v.date},${KIND_LABEL[v.kind ?? "subscription"]},${v.amount},${v.refunded ?? 0},${d.billing.currency},${v.status}`)].join("\n"), "text/csv")}><Download aria-hidden />Download all</Button>
          </div>
          {d.invoices.length ? (
            <table className="w-full text-sm">
              <caption className="sr-only">Invoices</caption>
              <thead className="border-y border-line bg-sunken text-left text-xs text-muted-foreground"><tr><th scope="col" className="px-5 py-2 font-semibold">Invoice</th><th scope="col" className="px-3 py-2 font-semibold">Date</th><th scope="col" className="px-3 py-2 font-semibold max-sm:hidden">For</th><th scope="col" className="px-3 py-2 text-right font-semibold">Amount</th><th scope="col" className="px-3 py-2 font-semibold max-sm:hidden">Status</th><th className="w-12"><span className="sr-only">Download</span></th></tr></thead>
              <tbody>
                {d.invoices.map((v) => (
                  <tr key={v.id} className="border-b border-line last:border-0">
                    <th scope="row" className="max-w-[12rem] truncate px-5 py-2.5 text-left font-semibold">{v.id}</th>
                    <td className="px-3 py-2.5 text-muted-foreground">{fmt.date(v.date, { day: "numeric", month: "short", year: "numeric" })}</td>
                    <td className="px-3 py-2.5 max-sm:hidden">{v.description || KIND_LABEL[v.kind ?? "subscription"]}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(v.amount)}{refundText(v, money) && <span className="block text-xs text-muted-foreground">{refundText(v, money)}</span>}</td>
                    <td className="px-3 py-2.5 max-sm:hidden"><Badge tone={v.status === "paid" ? "ok" : v.status === "due" ? "warn" : "danger"} dot className="capitalize">{v.status}</Badge></td>
                    <td className="pr-3 text-right"><Button size="icon-sm" variant="quiet" aria-label={`Download ${v.id}`} onClick={() => download(`${v.id}.txt`, `${BRAND.name} receipt\n${v.id}\nDate: ${v.date}\nFor: ${v.description || KIND_LABEL[v.kind ?? "subscription"]}\nAmount: ${money(v.amount)}\nStatus: ${v.status}\n${v.refunded ? `Refunded: ${money(v.refunded)}\n` : ""}${d.billing.taxNote}\n`)}><FileText aria-hidden /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="px-5 pb-5 text-sm text-muted-foreground">No invoices yet.{trial ? " Nothing is charged during the free trial." : ""}</p>
          )}
        </Card>
        {d.devTools && <DevTools />}
      </div>
      {dialog}
      {resub}
      <Dialog open={cancelling} onOpenChange={setCancelling}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{trial ? "Cancel your free trial?" : `Cancel ${cur.name}?`}</DialogTitle>
            <DialogDescription>
              {trial
                ? `Everything keeps working until ${day(trial.endsOn)} and nothing is charged. After that the workspace is read-only for ${READ_ONLY_DAYS} days: you can look and export, and resubscribing brings it all back.`
                : `Posting keeps working until ${day(d.billing.renewsOn)}. After that the workspace is read-only for ${READ_ONLY_DAYS} days. You can keep the plan any time before then.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter><Button variant="ghost" onClick={() => setCancelling(false)}>Keep {trial ? "my trial" : cur.name}</Button><Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate(false)}>{trial ? "Cancel trial" : "Cancel plan"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ChangePlan({ open, onOpenChange, data: d, money, day }: { open: boolean; onOpenChange: (o: boolean) => void; data: Data; money: (n: number) => string; day: (s: string) => string }) {
  const qc = useQueryClient();
  const [cycle, setCycle] = useState<Cycle>(d.billing.cycle);
  const [pick, setPick] = useState<PlanId>(d.currentPlan);
  const cur = d.plans.find((p) => p.id === d.currentPlan)!;
  const p = d.plans.find((x) => x.id === pick)!;
  const trial = !!d.trial;
  const same = p.id === cur.id && cycle === d.billing.cycle;
  const up = trial || isUpgrade(cur, d.billing.cycle, p, cycle);
  const change = useMutation({
    mutationFn: () => api.billing.changePlan(pick, cycle),
    onSuccess: (r) => { void qc.invalidateQueries(); onOpenChange(false); toast.success(r.starts === "now" ? `You're on ${r.plan}` : `${r.plan} starts on ${day(r.starts)}`, { description: r.charged ? `${money(r.charged)} charged today.` : "No charge today." }); },
    onError: (e) => toast.error(e.message),
  });
  const caps = useSystemSettings().captionLanguages.length;
  const saves = yearlyOffer(d.plans);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-[760px]">
        <DialogHeader><DialogTitle>Change plan</DialogTitle><DialogDescription>Prices in {d.billing.currency}.</DialogDescription></DialogHeader>
        <Segmented label="Billing cycle" value={cycle} onChange={setCycle} options={[{ value: "month", label: "Monthly" }, { value: "year", label: saves ? `Yearly · ${saves}` : "Yearly" }]} className="self-start" />
        <div role="radiogroup" aria-label="Plans" className="grid gap-3 sm:grid-cols-3">
          {d.plans.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={pick === x.id} onClick={() => setPick(x.id)}
              className={cn("flex flex-col gap-1.5 rounded-lg border bg-surface p-4 text-left transition-colors", pick === x.id ? "border-brand-strong shadow-glow" : "border-line hover:border-line-strong")}>
              <span className="flex items-center justify-between"><b>{x.name}</b>{x.id === cur.id ? <Badge>Current</Badge> : x.popular ? <Badge tone="brand">Popular</Badge> : null}</span>
              <span className="font-heading text-2xl font-semibold tabular-nums">{money(x.id === cur.id && cycle === d.billing.cycle ? d.price : cycle === "year" ? x.year : x.month)}<span className="text-sm font-normal text-muted-foreground"> / {cycle}</span></span>
              <span className="text-xs text-muted-foreground">{x.for}</span>
              <ul className="mt-1 flex flex-col gap-1 text-xs">
                {[`${x.posts} posts a month`, `${x.workspaces} workspace${x.workspaces > 1 ? "s" : ""} · ${x.seats} seats`, ...x.gates.map((g) => GATE_LABELS[g])].map((t) => <li key={t} className="flex gap-1.5"><Check className="size-3.5 shrink-0 text-ok" aria-hidden />{t}</li>)}
              </ul>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-sunken p-3.5" role="status">
          <span className="text-sm"><b className="block">{same ? "No change" : `${p.name}, paid ${cycle === "year" ? "yearly" : "monthly"}`}</b><span className="text-muted-foreground">{same ? "You are already on this plan." : trial ? "Your trial goes on; this plan is charged when it ends." : up ? "Starts now. You pay the difference for the rest of this period today." : `Starts on ${day(d.billing.renewsOn)}. Until then nothing changes.`}</span></span>
          {!same && <b className="text-sm text-muted-foreground">{trial ? "No charge today" : up ? "Pro-rata charge today" : "No charge today"}</b>}
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Sparkles className="size-3.5" aria-hidden />All plans include {registry.enabled().map((m) => m.name).join(" + ")}, captions in {caps} {caps === 1 ? "language" : "languages"}, your own photos and videos, and Telegram approvals.</p>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Keep {cur.name}</Button>
          <Button disabled={same} loading={change.isPending} onClick={() => change.mutate()}><Receipt aria-hidden />Confirm change</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Read-only after the plan ended: subscribe again (no second trial) on the payment provider's page. */
function Resubscribe({ open, onOpenChange, data: d, money }: { open: boolean; onOpenChange: (o: boolean) => void; data: Data; money: (n: number) => string }) {
  const [cycle, setCycle] = useState<Cycle>(d.billing.cycle);
  const [pick, setPick] = useState<PlanId>(d.currentPlan);
  const go = useMutation({ mutationFn: () => api.billing.checkout({ plan: pick, cycle, trial: false }), onSuccess: (r) => window.location.assign(r.url), onError: (e) => toast.error(e.message) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader><DialogTitle>Resubscribe</DialogTitle><DialogDescription>Your plan starts today and everything comes back as it was.</DialogDescription></DialogHeader>
        <Segmented label="Billing cycle" value={cycle} onChange={setCycle} options={[{ value: "month", label: "Monthly" }, { value: "year", label: "Yearly" }]} className="self-start" />
        <div role="radiogroup" aria-label="Plans" className="grid gap-2 sm:grid-cols-3">
          {d.plans.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={pick === x.id} onClick={() => setPick(x.id)} className={cn("flex flex-col rounded-lg border p-3 text-left", pick === x.id ? "border-brand-strong shadow-glow" : "border-line")}>
              <b>{x.name}</b><span className="tabular-nums">{money(cycle === "year" ? x.year : x.month)} / {cycle}</span>
            </button>
          ))}
        </div>
        <DialogFooter><Button variant="ghost" onClick={() => onOpenChange(false)}>Not now</Button><Button loading={go.isPending} onClick={() => go.mutate()}>Continue to payment</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Development only (BILLING_DEV_TOOLS with the fake provider): move this workspace's billing days and add posts. */
function DevTools() {
  const qc = useQueryClient();
  const after = () => { void qc.invalidateQueries(); };
  const advance = useMutation({ mutationFn: (days: number) => api.billing.devAdvance(days), onSuccess: (_v, days) => { after(); toast(`Moved billing forward ${days} day${days === 1 ? "" : "s"}`); }, onError: (e) => toast.error(e.message) });
  const posts = useMutation({ mutationFn: (n: number) => api.billing.devPosts(n), onSuccess: (_v, n) => { after(); toast(`Added ${n} test posts`); }, onError: (e) => toast.error(e.message) });
  return (
    <Card pad="lg" className="flex flex-col gap-3 border-dashed lg:col-span-2" role="region" aria-labelledby="dev-h">
      <h2 id="dev-h" className="flex items-center gap-2 text-[17px] font-semibold"><FlaskConical className="size-4" aria-hidden />Test tools (development only)</h2>
      <p className="text-sm text-muted-foreground">Moves only this workspace&apos;s billing dates (as if the days had passed), then runs the billing sweep: reminders, the charge at the trial&apos;s end, renewals, read-only.</p>
      <div className="flex flex-wrap gap-2">
        {[1, 3, 7, 11, 14, 30].map((n) => <Button key={n} size="sm" variant="ghost" loading={advance.isPending && advance.variables === n} onClick={() => advance.mutate(n)}>+{n} day{n === 1 ? "" : "s"}</Button>)}
        <span className="mx-1 w-px bg-line" aria-hidden />
        {[5, 20].map((n) => <Button key={n} size="sm" variant="ghost" loading={posts.isPending && posts.variables === n} onClick={() => posts.mutate(n)}>Add {n} test posts</Button>)}
      </div>
    </Card>
  );
}
