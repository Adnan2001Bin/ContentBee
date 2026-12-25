"use client";
/* (AD2) Billing: every subscription (state, what the customer pays, what happens next, the card's brand and last four
   digits), and one customer's page: trial and period dates, posts and extra posts, invoices, and what support can do.
   Longer trials, cancelling, keeping a plan and refunds go to the payment provider and show here once it confirms them;
   giving extra posts moves no money. Every action asks for a reason; one that isn't possible now says why. */
import { ArrowLeft, Undo2 } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Field } from "@/components/brand/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Meter } from "@/components/ui/misc";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import type { AdminInvoice, AdminSubFilter, AdminSubscriptionDetail, AdminSubscriptionRow } from "@/lib/api/admin-types";
import { ADMIN_SUB_FILTERS, GRANT_POSTS_MAX, TRIAL_EXTENSION_MAX_DAYS } from "@contentbee/shared/contract";
import { adminWorkspaceName } from "@contentbee/shared/rules/admin-permissions";
import { READ_ONLY_DAYS, type Cycle } from "@contentbee/shared/rules/billing";
import { currencyDecimals } from "@contentbee/shared/rules/format";
import { refundAmount, refundLeft, type SupportAction } from "@contentbee/shared/rules/support-billing";
import { Allowed } from "./admin-shell";
import { ReasonDialog } from "./reason-dialog";
import { AdminHeader, DataTable, describedBy, Empty, Facts, FilterChips, fmtDate, fmtDateOnly, fmtDateTime, fmtNumber, fmtPrice, Pager, SearchBox, Section, SkeletonRows, StateBadge, SuspendedBadge, word } from "./ui";
import { allowed, useAdminChange, useAdminMe, useAdminSubscription, useAdminSubscriptions } from "./use-admin";

const per = (cycle: Cycle) => (cycle === "year" ? "a year" : "a month");
const priceText = (r: Pick<AdminSubscriptionRow, "price" | "currency" | "cycle">) => (r.price === null ? "—" : `${fmtPrice(r.price, r.currency)} ${per(r.cycle)}`);

/** What happens next with a subscription, and when. */
function nextDate(r: AdminSubscriptionRow): { label: string; at: string } | null {
  const x = (label: string, at: string | null) => (at ? { label, at } : null);
  if (r.status === "incomplete") return null;
  if (r.status === "canceled") return x("Ended", r.cancelAt);
  if (r.cancelAt) return x("Ends", r.cancelAt);
  if (r.status === "trialing") return x("Trial ends", r.trialEndsAt);
  return x(r.status === "past_due" ? "Period to" : "Renews", r.periodEnd);
}

/* ---------- the list ---------- */

export function AdminBillingPage() {
  return (
    <Allowed permission="billing.view">
      <SubscriptionList />
    </Allowed>
  );
}

function SubscriptionList() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<AdminSubFilter>("all");
  const [page, setPage] = useState(1);
  const list = useAdminSubscriptions({ q, status, page });
  const counts = list.data?.counts;
  return (
    <>
      <AdminHeader title="Billing" sub="Every plan and free trial. Open one to see its invoices, or to help with its billing." />
      <SearchBox label="Search subscriptions" placeholder="Workspace, owner's email or id" onSearch={(v) => { setQ(v); setPage(1); }} />
      <FilterChips
        label="Show"
        value={status}
        onChange={(v) => { setStatus(v); setPage(1); }}
        options={ADMIN_SUB_FILTERS.map((f) => ({ value: f, label: f === "all" ? "All" : word(f), n: counts?.[f] }))}
      />
      {list.isPending ? (
        <SkeletonRows />
      ) : list.isError ? (
        <ErrorState body={list.error.message} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <Empty>{q ? `No subscription matches “${q}”.` : "None right now."}</Empty>
      ) : (
        <>
          <DataTable label="Subscriptions" head={["Workspace", "Owner", "Plan", "Pays", "Next", "Card"]} minWidth={900}>
            {list.data.items.map((r) => {
              const next = nextDate(r);
              return (
                <tr key={r.workspaceId}>
                  <td>
                    <Link href={`/admin/billing/${encodeURIComponent(r.workspaceId)}`} className="font-semibold hover:underline">
                      {adminWorkspaceName(r)}
                    </Link>
                  </td>
                  <td>{r.owner ? <><div>{r.owner.name}</div><div className="text-xs text-muted-foreground">{r.owner.email}</div></> : <span className="text-muted-foreground">—</span>}</td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{r.plan.name}</span>
                      <StateBadge code={r.status} />
                    </div>
                  </td>
                  <td className="whitespace-nowrap tabular-nums">{r.status === "canceled" || r.price === null ? <span className="text-muted-foreground">—</span> : priceText(r)}</td>
                  <td className="whitespace-nowrap">{next ? <><span className="text-muted-foreground">{next.label}</span> {fmtDate(next.at)}</> : <span className="text-muted-foreground">—</span>}</td>
                  <td className="whitespace-nowrap">{r.card ?? <span className="text-muted-foreground">—</span>}</td>
                </tr>
              );
            })}
          </DataTable>
          <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}

/* ---------- one customer ---------- */

export function AdminSubscriptionPage({ id }: { id: string }) {
  return (
    <Allowed permission="billing.view">
      <SubscriptionDetail id={id} />
    </Allowed>
  );
}

const INVOICE_KIND: Record<AdminInvoice["kind"], string> = { subscription: "Plan", proration: "Upgrade (rest of period)", topup: "Extra posts" };
const CREDIT_REASON: Record<AdminSubscriptionDetail["credits"]["rows"][number]["reason"], string> = { topup: "Bought", used: "Used", adjust: "Given by support" };
const TRIAL_REFUSED: Record<string, string> = { card: "This card already had a free trial", user: "The owner already had a free trial", page: "A connected account already had a free trial" };

function invoiceState(i: AdminInvoice): { text: string; tone: "ok" | "warn" | "danger" | "neutral" } {
  if (i.status === "paid" && i.refunded > 0) return refundLeft(i) > 0 ? { text: "Partly refunded", tone: "neutral" } : { text: "Refunded", tone: "neutral" };
  return i.status === "paid" ? { text: "Paid", tone: "ok" } : i.status === "due" ? { text: "Due", tone: "warn" } : { text: "Failed", tone: "danger" };
}

type Open = { kind: Exclude<SupportAction, "refund"> } | { kind: "refund"; invoice: AdminInvoice };

function SubscriptionDetail({ id }: { id: string }) {
  const me = useAdminMe().data;
  const sub = useAdminSubscription(id);
  const [open, setOpen] = useState<Open | null>(null);
  const back = (
    <Link href="/admin/billing" className="mb-1 inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-ink">
      <ArrowLeft className="size-3.5" aria-hidden />
      Billing
    </Link>
  );
  if (sub.isPending) return <SkeletonRows rows={8} />;
  if (sub.isError) return (<>{back}<ErrorState body={sub.error.message} onRetry={() => sub.refetch()} /></>);
  const b = sub.data;
  const name = adminWorkspaceName(b);
  const manage = allowed(me, "billing.manage");
  const trialing = b.status === "trialing";
  const close = () => setOpen(null);
  return (
    <>
      <AdminHeader
        back={back}
        title={name}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            {b.plan.name}
            <StateBadge code={b.status} />
            {b.cancelAt && b.status !== "canceled" && <Badge tone="warn">Ends {fmtDate(b.cancelAt)}</Badge>}
            <SuspendedBadge at={b.suspendedAt} />
          </span>
        }
        actions={
          allowed(me, "workspaces.view") ? (
            <Button asChild variant="ghost">
              <Link href={`/admin/workspaces/${encodeURIComponent(id)}`}>Open the workspace</Link>
            </Button>
          ) : undefined
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Section title="Plan">
          <Facts
            rows={[
              ["Plan", b.plan.name],
              [b.status === "canceled" ? "Paid" : "Pays", priceText(b)],
              ["State", word(b.status)],
              ...(b.trialStartedAt ? [["Free trial", `${fmtDate(b.trialStartedAt)} to ${fmtDate(b.trialEndsAt)}`] as [string, ReactNode]] : []),
              ...(!trialing && b.periodStart ? [["Period", `${fmtDate(b.periodStart)} to ${fmtDate(b.periodEnd)}`] as [string, ReactNode]] : []),
              ...(b.cancelAt ? [[b.status === "canceled" ? "Ended" : "Set to end", fmtDate(b.cancelAt)] as [string, ReactNode]] : []),
              ...(b.pending ? [["Changes to", `${b.pending.plan}, paid ${b.pending.cycle === "year" ? "yearly" : "monthly"}, when the period ends`] as [string, ReactNode]] : []),
              ...(b.graceUntil ? [["Payment failed", `Read-only from ${fmtDate(b.graceUntil)} unless the card works before then`] as [string, ReactNode]] : []),
              ...(b.readOnlyUntil ? [["Read-only until", fmtDate(b.readOnlyUntil)] as [string, ReactNode]] : []),
              ...(b.trialRefused ? [["No second trial", TRIAL_REFUSED[b.trialRefused] ?? b.trialRefused] as [string, ReactNode]] : []),
              ["Card", b.card ? `${b.card}${b.cardExpires ? `, expires ${b.cardExpires}` : ""}` : "None"],
              ["Billing email", b.billingEmail ?? "—"],
              ["Owner", b.owner ? `${b.owner.name} (${b.owner.email})` : "—"],
              ["Payments by", b.provider ?? "Billing isn't set up on this server"],
            ]}
          />
        </Section>
        <div className="flex flex-col gap-4">
          {manage && <SupportSection b={b} onOpen={(kind) => setOpen({ kind })} />}
          <Section title="Posts">
            {b.posts ? (
              <div className="grid gap-1.5">
                <p className="flex items-baseline justify-between gap-3 text-[13px]">
                  <b>{trialing ? "Free trial" : "This period"}</b>
                  <span className="tabular-nums">
                    <b>{fmtNumber(b.posts.used)}</b> <span className="text-muted-foreground">of {fmtNumber(b.posts.plan + b.posts.topup)}</span>
                  </span>
                </p>
                <Meter value={b.posts.plan + b.posts.topup > 0 ? (b.posts.used / (b.posts.plan + b.posts.topup)) * 100 : 100} tone={b.posts.left <= 0 ? "danger" : "brand"} label={`Posts: ${b.posts.used} of ${b.posts.plan + b.posts.topup}`} />
                <p className="text-xs text-muted-foreground">
                  {fmtNumber(b.posts.plan)} from the plan, {fmtNumber(b.posts.topup)} extra. {fmtNumber(Math.max(0, b.posts.left))} left.
                </p>
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground">Posts aren&apos;t counted for this workspace.</p>
            )}
            {b.credits.rows.length > 0 && (
              <>
                <h3 className="mt-4 mb-1 text-[13px] font-semibold">Extra posts ({fmtNumber(b.credits.balance)} left)</h3>
                <ul className="divide-y divide-line text-[13px]">
                  {b.credits.rows.map((c, i) => (
                    <li key={`${c.at}-${i}`} className="flex items-center justify-between gap-3 py-1.5">
                      <span>{CREDIT_REASON[c.reason]}</span>
                      <span className="flex items-center gap-3">
                        <span className="text-xs text-muted-foreground">{fmtDateTime(c.at)}</span>
                        <b className="w-12 text-right tabular-nums">{c.delta > 0 ? `+${fmtNumber(c.delta)}` : fmtNumber(c.delta)}</b>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Section>
        </div>
      </div>
      <h2 className="type-section-title mt-6 mb-2">Invoices</h2>
      {b.invoices.length === 0 ? (
        <Empty>No invoices yet.{trialing ? " Nothing is charged during a free trial." : ""}</Empty>
      ) : (
        <DataTable label="Invoices" head={["Invoice", "Date", "For", "Amount", "Refunded", "State", ...(manage ? [""] : [])]} minWidth={760}>
          {b.invoices.map((i) => {
            const st = invoiceState(i);
            return (
              <tr key={i.number}>
                <td className="font-semibold">{i.number}</td>
                <td className="whitespace-nowrap">{fmtDateOnly(i.date)}</td>
                <td>{i.description || INVOICE_KIND[i.kind]}</td>
                <td className="tabular-nums">{fmtPrice(i.amount, i.currency)}</td>
                <td className="tabular-nums">{i.refunded > 0 ? fmtPrice(i.refunded, i.currency) : <span className="text-muted-foreground">—</span>}</td>
                <td>
                  <Badge tone={st.tone}>{st.text}</Badge>
                </td>
                {manage && (
                  <td className="text-right">
                    {refundLeft(i) > 0 && !b.actions.refund && (
                      <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: "refund", invoice: i })} aria-label={`Refund ${i.number}`}>
                        <Undo2 aria-hidden />
                        Refund
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </DataTable>
      )}
      {open?.kind === "extendTrial" && <ExtendTrialDialog id={id} name={name} b={b} onClose={close} />}
      {open?.kind === "cancel" && <CancelDialog id={id} name={name} b={b} onClose={close} />}
      {open?.kind === "resume" && <ResumeDialog id={id} name={name} b={b} onClose={close} />}
      {open?.kind === "grantPosts" && <GrantPostsDialog id={id} name={name} onClose={close} />}
      {open?.kind === "refund" && <RefundDialog id={id} name={name} invoice={open.invoice} onClose={close} />}
    </>
  );
}

/** What support can do now; one that isn't possible is greyed out and says why. */
function SupportSection({ b, onOpen }: { b: AdminSubscriptionDetail; onOpen: (a: Exclude<SupportAction, "refund">) => void }) {
  const trialing = b.status === "trialing";
  const rows: { id: Exclude<SupportAction, "refund">; title: string; text: string; button: string; danger?: boolean }[] = [
    ...(trialing ? [{ id: "extendTrial" as const, title: "Longer free trial", text: `It ends on ${fmtDate(b.trialEndsAt)}. The first charge moves with it.`, button: "Extend trial" }] : []),
    { id: "grantPosts", title: "Extra posts for free", text: "Used after the plan's own posts. They carry over.", button: "Give posts" },
    b.cancelAt && b.status !== "canceled"
      ? { id: "resume", title: "Keep the plan", text: `It's set to end on ${fmtDate(b.cancelAt)}.`, button: "Keep plan" }
      : { id: "cancel", title: trialing ? "Cancel the free trial" : "Cancel the plan", text: trialing ? "Everything works until the trial ends, and nothing is charged." : "Everything works until the paid period ends.", button: trialing ? "Cancel trial" : "Cancel plan", danger: true },
  ];
  return (
    <Section title="Help with billing" pad={false}>
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const why = b.actions[r.id];
          return (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]">
              <span className="min-w-0 flex-[1_1_12rem]">
                <b className="block">{r.title}</b>
                <span id={`act-${r.id}`} className="text-muted-foreground">
                  {why ?? r.text}
                </span>
              </span>
              <Button size="sm" variant={r.danger ? "danger-ghost" : "ghost"} disabled={why !== null} aria-describedby={`act-${r.id}`} onClick={() => onOpen(r.id)}>
                {r.button}
              </Button>
            </li>
          );
        })}
        <li className="px-4 py-3 text-[13px] text-muted-foreground">{b.actions.refund ?? "Refund an invoice from the list below, in full or in part."}</li>
      </ul>
    </Section>
  );
}

/* ---------- the dialogs (mounted only while open, so each starts empty) ---------- */

type Of = { id: string; name: string; onClose: () => void };
const wholeNumber = (text: string, max: number): { n: number } | { problem: string } => {
  const n = /^\d+$/.test(text.trim()) ? Number(text) : Number.NaN;
  return n >= 1 && n <= max ? { n } : { problem: `A whole number from 1 to ${fmtNumber(max)}.` };
};

function ExtendTrialDialog({ id, name, b, onClose }: Of & { b: AdminSubscriptionDetail }) {
  const [days, setDays] = useState("7");
  const v = wholeNumber(days, TRIAL_EXTENSION_MAX_DAYS);
  const until = "n" in v && b.trialEndsAt ? new Date(new Date(b.trialEndsAt).getTime() + v.n * 864e5).toISOString() : null;
  const go = useAdminChange((x: { days: number; reason: string }) => api.admin.extendTrial(id, x), { done: "The free trial is longer now.", onDone: onClose });
  const problem = "problem" in v ? v.problem : null;
  return (
    <ReasonDialog open onOpenChange={(o) => !o && onClose()} title={`Extend ${name}'s free trial`} body={b.cancelAt ? "The trial is cancelled, so nothing is charged: it only runs longer." : "The first charge moves to the new end. The reminders are sent again before it."} action="Extend trial" busy={go.isPending} error={go.error} canSubmit={!problem} onSubmit={(reason) => "n" in v && go.mutate({ days: v.n, reason })}>
      <Field htmlFor="extend-days" label="Days to add" error={problem} hint={until ? `New end: ${fmtDate(until)}` : undefined}>
        <Input id="extend-days" type="number" inputMode="numeric" min={1} max={TRIAL_EXTENSION_MAX_DAYS} value={days} onChange={(e) => setDays(e.target.value)} className="h-10 text-sm" autoFocus {...describedBy("extend-days", { error: problem, hint: until })} />
      </Field>
    </ReasonDialog>
  );
}

function CancelDialog({ id, name, b, onClose }: Of & { b: AdminSubscriptionDetail }) {
  const trialing = b.status === "trialing";
  const end = trialing ? b.trialEndsAt : b.periodEnd;
  const go = useAdminChange((reason: string) => api.admin.cancelPlan(id, reason), { done: "It's set to end.", onDone: onClose });
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={trialing ? `Cancel ${name}'s free trial?` : `Cancel ${name}'s plan?`}
      body={`Everything works until ${fmtDate(end)} and nothing more is charged. Then the workspace is read-only for ${READ_ONLY_DAYS} days. Until then, you or the customer can keep it. This refunds nothing.`}
      action={trialing ? "Cancel trial" : "Cancel plan"}
      danger
      busy={go.isPending}
      error={go.error}
      onSubmit={(r) => go.mutate(r)}
    />
  );
}

function ResumeDialog({ id, name, b, onClose }: Of & { b: AdminSubscriptionDetail }) {
  const go = useAdminChange((reason: string) => api.admin.resumePlan(id, reason), { done: "The plan goes on.", onDone: onClose });
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Keep ${name}'s plan?`}
      body={`It doesn't end on ${fmtDate(b.cancelAt)} any more. ${b.status === "trialing" ? "When the trial ends, the card is charged" : "The card is charged when the period ends"}${b.price === null ? "." : ` (${priceText(b)}).`}`}
      action="Keep plan"
      busy={go.isPending}
      error={go.error}
      onSubmit={(r) => go.mutate(r)}
    />
  );
}

function GrantPostsDialog({ id, name, onClose }: Of) {
  const [posts, setPosts] = useState("10");
  const v = wholeNumber(posts, GRANT_POSTS_MAX);
  const problem = "problem" in v ? v.problem : null;
  const go = useAdminChange((x: { posts: number; reason: string }) => api.admin.grantPosts(id, x), { done: (_r, x) => `${fmtNumber(x.posts)} posts given.`, onDone: onClose });
  return (
    <ReasonDialog open onOpenChange={(o) => !o && onClose()} title={`Give ${name} extra posts`} body="Nothing is charged. They're used after the plan's own posts, and what is left carries over to the next period." action="Give posts" busy={go.isPending} error={go.error} canSubmit={!problem} onSubmit={(reason) => "n" in v && go.mutate({ posts: v.n, reason })}>
      <Field htmlFor="grant-posts" label="Posts" error={problem} hint={`Up to ${fmtNumber(GRANT_POSTS_MAX)} at a time.`}>
        <Input id="grant-posts" type="number" inputMode="numeric" min={1} max={GRANT_POSTS_MAX} value={posts} onChange={(e) => setPosts(e.target.value)} className="h-10 text-sm" autoFocus {...describedBy("grant-posts", { error: problem, hint: true })} />
      </Field>
    </ReasonDialog>
  );
}

function RefundDialog({ id, name, invoice, onClose }: Of & { invoice: AdminInvoice }) {
  const left = refundLeft(invoice);
  const decimals = currencyDecimals(invoice.currency);
  const [amount, setAmount] = useState(left.toFixed(Number.isInteger(left) ? 0 : decimals));
  const r = refundAmount(invoice, amount.trim() === "" ? Number.NaN : Number(amount));
  const problem = "problem" in r ? r.problem : null;
  const go = useAdminChange((x: { invoice: string; amount: number; reason: string }) => api.admin.refundInvoice(id, x), { done: (_r, x) => `${fmtPrice(x.amount, invoice.currency)} refunded.`, onDone: onClose });
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Refund ${invoice.number}`}
      body={`The payment provider pays it back to ${name}'s card. The plan goes on: to stop it, cancel it too.${invoice.kind === "topup" ? " The extra posts from this pack stay." : ""}`}
      action={"amount" in r ? `Refund ${fmtPrice(r.amount, invoice.currency)}` : "Refund"}
      danger
      busy={go.isPending}
      error={go.error}
      canSubmit={!problem}
      onSubmit={(reason) => "amount" in r && go.mutate({ invoice: invoice.number, amount: r.amount, reason })}
    >
      <Field htmlFor="refund-amount" label={`Amount (${invoice.currency})`} error={problem} hint={`Paid ${fmtPrice(invoice.amount, invoice.currency)}${invoice.refunded > 0 ? `, already refunded ${fmtPrice(invoice.refunded, invoice.currency)}` : ""}.`}>
        <Input id="refund-amount" type="number" inputMode="decimal" min={0} max={left} step={10 ** -decimals} value={amount} onChange={(e) => setAmount(e.target.value)} className="h-10 text-sm" autoFocus {...describedBy("refund-amount", { error: problem, hint: true })} />
      </Field>
    </ReasonDialog>
  );
}
