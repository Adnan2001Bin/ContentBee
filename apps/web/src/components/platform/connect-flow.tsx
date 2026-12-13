"use client";
/* The official-login connect flow (mock OAuth), shared by onboarding and Connected accounts:
   hand-off → Allow access on the platform's page → pick the Page/account → done (or "Nothing was connected"). */
import { useMutation } from "@tanstack/react-query";
import { Check, Lock, ShieldOff, X } from "lucide-react";
import { cn } from "cn";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Logo } from "@/components/ui/misc";
import { ErrorState } from "@/components/ui/states";
import { api, ApiError, type OAuthAccount } from "@/lib/api";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId, PlatformManifest } from "@contentbee/shared/platforms/types";

/** The account type hangs off another one (e.g. a professional account linked to a Page), from the manifest. */
const isLinkedType = (m: PlatformManifest) => m.accountTypes[0] !== "page";
type OAStage = "go" | "allow" | "pick" | "done" | "denied";
type Flow = { pid: PlatformId; stage: OAStage; state?: string; accounts: OAuthAccount[]; pick: number; saved?: OAuthAccount; back?: string[]; reconnect: boolean };

export function useConnectFlow({ owner, onSaved, doneBody, doneFooter }: {
  owner?: { name: string } | null;
  /** After the account is saved (update caches or drafts here). */
  onSaved?: (a: OAuthAccount) => void;
  /** Done-step text; `back` = titles of on-hold posts the new login put back on schedule. */
  doneBody?: (a: OAuthAccount, reconnect: boolean, back: string[]) => ReactNode;
  /** Footer for the done step; gets close() and open(next platform). Default: one Done button. */
  doneFooter?: (pid: PlatformId, close: () => void, open: (pid: PlatformId) => void) => ReactNode;
}) {
  const [oa, setOa] = useState<Flow | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const start = useMutation({
    mutationFn: (a: { pid: PlatformId; reconnect: boolean }) => api.accounts.connect(a.pid),
    onMutate: ({ pid, reconnect }) => setOa({ pid, stage: "go", accounts: [], pick: 0, reconnect }),
    onSuccess: (res, { pid }) => {
      setOa((o) => (o && o.pid === pid ? { ...o, state: res.state } : o));
      // the platform's own login window opens after a short hand-off
      timer.current = window.setTimeout(() => setOa((o) => (o && o.pid === pid && o.stage === "go" ? { ...o, stage: "allow" } : o)), 1300);
    },
    onError: (e) => {
      setOa(null);
      toast.error(e.message);
    },
  });
  const finish = useMutation({
    mutationFn: ({ pid, state, code }: { pid: PlatformId; state: string; code: "ok" | "denied" }) => api.accounts.completeConnect(pid, state, code),
    onSuccess: (accounts) => setOa((o) => (o ? { ...o, stage: "pick", accounts: accounts as OAuthAccount[], pick: 0 } : o)),
    onError: (e) => {
      if (!(e instanceof ApiError && e.code === "permission_denied")) toast.error(e.message);
      setOa((o) => (o ? { ...o, stage: "denied" } : o));
    },
  });
  const save = useMutation({
    mutationFn: (a: OAuthAccount) =>
      api.accounts.add({ platform: a.platform, name: a.name, handle: a.handle, accountType: registry.manifest(a.platform).accountLabel, followers: a.followers, tokenExpiresAt: a.token.expiresAt ?? "", externalId: a.id, pendingId: a.pendingId }),
    onSuccess: (res, a) => {
      onSaved?.(a);
      setOa((o) => (o ? { ...o, stage: "done", saved: a, back: res.back } : o));
    },
    onError: (e) => toast.error(e.message),
  });

  const open = (pid: PlatformId, reconnect = false) => start.mutate({ pid, reconnect });
  const close = () => setOa(null);
  const m = oa ? registry.manifest(oa.pid) : null;
  const guideAt = oa ? ({ go: 0, allow: 1, denied: 1, pick: 2, done: -1 } as const)[oa.stage] : -1;

  const dialog = (
    <Dialog open={!!oa} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-[520px]">
        {oa && m && (
          <>
            <DialogHeader>
              <DialogTitle>{oa.stage === "done" ? "Connected" : `${oa.reconnect ? "Reconnect" : "Connect"} ${m.name}`}</DialogTitle>
              <DialogDescription className="sr-only">Official {m.name} login (demo)</DialogDescription>
            </DialogHeader>
            {guideAt >= 0 && (
              <ol className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" aria-label="Steps">
                {[`Log in on ${m.name}`, "Allow access", `Choose your ${isLinkedType(m) ? "account" : m.accountLabel}`].map((t, i) => (
                  <li key={t} className={cn("flex items-center gap-1.5", i === guideAt && "font-semibold text-ink")} aria-current={i === guideAt ? "step" : undefined}>
                    {i > 0 && <i aria-hidden className="h-px w-3.5 bg-line-strong" />}
                    <b className={cn("grid size-[18px] place-items-center rounded-full bg-sunken text-[11px]", i === guideAt && "bg-brand text-brand-on", i < guideAt && "bg-ok-tint text-ok-ink")}>{i < guideAt ? "✓" : i + 1}</b>
                    {t}
                  </li>
                ))}
              </ol>
            )}
            {oa.stage === "go" && (
              <div className="py-2 text-center">
                <div className="flex items-center justify-center gap-3.5 pb-4" aria-hidden>
                  <Logo markOnly />
                  <span className="flex gap-1">{[0, 1, 2].map((i) => <i key={i} className="size-1.5 animate-hexpop rounded-full bg-line-strong" style={{ animationDelay: `${i * 0.15}s` }} />)}</span>
                  <PlatformIcon id={oa.pid} size="lg" />
                </div>
                <p className="type-lead" role="status">Opening {m.name} so you can log in there…</p>
                <p className="mt-2 text-sm text-muted-foreground">You log in on {m.name}&apos;s own page. ContentBee never sees your password.</p>
              </div>
            )}
            {oa.stage === "allow" && (
              <div className="overflow-hidden rounded-lg border border-line-strong">
                <div className="flex items-center gap-2 border-b border-line bg-sunken px-3 py-2 text-xs text-muted-foreground">
                  <span className="flex gap-1" aria-hidden>{[0, 1, 2].map((i) => <i key={i} className="size-[9px] rounded-full bg-line-strong" />)}</span>
                  <span className="flex h-6 flex-1 items-center gap-1.5 rounded-[7px] bg-surface px-2.5"><Lock className="size-3.5" aria-hidden />{m.name} · official login</span>
                </div>
                <div className="p-[18px]">
                  <div className="mb-4 flex items-center gap-3">
                    <PlatformIcon id={oa.pid} size="md" />
                    <div>
                      <div className="type-card-title">ContentBee wants to use your {m.name} {m.accountLabel}</div>
                      {owner && <div className="type-micro text-muted-foreground">Logged in as {owner.name}</div>}
                    </div>
                  </div>
                  <Perm>Publish posts{m.formats.includes("reel") ? ", reels" : ""}{m.formats.includes("story") ? " and stories" : ""} for you</Perm>
                  <Perm>Read how your posts do (reach, likes, comments)</Perm>
                  <Perm>See the list of {isLinkedType(m) ? "accounts" : `${m.accountLabel}s`} you manage</Perm>
                  <Perm no><b>Never</b> your password or private messages</Perm>
                </div>
              </div>
            )}
            {oa.stage === "pick" && (
              <>
                <p className="text-sm text-muted-foreground">{m.name} shows the {isLinkedType(m) ? "accounts" : `${m.accountLabel}s`} you manage. Pick the one ContentBee should post to.</p>
                {oa.accounts.length ? (
                  <div className="flex flex-col gap-2" role="radiogroup" aria-label={`Your ${m.name} ${isLinkedType(m) ? "accounts" : `${m.accountLabel}s`}`}>
                    {oa.accounts.map((a, i) => (
                      <button key={a.id} type="button" role="radio" aria-checked={i === oa.pick} onClick={() => setOa({ ...oa, pick: i })} className={cn("flex items-center gap-3 rounded-lg border border-line bg-surface p-3 text-left hover:border-line-strong", i === oa.pick && "border-brand bg-brand-tint")}>
                        <PlatformIcon id={oa.pid} size="md" />
                        <span className="min-w-0 flex-1">
                          <span className="type-card-title block truncate">{a.name}</span>
                          <span className="type-micro text-muted-foreground">{a.note ?? `${m.name} ${m.accountLabel}`} · {new Intl.NumberFormat(undefined, { notation: "compact" }).format(a.followers)} followers</span>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <ErrorState title={`No ${m.accountLabel} found`} body={m.requirements} />
                )}
              </>
            )}
            {oa.stage === "done" && oa.saved && (
              <div className="pt-2 pb-1 text-center" role="status">
                <div className="ob-pop mx-auto mb-3 grid size-16 place-items-center rounded-full bg-ok text-white"><Check className="size-[30px]" strokeWidth={2.8} aria-hidden /></div>
                <div className="type-section-title">{oa.saved.name} is connected</div>
                {doneBody ? doneBody(oa.saved, oa.reconnect, oa.back ?? []) : <p className="mt-1 text-sm text-muted-foreground">ContentBee can now post here when you say so.</p>}
              </div>
            )}
            {oa.stage === "denied" && (
              <div className="flex flex-col items-center gap-2 py-3 text-center" role="alert">
                <span className="grid size-12 place-items-center rounded-[14px] bg-danger-tint text-danger-ink"><ShieldOff aria-hidden /></span>
                <div className="type-section-title">Nothing was connected</div>
                <p className="max-w-[340px] text-sm text-muted-foreground">You didn&apos;t allow access on {m.name}. That&apos;s fine. ContentBee needs permission to post, so try again when you&apos;re ready.</p>
              </div>
            )}
            <DialogFooter>
              {oa.stage === "go" && <Button variant="ghost" onClick={close}>Cancel</Button>}
              {oa.stage === "allow" && (
                <>
                  <Button variant="ghost" onClick={() => oa.state && finish.mutate({ pid: oa.pid, state: oa.state, code: "denied" })} disabled={finish.isPending}>Cancel</Button>
                  <Button variant="ink" onClick={() => oa.state && finish.mutate({ pid: oa.pid, state: oa.state, code: "ok" })} loading={finish.isPending}>Allow</Button>
                </>
              )}
              {oa.stage === "pick" && (
                <>
                  <Button variant="ghost" onClick={() => open(oa.pid, oa.reconnect)}>Back</Button>
                  <Button onClick={() => oa.accounts[oa.pick] && save.mutate(oa.accounts[oa.pick])} loading={save.isPending} disabled={!oa.accounts.length}>Connect this one</Button>
                </>
              )}
              {oa.stage === "done" && (doneFooter ? doneFooter(oa.pid, close, (p) => open(p)) : <Button onClick={close}>Done</Button>)}
              {oa.stage === "denied" && (
                <>
                  <Button variant="ghost" onClick={close}>Close</Button>
                  <Button variant="ink" onClick={() => open(oa.pid, oa.reconnect)}>Try again</Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );

  return { open, close, pending: start.isPending ? start.variables?.pid : undefined, current: oa?.pid, dialog };
}

function Perm({ children, no = false }: { children: React.ReactNode; no?: boolean }) {
  return (
    <div className="flex items-start gap-2.5 py-2 text-sm">
      <span className={cn("grid size-[22px] shrink-0 place-items-center rounded-full", no ? "bg-danger-tint text-danger-ink" : "bg-ok-tint text-ok-ink")}>
        {no ? <X className="size-[13px]" strokeWidth={2.6} aria-hidden /> : <Check className="size-[13px]" strokeWidth={2.6} aria-hidden />}
      </span>
      <span>{children}</span>
    </div>
  );
}
