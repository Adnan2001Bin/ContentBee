"use client";
/* Settings → Notifications, Region & languages, Audit log. Countries, currencies, languages and market packs
   come from the region service and the registries; nothing country-specific is written here. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Download, Globe, Mail, Moon, Plus, Search, Send, Sparkles, X } from "lucide-react";
import { cn } from "cn";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, Chip } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useAccounts, useProducts, useRegionFmt, useWorkPlatforms } from "@/lib/api/hooks";
import { useOfferedLanguage } from "@/lib/api/use-system-settings";
import { BRAND } from "@contentbee/shared/brand";
import { formatMoney, formatNumber, formatTime } from "@contentbee/shared/rules/format";
import { languages } from "@contentbee/shared/markets/languages";
import { markets } from "@contentbee/shared/markets/registry";
import type { LanguageCode, WorkspaceRegion } from "@contentbee/shared/markets/types";
import type { AuditEvent, Member, Workspace } from "@contentbee/shared/types";
import { Section, useSaveWorkspace, useSettings } from "./settings-page";

type Prefs = Awaited<ReturnType<typeof api.settings.get>>;
const CHANNELS = [{ id: "telegram", label: "Telegram", icon: Send }, { id: "email", label: "Email", icon: Mail }, { id: "inapp", label: "In-app", icon: Bell }] as const;
const EVENTS = [
  { group: "Planning", items: [["posts_planned", "New posts were planned"]] },
  { group: "Approvals", items: [["approval_waiting", "A post needs my approval"], ["changes_requested", "Changes were requested on a post"], ["others_decided", "Someone else approved or rejected"]] },
  { group: "Publishing", items: [["post_soon", "A post goes out within the hour"], ["published", "A post was published"], ["publish_delayed", "A post is delayed"], ["publish_failed", "A post failed"], ["reconnect", "An account needs reconnecting"]] },
  { group: "Learning", items: [["weekly_report", "Weekly report"], ["learned", "The AI learned something new"], ["daily_summary", "Daily summary"]] },
  { group: "Team", items: [["joined_left", "Someone joined or left"], ["role_changed", "A role was changed"]] },
] as const;

export function NotificationsTab({ notify, quiet }: { notify: Prefs["notify"]; quiet: Prefs["quietHours"] }) {
  const qc = useQueryClient();
  const { locked, track } = useSettings();
  const [editQuiet, setEditQuiet] = useState(false);
  const [q, setQ] = useState(quiet);
  const refresh = () => qc.invalidateQueries({ queryKey: ["settings"] });
  const on = (ch: (typeof CHANNELS)[number]["id"]) => Object.values(notify).filter((v) => v[ch]).length;
  return (
    <Section title="Notifications" sub="Choose where each alert goes.">
      <div className="relative -mx-6 overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <caption className="sr-only">Where each alert goes</caption>
          <thead className="border-y border-line bg-sunken text-xs text-muted-foreground"><tr><th scope="col" className="px-6 py-2 text-left font-semibold">Event</th>{CHANNELS.map((c) => <th key={c.id} scope="col" className="w-24 px-2 py-2 font-semibold"><span className="flex flex-col items-center gap-0.5"><c.icon className="size-4" aria-hidden />{c.label}<span className="font-normal tabular-nums">{on(c.id)} on</span></span></th>)}</tr></thead>
          <tbody>
            {EVENTS.map((g) => (
              <FragmentRows key={g.group} group={g.group}>
                {g.items.map(([key, label]) => (
                  <tr key={key} className="border-b border-line last:border-0">
                    <th scope="row" className="px-6 py-2.5 text-left font-normal">{label}</th>
                    {CHANNELS.map((c) => (
                      <td key={c.id} className="px-2 py-2.5 text-center">
                        <Switch aria-label={`${label}: ${c.label}`} checked={notify[key]?.[c.id] ?? false} disabled={locked}
                          onCheckedChange={(v) => void track(api.settings.setNotify(key, c.id, v)).then(refresh, (e: Error) => toast.error(e.message))} />
                      </td>
                    ))}
                  </tr>
                ))}
              </FragmentRows>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-md bg-sunken p-3.5">
        <Moon className="size-4 text-muted-foreground" aria-hidden />
        {!editQuiet ? (
          <>
            <span className="min-w-0 flex-1 text-sm"><b>Quiet hours</b> <span className="text-muted-foreground">{quiet.on ? `${quiet.from}–${quiet.to}. Only urgent alerts at night.` : "Off. Alerts come at any time."}</span></span>
            <Button size="sm" variant="ghost" disabled={locked} onClick={() => { setQ(quiet); setEditQuiet(true); }}>Change</Button>
          </>
        ) : (
          <form className="flex flex-1 flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void track(api.settings.setQuietHours(q)).then(() => { void refresh(); setEditQuiet(false); toast("Quiet hours saved"); }); }}>
            <label className="flex items-center gap-2 text-sm"><Switch checked={q.on} onCheckedChange={(v) => setQ({ ...q, on: v })} aria-label="Quiet hours on" />On</label>
            <div><Label htmlFor="qh-from" className="text-xs">From</Label><Input id="qh-from" type="time" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} disabled={!q.on} className="h-9 w-32" /></div>
            <div><Label htmlFor="qh-to" className="text-xs">To</Label><Input id="qh-to" type="time" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} disabled={!q.on} className="h-9 w-32" /></div>
            <Button size="sm" type="submit">Save</Button><Button size="sm" variant="quiet" onClick={() => setEditQuiet(false)}>Cancel</Button>
          </form>
        )}
      </div>
    </Section>
  );
}

function FragmentRows({ group, children }: { group: string; children: React.ReactNode }) {
  return <><tr className="bg-paper"><th colSpan={4} scope="colgroup" className="px-6 pt-4 pb-1 text-left text-[11px] font-semibold tracking-[.06em] text-muted-foreground uppercase">{group}</th></tr>{children}</>;
}

const tzLabel = (tz: string, locale: string) => {
  const off = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
  return `${tz.split("/").pop()!.replace(/_/g, " ")} (${off})`;
};

export function RegionTab({ ws }: { ws: Workspace }) {
  const qc = useQueryClient();
  const { locked, track } = useSettings();
  const saveWs = useSaveWorkspace();
  const fmt = useRegionFmt();
  const products = useProducts();
  const accounts = useAccounts();
  const platforms = useWorkPlatforms();
  const regions = useQuery({ queryKey: ["regions"], queryFn: api.regions.list });
  const r = ws.region;
  const listed = regions.data ?? [];
  // (AD2) the workspace's own country stays in the list when its market pack isn't offered any more
  const options = listed.some((o) => o.country === r.country) ? listed : [r, ...listed];
  const uniq = <T,>(a: T[]) => [...new Set(a)];
  const setRegion = (patch: Partial<WorkspaceRegion>, what: string) => saveWs({ region: { ...r, ...patch } }, what, "Region saved");
  const setCountry = (country: string) => void track(api.settings.setCountry(country)).then((w) => { void qc.invalidateQueries({ queryKey: ["workspace"] }); void qc.invalidateQueries({ queryKey: ["clients"] }); toast(`Region set to ${w.region.country} · ${w.region.currency}`); }, (e: Error) => toast.error(e.message));
  const curName = (c: string) => { try { return new Intl.DisplayNames([r.locale], { type: "currency" }).of(c) ?? c; } catch { return c; } };

  const caps = ws.languages.captions.map((c) => languages.get(c));
  const offered = useOfferedLanguage();
  const allowed = markets.captionLanguagesFor(ws.markets).filter((l) => offered(l) && !ws.languages.captions.includes(l.code));
  const later = languages.list().filter((l) => !l.captions);
  const setLangs = (captions: LanguageCode[], what: string, ok: string) => saveWs({ languages: { ...ws.languages, captions, default: captions.includes(ws.languages.default) ? ws.languages.default : captions[0], perPlatform: Object.fromEntries(Object.entries(ws.languages.perPlatform ?? {}).filter(([, v]) => v && captions.includes(v))) } }, what, ok);
  const pack = markets.list().find((m) => m.id === r.market && m.status !== "coming_soon") ?? markets.default();
  const soon = markets.list().filter((m) => m.status === "coming_soon").length;
  // (BT1) a plan or feature may have no price of its own
  const product = products.data?.find((p) => p.priceKnown !== false) ?? null;
  const followers = accounts.data?.[0]?.followers ?? 12480;
  const sample = fmt ? `${fmt.today}T20:00` : null;

  return (
    <>
      <Section title="Region & languages" id="region" sub="Where you sell and which languages you post in.">
        <div>
          <h3 className="text-sm font-semibold">Region</h3>
          <p className="text-sm text-muted-foreground">Currency, time zone and formats follow the country.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><Label htmlFor="r-country">Country</Label><NativeSelect id="r-country" className="mt-1.5" value={r.country} disabled={locked} onChange={(e) => setCountry(e.target.value)}>{options.map((o) => <option key={o.country} value={o.country}>{o.country}</option>)}</NativeSelect></div>
          <div><Label htmlFor="r-tz">Time zone</Label><NativeSelect id="r-tz" className="mt-1.5" value={r.timezone} disabled={locked} onChange={(e) => setRegion({ timezone: e.target.value }, "the time zone")}>{uniq([r.timezone, ...options.map((o) => o.timezone), "UTC"]).map((tz) => <option key={tz} value={tz}>{tzLabel(tz, r.locale)}</option>)}</NativeSelect></div>
          <div><Label htmlFor="r-cur">Currency</Label><NativeSelect id="r-cur" className="mt-1.5" value={r.currency} disabled={locked} onChange={(e) => setRegion({ currency: e.target.value }, "the currency")}>{uniq([r.currency, ...options.map((o) => o.currency)]).map((c) => <option key={c} value={c}>{curName(c)} ({c})</option>)}</NativeSelect></div>
          <div><Label htmlFor="r-locale">Number and date format</Label><NativeSelect id="r-locale" className="mt-1.5" value={r.locale} disabled={locked} onChange={(e) => setRegion({ locale: e.target.value }, "the number and date format")}>{uniq([r.locale, ...options.map((o) => o.locale)]).map((l) => <option key={l} value={l}>{formatNumber(1234.56, l)} · {new Intl.DateTimeFormat(l, { day: "numeric", month: "short", weekday: "short" }).format(new Date(Date.UTC(2026, 3, 6, 12)))}</option>)}</NativeSelect></div>
          <div><Label htmlFor="r-time">Time format</Label><NativeSelect id="r-time" className="mt-1.5" value={r.timeFormat} disabled={locked} onChange={(e) => setRegion({ timeFormat: e.target.value as WorkspaceRegion["timeFormat"] }, "the time format")}><option value="24-hour">24-hour</option><option value="12-hour">12-hour</option></NativeSelect></div>
          <div><Label htmlFor="r-week">Week starts on</Label><NativeSelect id="r-week" className="mt-1.5" value={r.weekStart} disabled={locked} onChange={(e) => setRegion({ weekStart: e.target.value as WorkspaceRegion["weekStart"] }, "the first day of the week")}>{(["monday", "sunday", "saturday"] as const).map((d) => <option key={d} value={d}>{new Intl.DateTimeFormat(r.locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 3, d === "monday" ? 6 : d === "sunday" ? 5 : 4)))}</option>)}</NativeSelect></div>
        </div>
        <div className="grid grid-cols-3 gap-3 rounded-md bg-sunken p-3.5 text-sm" aria-label="Preview" role="group">
          <div className="min-w-0"><span className="block truncate text-xs text-muted-foreground">Price{product ? ` · ${product.name}` : ""}</span><b>{formatMoney(product?.price ?? 39, r)}</b></div>
          <div className="min-w-0"><span className="block truncate text-xs text-muted-foreground">Date and time</span><b>{sample && fmt ? `${fmt.date(sample)} · ${formatTime(fmt.at(sample), r)}` : "–"}</b></div>
          <div className="min-w-0"><span className="block truncate text-xs text-muted-foreground">Followers</span><b>{formatNumber(followers, r.locale)}</b></div>
        </div>
      </Section>

      <Section title="Caption languages" id="captions" sub="Each post gets a caption in every language here.">
        <div className="flex flex-wrap items-center gap-2">
          {caps.map((l) => (
            <span key={l.code} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-brand-strong bg-brand-tint/40 px-3 text-sm font-medium">
              <span lang={l.code}>{l.native}</span>
              {l.code === ws.languages.default ? <Badge tone="brand" className="ml-0.5">Default</Badge> : (
                <button type="button" aria-label={`Remove ${l.name}`} disabled={locked} className="-mr-1 grid size-6 place-items-center rounded-full hover:bg-sunken" onClick={() => setLangs(ws.languages.captions.filter((c) => c !== l.code), `caption languages (removed ${l.name})`, `${l.name} removed`)}><X className="size-3.5" aria-hidden /></button>
              )}
            </span>
          ))}
          <Popover>
            <PopoverTrigger asChild><Chip disabled={locked}><Plus aria-hidden />Add language</Chip></PopoverTrigger>
            <PopoverContent align="start" className="w-64 gap-0 p-1.5">
              {allowed.length ? allowed.map((l) => (
                <button key={l.code} type="button" className="flex w-full items-center justify-between rounded-sm px-2.5 py-2 text-left text-sm hover:bg-sunken" onClick={() => setLangs([...ws.languages.captions, l.code], `caption languages (added ${l.name})`, `${l.name} added to caption languages`)}>
                  <span lang={l.code}>{l.native}</span><span className="text-xs text-muted-foreground">{l.name}</span>
                </button>
              )) : <p className="px-2.5 py-2 text-sm text-muted-foreground">All available languages are added.</p>}
              {later.length > 0 && <hr className="my-1.5 border-line" />}
              {later.map((l) => <div key={l.code} className="flex items-center justify-between px-2.5 py-2 text-sm opacity-60"><span lang={l.code} dir="auto">{l.native}</span><span className="text-xs text-muted-foreground">With a market pack</span></div>)}
            </PopoverContent>
          </Popover>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {platforms.map((m) => {
            const val = ws.languages.perPlatform?.[m.id] ?? "all";
            return (
              <div key={m.id}>
                <Label htmlFor={`def-${m.id}`} className="flex items-center gap-2"><PlatformIcon id={m.id} />Default caption on {m.name}</Label>
                <NativeSelect id={`def-${m.id}`} className="mt-1.5" value={val} disabled={locked} onChange={(e) => saveWs({ languages: { ...ws.languages, perPlatform: { ...ws.languages.perPlatform, [m.id]: e.target.value === "all" ? undefined : (e.target.value as LanguageCode) } } }, `the default caption on ${m.name}`, "Saved")}>
                  {caps.length > 1 && <option value="all">{caps.map((l) => l.name).join(" + ")}</option>}
                  {caps.map((l) => <option key={l.code} value={caps.length > 1 ? l.code : "all"}>{l.name} only</option>)}
                </NativeSelect>
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Interface language" id="ui-lang" sub={`The language of ${BRAND.name}'s own screens.`}>
        <div role="radiogroup" aria-label="Interface language" className="grid gap-2 sm:grid-cols-3">
          {languages.uiLanguages().map((l) => <button key={l.code} type="button" role="radio" aria-checked className="rounded-md border border-brand-strong bg-brand-tint/40 p-3 text-left text-sm font-semibold" onClick={() => toast(`${BRAND.name} is in ${l.name}`)}>{l.native}</button>)}
          <button type="button" role="radio" aria-checked={false} disabled className="rounded-md border border-line p-3 text-left text-sm opacity-60"><b>Other languages</b><span className="block text-xs text-muted-foreground">Coming later</span></button>
        </div>
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Globe className="size-4" aria-hidden />Market pack: <b className="text-ink">{pack.name}</b>{soon > 0 && <> · {soon} local packs coming soon</>}</p>
      </Section>
    </>
  );
}

const WHERE: { id: AuditEvent["via"] | ""; label: string; tone?: "info" | "ai" }[] = [
  { id: "", label: "All" }, { id: "web", label: "Web" }, { id: "telegram", label: "Telegram", tone: "info" }, { id: "ai", label: "AI", tone: "ai" }, { id: "autopilot", label: "Autopilot", tone: "ai" }, { id: "system", label: BRAND.name },
];

export function AuditTab({ members }: { members: Member[] }) {
  const fmt = useRegionFmt();
  const audit = useQuery({ queryKey: ["audit"], queryFn: api.audit.list });
  const [q, setQ] = useState("");
  const [who, setWho] = useState("");
  const [where, setWhere] = useState<AuditEvent["via"] | "">("");
  const rows = useMemo(() => (audit.data ?? []).filter((a) => (!q || a.what.toLowerCase().includes(q.toLowerCase())) && (!who || a.who === who) && (!where || a.via === where)), [audit.data, q, who, where]);
  const people = [...new Set([...members.filter((m) => !m.invited).map((m) => m.name), ...(audit.data ?? []).map((a) => a.who)])];
  const exportCsv = () => {
    const csv = [["When", "Who", "Where", "What happened"], ...rows.map((a) => [a.at.replace("T", " "), a.who, WHERE.find((w) => w.id === a.via)?.label ?? a.via, a.what])].map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
    const el = document.createElement("a");
    el.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    el.download = `${BRAND.slug}-audit-log.csv`;
    el.click();
    URL.revokeObjectURL(el.href);
    toast("Audit log exported", { description: `${rows.length} actions` });
  };
  const member = (name: string) => members.find((m) => m.name === name);
  return (
    <Section title="Audit log" id="audit" sub="What people and the AI did, newest first." action={<Button size="sm" variant="ghost" onClick={exportCsv} disabled={!rows.length}><Download aria-hidden />Export CSV</Button>}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-48 flex-1"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search actions" aria-label="Search actions" className="pl-9" /></div>
        <NativeSelect aria-label="Who" value={who} onChange={(e) => setWho(e.target.value)} className="w-48"><option value="">Everyone</option>{people.map((p) => <option key={p}>{p}</option>)}</NativeSelect>
        <div role="group" aria-label="Where" className="flex flex-wrap gap-1.5">{WHERE.map((w) => <Chip key={w.label} selected={where === w.id} onClick={() => setWhere(w.id)}>{w.label}</Chip>)}</div>
      </div>
      {rows.length ? (
        <div className="relative -mx-6 max-h-[560px] overflow-auto">
          <table className="w-full min-w-[560px] text-sm">
            <caption className="sr-only">Audit log</caption>
            <thead className="sticky top-0 border-y border-line bg-sunken text-left text-xs text-muted-foreground"><tr><th scope="col" className="px-6 py-2 font-semibold">When</th><th scope="col" className="px-3 py-2 font-semibold">Who</th><th scope="col" className="px-3 py-2 font-semibold">Where</th><th scope="col" className="px-3 py-2 font-semibold">What happened</th></tr></thead>
            <tbody>
              {rows.map((a) => {
                const m = member(a.who);
                const w = WHERE.find((x) => x.id === a.via);
                return (
                  <tr key={a.id} className="border-b border-line last:border-0">
                    <td className="px-6 py-2.5 whitespace-nowrap text-muted-foreground tabular-nums">{fmt ? fmt.when(a.at) : a.at}</td>
                    <th scope="row" className="px-3 py-2.5 text-left"><span className="flex items-center gap-2 whitespace-nowrap">{m ? <Avatar name={m.name} initials={m.initials} color={m.color} size="sm" /> : <span className="grid size-6 place-items-center rounded-full bg-ai-tint text-ai-ink"><Sparkles className="size-3.5" aria-hidden /></span>}{a.who}</span></th>
                    <td className="px-3 py-2.5"><Badge tone={w?.tone}>{w?.label ?? a.via}</Badge></td>
                    <td className={cn("px-3 py-2.5")}>{a.what}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-line p-8 text-center"><b>No matching actions</b><p className="text-sm text-muted-foreground">Try another person or clear the search.</p><Button size="sm" variant="ghost" className="mt-3" onClick={() => { setQ(""); setWho(""); setWhere(""); }}>Clear filters</Button></div>
      )}
    </Section>
  );
}
