"use client";
/* Billing (wireframe 19): current plan, payment method, usage this month, invoices, change plan.
   ContentBee's own prices are in the billing currency (api.billing), never the shop's currency. Card details are
   only ever entered on the payment provider's own page (mock). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CreditCard, Download, FileText, Globe, Pencil, Receipt, Sparkles, Video } from "lucide-react";
import { cn } from "cn";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Alert, Meter } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { useCan, useRegionFmt } from "@/lib/api/hooks";
import { formatMoney } from "@contentbee/shared/rules/format";
import { languages } from "@contentbee/shared/markets/languages";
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

export function BillingPage() {
  const qc = useQueryClient();
  const fmt = useRegionFmt();
  const canManage = useCan("manage");
  const q = useQuery({ queryKey: ["billing"], queryFn: api.billing.get });
  const [changing, setChanging] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [editEmail, setEditEmail] = useState<string | null>(null);
  const done = () => { void qc.invalidateQueries({ queryKey: ["billing"] }); void qc.invalidateQueries({ queryKey: ["workspace"] }); void qc.invalidateQueries({ queryKey: ["audit"] }); };
  const cancel = useMutation({ mutationFn: (undo: boolean) => api.billing.cancel(undo), onSuccess: (_b, undo) => { done(); setCancelling(false); toast(undo ? "Your plan stays active" : "Your plan ends at the end of this period"); }, onError: (e) => toast.error(e.message) });
  const credits = useMutation({ mutationFn: api.billing.addVideoCredits, onSuccess: () => { done(); toast.success("10 video credits added"); }, onError: (e) => toast.error(e.message) });
  const email = useMutation({ mutationFn: (v: string) => api.billing.setEmail(v), onSuccess: () => { done(); setEditEmail(null); toast("Billing email saved"); }, onError: (e) => toast.error(e.message) });

  const head = <PageHeader title="Billing" sub="Your plan, usage and invoices." />;
  if (q.isError) return <>{head}<Card pad="lg"><ErrorState title="We couldn't load billing" body="Your plan is still active." onRetry={() => q.refetch()} /></Card></>;
  if (!q.data || !fmt) return <>{head}<div role="status" aria-busy="true" aria-label="Loading billing" className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-56" /><Skeleton className="h-56" /><Skeleton className="h-64 lg:col-span-2" /></div></>;
  const d = q.data;
  const money = (n: number) => formatMoney(n, d.billing);
  const day = (date: string) => fmt.date(date, { day: "numeric", month: "long", year: "numeric" });
  const cur = d.plans.find((p) => p.id === d.currentPlan)!;
  const dialog = <ChangePlan open={changing} onOpenChange={setChanging} data={d} money={money} day={day} />;

  if (d.trialEndsOn) {
    const left = Math.max(0, Math.round((fmt.at(d.trialEndsOn).getTime() - fmt.at(fmt.today).getTime()) / 86_400_000));
    return (
      <>{head}
        <Card pad="lg" className="hex-bg flex flex-col items-start gap-2">
          <div className="flex gap-2"><Badge tone="brand">Free trial</Badge><Badge>No payment method yet</Badge></div>
          <h2 className="mt-1 font-heading text-3xl font-semibold">{left} days left</h2>
          <p className="text-muted-foreground">Pick a plan before {day(d.trialEndsOn)} to keep posting.</p>
          <Button className="mt-3" onClick={() => setChanging(true)} disabled={!canManage}>Choose a plan</Button>
        </Card>{dialog}
      </>
    );
  }

  const yearly = d.billing.cycle === "year";
  const video = d.usage.find((u) => u.key.startsWith("Video"));
  const usage = [...d.usage, ...(d.workspaces > 1 ? [{ key: "Workspaces", used: d.workspaces, of: d.plans.find((p) => p.id === "agency")?.workspaces ?? d.workspaces }] : [])];
  const planOf = (amount: number) => d.plans.find((p) => p.month === amount || p.year === amount);

  return (
    <>
      {head}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card pad="lg" className="flex flex-col gap-4" role="region" aria-labelledby="plan-h">
          <div className="flex items-center justify-between"><h2 id="plan-h" className="text-[17px] font-semibold">Current plan</h2>{d.billing.cancelAt ? <Badge tone="warn" dot>Ends {day(d.billing.cancelAt)}</Badge> : <Badge tone="ok" dot>Active · paid</Badge>}</div>
          <div>
            <div className="font-heading text-3xl font-semibold">{cur.name}</div>
            <p className="text-sm text-muted-foreground">{cur.for}</p>
            <p className="mt-2 text-sm"><b className="text-lg tabular-nums">{money(yearly ? cur.year : cur.month)}</b><span className="text-muted-foreground"> / {yearly ? "year" : "month"}</span></p>
          </div>
          <dl className="grid grid-cols-2 gap-3 rounded-md bg-sunken p-3.5 text-sm">
            <div><dt className="text-xs text-muted-foreground">{d.billing.cancelAt ? "Ends on" : "Renews on"}</dt><dd className="font-semibold">{day(d.billing.cancelAt ?? d.billing.renewsOn)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Next charge</dt><dd className="font-semibold tabular-nums">{d.billing.cancelAt ? "None" : money(yearly ? cur.year : cur.month)}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-muted-foreground">Pay with</dt><dd className="font-semibold">{d.billing.method?.label ?? "No card yet"}</dd></div>
          </dl>
          <div className="mt-auto flex flex-wrap gap-2">
            <Button onClick={() => setChanging(true)} disabled={!canManage}>Change plan</Button>
            {d.billing.cancelAt
              ? <Button variant="ghost" onClick={() => cancel.mutate(true)} loading={cancel.isPending} disabled={!canManage}>Keep {cur.name}</Button>
              : <Button variant="danger-ghost" onClick={() => setCancelling(true)} disabled={!canManage}>Cancel plan</Button>}
          </div>
        </Card>

        <Card pad="lg" className="flex flex-col gap-4" role="region" aria-labelledby="pay-h">
          <div className="flex items-center justify-between"><h2 id="pay-h" className="text-[17px] font-semibold">Payment method</h2><Badge>Design mock</Badge></div>
          {d.billing.method && (
            <div className="flex items-center gap-3 rounded-md border border-line p-3">
              <span className="grid size-9 place-items-center rounded-sm bg-sunken"><CreditCard className="size-4" aria-hidden /></span>
              <span className="min-w-0 flex-1"><b className="block text-sm">{d.billing.method.label}</b><span className="text-xs text-muted-foreground">Demo card · exp {d.billing.method.exp}</span></span>
              <Badge tone="brand">Default</Badge>
            </div>
          )}
          <Button variant="ghost" className="self-start" disabled={!canManage} onClick={() => toast("Cards are added on the payment provider's secure page", { description: "Not in the demo. ContentBee never sees card numbers." })}><CreditCard aria-hidden />{d.billing.method ? "Update card" : "Add card"}</Button>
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
          <div className="flex items-center justify-between"><h2 id="use-h" className="text-[17px] font-semibold">This month&apos;s usage</h2><span className="text-sm text-muted-foreground">Resets on {day(d.billing.renewsOn)}</span></div>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {usage.map((u) => {
              const pct = (u.used / u.of) * 100;
              const low = pct >= 70 && u.of > 1;
              return (
                <div key={u.key} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-sm"><b>{u.key}</b><span className="tabular-nums"><b>{u.used}</b> <span className="text-muted-foreground">of {u.of}</span></span></div>
                  <Meter value={pct} tone={low ? "warn" : "brand"} label={`${u.key}: ${u.used} of ${u.of}`} />
                  {low && <span className="text-xs text-warn-ink">{u.of - u.used} left</span>}
                </div>
              );
            })}
          </div>
          {video && video.used / video.of >= 0.7 && (
            <Alert tone="warn" icon={<Video />} action={<Button size="sm" variant="ink" onClick={() => credits.mutate()} loading={credits.isPending} disabled={!canManage}>Add</Button>}>
              Video credits low. Add 10 for {money(8)}.
            </Alert>
          )}
        </Card>

        <Card pad="none" className="relative overflow-hidden lg:col-span-2" role="region" aria-labelledby="inv-h">
          <div className="flex flex-wrap items-center justify-between gap-2 p-5 pb-3">
            <div><h2 id="inv-h" className="text-[17px] font-semibold">Invoices</h2><p className="text-sm text-muted-foreground">Receipts in {d.billing.currency}</p></div>
            <Button size="sm" variant="ghost" disabled={!d.invoices.length} onClick={() => download("contentbee-invoices.csv", ["Invoice,Date,Amount,Currency,Status", ...d.invoices.map((v) => `${v.id},${v.date},${v.amount},${d.billing.currency},${v.status}`)].join("\n"), "text/csv")}><Download aria-hidden />Download all</Button>
          </div>
          <table className="w-full text-sm">
            <caption className="sr-only">Invoices</caption>
            <thead className="border-y border-line bg-sunken text-left text-xs text-muted-foreground"><tr><th scope="col" className="px-5 py-2 font-semibold">Invoice</th><th scope="col" className="px-3 py-2 font-semibold">Date</th><th scope="col" className="px-3 py-2 font-semibold max-sm:hidden">Plan</th><th scope="col" className="px-3 py-2 text-right font-semibold">Amount</th><th scope="col" className="px-3 py-2 font-semibold max-sm:hidden">Status</th><th className="w-12"><span className="sr-only">Download</span></th></tr></thead>
            <tbody>
              {d.invoices.map((v) => (
                <tr key={v.id} className="border-b border-line last:border-0">
                  <th scope="row" className="px-5 py-2.5 text-left font-semibold">{v.id}</th>
                  <td className="px-3 py-2.5 text-muted-foreground">{fmt.date(v.date, { day: "numeric", month: "short", year: "numeric" })}</td>
                  <td className="px-3 py-2.5 max-sm:hidden">{planOf(v.amount)?.name ?? "Extras"}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(v.amount)}</td>
                  <td className="px-3 py-2.5 max-sm:hidden"><Badge tone={v.status === "paid" ? "ok" : v.status === "due" ? "warn" : "danger"} dot className="capitalize">{v.status}</Badge></td>
                  <td className="pr-3 text-right"><Button size="icon-sm" variant="quiet" aria-label={`Download ${v.id}`} onClick={() => download(`${v.id}.txt`, `ContentBee receipt (demo)\n${v.id}\nDate: ${v.date}\nAmount: ${money(v.amount)}\nStatus: ${v.status}\n${d.billing.taxNote}\n`)}><FileText aria-hidden /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      {dialog}
      <Dialog open={cancelling} onOpenChange={setCancelling}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader><DialogTitle>Cancel {cur.name}?</DialogTitle><DialogDescription>Posting keeps working until {day(d.billing.renewsOn)}. After that, nothing publishes. You can keep the plan any time before then.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="ghost" onClick={() => setCancelling(false)}>Keep {cur.name}</Button><Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate(false)}>Cancel plan</Button></DialogFooter>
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
  const same = p.id === cur.id && cycle === d.billing.cycle && !d.trialEndsOn;
  const today = cycle === "year" ? p.year : Math.max(0, p.month - cur.month);
  const change = useMutation({
    mutationFn: () => api.billing.changePlan(pick, cycle),
    onSuccess: (r) => { void qc.invalidateQueries(); onOpenChange(false); toast.success(`You're on ${r.plan}`, { description: r.charged ? `${money(r.charged)} charged today (mock).` : "No charge today." }); },
    onError: (e) => toast.error(e.message),
  });
  const caps = languages.captionLanguages().length;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[760px]">
        <DialogHeader><DialogTitle>Change plan</DialogTitle><DialogDescription>Prices in {d.billing.currency}. Mock prices.</DialogDescription></DialogHeader>
        <Segmented label="Billing cycle" value={cycle} onChange={setCycle} options={[{ value: "month", label: "Monthly" }, { value: "year", label: "Yearly · 2 months free" }]} className="self-start" />
        <div role="radiogroup" aria-label="Plans" className="grid gap-3 sm:grid-cols-3">
          {d.plans.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={pick === x.id} onClick={() => setPick(x.id)}
              className={cn("flex flex-col gap-1.5 rounded-lg border bg-surface p-4 text-left transition-colors", pick === x.id ? "border-brand-600 shadow-glow" : "border-line hover:border-line-strong")}>
              <span className="flex items-center justify-between"><b>{x.name}</b>{x.id === cur.id && !d.trialEndsOn ? <Badge>Current</Badge> : x.popular ? <Badge tone="brand">Popular</Badge> : null}</span>
              <span className="font-heading text-2xl font-semibold tabular-nums">{money(cycle === "year" ? x.year : x.month)}<span className="text-sm font-normal text-muted-foreground"> / {cycle}</span></span>
              <span className="text-xs text-muted-foreground">{x.for}</span>
              <ul className="mt-1 flex flex-col gap-1 text-xs">
                {[`${x.posts} posts a month`, `${x.video} video credits`, `${x.workspaces} workspace${x.workspaces > 1 ? "s" : ""} · ${x.seats} seats`].map((t) => <li key={t} className="flex gap-1.5"><Check className="size-3.5 shrink-0 text-ok" aria-hidden />{t}</li>)}
              </ul>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-sunken p-3.5" role="status">
          <span className="text-sm"><b className="block">{same ? "No change" : `${p.name}, paid ${cycle === "year" ? "yearly" : "monthly"}`}</b><span className="text-muted-foreground">{same ? "You are already on this plan." : cycle === "year" ? `Then ${money(p.year)} a year.` : p.month > cur.month ? "You pay the difference today." : `Starts on ${day(d.billing.renewsOn)}.`}</span></span>
          <b className="font-heading text-xl tabular-nums">{same ? "–" : <>{money(today)} <span className="text-sm font-normal text-muted-foreground">today</span></>}</b>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Sparkles className="size-3.5" aria-hidden />All plans include {registry.enabled().map((m) => m.name).join(" + ")}, captions in {caps} languages and Telegram approvals.</p>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Keep {d.trialEndsOn ? "trial" : cur.name}</Button>
          <Button disabled={same} loading={change.isPending} onClick={() => change.mutate()}><Receipt aria-hidden />Confirm change</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
