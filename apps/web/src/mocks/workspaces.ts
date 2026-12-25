/* Agency workspaces (mock). The current workspace's data lives at the top of MockDb; the others wait on the shelf.
   A client opened for the first time gets a small, believable workspace built from its business type's starter. */
import { instantToWallTime } from "@contentbee/shared/rules/format";
import { addDays } from "@contentbee/shared/rules/region";
import { workspacePlatforms } from "@contentbee/shared/rules/workspace-platforms";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import * as F from "@contentbee/shared/fixtures";
import { businessKind } from "@contentbee/shared/rules/business-kind";
import { createInitialDb, getDb, WS_KEYS, type MockDb, type WorkspaceData } from "./state";
import type { ClientWorkspace, ContentItem, Kpi, Member, Product, PublishJob, WallTime } from "@contentbee/shared/types";

const CITY: Record<string, string> = { "United States": "Austin", "United Kingdom": "London", Canada: "Toronto", Australia: "Sydney", Germany: "Berlin", Spain: "Madrid", Mexico: "Mexico City" };
/** Second team member for each demo client (fictional). */
const TEAMMATE: Record<string, Pick<Member, "name" | "role">> = { ws2: { name: "Priya Shah", role: "approver" }, ws3: { name: "Chloé Martin", role: "editor" }, ws4: { name: "Jack Wilson", role: "viewer" } };
const KIND: Record<string, string> = { ws2: "food", ws3: "beauty", ws4: "fitness" };

import { initialsOf, workspaceLabel } from "@contentbee/shared/rules/initials";
export { initialsOf };
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "") || "client";

function take(db: MockDb): WorkspaceData {
  return Object.fromEntries(WS_KEYS.map((k) => [k, db[k]])) as WorkspaceData;
}
function put(db: MockDb, data: WorkspaceData) {
  for (const k of WS_KEYS) (db as Record<string, unknown>)[k] = data[k];
}

/** A fresh workspace for a client (its own region, team, products, posts and results). */
export function seedClient(c: ClientWorkspace & { category?: string; approverEmail?: string }, blank = false): WorkspaceData {
  const base = take(createInitialDb());
  const db = getDb();
  const region = { ...(F.regionOptions.find((r) => r.country === c.country) ?? F.regionOptions[0]) };
  const kind = c.category ?? KIND[c.id] ?? "other";
  const st = db.onboarding.starters.find((s) => s.id === kind);
  const now = instantToWallTime(db.nowMs, region.timezone);
  const today = now.slice(0, 10);
  const site = `${slug(c.name)}.example`;
  const owner: Member = { ...base.members[0], telegramLinked: true };
  const mate = TEAMMATE[c.id];
  const members: Member[] = [owner];
  if (mate) members.push({ id: `${c.id}-m2`, name: mate.name, initials: initialsOf(mate.name), color: "#2F7FE0", role: mate.role, email: `${mate.name.split(" ")[0].toLowerCase()}@${site}`, telegramLinked: mate.role === "approver", lastActiveAt: `${addDays(today, -1)}T16:20`, invited: false });
  if (c.approverEmail) members.push({ id: `${c.id}-m3`, name: c.approverEmail.split("@")[0].replace(/^./, (x) => x.toUpperCase()), initials: c.approverEmail.slice(0, 2).toUpperCase(), color: "#0F9B8E", role: "approver", email: c.approverEmail, telegramLinked: false, lastActiveAt: null, invited: true });

  const products: Product[] = (st?.products ?? []).map((p) => ({ id: `${c.id}-${p.id}`, name: p.name, category: p.category, price: p.price ?? 0, sizes: "", stock: null, color: p.color, shape: p.shape, tags: p.tags, ...(p.price == null ? { priceKnown: false } : {}), ...(p.description ? { description: p.description } : {}), ...(p.billingPeriod ? { billingPeriod: p.billingPeriod } : {}), ...(p.linkKind ? { linkKind: p.linkKind, url: `https://${site}` } : {}) }));
  const { pillars } = businessKind(kind).planner;
  const workspace = {
    ...base.workspace,
    id: c.id, name: c.name, initials: c.initials, color: c.color, category: kind, city: CITY[c.country] ?? "",
    about: st?.about ?? `${c.name} is a local business.`, audience: st?.audience ?? "Local customers",
    website: `https://${site}`, phone: "", region, pausedUntil: c.paused ? ("forever" as const) : null,
    brand: { ...base.workspace.brand, colors: [c.color, ...base.workspace.brand.colors.slice(1)] },
    languages: { captions: [...base.workspace.languages.captions], default: base.workspace.languages.default },
  };
  const ids = workspacePlatforms(base.accounts.map((a) => a.platform));
  const accounts = blank ? [] : base.accounts.map((a, i) => ({ ...a, id: `${c.id}-acc${i}`, name: c.name, handle: `@${slug(c.name)}`, followers: Math.round(a.followers * (0.4 + c.usagePercent / 100)), health: c.health === "danger" && i === 0 ? ("needs_reconnect" as const) : ("connected" as const), tokenExpiresAt: `${addDays(today, 40 + i * 5)}T10:00` }));

  const titles = st?.posts?.length ? st.posts : products.map((p) => `${p.name} of the week`);
  const posts: ContentItem[] = [];
  const jobs: PublishJob[] = [];
  let n = 0;
  const post = (status: ContentItem["status"], at: WallTime, extra: Partial<ContentItem> = {}): ContentItem => {
    const prod = products.length ? products[n % products.length] : null;
    const item: ContentItem = {
      id: `${c.id}-c${++n}`, title: titles[(n - 1) % Math.max(1, titles.length)] ?? `Post ${n}`, productId: prod?.id ?? null, platforms: n % 3 === 0 ? [ids[0]] : ids,
      format: (["image", "carousel", "reel"] as const)[n % 3], status, scheduledAt: at, score: 78 + ((n * 7) % 18), pillar: n % 2 ? pillars[0] : "Behind the scenes",
      campaignId: null, step: null, changesRequested: false,
      captions: Object.fromEntries(workspace.languages.captions.map((l) => [l, l === "en" ? `${prod ? `${prod.name}: ` : ""}${st?.hook?.en ?? "Something new this week"}. ${st?.emoji ?? ""}`.trim() : (st?.hook?.[l] ?? "")])) as ContentItem["captions"],
      metrics: null, ...extra,
    };
    posts.push(item);
    return item;
  };
  if (!blank) {
    for (let i = 0; i < 4; i++) {
      const at: WallTime = `${addDays(today, -(i * 2 + 1))}T${i % 2 ? "18:00" : "12:30"}`;
      const reach = Math.round((900 + i * 310) * (0.6 + c.usagePercent / 100));
      const p = post("published", at, { metrics: { reach, likes: Math.round(reach * 0.05), comments: Math.round(reach * 0.006), saves: Math.round(reach * 0.01), shares: Math.round(reach * 0.004), engagementRate: Math.round((3.2 + ((i * 1.3) % 2.5)) * 10) / 10 } });
      p.platforms.forEach((pid, j) => jobs.push({ id: `${p.id}-j${j}`, postId: p.id, platform: pid, state: "published", step: 6, startedAt: at, attempts: [{ n: 1, at, result: "Published" }], url: `https://example.com/${slug(c.name)}/${p.id}` }));
    }
    for (let i = 0; i < c.waiting; i++) post("review", `${addDays(today, 1 + (i % 3))}T${["12:30", "18:00", "20:00"][i % 3]}`);
    for (let i = 0; i < c.failed; i++) {
      const at: WallTime = `${addDays(today, -i)}T09:00`;
      const p = post("failed", at, { failReason: "The platform said the image is too large." });
      jobs.push({ id: `${p.id}-j0`, postId: p.id, platform: p.platforms[0], state: "failed", step: 3, startedAt: at, note: p.failReason, attempts: [{ n: 1, at, result: "Image too large" }] });
    }
    if (c.nextPostAt || !c.paused) for (let i = 0; i < 3; i++) post("scheduled", i === 0 && c.nextPostAt ? c.nextPostAt : `${addDays(today, 2 + i)}T${i % 2 ? "12:30" : "18:00"}`);
  }

  const k = (c.usagePercent + 20) / 82;
  const scaleKpi = (x: Kpi): Kpi => (x.unit === "percent" ? x : { ...x, value: Math.round(x.value * k), spark: x.spark.map((v) => Math.round(v * k)) });
  const top = products[0]?.name ?? "Your best product";
  const analytics = {
    ...base.analytics,
    kpis: blank ? [] : base.analytics.kpis.map(scaleKpi),
    reach: Object.fromEntries(Object.entries(base.analytics.reach).map(([id, v]) => [id, v!.map((x) => Math.round(x * k * 10) / 10)])) as Partial<Record<PlatformId, number[]>>,
    insights: [
      { label: "verified" as const, title: `${top} posts get 1.6× your average reach`, evidence: `5 posts in 6 weeks · compared with your other ${products.length > 1 ? "products" : "posts"}`, change: `Added one more ${top} post to next week` },
      { label: "verified" as const, title: "Evening posts beat lunchtime posts", evidence: "Posts at 18:00 reached 30% more people (12 posts compared)", change: "Moved 2 posts to 18:00" },
      { label: "ai" as const, title: "Try a weekly behind-the-scenes post", evidence: "Behind-the-scenes posts did well for similar businesses", change: "Suggested for Fridays" },
    ],
    markers: [],
  };
  return {
    ...base,
    workspace, members, accounts, products, posts, jobs, analytics,
    campaigns: [], qualityChecks: {}, telegram: [], videos: {}, telegramActive: undefined, demoExpired: [], notifySoon: false,
    notifications: [],
    audit: [{ id: `${c.id}-a1`, at: `${addDays(today, -30)}T10:00`, who: owner.name, via: "web" as const, what: "Created the workspace" }],
  };
}

/** Stores the current workspace on the shelf and opens another one. */
export function switchWorkspace(id: string): void {
  const db = getDb();
  if (db.workspace.id === id) return;
  const c = db.clients.find((x) => x.id === id);
  if (!c) throw new Error("unknown client");
  db.shelf = { ...db.shelf, [db.workspace.id]: take(db) };
  const next = db.shelf[id] ?? seedClient(c);
  delete db.shelf[id];
  put(db, next);
}

/** Removes a workspace's data (current or shelved). */
export function dropWorkspace(id: string): void {
  const db = getDb();
  if (db.shelf?.[id]) delete db.shelf[id];
}

/** Live counts for the switcher and All clients: opened workspaces count their own posts; the others use the stored summary. */
export function liveClients(): ClientWorkspace[] {
  const db = getDb();
  return db.clients.map((c) => {
    const data: WorkspaceData | undefined = c.id === db.workspace.id ? take(db) : db.shelf?.[c.id];
    if (!data) return c;
    const tz = data.workspace.region.timezone;
    const now = instantToWallTime(db.nowMs, tz);
    const waiting = data.posts.filter((p) => p.status === "review").length;
    const failed = data.posts.filter((p) => p.status === "failed").length;
    const next = data.posts.filter((p) => (p.status === "scheduled" || p.status === "approved") && p.scheduledAt > now).map((p) => p.scheduledAt).sort()[0] ?? null;
    const reconnect = data.accounts.some((a) => a.health === "needs_reconnect");
    const health = reconnect ? "danger" : failed || data.accounts.some((a) => a.health === "expiring") ? "warn" : "ok";
    const r = data.workspace.region;
    return { ...c, name: data.workspace.name, initials: data.workspace.initials || initialsOf(workspaceLabel(data.workspace.name)), color: data.workspace.color, waiting, failed, nextPostAt: data.workspace.pausedUntil ? null : next, paused: !!data.workspace.pausedUntil, health, country: r.country, currency: r.currency };
  });
}
