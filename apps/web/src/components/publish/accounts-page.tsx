"use client";
/* Connected accounts (wireframe 15): a card per enabled platform from the registry, official-login connect and
   reconnect (shared flow with onboarding; (LI1) a platform without an official login connects through the person's own
   browser in the same flow), access left, posts that depend on it, disconnect, coming soon. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, ChevronRight, Link2Off, ListChecks, Plug, Plus, RefreshCw, Unplug } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { useConnectFlow } from "@/components/platform/connect-flow";
import { BrowserRouteSection } from "@/components/publish/browser-route";
import { backText } from "@/components/platform/browser-connect";
import { BRAND } from "@contentbee/shared/brand";
import { browserOnly } from "@contentbee/shared/rules/browser-route";
import { browserTexts } from "@contentbee/shared/rules/browser-texts";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, WorkspaceLogo } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { qk, useAccounts, useMembers, usePosts, useRegionFmt, useWorkspace } from "@/lib/api/hooks";
import type { SocialAccount } from "@contentbee/shared/types";
import { registry } from "@contentbee/shared/platforms/registry";
import { inSentence } from "@contentbee/shared/rules/region";
import type { PlatformId } from "@contentbee/shared/platforms/types";

const TOKEN_DAYS = 60;
const daysLeft = (exp: string, now: string) => Math.max(0, Math.ceil((Date.parse(`${exp}:00Z`) - Date.parse(`${now}:00Z`)) / 864e5));

export function AccountsPage() {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const ws = useWorkspace();
  const members = useMembers();
  const posts = usePosts({});
  const fmt = useRegionFmt();
  const demo = useQuery({ queryKey: ["accounts", "demo"], queryFn: api.accounts.demo });
  const notified = useQuery({ queryKey: ["accounts", "notify"], queryFn: api.accounts.notifySoonOn });
  const [picker, setPicker] = useState(false);
  const [disc, setDisc] = useState<SocialAccount | null>(null);
  const enabled = registry.enabled();
  const soon = registry.list().filter((m) => m.status !== "enabled");
  const t = browserTexts(ws.data?.languages?.default);
  const refresh = () => { void qc.invalidateQueries({ queryKey: qk.accounts }); void qc.invalidateQueries({ queryKey: ["posts"] }); void qc.invalidateQueries({ queryKey: qk.jobs }); void qc.invalidateQueries({ queryKey: qk.browser }); };

  const flow = useConnectFlow({
    owner: members.data?.[0],
    onSaved: () => refresh(),
    doneBody: (_a, _reconnect, back) => <p className="mt-1 text-sm text-muted-foreground">Access is good for {TOKEN_DAYS} days. We&apos;ll remind you on Telegram a week before it ends.{backText(back)}</p>,
    doneFooter: (_pid, close) => (<><Button variant="ghost" asChild><Link href="/app/queue">See queue</Link></Button><Button onClick={close}>Done</Button></>),
  });
  const setDemo = useMutation({ mutationFn: (after: boolean) => api.accounts.setDemo(after), onSuccess: () => refresh() });
  const disconnect = useMutation({
    mutationFn: (id: string) => api.accounts.disconnect(id),
    onSuccess: (_r, id) => { const a = accounts.data?.find((x) => x.id === id); setDisc(null); refresh(); toast(`${a ? registry.manifest(a.platform).name : "Account"} disconnected`, { icon: <Unplug className="size-4" /> }); },
    onError: (e) => toast.error(e.message),
  });
  const notify = useMutation({ mutationFn: api.accounts.notifySoon, onSuccess: () => { void qc.invalidateQueries({ queryKey: ["accounts", "notify"] }); toast("We'll tell you when they arrive", { icon: <Bell className="size-4" /> }); } });

  const head = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="text-xs font-semibold tracking-[.08em] text-brand-text uppercase">Publish</div>
        <h1 className="mt-1 font-heading text-[30px] leading-tight font-semibold tracking-tight max-md:text-2xl">Connected accounts</h1>
        <p className="mt-1 text-muted-foreground">Where {BRAND.name} posts. We never ask for your password.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" asChild><Link href="/app/queue"><ListChecks aria-hidden />Queue</Link></Button>
        <Button onClick={() => setPicker(true)}><Plus aria-hidden />Connect account</Button>
      </div>
    </div>
  );

  const list = accounts.data ?? [];
  const accountOf = (id: PlatformId) => list.find((a) => a.platform === id);

  return (
    <div className="flex flex-col gap-5">
      {head}
      {accounts.isError ? (
        <Card pad="lg"><ErrorState title="We couldn't check your connections" body="Your scheduled posts are safe." onRetry={() => void accounts.refetch()} /></Card>
      ) : !accounts.data || !ws.data || !fmt ? (
        <div role="status" aria-busy="true" aria-label="Loading accounts" className="grid gap-4 md:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
      ) : !list.some((a) => enabled.some((m) => m.id === a.platform)) ? (
        <Card pad="lg" className="berry-bg">
          <h2 className="text-xl font-semibold">Connect your first account</h2>
          <p className="mt-2 text-muted-foreground">{BRAND.name} can&apos;t publish until you connect one. It takes a minute.</p>
          <div className="mt-4 flex flex-wrap gap-2">{enabled.map((m) => <Button key={m.id} size="lg" variant="ghost" onClick={() => flow.open(m.id)} loading={flow.pending === m.id}><PlatformIcon id={m.id} />Connect {m.name}</Button>)}</div>
        </Card>
      ) : (
        <section aria-labelledby="your-h" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="your-h" className="flex items-center gap-2 text-[17px] font-semibold">Your accounts <Badge>{list.length}</Badge></h2>
            {demo.data?.endsAt && (
              <div className="flex items-center gap-2"><span className="text-xs text-muted-foreground max-sm:hidden">Demo scenario</span>
                <Segmented label="Demo scenario" size="sm" value={demo.data.after ? "later" : "today"} onChange={(v) => setDemo.mutate(v === "later")}
                  options={[{ value: "today", label: "Today" }, { value: "later", label: `After ${fmt.date(demo.data.endsAt, { day: "numeric", month: "short" })}` }]} />
              </div>
            )}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {enabled.map((m) => {
              const a = accountOf(m.id);
              if (!a) return (
                <Card key={m.id} pad="lg" className="flex items-start gap-3" role="region" aria-label={m.name}>
                  <PlatformIcon id={m.id} size="lg" />
                  <div className="min-w-0 flex-1"><div className="font-semibold">{m.name}</div><div className="text-sm text-muted-foreground">{m.requirements}</div>{browserOnly(m) && <div className="mt-1 text-xs text-muted-foreground">{t.connect.viaBrowser}</div>}<Badge className="mt-2" dot>Not connected</Badge></div>
                  <Button onClick={() => flow.open(m.id)} loading={flow.pending === m.id}><Plug aria-hidden />Connect</Button>
                </Card>
              );
              const viaBrowser = a.link === "browser";
              const left = a.health === "needs_reconnect" ? 0 : daysLeft(a.tokenExpiresAt, fmt.nowWall);
              const need = (posts.data ?? []).filter((p) => p.platforms.includes(m.id) && ["scheduled", "approved", "reconnect"].includes(p.status) && p.scheduledAt >= (a.health === "needs_reconnect" ? fmt.nowWall : a.tokenExpiresAt));
              const mode = ws.data.modes[m.id] ?? "approval";
              return (
                <Card key={m.id} pad="none" className="overflow-hidden" role="region" aria-label={m.name}>
                  {a.health !== "connected" && (
                    <div className={cn("flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm font-semibold", a.health === "expiring" ? "bg-warn-tint text-warn-ink" : "bg-danger-tint text-danger-ink")}>
                      {a.health === "expiring" ? <AlertTriangle className="size-4" aria-hidden /> : <Link2Off className="size-4" aria-hidden />}
                      <span className="flex-1">{a.health === "expiring" ? `Access ends ${inSentence(fmt.when(a.tokenExpiresAt))}` : "Disconnected. Posts are on hold"}</span>
                      <Button size="sm" onClick={() => flow.open(m.id, true)}>Reconnect</Button>
                    </div>
                  )}
                  <div className="flex flex-col gap-4 p-5">
                    <div className="flex items-center gap-3">
                      <PlatformIcon id={m.id} size="lg" />
                      <div className="min-w-0 flex-1"><div className="font-semibold">{m.name}</div><div className="text-xs text-muted-foreground">{m.accountLabels ? a.accountType : m.accountLabel}</div></div>
                      {a.health === "connected" ? <Badge tone="ok" dot>Connected</Badge> : a.health === "expiring" ? <Badge tone="warn" dot>Ends in {left} day{left === 1 ? "" : "s"}</Badge> : <Badge tone="danger" dot>Needs reconnect</Badge>}
                    </div>
                    <div className="flex items-center gap-2.5 rounded-md bg-sunken p-2.5">
                      <WorkspaceLogo initials={ws.data.initials} color={ws.data.color} size="sm" />
                      <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{a.name}</div><div className="truncate text-xs text-muted-foreground">{a.handle}</div></div>
                    </div>
                    <dl className="grid grid-cols-3 gap-3 text-sm">
                      <div><dt className="text-xs text-muted-foreground">Followers</dt><dd className="font-semibold tabular-nums">{viaBrowser && !a.followers ? <><span aria-hidden>–</span><span className="sr-only">Not known</span></> : fmt.number(a.followers)}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">Last post</dt><dd className="font-semibold">{a.lastPostAt ? fmt.when(a.lastPostAt) : "Not yet"}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">Posting mode</dt><dd><Link href="/app/automation" className="hover:underline"><Badge tone={mode === "autopilot" ? "ai" : "brand"}>{mode === "autopilot" ? "Autopilot" : "Approval"}</Badge></Link></dd></div>
                    </dl>
                    {viaBrowser ? <p className="text-xs text-muted-foreground">{t.linkedVia}</p> : <div>
                      <div className="flex justify-between text-xs"><span className="text-muted-foreground">Access</span><b className={cn("tabular-nums", a.health === "connected" ? "text-ink-2" : a.health === "expiring" ? "text-warn-ink" : "text-danger-ink")}>{a.health === "needs_reconnect" ? "Ended" : `${left} of ${TOKEN_DAYS} days left`}</b></div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-label={`${m.name} access left`} aria-valuemin={0} aria-valuemax={TOKEN_DAYS} aria-valuenow={left}>
                        <span className={cn("block h-full rounded-full", a.health === "connected" ? "bg-ok" : a.health === "expiring" ? "bg-warn" : "bg-danger")} style={{ width: `${Math.max(2, (left / TOKEN_DAYS) * 100)}%` }} />
                      </div>
                      {a.health !== "connected" && <p className={cn("mt-2 text-xs", a.health === "expiring" ? "text-warn-ink" : "text-danger-ink")}>{need.length} upcoming post{need.length === 1 ? "" : "s"} need{need.length === 1 ? "s" : ""} this.</p>}
                    </div>}
                  </div>
                  <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2.5">
                    {a.health === "connected" && !viaBrowser && <Button size="sm" variant="ghost" onClick={() => flow.open(m.id, true)}><RefreshCw aria-hidden />Refresh access</Button>}
                    <Button size="icon-sm" variant="quiet" aria-label={`Disconnect ${m.name}`} onClick={() => setDisc(a)}><Unplug aria-hidden /></Button>
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      {!accounts.isError && <BrowserRouteSection />}

      {soon.length > 0 && !accounts.isError && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-line-strong px-4 py-3">
          <span className="text-sm text-muted-foreground">Coming soon</span>
          <span className="flex flex-1 flex-wrap gap-1.5">{soon.map((s) => <Badge key={s.id}><PlatformIcon id={s.id} />{s.name}</Badge>)}</span>
          <Button size="sm" variant="ghost" disabled={!!notified.data} loading={notify.isPending} onClick={() => notify.mutate()}><Bell aria-hidden />{notified.data ? "You're on the list" : "Notify me"}</Button>
        </div>
      )}

      <Dialog open={picker} onOpenChange={setPicker}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader><DialogTitle>Connect an account</DialogTitle><DialogDescription>Pick a platform. We never ask for your password.</DialogDescription></DialogHeader>
          <div className="flex flex-col gap-2">
            {registry.list().map((m) => m.status === "enabled" ? (
              <button key={m.id} type="button" onClick={() => { setPicker(false); flow.open(m.id, !!accountOf(m.id)); }} className="flex items-center gap-3 rounded-lg border border-line p-3 text-left hover:border-line-strong">
                <PlatformIcon id={m.id} size="md" /><span className="min-w-0 flex-1"><b className="text-sm">{m.name}</b><span className="block truncate text-xs text-muted-foreground">{m.requirements}</span></span>
                {accountOf(m.id) ? <Badge tone="ok">Connected</Badge> : <ChevronRight className="size-4" aria-hidden />}
              </button>
            ) : (
              <div key={m.id} className="flex items-center gap-3 rounded-lg border border-line p-3 opacity-60" aria-disabled="true">
                <PlatformIcon id={m.id} size="md" /><b className="flex-1 text-sm">{m.name}</b><Badge>Coming soon</Badge>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!disc} onOpenChange={(o) => !o && setDisc(null)}>
        <DialogContent className="sm:max-w-[440px]">
          {disc && fmt && (() => {
            const name = registry.manifest(disc.platform).name;
            const n = (posts.data ?? []).filter((p) => p.platforms.includes(disc.platform) && ["scheduled", "approved"].includes(p.status) && p.scheduledAt >= fmt.nowWall).length;
            return (
              <>
                <DialogHeader><DialogTitle>Disconnect {name}?</DialogTitle><DialogDescription>{BRAND.name} will stop posting to {disc.name}. {n} upcoming post{n === 1 ? "" : "s"} will wait until you connect again.</DialogDescription></DialogHeader>
                <Alert tone="warn" icon={<AlertTriangle />}>Your drafts, plan and results stay in {BRAND.name}. You can reconnect later.</Alert>
                <DialogFooter><Button variant="ghost" onClick={() => setDisc(null)}>Keep connected</Button><Button variant="danger" loading={disconnect.isPending} onClick={() => disconnect.mutate(disc.id)}>Disconnect</Button></DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
      {flow.dialog}
    </div>
  );
}
