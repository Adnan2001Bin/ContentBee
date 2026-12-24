"use client";
/* (R1) Settings → Trend reading: on/off, the owner's picks (2–5 competitors and 5–10 niche hashtags, suggested by the
   AI or by rules and confirmed by the owner), today's pages against the limit, the last read, why nothing is read right
   now, recent reads, and a stop after a checkpoint with "Resume". Texts come from the shared trend texts (by language);
   platform names from the registry. `TrendPicksEditor` is reused in onboarding.
   (R2) A sibling "Your page's insights" card: its own switch, per own account the last and the next read, and why not
   now; a stop after a checkpoint is the same stop as above (one per platform, one Resume).
   (R4) A "Comment helper" card: its own switch (manage), why it isn't reading now, and the comments waiting for a
   person (a link to Approvals → Comments). Replies only ever go out after a person approves them. */
import { PlanBadge } from "@/components/billing/plan-lock";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Plus, ShieldCheck, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useCan, useRegionFmt, useWorkspace, useGate } from "@/lib/api/hooks";
import type { TrendStatus } from "@contentbee/shared/contract";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { fill, normalizeHandle, normalizeHashtag, PICK_LIMITS, trendPlatforms, trendTexts, type TrendPicks } from "@contentbee/shared/rules/trends";
import { insightsTexts } from "@contentbee/shared/rules/insights";
import { trendCheckTexts } from "@contentbee/shared/rules/trend-check";
import { commentTexts, fillText as fillComment } from "@contentbee/shared/rules/comments";

export const TRENDS_QK = ["trends"] as const;
const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

/** The picks editor: hashtags as chips, competitors as platform + handle rows, and "Suggest for me". */
export function TrendPicksEditor({ picks, onChange, disabled, lang }: { picks: TrendPicks; onChange: (p: TrendPicks) => void; disabled?: boolean; lang?: string }) {
  const t = trendTexts(lang);
  const [tag, setTag] = useState("");
  const competitorPlatforms = trendPlatforms("competitor");
  const [platform, setPlatform] = useState<PlatformId>(competitorPlatforms[0] ?? "instagram");
  const [handle, setHandle] = useState("");
  const suggest = useMutation({
    mutationFn: api.trends.suggest,
    onSuccess: (s) => {
      const hashtags = [...new Set([...picks.hashtags, ...s.hashtags])].slice(0, PICK_LIMITS.hashtags.max);
      const seen = new Set(picks.competitors.map((c) => `${c.platform}:${c.handle.toLowerCase()}`));
      const competitors = [...picks.competitors, ...s.competitors.filter((c) => !seen.has(`${c.platform}:${c.handle.toLowerCase()}`))].slice(0, PICK_LIMITS.competitors.max);
      onChange({ hashtags, competitors });
      toast(t.suggested);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const addTag = () => {
    const h = normalizeHashtag(tag);
    if (!h || picks.hashtags.includes(h) || picks.hashtags.length >= PICK_LIMITS.hashtags.max) return;
    onChange({ ...picks, hashtags: [...picks.hashtags, h] });
    setTag("");
  };
  const addCompetitor = () => {
    const h = normalizeHandle(handle);
    if (!h || picks.competitors.length >= PICK_LIMITS.competitors.max || picks.competitors.some((c) => c.platform === platform && c.handle.toLowerCase() === h.toLowerCase())) return;
    onChange({ ...picks, competitors: [...picks.competitors, { platform, handle: h }] });
    setHandle("");
  };
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[15px] font-semibold">{t.hashtags}</h3>
            <p className="text-sm text-muted-foreground">{t.hashtagsHelp}</p>
          </div>
          <Button size="sm" variant="ghost" disabled={disabled || suggest.isPending} onClick={() => suggest.mutate()}><Sparkles />{t.suggest}</Button>
        </div>
        <ul aria-label={t.hashtags} className="flex flex-wrap gap-1.5">
          {picks.hashtags.map((h) => (
            <li key={h}>
              <Badge tone="neutral" className="gap-1">#{h}
                {!disabled && <button type="button" aria-label={`Remove #${h}`} className="rounded-full hover:text-danger-ink" onClick={() => onChange({ ...picks, hashtags: picks.hashtags.filter((x) => x !== h) })}><X className="size-3" /></button>}
              </Badge>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Label htmlFor="trend-tag" className="sr-only">{t.addHashtag}</Label>
          <Input id="trend-tag" placeholder={t.addHashtag} value={tag} disabled={disabled} onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(); } }} className="max-w-xs" />
          <Button size="sm" variant="ghost" className="h-[42px]" disabled={disabled || !normalizeHashtag(tag)} onClick={addTag}><Plus />{t.addHashtag}</Button>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <div>
          <h3 className="text-[15px] font-semibold">{t.competitors}</h3>
          <p className="text-sm text-muted-foreground">{t.competitorsHelp}</p>
        </div>
        <ul aria-label={t.competitors} className="flex flex-col gap-1.5">
          {picks.competitors.map((c) => (
            <li key={`${c.platform}:${c.handle}`} className="flex items-center gap-2 text-sm">
              <PlatformIcon id={c.platform} />
              <span className="font-medium">@{c.handle}</span>
              <span className="text-muted-foreground">{pname(c.platform)}</span>
              {!disabled && <Button size="icon-xs" variant="quiet" aria-label={`Remove @${c.handle}`} onClick={() => onChange({ ...picks, competitors: picks.competitors.filter((x) => x !== c) })}><X /></Button>}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Label htmlFor="trend-platform" className="sr-only">Platform</Label>
          <NativeSelect id="trend-platform" className="w-40" value={platform} disabled={disabled} onChange={(e) => setPlatform(e.target.value as PlatformId)}>
            {competitorPlatforms.map((p) => <option key={p} value={p}>{pname(p)}</option>)}
          </NativeSelect>
          <Label htmlFor="trend-handle" className="sr-only">{t.handle}</Label>
          <Input id="trend-handle" placeholder={t.handle} value={handle} disabled={disabled} onChange={(e) => setHandle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCompetitor(); } }} className="max-w-xs" />
          <Button size="sm" variant="ghost" className="h-[42px]" disabled={disabled || !normalizeHandle(handle)} onClick={addCompetitor}><Plus />{t.addCompetitor}</Button>
        </div>
      </div>
    </div>
  );
}

export function TrendsTab() {
  const qc = useQueryClient();
  const ws = useWorkspace();
  const fmt = useRegionFmt();
  const owner = useCan("manage");
  const lang = ws.data?.languages?.default;
  const t = trendTexts(lang);
  const status = useQuery({ queryKey: TRENDS_QK, queryFn: api.trends.get, refetchInterval: 30_000 });
  const s = status.data;
  // the owner's unsaved edits (null: the saved picks)
  const [edit, setPicks] = useState<TrendPicks | null>(null);
  const done = (next: TrendStatus) => qc.setQueryData(TRENDS_QK, next);
  const fail = (e: Error) => toast.error(e.message);
  // (B11a) reading insights and the trend check are Growth features
  const insightsGate = useGate("insights");
  const checkGate = useGate("trend_check");
  const save = useMutation({ mutationFn: (i: { on?: boolean; picks?: TrendPicks; insightsOn?: boolean; checkOn?: boolean; commentsOn?: boolean }) => api.trends.save(i), onSuccess: (n, i) => { done(n); if (i.insightsOn === undefined && i.checkOn === undefined && i.commentsOn === undefined) setPicks(null); if (i.picks) toast(t.saved); }, onError: fail });
  const it = insightsTexts(lang);
  const ct = commentTexts(lang);
  const resume = useMutation({ mutationFn: (p: PlatformId) => api.trends.resume(p), onSuccess: (n, p) => { done(n); toast(fill(t.resumed, { platform: pname(p) })); }, onError: fail });

  if (!s || !fmt) return <Card pad="lg" aria-busy="true"><p className="text-sm text-muted-foreground">…</p></Card>;
  const picks = edit ?? s.picks;
  const dirty = JSON.stringify(picks) !== JSON.stringify(s.picks);
  const kinds = (k: TrendStatus["recent"][number]) => (k.kind === "hashtag" ? `#${k.target}` : k.kind === "explore" ? "Explore" : `@${k.target}`);

  return (
    <div className="flex flex-col gap-4">
      <Card pad="lg" role="region" aria-labelledby="trends-h" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-prose">
            <h2 id="trends-h" className="text-[17px] font-semibold">{t.title}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{t.intro}</p>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch checked={s.on} disabled={!owner || save.isPending} aria-label={t.on} onCheckedChange={(on) => save.mutate({ on, ...(dirty ? { picks } : {}) })} />
            {t.on}
          </label>
        </div>
        <Alert tone="warn" icon={<ShieldCheck />}>{t.risk}</Alert>
        {!s.browser && <Alert tone="info" action={<Button asChild size="sm" variant="ghost"><Link href="/app/accounts">Accounts</Link></Button>}>{t.noBrowser}</Alert>}
        {s.stops.map((st) => (
          <Alert key={st.platform} tone="danger" icon={<AlertTriangle />} action={owner ? <Button size="sm" variant="ghost" disabled={resume.isPending} onClick={() => resume.mutate(st.platform)}>{t.resume}</Button> : undefined}>
            <p className="font-semibold">{fill(t.stoppedTitle, { platform: pname(st.platform) })}</p>
            <p>{fill(t.stoppedBody, { platform: pname(st.platform) })}</p>
            <p className="mt-1 text-xs text-muted-foreground">{fmt.date(st.at, { day: "numeric", month: "short" })}, {fmt.time(st.at)}</p>
          </Alert>
        ))}
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3 text-sm">
          {s.today.map((d) => (
            <div key={d.platform} className="rounded-md bg-sunken px-3 py-2">
              <dt className="flex items-center gap-1.5 text-muted-foreground"><PlatformIcon id={d.platform} />{t.today}</dt>
              <dd className="font-semibold tabular-nums">{fill(t.of, { n: fmt.number(d.pages), limit: fmt.number(s.dailyLimit) })}</dd>
            </div>
          ))}
          <div className="rounded-md bg-sunken px-3 py-2">
            <dt className="text-muted-foreground">{t.lastRead}</dt>
            <dd className="font-semibold">{s.lastReadAt ? fmt.when(s.lastReadAt) : t.never}</dd>
          </div>
        </dl>
        {s.wait && <p role="status" className="text-sm text-muted-foreground">{t.waits[s.wait]} {s.progress.total > 0 && `(${s.progress.read}/${s.progress.total})`}</p>}
      </Card>

      <Card pad="lg" role="region" aria-labelledby="insights-h" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-prose">
            <h2 id="insights-h" className="text-[17px] font-semibold">{it.title}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{it.intro}</p>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch checked={s.insights.on} disabled={!owner || save.isPending || (!insightsGate && !s.insights.on)} aria-label={it.on} onCheckedChange={(on) => save.mutate({ insightsOn: on })} />
            {it.on}{!insightsGate && <PlanBadge gate="insights" />}
          </label>
        </div>
        {s.insights.accounts.length > 0 ? (
          <ul aria-label={it.title} className="flex flex-col gap-2 text-sm">
            {s.insights.accounts.map((a) => (
              <li key={a.platform} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-sunken px-3 py-2">
                <span className="flex items-center gap-1.5 font-medium"><PlatformIcon id={a.platform} />{a.name}</span>
                <span><span className="text-muted-foreground">{it.lastRead}: </span>{a.lastReadAt ? fmt.when(a.lastReadAt) : it.never}</span>
                {a.nextReadAt && <span><span className="text-muted-foreground">{it.nextRead}: </span>{fmt.when(a.nextReadAt)}</span>}
                {a.state?.startsWith("failed") && <Badge tone="danger">failed</Badge>}
                {s.stops.some((st) => st.platform === a.platform) && <Badge tone="danger">{fill(t.stoppedTitle, { platform: pname(a.platform) })}</Badge>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{it.noAccount}</p>
        )}
        {s.insights.wait && <p role="status" className="text-sm text-muted-foreground">{it.waits[s.insights.wait]}</p>}
      </Card>

      {/* (R3) the twice-weekly trend check: its own switch; an extra post only for approval, also on Autopilot */}
      <Card pad="lg" role="region" aria-labelledby="trend-check-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-prose">
            <h2 id="trend-check-h" className="text-[17px] font-semibold">{trendCheckTexts.title}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{trendCheckTexts.sub}</p>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch checked={s.check.on} disabled={!owner || save.isPending || (!checkGate && !s.check.on)} aria-label={trendCheckTexts.toggle} onCheckedChange={(on) => save.mutate({ checkOn: on })} />
            {trendCheckTexts.toggle}{!checkGate && <PlanBadge gate="trend_check" />}
          </label>
        </div>
        <p className="text-sm text-muted-foreground">{trendCheckTexts.toggleNote}</p>
        {s.check.on && (
          <p className="text-sm" data-testid="trend-check-settings">
            <span className="text-muted-foreground">{trendCheckTexts.last}: </span>{s.check.last ? `${fmt.when(s.check.last.at)} · ${s.check.last.text}` : trendCheckTexts.never}
            {s.check.next && <><span className="ml-3 text-muted-foreground">{trendCheckTexts.next}: </span>{fmt.when(s.check.next)}</>}
          </p>
        )}
      </Card>

      {/* (R4) the comment helper: its own switch; replies go out only after a person approves them */}
      <Card pad="lg" role="region" aria-labelledby="comments-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-prose">
            <h2 id="comments-h" className="text-[17px] font-semibold">{ct.settingsTitle}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{ct.settingsHelp}</p>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch checked={s.comments.on} disabled={!owner || save.isPending} aria-label={ct.toggle} onCheckedChange={(on) => save.mutate({ commentsOn: on })} />
            {ct.toggle}
          </label>
        </div>
        <p className="text-sm text-muted-foreground">{ct.never}</p>
        {s.comments.wait && s.comments.on && <p role="status" className="text-sm text-muted-foreground" data-testid="comments-wait">{ct.waits[s.comments.wait]}</p>}
        {s.comments.open > 0 && <Link href="/app/approvals?tab=comments" className="text-sm font-semibold text-brand-text underline-offset-2 hover:underline">{fillComment(ct.openLine, { n: s.comments.open })}</Link>}
      </Card>

      <Card pad="lg" role="region" aria-label={`${t.hashtags} · ${t.competitors}`} className="flex flex-col gap-4">
        <TrendPicksEditor picks={picks} onChange={setPicks} disabled={!owner} lang={lang} />
        <div className="flex justify-end gap-2">
          {dirty && <Button variant="quiet" onClick={() => setPicks(null)}>Cancel</Button>}
          <Button disabled={!owner || !dirty || save.isPending} onClick={() => save.mutate({ picks })}>{t.save}</Button>
        </div>
      </Card>

      {s.recent.length > 0 && (
        <Card pad="lg" role="region" aria-labelledby="trend-recent-h" className="flex flex-col gap-3">
          <h2 id="trend-recent-h" className="text-[15px] font-semibold">Recent reads</h2>
          <ul className="flex flex-col gap-1.5 text-sm">
            {s.recent.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <PlatformIcon id={r.platform as PlatformId} />
                <span className="font-medium">{kinds(r)}</span>
                <Badge tone={r.state === "done" ? "ok" : r.state === "failed" ? "danger" : "neutral"}>{r.state}</Badge>
                <span className="text-muted-foreground">{r.items} posts · {r.pages} pages · {fmt.when(r.at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
