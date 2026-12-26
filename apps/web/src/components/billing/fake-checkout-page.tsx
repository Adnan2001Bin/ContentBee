"use client";
/* (B11a) The fake payment provider's hosted checkout (development and tests only): clearly a test page, takes a test
   card (never a real one), and goes back to ContentBee. A real provider's page (Paddle or Polar, B11b) replaces it;
   ContentBee never sees card numbers there. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { FlaskConical, Lock } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { BRAND } from "@contentbee/shared/brand";
import { FAKE_TEST_CARDS } from "@contentbee/shared/rules/billing";
import { formatMoney } from "@contentbee/shared/rules/format";

export function FakeCheckoutPage() {
  const id = useSearchParams().get("session") ?? "";
  const q = useQuery({ queryKey: ["fake-checkout", id], queryFn: () => api.billing.fakeSession(id), enabled: !!id, retry: false });
  const [card, setCard] = useState("");
  const [exp, setExp] = useState("12/30");
  const [cvc, setCvc] = useState("123");
  const [error, setError] = useState<string | null>(null);
  const pay = useMutation({
    mutationFn: (useSaved: boolean) => api.billing.fakePay(id, useSaved ? { useSaved: true } : { card, exp, cvc }),
    onSuccess: (r) => window.location.assign(r.returnUrl),
    onError: (e) => setError(e.message),
  });
  const s = q.data;
  const money = (n: number) => (s ? formatMoney(n, { currency: s.currency, locale: s.locale }) : "");
  return (
    <main className="mx-auto flex w-full max-w-[520px] flex-col gap-5 px-4 py-10">
      <div role="note" className="flex items-center gap-2 rounded-md border border-warn/40 bg-warn-tint px-3.5 py-2.5 text-sm text-warn-ink">
        <FlaskConical className="size-4 shrink-0" aria-hidden />
        <span><b>Test checkout.</b> No money moves. Use a test card below, never a real one.</span>
      </div>
      {!id || q.isError ? (
        <ErrorState title="This checkout has expired" body={q.error?.message ?? `Start again from ${BRAND.name}.`} />
      ) : !s ? (
        <Skeleton className="h-80" />
      ) : (
        <Card pad="lg" className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-xl font-semibold">{s.kind === "card" ? "Update your card" : `${BRAND.name} ${s.plan?.name ?? ""}`}</h1>
            <Badge>Fake provider</Badge>
          </div>
          {s.plan && (
            <dl className="grid grid-cols-2 gap-3 rounded-md bg-sunken p-3.5 text-sm">
              <div><dt className="text-xs text-muted-foreground">Plan</dt><dd className="font-semibold">{s.plan.name}, {money(s.plan.price)} / {s.plan.cycle}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Due today</dt><dd className="font-heading text-lg font-semibold tabular-nums">{money(s.amountToday)}</dd></div>
              {s.trialDays > 0 && <div className="col-span-2 text-muted-foreground">Free for {s.trialDays} days, then {money(s.plan.price)} a {s.plan.cycle}. Cancel any time before.</div>}
            </dl>
          )}
          {s.status !== "open" ? (
            <p role="status">This checkout is finished. <a className="font-semibold underline" href={s.returnUrl}>Back to {BRAND.name}</a></p>
          ) : (
            <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); setError(null); pay.mutate(false); }}>
              <label className="flex flex-col gap-1 text-sm font-medium">Card number<Input inputMode="numeric" autoComplete="off" value={card} onChange={(e) => setCard(e.target.value)} placeholder="4242 4242 4242 4242" aria-invalid={!!error} /></label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-sm font-medium">Expiry (MM/YY)<Input value={exp} onChange={(e) => setExp(e.target.value)} autoComplete="off" /></label>
                <label className="flex flex-col gap-1 text-sm font-medium">Security code<Input value={cvc} onChange={(e) => setCvc(e.target.value)} inputMode="numeric" autoComplete="off" /></label>
              </div>
              {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
              <Button type="submit" size="lg" loading={pay.isPending && !pay.variables}><Lock aria-hidden />{s.kind === "card" ? "Save card" : s.amountToday > 0 ? `Pay ${money(s.amountToday)}` : "Start free trial"}</Button>
              {s.savedCard && <Button type="button" variant="ghost" loading={pay.isPending && pay.variables} onClick={() => { setError(null); pay.mutate(true); }}>Use {s.savedCard}</Button>}
              <a className="text-center text-sm text-muted-foreground underline" href={s.cancelUrl}>Cancel and go back</a>
            </form>
          )}
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Test cards</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {FAKE_TEST_CARDS.map((c) => (
                <li key={c.number}><button type="button" className="font-mono underline" onClick={() => setCard(c.number.replace(/(\d{4})(?=\d)/g, "$1 "))}>{c.number.replace(/(\d{4})(?=\d)/g, "$1 ")}</button> · {c.label}</li>
              ))}
            </ul>
          </details>
        </Card>
      )}
    </main>
  );
}
