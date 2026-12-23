"use client";
/* (R2) Analytics → "Your audience": the business's own insights, read in its own browser ("From your browser" and the
   read's date): when the followers are online, followers and their change, reach and engaged accounts in the
   platform's period, the content-type split, its own top posts (links to its own posts) and the followers count at
   each read. Totals about the own account only; never anything about a follower. Texts from the shared insights
   texts; platform names from the registry. */
import { ExternalLink, Globe } from "lucide-react";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { registry } from "@contentbee/shared/platforms/registry";
import { FORMAT_LABEL, type PlatformId } from "@contentbee/shared/platforms/types";
import { insightsTexts } from "@contentbee/shared/rules/insights";
import { fill } from "@contentbee/shared/rules/trends";
import type { RegionFmt } from "@contentbee/shared/rules/region";
import type { AudienceInsight } from "@contentbee/shared/types";

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);
const fmtName = (f: string) => (FORMAT_LABEL as Record<string, string>)[f] ?? f;

export function AudienceCard({ rows, fmt, lang }: { rows: readonly AudienceInsight[]; fmt: RegionFmt; lang?: string | null }) {
  const t = insightsTexts(lang);
  if (!rows.length) return null;
  const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt.number(Math.abs(n))}`;
  return (
    <section aria-labelledby="audience-h">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="audience-h" className="text-[17px] font-semibold">{t.audienceTitle}</h2>
          <p className="text-sm text-muted-foreground">{t.audienceSub}</p>
        </div>
        <Badge tone="neutral" className="gap-1"><Globe className="size-3.5" aria-hidden />{t.fromBrowser}</Badge>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {rows.map((a) => (
          <Card key={a.platform} pad="lg" role="region" aria-label={`${t.audienceTitle} · ${pname(a.platform)}`} className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 font-semibold"><PlatformIcon id={a.platform} />{pname(a.platform)}</h3>
              <span className="text-xs text-muted-foreground">
                {t.fromBrowser} · {fill(t.read, { date: fmt.date(a.readAt, { day: "numeric", month: "short" }) })}
                {a.periodDays ? ` · ${fill(t.period, { n: fmt.number(a.periodDays) })}` : ""}
              </span>
            </div>
            {a.online && <p className="rounded-md bg-ai-tint px-3 py-2 text-sm font-medium text-ai-ink">{fill(t.onlineMost, { when: a.online })}</p>}
            {a.notes.includes("few_followers") && <p className="rounded-md bg-sunken px-3 py-2 text-sm">{fill(t.fewFollowers, { platform: pname(a.platform) })}</p>}
            {!a.online && <p className="text-xs text-muted-foreground">{fill(t.noOnlineHours, { platform: pname(a.platform) })}</p>}
            <dl className="grid grid-cols-3 gap-2 text-sm">
              {a.followers !== null && (
                <div className="rounded-md bg-sunken px-3 py-2">
                  <dt className="text-muted-foreground">{t.followers}</dt>
                  <dd className="font-semibold tabular-nums">{fmt.number(a.followers)}</dd>
                  {a.followersChange !== null && <dd className="text-xs text-muted-foreground tabular-nums">{fill(t.change, { n: signed(a.followersChange) })}</dd>}
                </div>
              )}
              {a.reach !== null && (
                <div className="rounded-md bg-sunken px-3 py-2">
                  <dt className="text-muted-foreground">{a.notes.includes("viewers") ? t.viewers : t.reach}</dt>
                  <dd className="font-semibold tabular-nums">{fmt.compact(a.reach)}</dd>
                </div>
              )}
              {a.engaged !== null && (
                <div className="rounded-md bg-sunken px-3 py-2">
                  <dt className="text-muted-foreground">{t.engaged}</dt>
                  <dd className="font-semibold tabular-nums">{fmt.compact(a.engaged)}</dd>
                </div>
              )}
            </dl>
            {a.formats.length > 0 && (
              <div className="text-sm">
                <h4 className="mb-1 font-medium">{t.formats}</h4>
                <ul className="flex flex-wrap gap-1.5">
                  {a.formats.map((f) => <li key={f.format}><Badge tone="neutral">{fmtName(f.format)} {fmt.number(Math.round(f.share))}%</Badge></li>)}
                </ul>
              </div>
            )}
            {a.topPosts.length > 0 && (
              <div className="text-sm">
                <h4 className="mb-1 font-medium">{t.topPosts}</h4>
                <ol className="flex flex-col gap-1">
                  {a.topPosts.slice(0, 5).map((p, i) => (
                    <li key={p.url} className="flex flex-wrap items-center gap-2">
                      <span className="w-4 text-xs font-bold text-muted-foreground">{i + 1}</span>
                      <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-text hover:underline">{fmtName(p.format)}<ExternalLink className="size-3" aria-hidden /></a>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {[p.reach !== null && `${fmt.compact(p.reach)} ${t.reach.toLowerCase()}`, p.views !== null && `${fmt.compact(p.views)} views`, p.likes !== null && `${fmt.compact(p.likes)} likes`, p.comments !== null && `${fmt.compact(p.comments)} comments`].filter(Boolean).join(" · ")}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {a.followersTrend.length > 1 && (
              <p className="text-xs text-muted-foreground">
                {t.followers}: {a.followersTrend.slice(-6).map((d) => `${fmt.date(d.day, { day: "numeric", month: "short" })} ${fmt.number(d.followers)}`).join(" → ")}
              </p>
            )}
          </Card>
        ))}
      </div>
    </section>
  );
}
