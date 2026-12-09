"use client";
/* Onboarding steps 4–7: connect accounts (official login, mock), Telegram, posting mode, first plan. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Check, Copy, Hand, LayoutDashboard, Link2, Lock, Play, Rocket, Send, ShieldOff, Sparkles, X } from "lucide-react";
import { cn } from "cn";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PlatformIcon, PlatformStack } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Logo } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, HexLoader } from "@/components/ui/states";
import { api, ApiError, type OAuthAccount } from "@/lib/api";
import { addDays } from "@/lib/region";
import { graphicArt, productArt } from "@/lib/product-art";
import { languages } from "@/markets/languages";
import { registry } from "@/platforms/registry";
import { FORMAT_LABEL, type PlatformId, type PlatformManifest } from "@/platforms/types";
import type { PlanItem, PublishMode } from "@/mocks/types";
import { useOb } from "./context";
import { StepHead } from "./steps-profile";

/** The account type hangs off another one (e.g. a professional account linked to a Page), from the manifest. */
const isLinkedType = (m: PlatformManifest) => m.accountTypes[0] !== "page";

/* ---------- step 4 · connect ---------- */
type OAStage = "go" | "allow" | "pick" | "done" | "denied";

export function StepConnect() {
  const { draft: d, set, owner } = useOb();
  const enabled = registry.enabled();
  const [oa, setOa] = useState<{ pid: PlatformId; stage: OAStage; state?: string; accounts: OAuthAccount[]; pick: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const start = useMutation({
    mutationFn: (pid: PlatformId) => api.accounts.connect(pid),
    onMutate: (pid) => setOa({ pid, stage: "go", accounts: [], pick: 0 }),
    onSuccess: (res, pid) => {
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
    onError: (e) => setOa((o) => (o ? { ...o, stage: e instanceof ApiError && e.code === "permission_denied" ? "denied" : "denied" } : o)),
  });
  const save = useMutation({
    mutationFn: (a: OAuthAccount) =>
      api.accounts.add({ platform: a.platform, name: a.name, handle: a.handle, accountType: registry.manifest(a.platform).accountLabel, followers: a.followers, tokenExpiresAt: (a.token.expiresAt ?? "").slice(0, 16) }),
    onSuccess: (_, a) => {
      set((cur) => ({ accounts: { ...cur.accounts, [a.platform]: { name: a.name, handle: a.handle, accountType: a.accountType, followers: a.followers, note: a.note } } }));
      setOa((o) => (o ? { ...o, stage: "done" } : o));
    },
  });

  const m = oa ? registry.manifest(oa.pid) : null;
  const left = enabled.find((p) => !d.accounts[p.id] && p.id !== oa?.pid);
  const guideAt = oa ? ({ go: 0, allow: 1, denied: 1, pick: 2, done: -1 } as const)[oa.stage] : -1;

  return (
    <>
      <StepHead step={4} name="Accounts" title="Connect where you post" lead="Log in on each platform's own page. We never see your password." />
      <div className="grid gap-3 md:grid-cols-2">
        {enabled.map((p) => {
          const a = d.accounts[p.id];
          return (
            <div key={p.id} className={cn("flex flex-col gap-3 rounded-lg border-[1.5px] border-line bg-surface p-[18px] transition-colors", a && "border-[color-mix(in_srgb,var(--ok)_50%,var(--line))] bg-[color-mix(in_srgb,var(--ok-tint)_40%,var(--surface))]")}>
              <div className="flex items-center gap-3">
                <PlatformIcon id={p.id} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="type-section-title">{p.name}</div>
                  <div className="type-micro text-muted-foreground">{p.requirements}</div>
                </div>
                {a && <Badge tone="ok" dot>Connected</Badge>}
              </div>
              {a ? (
                <div className="ob-fill flex items-center gap-2.5 rounded-md border border-line bg-surface p-2.5">
                  <PlatformIcon id={p.id} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{a.name}</div>
                    <div className="type-micro truncate text-muted-foreground">{a.note ?? `${p.name} ${p.accountLabel}`} · {new Intl.NumberFormat(undefined, { notation: "compact" }).format(a.followers)} followers</div>
                  </div>
                  <Button variant="quiet" size="sm" onClick={() => start.mutate(p.id)}>Change</Button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">{p.formats.map((f) => <Badge key={f}>{FORMAT_LABEL[f]}</Badge>)}</div>
                  <Button className="mt-auto" onClick={() => start.mutate(p.id)} loading={start.isPending && start.variables === p.id}>
                    <Link2 aria-hidden />
                    Connect {p.name}
                  </Button>
                </>
              )}
            </div>
          );
        })}
      </div>

      <Dialog open={!!oa} onOpenChange={(o) => !o && setOa(null)}>
        <DialogContent className="sm:max-w-[520px]">
          {oa && m && (
            <>
              <DialogHeader>
                <DialogTitle>{oa.stage === "done" ? "Connected" : `Connect ${m.name}`}</DialogTitle>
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
                  <p className="text-sm text-muted-foreground">{m.name} shows the {isLinkedType(m) ? "accounts" : `${m.accountLabel}s`} you manage. Pick the one ContentBee should post to. You can add more later.</p>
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
              {oa.stage === "done" && d.accounts[oa.pid] && (
                <div className="pt-2 pb-1 text-center" role="status">
                  <div className="ob-pop mx-auto mb-3 grid size-16 place-items-center rounded-full bg-ok text-white"><Check className="size-[30px]" strokeWidth={2.8} aria-hidden /></div>
                  <div className="type-section-title">{d.accounts[oa.pid]?.name} is connected</div>
                  <p className="mt-1 text-sm text-muted-foreground">ContentBee can now post here when you say so.</p>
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
                {oa.stage === "go" && <Button variant="ghost" onClick={() => setOa(null)}>Cancel</Button>}
                {oa.stage === "allow" && (
                  <>
                    <Button variant="ghost" onClick={() => oa.state && finish.mutate({ pid: oa.pid, state: oa.state, code: "denied" })} disabled={finish.isPending}>Cancel</Button>
                    <Button variant="ink" onClick={() => oa.state && finish.mutate({ pid: oa.pid, state: oa.state, code: "ok" })} loading={finish.isPending}>Allow</Button>
                  </>
                )}
                {oa.stage === "pick" && (
                  <>
                    <Button variant="ghost" onClick={() => start.mutate(oa.pid)}>Back</Button>
                    <Button onClick={() => oa.accounts[oa.pick] && save.mutate(oa.accounts[oa.pick])} loading={save.isPending} disabled={!oa.accounts.length}>Connect this one</Button>
                  </>
                )}
                {oa.stage === "done" &&
                  (left ? (
                    <>
                      <Button variant="ghost" onClick={() => setOa(null)}>Done</Button>
                      <Button onClick={() => start.mutate(left.id)}>Connect {left.name} next</Button>
                    </>
                  ) : (
                    <Button onClick={() => setOa(null)}>Done</Button>
                  ))}
                {oa.stage === "denied" && (
                  <>
                    <Button variant="ghost" onClick={() => setOa(null)}>Close</Button>
                    <Button variant="ink" onClick={() => start.mutate(oa.pid)}>Try again</Button>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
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

/* ---------- step 5 · Telegram ---------- */
function qrSvg(seed: number) {
  const n = 25, cell = 4;
  let r = seed;
  const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  let rects = "";
  const finder = (x: number, y: number) =>
    `<rect x="${x * cell}" y="${y * cell}" width="${7 * cell}" height="${7 * cell}" fill="#1A1712"/><rect x="${(x + 1) * cell}" y="${(y + 1) * cell}" width="${5 * cell}" height="${5 * cell}" fill="#fff"/><rect x="${(x + 2) * cell}" y="${(y + 2) * cell}" width="${3 * cell}" height="${3 * cell}" fill="#1A1712"/>`;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const inF = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
      const mid = x > 9 && x < 15 && y > 9 && y < 15;
      if (!inF && !mid && rnd() > 0.52) rects += `<rect x="${x * cell}" y="${y * cell}" width="${cell}" height="${cell}" fill="#1A1712"/>`;
    }
  return `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n * cell} ${n * cell}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/>${rects}${finder(0, 0)}${finder(n - 7, 0)}${finder(0, n - 7)}</svg>`)}`;
}

export function StepTelegram() {
  const { data, draft: d, set, owner } = useOb();
  const first = owner?.name.split(" ")[0] ?? "";
  const link = () => {
    set({ telegram: true });
    toast("Telegram linked", { icon: <Send className="size-4" /> });
  };
  // demo: Telegram answers by itself after a few seconds
  useEffect(() => {
    if (d.telegram) return;
    const t = window.setTimeout(() => {
      set({ telegram: true });
      toast("Telegram linked", { icon: <Send className="size-4" /> });
    }, 5000);
    return () => window.clearTimeout(t);
  }, [d.telegram, set]);
  const seed = data.telegramCode.split("").reduce((a, c) => a + c.charCodeAt(0), 0);

  return (
    <>
      <StepHead step={5} name="Telegram" title="Approve posts from your phone" lead="Each post comes to Telegram first. Tap ✅ to approve." />
      <div className="grid items-start gap-7 md:grid-cols-[220px_minmax(0,1fr)]">
        <div className="flex flex-col items-center gap-3">
          <div className="relative w-[200px] rounded-lg border border-line bg-white p-3.5 shadow-sm md:w-[220px]">
            {/* eslint-disable-next-line @next/next/no-img-element -- generated QR picture (demo) */}
            <img src={qrSvg(seed)} alt="QR code that opens the ContentBee bot in Telegram" className="h-auto w-full" />
            <span aria-hidden className="hex-clip absolute top-1/2 left-1/2 grid h-11 w-10 -translate-1/2 place-items-center bg-brand text-brand-on"><Sparkles className="size-4" /></span>
          </div>
          <span className="type-micro text-muted-foreground">Scan with your phone camera</span>
        </div>
        <div className="flex flex-col gap-4">
          <ol className="flex flex-col gap-2.5 text-sm">
            {["Scan the code, or tap Open Telegram on this phone.", "Press Start in the ContentBee chat.", "If asked, send this one-time code:"].map((t, i) => (
              <li key={t} className="flex items-start gap-2.5">
                <span aria-hidden className="grid size-[22px] shrink-0 place-items-center rounded-full bg-sunken text-xs font-bold">{i + 1}</span>
                {t}
              </li>
            ))}
          </ol>
          <div className="flex items-center gap-3 rounded-md border border-line bg-sunken px-3.5 py-3">
            <b className="font-display text-[26px] leading-none tracking-[.08em]">{data.telegramCode}</b>
            <span className="type-micro flex-1 text-muted-foreground">Works for 10 minutes</span>
            <Button
              variant="quiet"
              size="sm"
              onClick={() => {
                void navigator.clipboard?.writeText(data.telegramCode).catch(() => {});
                toast("Code copied", { icon: <Copy className="size-4" /> });
              }}
            >
              <Copy aria-hidden />
              Copy
            </Button>
          </div>
          {d.telegram ? (
            <div className="ob-fill rounded-lg border border-[color-mix(in_srgb,var(--ok)_35%,var(--line))] bg-[color-mix(in_srgb,var(--ok-tint)_60%,var(--surface))] p-4" role="status">
              <div className="flex items-center gap-3">
                <span className="ob-pop grid size-10 place-items-center rounded-full bg-ok text-white"><Check className="size-5" strokeWidth={2.8} aria-hidden /></span>
                <div>
                  <div className="type-card-title">Telegram linked ✓</div>
                  <div className="type-micro text-muted-foreground">{owner?.name} · approvals and daily reports go here</div>
                </div>
              </div>
              <div className="mt-3 rounded-[12px_12px_12px_4px] bg-surface px-3 py-2 text-[13px]">🐝 Hi {first}! I&apos;m your ContentBee assistant. I&apos;ll send each new post here for your OK.</div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-3">
                <Button asChild>
                  <Link href="/app/telegram" target="_blank" rel="noopener">
                    <Send aria-hidden />
                    Open Telegram
                  </Link>
                </Button>
                <Button variant="ghost" onClick={link}>
                  <Check aria-hidden />
                  I&apos;ve sent the code
                </Button>
              </div>
              <div className="flex items-center gap-2.5 rounded-md border border-dashed border-line-strong px-3.5 py-3 text-sm text-ink-2" role="status">
                <span className="live-dot info" aria-hidden />
                Waiting for your message in Telegram…
                <span className="type-micro ml-auto whitespace-nowrap text-muted-foreground max-md:hidden">checks every 2 s</span>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/* ---------- step 6 · mode ---------- */
export function StepMode() {
  const { draft: d, set } = useOb();
  const enabled = registry.enabled();
  const all = enabled.map((p) => d.modes[p.id] ?? "approval");
  const overall: PublishMode | null = all.every((m) => m === "autopilot") ? "autopilot" : all.every((m) => m === "approval") ? "approval" : null;
  const setAll = (m: PublishMode) => set({ modes: Object.fromEntries(enabled.map((p) => [p.id, m])) });
  // Approval is the recommended starting point; it is shown as chosen, so it is stored as chosen.
  useEffect(() => {
    set((cur) => (Object.keys(cur.modes).length ? {} : { modes: Object.fromEntries(registry.enabled().map((p) => [p.id, "approval" as PublishMode])) }));
  }, [set]);
  const cards = [
    { mode: "approval" as const, icon: <Hand />, badge: <Badge tone="brand">Recommended</Badge>, title: "Approval", lead: "Nothing goes out without your OK.", points: ["Every post comes to you first", "Approve in one tap"] },
    { mode: "autopilot" as const, icon: <Rocket />, badge: <Badge tone="ai">For busy days</Badge>, title: "Autopilot", lead: "Good posts go out by themselves.", points: ["Only posts that pass the quality check", "A daily report on Telegram"] },
  ];
  return (
    <>
      <StepHead step={6} name="Mode" title="How much should ContentBee do alone?" lead="You can change this any time." />
      <div className="grid gap-3.5 md:grid-cols-2" role="radiogroup" aria-label="Posting mode">
        {cards.map((c) => {
          const on = overall === c.mode;
          return (
            <button key={c.mode} type="button" role="radio" aria-checked={on} onClick={() => setAll(c.mode)} className={cn("flex flex-col gap-2.5 rounded-lg border border-line bg-surface p-[22px] text-left transition-colors duration-(--d-fast) hover:border-line-strong md:min-h-[230px]", on && "border-brand bg-brand-tint")}>
              <span className="flex items-center justify-between">
                <span className={cn("grid size-11 place-items-center rounded-[13px] bg-sunken [&_svg]:size-5", on && "bg-brand text-brand-on")}>{c.icon}</span>
                {c.badge}
              </span>
              <span>
                <span className="type-section-title block">{c.title}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{c.lead}</span>
              </span>
              <ul className="mt-1 flex flex-col gap-1.5 text-[13px] text-ink-2">
                {c.points.map((t) => <li key={t} className="flex items-start gap-2"><Check className="mt-0.5 size-[15px] shrink-0 text-ok" aria-hidden />{t}</li>)}
              </ul>
            </button>
          );
        })}
      </div>
      <div className="mt-4 rounded-md bg-sunken p-3.5">
        <div className="mb-1 text-sm font-semibold">Per platform</div>
        {enabled.map((p) => (
          <div key={p.id} className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
            <PlatformIcon id={p.id} size="md" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{p.name}</div>
              <div className="type-micro truncate text-muted-foreground">{d.accounts[p.id]?.name ?? "Not connected yet"}</div>
            </div>
            <Segmented
              label={`${p.name} posting mode`}
              size="sm"
              value={d.modes[p.id] ?? "approval"}
              onChange={(v) => set((cur) => ({ modes: { ...cur.modes, [p.id]: v } }))}
              options={[{ value: "approval", label: "Approval" }, { value: "autopilot", label: "Autopilot" }]}
            />
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------- step 7 · first plan ---------- */
const STEP_MS = 1600;

export function StepPlan({ onDone }: { onDone: () => void }) {
  const { draft: d, region, fmt } = useOb();
  const [tick, setTick] = useState(0);
  const qc = useQueryClient();
  const plan = useQuery({ queryKey: ["onboarding", "plan"], queryFn: () => api.onboarding.firstPlan(d), retry: false, staleTime: Infinity, gcTime: 0 });
  const finish = useMutation({
    mutationFn: () => api.onboarding.finish(d),
    onSuccess: () => {
      // the workspace, products, members and accounts all changed
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "onboarding" || q.queryKey.length === 1 });
      onDone();
    },
  });
  const { mutate: finishSetup } = finish;
  const langNames = d.captions.map((c) => (languages.has(c) ? languages.get(c).name : c));
  const steps: [string, string][] = [
    ["Researching", `What shoppers in ${region.country} want this week`],
    ["Planning", "7 days, best times for your audience"],
    ["Writing", `Captions in ${new Intl.ListFormat("en", { type: "conjunction" }).format(langNames)}`],
    ["Designing", "Images from your product photos"],
  ];
  useEffect(() => {
    if (tick >= steps.length) return;
    const t = window.setTimeout(() => setTick((x) => x + 1), STEP_MS);
    return () => window.clearTimeout(t);
  }, [tick, steps.length]);
  const ready = tick >= steps.length && plan.isSuccess;
  useEffect(() => {
    if (ready) finishSetup();
  }, [ready, finishSetup]);

  if (plan.isError)
    return (
      <div className="relative py-6 text-center">
        <ErrorState title="Your plan isn't ready" body={plan.error.message} onRetry={() => { setTick(0); void plan.refetch(); }} />
      </div>
    );

  if (!ready)
    return (
      <div className="relative px-0 pt-6 pb-2 text-center" aria-live="polite">
        <div aria-hidden className="pointer-events-none absolute -top-16 left-1/2 h-80 w-[620px] max-w-full -translate-x-1/2 rounded-full opacity-[.22] blur-[90px] dark:opacity-[.14]" style={{ background: "var(--dawn)" }} />
        <div className="relative">
          <HexLoader className="mx-auto mt-3 mb-6 scale-[1.35]" label="Making your plan" />
          <span className="type-eyebrow block">Step 7 of 7 · First plan</span>
          <h1 className="type-h2 mt-2">Your first plan is being made</h1>
          <p className="mt-2 text-muted-foreground">About {Math.round((steps.length * STEP_MS) / 1000)} seconds.</p>
          <ol className="mx-auto mt-6 flex max-w-[420px] flex-col gap-2.5 rounded-lg border border-line bg-surface px-5 py-[18px] text-left shadow-sm">
            {steps.map(([t, desc], i) => (
              <li key={t} className={cn("flex items-center gap-2.5 text-sm", i > tick && "text-muted-foreground", i === tick && "font-semibold")}>
                <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] border-line-strong", i < tick && "border-ok bg-ok text-white", i === tick && "animate-pulse border-brand bg-brand-tint")}>
                  {i < tick && <Check className="size-3" strokeWidth={3} aria-hidden />}
                </span>
                {t}
                <span className="ml-auto text-xs font-normal text-muted-foreground max-md:hidden">{desc}</span>
                {i < tick && <span className="sr-only">done</span>}
              </li>
            ))}
          </ol>
          <div className="mx-auto mt-4 h-1.5 max-w-[420px] overflow-hidden rounded-full bg-sunken">
            <span className="block h-full rounded-full transition-[width] duration-[1600ms] ease-linear" style={{ width: `${Math.max(4, (tick / steps.length) * 100)}%`, background: "var(--dawn)" }} />
          </div>
          <div className="mt-8 grid grid-cols-7 gap-2 opacity-80" aria-hidden>
            {Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-16 md:h-[120px]" />)}
          </div>
        </div>
      </div>
    );

  const list = plan.data;
  const status = Object.values(d.modes).every((m) => m === "autopilot") && Object.keys(d.modes).length ? "scheduled" : "review";
  const days = Array.from({ length: 7 }, (_, i) => addDays(fmt.today, i));
  const platforms = new Set(list.flatMap((p) => p.platforms));
  return (
    <div className="relative pt-6 pb-2 text-center">
      <div aria-hidden className="pointer-events-none absolute -top-16 left-1/2 h-80 w-[620px] max-w-full -translate-x-1/2 rounded-full opacity-[.22] blur-[90px] dark:opacity-[.14]" style={{ background: "var(--dawn)" }} />
      <div className="relative">
        <Badge tone="ok" dot>Plan ready</Badge>
        <h1 className="type-h2 mt-3">Your first week is ready</h1>
        <p className="mt-2 text-muted-foreground">
          {list.length} posts for {fmt.date(days[0], { day: "numeric", month: "short" })} – {fmt.date(days[6], { day: "numeric", month: "short" })}.{" "}
          {status === "review" ? "Each one comes to you on Telegram a day before it goes out." : "Posts that pass the quality check will go out by themselves."}
        </p>
        <div className="mt-4.5 flex flex-wrap justify-center gap-2.5">
          {[[list.length, "posts planned"], [platforms.size, platforms.size === 1 ? "platform" : "platforms"], [d.captions.length, d.captions.length === 1 ? "language" : "languages"], [list.filter((p) => p.format === "reel").length, "reels"]].map(([n, l]) => (
            <div key={String(l)} className="min-w-0 flex-[1_1_40%] rounded-md bg-sunken px-4 py-2.5 text-left md:min-w-[120px] md:flex-none">
              <b className="block font-display text-2xl leading-tight tabular-nums">{n}</b>
              <span className="type-micro text-muted-foreground">{l}</span>
            </div>
          ))}
        </div>
        <div className="mt-7 grid gap-2 text-left md:grid-cols-7" data-testid="first-week">
          {days.map((day, i) => {
            const ps = list.filter((p) => p.scheduledAt.startsWith(day));
            return (
              <div key={day} className="ob-col grid grid-cols-[40px_minmax(0,1fr)] items-start gap-2 rounded-md bg-sunken p-2 md:flex md:min-h-[180px] md:flex-col md:gap-1.5" style={{ ["--i" as string]: i }}>
                <div className="flex flex-col gap-0.5 px-1 pt-1 md:flex-row md:items-baseline md:gap-1.5 md:pt-0.5 md:pb-1">
                  <span className="type-micro text-muted-foreground">{fmt.weekday(day)}</span>
                  <b className="font-display text-lg leading-none">{fmt.dayNumber(day)}</b>
                </div>
                <div className="flex snap-x gap-1.5 overflow-x-auto md:flex-col md:overflow-visible">
                  {ps.map((p) => <MiniPost key={p.id} p={p} status={status} time={fmt.time(p.scheduledAt)} />)}
                </div>
              </div>
            );
          })}
        </div>
        {finish.isError && <p className="mt-4 text-sm text-danger-ink">We couldn&apos;t save your setup. <button className="underline" onClick={() => finish.mutate()}>Try again</button></p>}
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button asChild size="xl">
            <Link href="/app"><LayoutDashboard aria-hidden />Go to my dashboard</Link>
          </Button>
          <Button asChild size="xl" variant="ghost">
            <Link href="/app/calendar"><CalendarDays aria-hidden />See the full calendar</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function MiniPost({ p, status, time }: { p: PlanItem; status: "review" | "scheduled"; time: string }) {
  const src = p.product ? productArt({ id: p.id, color: p.product.color, shape: p.product.shape, tags: [] }) : graphicArt(p.title.split(":")[0]);
  return (
    <div className={cn("relative flex flex-[0_0_136px] snap-start flex-col overflow-hidden rounded-[10px] border border-line bg-surface shadow-xs md:flex-none", "before:absolute before:inset-x-0 before:top-0 before:h-[3px]", status === "review" ? "before:bg-brand" : "before:bg-info")}>
      <span className="relative block h-[58px] bg-sunken">
        {/* eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL */}
        <img src={src} alt="" className="size-full object-cover" />
        {p.format === "reel" && <span className="absolute right-1.5 bottom-1.5 grid size-[18px] place-items-center rounded-[5px] bg-black/55 text-white"><Play className="size-2.5" aria-label="Reel" /></span>}
      </span>
      <span className="flex flex-col gap-1 px-2 pt-1.5 pb-2">
        <span className="type-micro flex items-center justify-between text-muted-foreground tabular-nums">{time}<PlatformStack ids={p.platforms} size="sm" /></span>
        <span className="line-clamp-2 text-xs leading-[15px] font-semibold">{p.title}</span>
      </span>
    </div>
  );
}
