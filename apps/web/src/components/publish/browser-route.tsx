"use client";
/* (X1) How ContentBee posts (Settings → Accounts): the official connection or the owner's own browser through the
   ContentBee extension. The browser route needs a one-time risk notice; then the owner installs the extension (the
   guide), pairs it with a code, and picks the Pages and accounts it found. Browsers show online / last seen and can be
   disconnected; browser posting can be paused. Every text comes from the browser text catalogue (shared, by language);
   platform names come from the registry.
   (LI1) The browsers' list shows the platforms whose notice was accepted. One with a notice of its own shows only while
   an account of it is connected: a new connection goes through that notice first (Connected accounts → Connect,
   components/platform/browser-connect.tsx). A browser paired there still needs this card's notice for the others. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Puzzle, Copy, MonitorSmartphone, Pause, Play, Search, ShieldCheck, Unplug } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { api } from "@/lib/api";
import { qk, useCan, useRegionFmt, useWorkspace } from "@/lib/api/hooks";
import type { BrowserStatus } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { accountLabelFor, browserOnly, mayLookAt, platformRoute, riskPlatformNames } from "@contentbee/shared/rules/browser-route";
import { browserTexts, fill } from "@contentbee/shared/rules/browser-texts";

export function BrowserRouteSection() {
  const qc = useQueryClient();
  const ws = useWorkspace();
  const fmt = useRegionFmt();
  const owner = useCan("manage");
  const lang = ws.data?.languages?.default;
  const t = browserTexts(lang);
  const [shown, setCode] = useState<{ code: string; expiresAt: string; before: number } | null>(null);
  const [risk, setRisk] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [guide, setGuide] = useState(false);
  const [disc, setDisc] = useState<BrowserStatus["devices"][number] | null>(null);
  const status = useQuery({ queryKey: qk.browser, queryFn: api.browser.status, refetchInterval: (q) => (shown && (q.state.data?.devices.length ?? 0) <= shown.before ? 2000 : 30_000) });
  const s = status.data;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.browser });
    void qc.invalidateQueries({ queryKey: qk.accounts });
  };
  const fail = (e: Error) => toast.error(e.message);
  const setRoute = useMutation({
    mutationFn: (i: { route: "api" | "browser" | null; understood?: boolean }) => api.browser.setRoute(i),
    onSuccess: () => { setRisk(false); refresh(); },
    onError: fail,
  });
  const pair = useMutation({ mutationFn: api.browser.pairCode, onSuccess: (c) => { setCode({ ...c, before: status.data?.devices.length ?? 0 }); refresh(); }, onError: fail });
  const pause = useMutation({ mutationFn: (p: boolean) => api.browser.pause(p), onSuccess: refresh, onError: fail });
  const scan = useMutation({ mutationFn: () => api.browser.scan(), onSuccess: () => { toast(t.scanned); setTimeout(refresh, 3000); }, onError: fail });
  const link = useMutation({ mutationFn: (c: { platform: PlatformId; externalId: string }) => api.browser.link(c), onSuccess: refresh, onError: fail });
  const disconnect = useMutation({ mutationFn: (id: string) => api.browser.disconnect(id), onSuccess: () => { setDisc(null); refresh(); }, onError: fail });

  // a code is shown and a new browser appeared: the pairing worked, the code is gone
  const code = shown && (s?.devices.length ?? 0) <= shown.before ? shown : null;

  if (!s || !fmt) return null;
  const devices = s.devices;
  const name = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);
  const linkedOn = (p: string) => !!s.health.find((h) => h.platform === p)?.accountId;
  const openRisk = () => { setUnderstood(false); setRisk(true); };
  // (LI1) a platform's own notice is enough to pair a browser for it; posting everything from the browser needs this one
  const mayPair = !!s.ackAt || (s.route === "api" && Object.keys(s.notices).length > 0);
  const askCode = () => { if (mayPair) pair.mutate(); else openRisk(); };
  const here = s.platforms.filter((p) => mayLookAt(p, { browserAckAt: s.ackAt, platformNotices: s.notices, connected: s.platforms.filter(linkedOn) }));
  const always = s.route === "api" ? s.platforms.filter((p) => linkedOn(p) && browserOnly(registry.manifest(p))) : [];
  const named = (text: string) => fill(text, { platforms: riskPlatformNames(lang) });

  return (
    <div className="flex flex-col gap-3">
      <Card pad="lg" className="flex flex-col gap-4" role="region" aria-labelledby="route-h">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="route-h" className="text-[17px] font-semibold">{t.routeTitle}</h2>
            <p className="text-sm text-muted-foreground">{s.route === "browser" ? t.routeBrowserHelp : t.routeApiHelp}{always.length > 0 && ` ${fill(t.alwaysBrowser, { platforms: new Intl.ListFormat(lang ?? "en", { type: "conjunction" }).format(always.map(name)) })}`}</p>
          </div>
          {/* only the owner chooses (`owner` is false until the role is known) */}
          <Segmented className="max-w-full flex-wrap" label={t.routeTitle} value={s.route} disabled={!owner} onChange={(v) => {
            if (v === "browser" && !s.ackAt) { openRisk(); return; }
            setRoute.mutate({ route: v as "api" | "browser" });
          }} options={[{ value: "api", label: t.routeApi }, { value: "browser", label: t.routeBrowser }]} />
        </div>
        {s.switchedOff && <Alert tone="warn" icon={<AlertTriangle />}>{t.switchedOff}</Alert>}
        {(s.route === "browser" || always.length > 0) && s.paused && <Alert tone="warn" icon={<Pause />}>{t.pausedNote}</Alert>}

        {(s.route === "browser" || devices.length > 0) && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-semibold"><MonitorSmartphone className="size-4" aria-hidden />{t.devicesTitle} <Badge>{devices.length}</Badge></h3>
              {owner && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setGuide(true)}><Puzzle aria-hidden />{t.connectTitle}</Button>
                  {devices.length > 0 && here.length > 0 && <Button size="sm" variant="ghost" loading={scan.isPending} onClick={() => scan.mutate()}><Search aria-hidden />{t.scan}</Button>}
                  {devices.length > 0 && <Button size="sm" variant="ghost" loading={pause.isPending} onClick={() => pause.mutate(!s.paused)}>{s.paused ? <Play aria-hidden /> : <Pause aria-hidden />}{s.paused ? t.resume : t.pause}</Button>}
                </div>
              )}
            </div>
            {devices.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.noDevices}</p>
            ) : (
              <ul className="flex flex-col gap-2" aria-label={t.devicesTitle}>
                {devices.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-md bg-sunken p-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">{d.name}</div>
                      <div className="text-xs text-muted-foreground">{d.online ? t.online : `${t.offline}${d.lastSeenAt ? ` · ${t.lastSeen} ${fmt.when(d.lastSeenAt)}` : ""}`} · v{d.extVersion}</div>
                      {d.outdated && <div className="text-xs text-warn-ink">{fill(t.outdated, { min: s.minVersion })}</div>}
                    </div>
                    <Badge tone={d.online ? "ok" : "neutral"} dot>{d.online ? t.online : t.offline}</Badge>
                    {owner && <Button size="icon-sm" variant="quiet" aria-label={`${t.disconnectDevice}: ${d.name}`} onClick={() => setDisc(d)}><Unplug aria-hidden /></Button>}
                  </li>
                ))}
              </ul>
            )}

            {s.route === "browser" && !s.ackAt && devices.length > 0 && (
              <Alert tone="brand" icon={<ShieldCheck />} action={owner && <Button size="sm" onClick={openRisk}>{t.riskOpen}</Button>}>{named(t.riskFirst)}</Alert>
            )}
            {devices.length > 0 && here.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="font-semibold">{t.candidatesTitle}</h3>
                {here.map((p) => {
                  const list = s.candidates.filter((c) => c.platform === p);
                  const h = s.health.find((x) => x.platform === p);
                  return (
                    <div key={p} className="flex flex-col gap-1.5" role="group" aria-label={name(p)}>
                      {list.length === 0 ? <p className="text-sm text-muted-foreground">{fill(t.candidatesEmpty, { platform: name(p) })}</p> : list.map((c) => (
                        <div key={c.id} className="flex items-center gap-3 rounded-md border border-line p-2.5">
                          <PlatformIcon id={c.platform} />
                          <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{c.name}</div>{(c.accountType || c.handle) && <div className="truncate text-xs text-muted-foreground">{c.accountType ? [accountLabelFor(registry.manifest(c.platform), c.accountType), c.handle].filter(Boolean).join(" · ") : `@${c.handle}`}</div>}</div>
                          {c.linked ? <Badge tone="ok">{t.linked}</Badge> : owner && <Button size="sm" loading={link.isPending && link.variables?.externalId === c.id} onClick={() => link.mutate({ platform: c.platform, externalId: c.id })}>{t.link}</Button>}
                        </div>
                      ))}
                      {h && h.state !== "noAccount" && platformRoute(p, s.route) === "browser" && <p className={h.state === "ok" ? "text-xs text-ok-ink" : "text-xs text-warn-ink"}>{name(p)}: {fill(t.health[h.state], { platform: name(p), account: list.find((c) => c.linked)?.name ?? name(p) })}</p>}
                    </div>
                  );
                })}
              </div>
            )}

            {owner && (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-line-strong p-3">
                {code ? (
                  <div className="flex flex-1 flex-wrap items-center gap-3">
                    <div><div className="text-xs text-muted-foreground">{t.codeLabel}</div><div className="font-mono text-xl font-semibold tracking-wider" data-testid="pair-code">{code.code}</div></div>
                    <Button size="icon-sm" variant="quiet" aria-label="Copy code" onClick={() => void navigator.clipboard?.writeText(code.code)}><Copy aria-hidden /></Button>
                    <p className="flex-1 text-xs text-muted-foreground">{t.codeHelp} {t.waitingForPair}</p>
                  </div>
                ) : (
                  <p className="flex-1 text-sm text-muted-foreground">{t.connectIntro}</p>
                )}
                <Button size="sm" loading={pair.isPending} onClick={askCode}>{t.newCode}</Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground"><ShieldCheck className="mr-1 inline size-3.5" aria-hidden /><Link href="/privacy/extension" className="underline">{t.privacyTitle}</Link></p>
          </>
        )}
      </Card>

      <Dialog open={risk} onOpenChange={setRisk}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader><DialogTitle>{t.riskTitle}</DialogTitle><DialogDescription>{named(t.riskBody[0])}</DialogDescription></DialogHeader>
          <div className="flex flex-col gap-2 text-sm">{t.riskBody.slice(1).map((p) => <p key={p}>{named(p)}</p>)}</div>
          <label className="flex items-start gap-2.5 text-sm font-semibold"><input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-0.5 size-4 accent-[var(--brand-600)]" />{t.riskCheckbox}</label>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRisk(false)}>Cancel</Button>
            <Button disabled={!understood} loading={setRoute.isPending} onClick={() => setRoute.mutate({ route: "browser", understood: true })}>{t.riskConfirm}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={guide} onOpenChange={setGuide}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[600px]">
          <DialogHeader><DialogTitle>{t.connectTitle}</DialogTitle><DialogDescription>{t.connectIntro}</DialogDescription></DialogHeader>
          <ol className="flex flex-col gap-3">
            {t.installSteps.map((st, i) => (
              <li key={st.title} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{st.title}</div>
                  <p className="text-sm text-muted-foreground">{st.body}</p>
                  {/* screenshot placeholder: the real picture goes to public/help/extension/<image> */}
                  <div className="mt-1.5 flex h-20 items-center justify-center rounded-md border border-dashed border-line text-xs text-muted-foreground" role="img" aria-label={`Screenshot: ${st.title}`} data-image={st.image}>{st.image}</div>
                </div>
              </li>
            ))}
          </ol>
          {/* (R0) keep the browser running with its windows closed and start it with the computer */}
          <section className="flex flex-col gap-2 rounded-md bg-sunken p-3.5" data-testid="keep-running" aria-labelledby="keep-running-title">
            <h3 id="keep-running-title" className="text-sm font-semibold">{t.keepRunningTitle}</h3>
            <p className="text-sm text-muted-foreground">{t.keepRunningIntro}</p>
            <ul className="flex flex-col gap-2">
              {t.keepRunningSteps.map((st) => (
                <li key={st.title}><div className="text-sm font-semibold">{st.title}</div><p className="text-sm text-muted-foreground">{st.body}</p></li>
              ))}
            </ul>
          </section>
          <Alert tone="info">{t.debuggerNotice}</Alert>
          <Alert tone="info">{t.updateSteps}</Alert>
          <DialogFooter><Button onClick={() => { setGuide(false); askCode(); }}>{t.newCode}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!disc} onOpenChange={(o) => !o && setDisc(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader><DialogTitle>{t.disconnectDevice}?</DialogTitle><DialogDescription>{disc?.name}. {t.disconnectConfirm}</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="ghost" onClick={() => setDisc(null)}>Cancel</Button><Button variant="danger" loading={disconnect.isPending} onClick={() => disc && disconnect.mutate(disc.id)}>{t.disconnectDevice}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
