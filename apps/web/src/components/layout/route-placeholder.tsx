"use client";
/* F3 placeholder for every app page: real header, the chunk that builds it, and a live preview of the page's
   mock data with the loading / empty / error states. Each chunk replaces its page with the real one. */
import { useQuery, type UseQueryOptions, type UseQueryResult } from "@tanstack/react-query";
import { Hammer } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { PlatformIcon } from "@/components/platform/platform-icon";
import { StatusBadge, ResearchLabel } from "@/components/post/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { QueryState } from "@/components/ui/query-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useWorkspace } from "@/lib/api/hooks";
import { BRAND } from "@contentbee/shared/brand";
import { formatMoney, formatNumber, formatWhen, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { workspaceLabel } from "@contentbee/shared/rules/initials";
import type { WorkspaceRegion } from "@contentbee/shared/markets/types";
import { useClock } from "@/lib/api/hooks";
import { registry } from "@contentbee/shared/platforms/registry";
import { enabledPlatformNames } from "@contentbee/shared/rules/registry-text";
import { PageHeader } from "./app-shell";
import { findNav } from "./nav";

type Row = { key: string; lead?: ReactNode; title: ReactNode; meta?: ReactNode; trail?: ReactNode };
type Ctx = { region: WorkspaceRegion; now: Date; id?: string };
type RowQuery = UseQueryOptions<unknown, Error, Row[]>;
type Preview = { title: string; empty: { title: string; body: string }; rows: (ctx: Ctx) => RowQuery };

const when = (ctx: Ctx, wall: string) => formatWhen(wallTimeToInstant(wall, ctx.region.timezone), ctx.now, ctx.region);

function q<T>(key: unknown[], fn: () => Promise<T>, map: (d: T) => Row[], enabled = true): RowQuery {
  return { queryKey: key, queryFn: fn, select: map as (d: unknown) => Row[], enabled };
}

const PREVIEWS: Record<string, Preview> = {
  home: {
    title: "Coming up",
    empty: { title: "Nothing planned yet", body: `Your first week of posts appears here once ${BRAND.name} has made a plan.` },
    rows: (ctx) =>
      q(["posts", { status: ["review", "approved", "scheduled", "publishing", "failed", "reconnect"] }], () =>
        api.posts.list({ status: ["review", "approved", "scheduled", "publishing", "failed", "reconnect"] }), (ps) =>
        ps.map((p) => ({ key: p.id, lead: <PlatformStackInline ids={p.platforms} />, title: p.title, meta: when(ctx, p.scheduledAt), trail: <StatusBadge status={p.status} changesRequested={p.changesRequested} /> }))),
  },
  brand: {
    title: "Products",
    empty: { title: "No products yet", body: `Add your first product so ${BRAND.name} knows what to post about.` },
    rows: (ctx) =>
      q(["products"], api.products.list, (ps) =>
        ps.map((p) => ({ key: p.id, lead: <Swatch color={p.color} />, title: p.name, meta: `${p.category} · ${p.stock == null ? "stock not set" : `stock ${formatNumber(p.stock, ctx.region.locale)}`}`, trail: formatMoney(p.price, ctx.region) }))),
  },
  research: {
    title: "This week's findings",
    empty: { title: "No research yet", body: `${BRAND.name} researches your market every week. The first report appears here.` },
    rows: () => q(["research"], api.research.get, (r) => r.findings.map((f) => ({ key: f.id, lead: <ResearchLabel kind={f.label} />, title: f.title, meta: f.source }))),
  },
  calendar: {
    title: "All posts",
    empty: { title: "Your calendar is empty", body: `Ask ${BRAND.name} for a plan and the posts fill in here.` },
    rows: (ctx) =>
      q(["posts", {}], () => api.posts.list(), (ps) =>
        ps.map((p) => ({ key: p.id, lead: <PlatformStackInline ids={p.platforms} />, title: p.title, meta: when(ctx, p.scheduledAt), trail: <StatusBadge status={p.status} changesRequested={p.changesRequested} /> }))),
  },
  campaigns: {
    title: "Campaigns",
    empty: { title: "No campaigns yet", body: "A campaign is a short series of posts around one goal, like a sale or a launch." },
    rows: (ctx) =>
      q(["campaigns"], api.campaigns.list, (cs) =>
        cs.map((c) => ({ key: c.id, title: <Link className="hover:underline" href={`/app/campaigns/${c.id}`}>{c.name}</Link>, meta: `${c.published} of ${c.slots} posts · reach ${formatNumber(c.reach, ctx.region.locale)}`, trail: <Badge tone={c.status === "active" ? "ok" : "neutral"} dot>{c.status}</Badge> }))),
  },
  campaign: {
    title: "Campaign",
    empty: { title: "Nothing here", body: "" },
    rows: (ctx) =>
      q(["campaign", ctx.id], () => api.campaigns.get(ctx.id ?? ""), (c) => [
        { key: "goal", title: c.name, meta: c.goal, trail: <Badge tone="ok" dot>{c.status}</Badge> },
        ...c.sequence.map((s, i) => ({ key: `${s}-${i}`, title: s, meta: `Step ${i + 1}` })),
      ]),
  },
  studio: {
    title: "Post",
    empty: { title: "Start a new post", body: `Pick a product or an idea and ${BRAND.name} writes the first version.` },
    rows: (ctx) =>
      q(["post", ctx.id], () => api.posts.get(ctx.id ?? ""), (p) => [
          { key: "p", lead: <PlatformStackInline ids={p.platforms} />, title: p.title, meta: when(ctx, p.scheduledAt), trail: <StatusBadge status={p.status} /> },
          ...Object.entries(p.captions).map(([lang, text]) => ({ key: lang, title: <span className="line-clamp-2 font-normal text-ink-2">{text}</span>, meta: lang.toUpperCase() })),
        ], ctx.id !== "new"),
  },
  video: {
    title: "Scenes",
    empty: { title: "No scenes yet", body: `Pick a template and ${BRAND.name} drafts the scenes.` },
    rows: () => q(["video"], () => api.video.get(), (v) => v.scenes.map((s, i) => ({ key: String(i), title: s.text, meta: `${s.from}–${s.to}s` }))),
  },
  approvals: {
    title: "Waiting for you",
    empty: { title: "All caught up", body: "Nothing is waiting for approval. New drafts appear here and on Telegram." },
    rows: (ctx) =>
      q(["posts", { status: ["review"] }], () => api.posts.list({ status: ["review"] }), (ps) =>
        ps.map((p) => ({ key: p.id, lead: <PlatformStackInline ids={p.platforms} />, title: p.title, meta: when(ctx, p.scheduledAt), trail: p.score != null ? <Badge tone="brand">Score {p.score}</Badge> : undefined }))),
  },
  telegram: {
    title: "Recent messages",
    empty: { title: "Telegram isn't linked yet", body: "Link Telegram to approve posts from your phone." },
    rows: (ctx) => q(["telegram"], api.telegram.messages, (ms) => ms.map((m) => ({ key: m.id, title: <span className="line-clamp-2 font-normal text-ink-2">{m.text}</span>, meta: when(ctx, m.at) }))),
  },
  automation: {
    title: "Autopilot rules",
    empty: { title: "No rules yet", body: "" },
    rows: () =>
      q(["automation"], api.automation.get, (a) => [
        { key: "score", title: "Minimum quality score", trail: String(a.minScore) },
        { key: "max", title: "Most posts per day", trail: String(a.maxPerDay) },
        { key: "quiet", title: "Quiet hours", trail: a.quietHours.join("–") },
        ...a.alwaysAsk.map((r) => ({ key: r, title: r, meta: "Always ask me" })),
      ]),
  },
  accounts: {
    title: "Connected accounts",
    empty: { title: "No accounts connected", body: `Connect ${enabledPlatformNames("disjunction")} to start posting.` },
    rows: (ctx) =>
      q(["accounts"], api.accounts.list, (as) =>
        as.map((a) => ({
          key: a.id,
          lead: <PlatformIcon id={a.platform} size="md" />,
          title: a.name,
          meta: `${a.handle} · ${formatNumber(a.followers, ctx.region.locale)} followers`,
          trail: <Badge tone={a.health === "connected" ? "ok" : a.health === "expiring" ? "warn" : "danger"} dot>{a.health === "connected" ? "Connected" : a.health === "expiring" ? "Expiring soon" : "Needs reconnect"}</Badge>,
        }))),
  },
  queue: {
    title: "Publish jobs",
    empty: { title: "The queue is empty", body: "Approved posts wait here until their time comes." },
    rows: () =>
      q(["jobs"], api.publishing.jobs, (js) =>
        js.map((j) => ({ key: j.id, lead: <PlatformIcon id={j.platform} size="md" />, title: j.postId, meta: j.note, trail: <Badge tone={j.state === "published" ? "ok" : j.state === "failed" ? "danger" : j.state === "reconnect" ? "warn" : "info"} dot>{j.state}</Badge> }))),
  },
  analytics: {
    title: "Last 30 days",
    empty: { title: "No results yet", body: "Results appear a day after your first post goes out." },
    rows: (ctx) => q(["analytics"], api.analytics.get, (a) => a.kpis.map((k) => ({ key: k.key, title: k.label, trail: <b className="tabular-nums">{formatNumber(k.value, ctx.region.locale)}</b> }))),
  },
  settings: {
    title: "Team",
    empty: { title: "Just you so far", body: "Invite a teammate to share the work." },
    rows: () => q(["members"], api.members.list, (ms) => ms.map((m) => ({ key: m.id, title: m.name, meta: m.role, trail: m.telegramLinked ? <Badge tone="info">Telegram</Badge> : undefined }))),
  },
  billing: {
    title: "Usage this month",
    empty: { title: "No usage yet", body: "" },
    rows: (ctx) => q(["billing"], api.billing.get, (b) => b.usage.map((u) => ({ key: u.key, title: u.key, trail: `${formatNumber(u.used, ctx.region.locale)} / ${formatNumber(u.of, ctx.region.locale)}` }))),
  },
  clients: {
    title: "Client workspaces",
    empty: { title: "No clients yet", body: "Add a workspace for each business you manage." },
    rows: () => q(["clients"], api.clients.list, (cs) => cs.map((c) => ({ key: c.id, lead: <Swatch color={c.color} />, title: workspaceLabel(c.name), meta: `${c.waiting} waiting · ${c.failed} failed` }))),
  },
};

export type PreviewKey = keyof typeof PREVIEWS;

export function RoutePlaceholder({ preview, title }: { preview: PreviewKey; title?: string }) {
  const pathname = usePathname();
  const params = useParams<{ id?: string; postId?: string }>();
  const nav = findNav(pathname);
  const ws = useWorkspace();
  const clock = useClock();
  const ctx: Ctx | null = ws.data && clock.data ? { region: ws.data.region, now: new Date(clock.data.iso), id: params.id ?? params.postId } : null;

  return (
    <>
      <PageHeader title={title ?? nav?.label ?? BRAND.name} sub={ws.data && preview === "home" ? `Welcome back to ${workspaceLabel(ws.data.name, { fallback: "your workspace" })}.` : undefined} />
      <Alert tone="brand" icon={<Hammer />} className="mb-6">
        This page is a placeholder. The full page is built in roadmap chunk <b>{nav?.chunk ?? "later"}</b>. The data below comes from the mock API, so the scenario panel&apos;s
        loading, empty and error states already work here.
      </Alert>
      {ctx ? <PreviewCard preview={PREVIEWS[preview]} ctx={ctx} /> : <ListSkeleton />}
    </>
  );
}

function PreviewCard({ preview, ctx }: { preview: Preview; ctx: Ctx }) {
  const query = useQuery(preview.rows(ctx));
  const isNewPost = ctx.id === "new" && query.fetchStatus === "idle" && query.isPending;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{preview.title}</CardTitle>
      </CardHeader>
      {isNewPost ? (
        <QueryState query={{ ...query, isPending: false, data: [] } as unknown as UseQueryResult<Row[]>} loading={null} empty={{ ...preview.empty, action: <Button disabled>Write it for me</Button> }}>
          {() => null}
        </QueryState>
      ) : (
        <QueryState query={query} loading={<ListSkeleton />} empty={preview.empty}>
          {(rows) => (
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li key={r.key} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                  {r.lead}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{r.title}</div>
                    {r.meta && <div className="truncate type-micro text-muted-foreground">{r.meta}</div>}
                  </div>
                  {r.trail && <div className="shrink-0 text-sm">{r.trail}</div>}
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      )}
    </Card>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-4" data-testid="list-skeleton">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-[9px]" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

function PlatformStackInline({ ids }: { ids: string[] }) {
  return (
    <span className="flex shrink-0">
      {ids.filter((id) => registry.has(id)).map((id, i) => (
        <PlatformIcon key={id} id={id as never} size="md" className={i > 0 ? "-ml-2 shadow-[0_0_0_2px_var(--surface)]" : ""} />
      ))}
    </span>
  );
}

function Swatch({ color }: { color: string }) {
  return <span aria-hidden className="size-8 shrink-0 rounded-[9px] border border-line" style={{ background: color }} />;
}
