"use client";
/* (LI1) Connecting a platform that has no official login here: ContentBee works with it through the person's own
   browser and the ContentBee extension. First the platform's own notice about the risk ("Not now" changes nothing, and
   nothing opens the platform before "Continue"), then only what is still missing, one step at a time: pair a browser,
   open it, update the extension, look for the accounts, pick one. Onboarding and Connected accounts open it through
   `useConnectFlow`. Texts come from the browser text catalogue; names, labels and rules from the registry. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Copy, ExternalLink, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/misc";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, HexLoader } from "@/components/ui/states";
import { api, type OAuthAccount } from "@/lib/api";
import { qk, useWorkspace } from "@/lib/api/hooks";
import type { BrowserStatus } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { extensionKnows, PLATFORM_MIN_VERSION, type BrowserPlatform } from "@contentbee/shared/rules/browser-protocol";
import { accountLabelFor, needsNotice } from "@contentbee/shared/rules/browser-route";
import { browserTexts, fill } from "@contentbee/shared/rules/browser-texts";

type Candidate = BrowserStatus["candidates"][number];
type Step = "loading" | "notice" | "pair" | "offline" | "update" | "look" | "pick" | "done";

/** The status is read again this often while the dialog is open (a pairing, the browser coming online, a look). */
const POLL_MS = 2000;
const running = (state: string) => state === "pending" || state === "sent";

/** Posts the new account put back on schedule, as a sentence ("" = none). */
export const backText = (back: string[]) => (back.length ? ` “${back[0]}”${back.length > 1 ? ` and ${back.length - 1} more` : ""} ${back.length > 1 ? "are" : "is"} back on schedule.` : "");

export function BrowserConnect({ pid, onClose, onSaved, doneFooter }: {
  pid: PlatformId;
  onClose: () => void;
  onSaved?: (a: OAuthAccount) => void;
  /** Buttons of the last step (default: Done). */
  doneFooter?: ReactNode;
}) {
  const qc = useQueryClient();
  const m = registry.manifest(pid);
  const t = browserTexts(useWorkspace().data?.languages?.default);
  const [understood, setUnderstood] = useState(false);
  const [agreed, setAgreed] = useState(false);
  /** A code is asked for (`before`: the browsers paired until then); a new browser ends it. */
  const [pairing, setPairing] = useState<{ before: number; code: string | null } | null>(null);
  /** The look this dialog started: the finished looks before it don't count. */
  const [look, setLook] = useState<{ before: string[] } | null>(null);
  const [saved, setSaved] = useState<{ account: OAuthAccount; back: string[] } | null>(null);

  const status = useQuery({ queryKey: qk.browser, queryFn: api.browser.status, refetchInterval: saved ? false : POLL_MS });
  const s = status.data;
  const say = (text: string) => fill(text, { platform: m.name, min: PLATFORM_MIN_VERSION[pid as BrowserPlatform] ?? s?.minVersion ?? "" });
  const devices = s?.devices ?? [];
  const online = devices.filter((d) => d.online);
  const able = online.filter((d) => extensionKnows(pid, d.extVersion));
  const found = (s?.candidates ?? []).filter((c) => c.platform === pid);
  const looksHere = (s?.jobs ?? []).filter((j) => j.kind === "listAccounts" && j.platform === pid);
  const looks = look ? looksHere.filter((j) => !look.before.includes(j.id)) : [];

  const fail = (e: Error) => toast.error(e.message);
  const accept = useMutation({
    mutationFn: () => api.browser.acceptNotice({ platform: pid, understood: true }),
    onSuccess: (res) => { qc.setQueryData(qk.browser, res); setAgreed(true); },
    onError: fail,
  });
  const code = useMutation({ mutationFn: api.browser.pairCode, onSuccess: (c) => setPairing((p) => ({ before: p?.before ?? devices.length, code: c.code })), onError: fail });
  const scan = useMutation({
    mutationFn: () => api.browser.scan({ platform: pid }),
    onMutate: () => setLook({ before: looksHere.filter((j) => !running(j.state)).map((j) => j.id) }),
    // the look shows in the status from now on
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.browser }),
    onError: (e) => { setLook(null); fail(e); },
  });
  const link = useMutation({
    mutationFn: (c: Candidate) => api.browser.link({ platform: pid, externalId: c.id }),
    onSuccess: ({ back, ...acc }, c) => {
      const account: OAuthAccount = { id: acc.id, platform: pid, name: acc.name, handle: acc.handle, accountType: c.accountType ?? m.accountTypes[0], followers: acc.followers, token: { state: "ok", expiresAt: null }, note: accountLabelFor(m, c.accountType) };
      setSaved({ account, back });
      void qc.invalidateQueries({ queryKey: qk.browser });
      void qc.invalidateQueries({ queryKey: qk.accounts });
      onSaved?.(account);
    },
    onError: fail,
  });

  const looking = scan.isPending || looks.some((j) => running(j.state));
  /** Why the look this dialog started ended without an account (accounts from an earlier look can still be picked). */
  const failed = (() => {
    if (!look || looking || !looks.length || looks.some((j) => j.state === "done" && found.length)) return null;
    const bad = looks.find((j) => j.state !== "done");
    if (bad) return t.connect.failed[bad.errorCode ?? "other"] ?? t.connect.failed.other;
    return able.length && able.every((d) => d.loggedIn[pid] === false) ? t.connect.failed.loggedOut : t.connect.failed.nothing;
  })();
  // changing the account of a connected platform isn't a new connection: its notice was read then
  const connectedNow = found.some((c) => c.linked);
  const wantsPair = !!pairing && devices.length <= pairing.before;
  const step: Step = saved ? "done" : !s ? "loading" : needsNotice(pid) && !agreed && !connectedNow ? "notice" : !devices.length || wantsPair ? "pair" : !online.length ? "offline" : !able.length ? "update" : found.length && !looking ? "pick" : "look";

  const copy = (text: string) => void navigator.clipboard?.writeText(text).then(() => toast("Code copied"), () => {});
  const head = { loading: "", notice: "", done: "", pair: t.connect.pairTitle, offline: t.connect.offlineTitle, update: t.connect.updateTitle, look: t.connect.lookTitle, pick: t.connect.pickTitle }[step];
  const body = { loading: "", done: "", notice: t.notice.body[0], pair: t.connect.pairBody, offline: t.connect.offlineBody, update: t.connect.updateBody, look: t.connect.lookBody, pick: t.connect.pickBody }[step];
  const title = step === "done" ? "Connected" : say(step === "notice" ? t.notice.title : t.connect.title);
  const lookButton = (label: string, variant?: "ghost") => <Button variant={variant} loading={looking} onClick={() => scan.mutate()}><Search aria-hidden />{label}</Button>;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-[540px]" data-step={step}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">{step !== "done" && <span aria-hidden className="inline-flex"><PlatformIcon id={pid} size="md" /></span>}{title}</DialogTitle>
          {/* the step's own title is read out when the dialog moves on by itself (a browser paired, came online) */}
          {head && <div role="status" className="type-card-title pt-1">{say(head)}</div>}
          <DialogDescription className={body ? undefined : "sr-only"}>{body ? say(body) : title}</DialogDescription>
        </DialogHeader>

        {s?.switchedOff && step !== "notice" && step !== "done" && <Alert tone="warn" icon={<AlertTriangle />}>{t.switchedOff}</Alert>}

        {step === "loading" && (status.isError
          ? <ErrorState title="We couldn't check your browsers" body="Nothing was changed." onRetry={() => void status.refetch()} />
          : <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col gap-2"><Skeleton className="h-5" /><Skeleton className="h-24" /></div>)}

        {step === "notice" && (
          <>
            <div className="flex flex-col gap-2 text-sm">
              {t.notice.body.slice(1).map((p) => <p key={p}>{say(p)}</p>)}
              {m.browser?.rulesUrl && <p><a href={m.browser.rulesUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">{say(t.notice.rules)}<ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens a new tab)</span></a></p>}
            </div>
            <label className="flex items-start gap-2.5 text-sm font-semibold"><input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--brand-600)]" />{say(t.notice.checkbox)}</label>
          </>
        )}

        {step === "pair" && (
          <>
            <ol className="flex flex-col gap-2.5">
              {t.installSteps.map((st, i) => (
                <li key={st.title} className="flex gap-3 text-sm">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold" aria-hidden>{i + 1}</span>
                  <span className="min-w-0 flex-1"><b className="block font-semibold">{st.title}</b><span className="text-muted-foreground">{st.body}</span></span>
                </li>
              ))}
            </ol>
            {pairing?.code && (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-line-strong p-3">
                <div><div className="text-xs text-muted-foreground">{t.codeLabel}</div><div className="font-mono text-xl font-semibold tracking-wider" data-testid="connect-pair-code">{pairing.code}</div></div>
                <Button size="icon-sm" variant="quiet" aria-label="Copy code" onClick={() => copy(pairing.code!)}><Copy aria-hidden /></Button>
                <p className="flex-1 basis-48 text-xs text-muted-foreground" role="status">{t.codeHelp} {t.waitingForPair}</p>
              </div>
            )}
          </>
        )}

        {step === "offline" && (
          <ul className="flex min-w-0 flex-col gap-2" aria-label={t.devicesTitle}>
            {devices.map((d) => <li key={d.id} className="flex items-center gap-3 rounded-md bg-sunken p-2.5 text-sm"><b className="min-w-0 flex-1 truncate font-semibold">{d.name}</b><Badge dot>{t.offline}</Badge></li>)}
          </ul>
        )}

        {step === "update" && <p className="text-sm text-muted-foreground">{t.updateSteps}</p>}

        {failed && (step === "look" || step === "pick") && <Alert tone="warn" icon={<AlertTriangle />}>{say(failed)}</Alert>}

        {step === "look" && looking && (
          <div className="flex flex-col items-center gap-2 py-3 text-center"><HexLoader label={t.connect.looking} /><p className="text-sm text-muted-foreground" aria-hidden>{t.connect.looking}</p></div>
        )}

        {step === "pick" && (
          <ul className="flex min-w-0 flex-col gap-2" aria-label={t.connect.pickTitle}>
            {found.map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-lg border border-line p-3">
                <PlatformIcon id={pid} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="type-card-title truncate">{c.name}</div>
                  <div className="type-micro truncate text-muted-foreground">{accountLabelFor(m, c.accountType)}{c.handle ? ` · ${c.handle}` : ""}</div>
                </div>
                {c.linked ? <Badge tone="ok">{t.linked}</Badge> : <Button size="sm" aria-label={`${t.connect.pick}: ${c.name}`} disabled={link.isPending} loading={link.isPending && link.variables?.id === c.id} onClick={() => link.mutate(c)}>{t.connect.pick}</Button>}
              </li>
            ))}
          </ul>
        )}

        {step === "done" && saved && (
          <div className="pt-2 pb-1 text-center" role="status">
            <div className="ob-pop mx-auto mb-3 grid size-16 place-items-center rounded-full bg-ok text-white"><Check className="size-[30px]" strokeWidth={2.8} aria-hidden /></div>
            <div className="type-section-title">{saved.account.name} is connected</div>
            <p className="mt-1 text-sm text-muted-foreground">{say(t.connect.done)}{backText(saved.back)}</p>
          </div>
        )}

        <DialogFooter>
          {step === "notice" && <><Button variant="ghost" onClick={onClose}>{t.notice.decline}</Button><Button disabled={!understood} loading={accept.isPending} onClick={() => accept.mutate()}>{t.notice.confirm}</Button></>}
          {step === "pair" && <><Button variant="ghost" onClick={() => (devices.length ? setPairing(null) : onClose())}>{devices.length ? "Back" : "Cancel"}</Button><Button loading={code.isPending} onClick={() => code.mutate()}>{t.newCode}</Button></>}
          {(step === "offline" || step === "update") && <><Button variant="ghost" onClick={() => setPairing({ before: devices.length, code: null })}>{t.connect.anotherBrowser}</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></>}
          {step === "look" && <><Button variant="ghost" onClick={onClose}>Cancel</Button>{lookButton(failed ? t.connect.lookAgain : t.connect.look)}</>}
          {step === "pick" && <><Button variant="ghost" onClick={onClose}>Cancel</Button>{lookButton(t.connect.lookAgain, "ghost")}</>}
          {step === "done" && (doneFooter ?? <Button onClick={onClose}>Done</Button>)}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
