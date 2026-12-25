"use client";
/* Scenario dev panel (specs/frontend/mock-data.md): drive the demo without a backend.
   Shown in development and in demo builds (NEXT_PUBLIC_DEMO=1). Never part of the real product. */
import { useQueryClient, type Query } from "@tanstack/react-query";
import { FastForward, FlaskConical, Hourglass, RotateCcw, TriangleExclamationPoint, Unplug } from "lucide-react";
import { useTheme } from "next-themes";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api";
import { useClock, useMe, useMembers, useWorkspace } from "@/lib/api/hooks";
import { roleLabel } from "@contentbee/shared/rules/roles";
import { BRAND_PRESETS } from "@/lib/brand";
import { formatLongDate, formatTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { advanceToNextPublish, expireToken, failNextPublish, failNextRender, resetDemo, unconfirmFailed, missFailedForBrowser, remindBrowserOffline, readTrendPage, stopTrendsCheckpoint, readInsightsNow, stopInsightsCheckpoint, runTrendCheckNow, newCommentArrives, rhythmDrops, postNeedsPhoto, photoWrongShape, useScenario, type ForcedState, type ScenarioResult } from "@/mocks/scenario";
import { isPersistOn, setPersist } from "@/mocks/state";
import { adminDb } from "@/mocks/admin";
import { modeForArea, readApiModeEnv } from "@/lib/api/real/mode";
import { registry } from "@contentbee/shared/platforms/registry";
import { browserOnly } from "@contentbee/shared/rules/browser-route";
import { useBrand } from "@/stores/brand";

export const SHOW_SCENARIO_PANEL = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_DEMO === "1";

/** Shell data (workspace, counts, notifications) is never forced, so it isn't reset when the forced state changes. */
const isShellQuery = (q: Query) => {
  const [k, sub] = q.queryKey as [string, unknown];
  return k === "clock" || k === "workspace" || k === "clients" || k === "me" || k === "notifications" || k === "system" || (k === "posts" && sub === "counts");
};

const FORCED: { value: ForcedState; label: string }[] = [
  { value: "default", label: "Normal" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "Error" },
];

export function ScenarioPanel() {
  if (!SHOW_SCENARIO_PANEL) return null;
  return <Panel />;
}

function Panel() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const { forced, setForced, slowVideo, setSlowVideo, delay, setDelay } = useScenario();
  const { base, check, setBase } = useBrand();
  const { resolvedTheme, setTheme } = useTheme();
  const ws = useWorkspace();
  const clock = useClock();
  const me = useMe();
  const members = useMembers();
  const [persist, setPersistState] = useState(false);
  // (AD1) in the admin area on the mock API: which staff member the demo is signed in as
  const adminDemo = usePathname()?.startsWith("/admin") && modeForArea("admin", readApiModeEnv()) === "mock";
  // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
  useEffect(() => setPersistState(isPersistOn()), []);

  const refreshAll = () => qc.invalidateQueries();
  const report = (r: ScenarioResult) => {
    if (r.ok) toast.success(r.message);
    else toast(r.message);
    refreshAll();
  };
  const changeForced = (s: ForcedState) => {
    setForced(s);
    qc.resetQueries({ predicate: (q) => !isShellQuery(q) });
  };

  const region = ws.data?.region;
  const nowLabel =
    region && clock.data
      ? `${formatLongDate(wallTimeToInstant(clock.data.wall, region.timezone), region)} · ${formatTime(wallTimeToInstant(clock.data.wall, region.timezone), region)}`
      : "…";
  // only an official login can expire
  const platforms = registry.enabled({ switches: ws.data?.features }).filter((p) => !browserOnly(p));

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open the scenario panel"
        className={cn(
          // on phones it sits above the tab bar and above a page's action bar (the editor's Save / Send), never on them
          "fixed bottom-[calc(136px+env(safe-area-inset-bottom))] left-3 z-40 grid size-10 place-items-center rounded-full border border-line bg-ink text-paper shadow-lg transition-transform hover:scale-105 md:bottom-4 md:left-auto md:right-4",
          forced !== "default" && "ring-2 ring-warn"
        )}
      >
        <FlaskConical className="size-[18px]" aria-hidden />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-[360px] gap-0 overflow-y-auto sm:max-w-[360px]">
          <SheetHeader className="border-b border-line">
            <SheetTitle className="type-section-title">Scenario panel</SheetTitle>
            <SheetDescription>Demo controls. Mock data only; nothing leaves this browser.</SheetDescription>
          </SheetHeader>

          <Section title="Demo clock">
            <p className="text-sm font-semibold tabular-nums" data-testid="demo-clock">
              {nowLabel}
            </p>
            <p className="type-micro text-muted-foreground">{region?.timezone}</p>
            <Button size="sm" variant="ghost" className="mt-2 w-full" onClick={async () => report(await advanceToNextPublish())}>
              <FastForward aria-hidden />
              Advance to next publish
            </Button>
          </Section>

          <Section title="Publishing">
            <div className="flex flex-col gap-2">
              <Button size="sm" variant="ghost" onClick={() => report(failNextPublish())}>
                <TriangleExclamationPoint aria-hidden />
                Fail the next publish
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(failNextRender())}>
                <TriangleExclamationPoint aria-hidden />
                Fail the next video render
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(unconfirmFailed())}>
                <TriangleExclamationPoint aria-hidden />
                Couldn&apos;t confirm the failed post
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(missFailedForBrowser())}>
                <TriangleExclamationPoint aria-hidden />
                No browser online for the failed post
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(remindBrowserOffline())}>
                <TriangleExclamationPoint aria-hidden />
                Remind: browser offline before a post
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(readTrendPage())}>
                <FlaskConical aria-hidden />
                Read a trend page now
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(stopTrendsCheckpoint())}>
                <TriangleExclamationPoint aria-hidden />
                Trend reading hits a checkpoint
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(readInsightsNow())}>
                <FlaskConical aria-hidden />
                Read the page&apos;s insights now
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(stopInsightsCheckpoint())}>
                <TriangleExclamationPoint aria-hidden />
                Insights reading hits a checkpoint
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(runTrendCheckNow())}>
                <FlaskConical aria-hidden />
                Run the trend check now
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(newCommentArrives())}>
                <FlaskConical aria-hidden />
                New comment arrives
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(rhythmDrops())}>
                <TriangleExclamationPoint aria-hidden />
                Rhythm drop
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(postNeedsPhoto())}>
                <FlaskConical aria-hidden />
                A post needs a photo
              </Button>
              <Button size="sm" variant="ghost" onClick={() => report(photoWrongShape())}>
                <TriangleExclamationPoint aria-hidden />
                A photo in the wrong shape
              </Button>
              {platforms.map((p) => (
                <Button key={p.id} size="sm" variant="ghost" onClick={() => report(expireToken(p.id))}>
                  <Unplug aria-hidden />
                  Expire the {p.name} login
                  <PlatformIcon id={p.id} className="ml-auto" />
                </Button>
              ))}
              <Row label="Slow video processing" htmlFor="sc-slow">
                <Switch id="sc-slow" checked={slowVideo} onCheckedChange={setSlowVideo} />
              </Row>
            </div>
          </Section>

          <Section title="This page's data">
            <div role="radiogroup" aria-label="Force a page state" className="grid grid-cols-4 gap-1 rounded-md border border-line bg-sunken p-[3px]">
              {FORCED.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={forced === f.value}
                  onClick={() => changeForced(f.value)}
                  className="h-[30px] rounded-[9px] text-[13px] font-medium text-muted-foreground aria-checked:bg-surface aria-checked:font-semibold aria-checked:text-ink aria-checked:shadow-xs"
                >
                  {f.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 type-micro text-muted-foreground">Clears when you go to another page.</p>
            <Row label="Fake network delay" htmlFor="sc-delay">
              <Switch id="sc-delay" checked={delay[1] > 0} onCheckedChange={(on) => setDelay(on ? [300, 1200] : [0, 0])} />
            </Row>
          </Section>

          <Section title="Brand colour">
            <div className="flex flex-wrap gap-2">
              {BRAND_PRESETS.map((p) => (
                <button
                  key={p.base}
                  type="button"
                  onClick={() => setBase(p.base)}
                  aria-pressed={base === p.base}
                  className="flex items-center gap-1.5 rounded-full border border-line-strong py-1 pr-2.5 pl-1 text-xs font-semibold aria-pressed:border-ink"
                >
                  <span aria-hidden className="size-5 rounded-full" style={{ background: p.base }} />
                  {p.name}
                </button>
              ))}
              <label className="flex items-center gap-1.5 rounded-full border border-line-strong py-1 pr-2.5 pl-1 text-xs font-semibold">
                <input type="color" value={base} onChange={(e) => setBase(e.target.value)} className="size-5 cursor-pointer rounded-full border-0 bg-transparent p-0" aria-label="Custom brand colour" />
                Custom
              </label>
            </div>
            {check.warnings.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 text-xs text-warn-ink">
                {check.warnings.map((w) => (
                  <li key={w}>⚠ {w}</li>
                ))}
              </ul>
            )}
            <Row label="Dark theme" htmlFor="sc-dark">
              <Switch id="sc-dark" checked={resolvedTheme === "dark"} onCheckedChange={(on) => setTheme(on ? "dark" : "light")} />
            </Row>
          </Section>

          {adminDemo && <AdminStaffSwitch onSwitched={() => qc.invalidateQueries({ queryKey: ["admin"] })} />}

          <Section title="Signed in as">
            <NativeSelect
              aria-label="Signed in as"
              value={me.data?.id ?? ""}
              onChange={async (e) => {
                try {
                  const m = await api.session.signInAs(e.target.value);
                  await qc.resetQueries();
                  toast.success(`Signed in as ${m.name} (${roleLabel(m.role)}).`);
                } catch (err) {
                  toast.error((err as Error).message);
                }
              }}
            >
              {(members.data ?? []).filter((m) => !m.invited).map((m) => (
                <option key={m.id} value={m.id}>{m.name} · {roleLabel(m.role)}</option>
              ))}
            </NativeSelect>
            <p className="mt-1.5 text-xs text-muted-foreground">Try the app as an approver, editor or viewer. The API refuses what their role can&apos;t do.</p>
          </Section>

          <Section title="Demo data">
            <Row label="Keep changes after reload" htmlFor="sc-persist">
              <Switch
                id="sc-persist"
                checked={persist}
                onCheckedChange={(on) => {
                  setPersist(on);
                  setPersistState(on);
                }}
              />
            </Row>
            <Button
              size="sm"
              variant="danger-ghost"
              className="mt-2 w-full"
              onClick={() => {
                resetDemo();
                qc.resetQueries();
                toast.success("Demo data reset.");
              }}
            >
              <RotateCcw aria-hidden />
              Reset the demo
            </Button>
          </Section>
          <p className="flex items-center gap-1.5 px-4 pb-4 type-micro text-muted-foreground">
            <Hourglass className="size-3" aria-hidden /> Delays {delay[0]}–{delay[1]} ms
          </p>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** (AD1) The demo's admin area: sign in as another staff member to see what their role allows (mock only). */
function AdminStaffSwitch({ onSwitched }: { onSwitched: () => void }) {
  const a = adminDb();
  const [meId, setMeId] = useState(a.meId);
  const roleName = (id: string) => a.roles.find((r) => r.id === id)?.name ?? id;
  return (
    <Section title="Admin area: staff member">
      <NativeSelect
        aria-label="Staff member"
        value={meId}
        onChange={async (e) => {
          try {
            const m = await api.admin.devActAs(e.target.value);
            setMeId(m.user.id);
            onSwitched();
            toast.success(`Signed in as ${m.user.name} (${m.role.name}).`);
          } catch (err) {
            toast.error((err as Error).message);
          }
        }}
      >
        {a.staff.map((st) => {
          const u = a.users.find((x) => x.id === st.userId);
          return (
            <option key={st.userId} value={st.userId}>
              {u?.name ?? st.userId} · {roleName(st.roleId)}
              {st.disabled ? " (off)" : ""}
            </option>
          );
        })}
      </NativeSelect>
      <p className="mt-1.5 text-xs text-muted-foreground">See the admin area as another staff member. Each role sees only its pages; the API refuses the rest.</p>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4">
      <h3 className="mb-2.5 type-eyebrow text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="mt-2 flex items-center justify-between gap-3">
      <Label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </Label>
      {children}
    </div>
  );
}
