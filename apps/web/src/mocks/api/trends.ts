/* (R1) Trend reading in the demo: the same functions as the real API (Settings → Trend reading, onboarding). The demo
   has no browser reading anything: the scenario panel "reads" a page (made-up public counts, never anyone's name) and
   can show the stop after a checkpoint. Texts and rules come from @contentbee/shared/rules/trends.
   (R2) The own insights: their own switch, a row per connected account (last read, next read), and a scenario-panel
   "read" with made-up totals for the own account (never anyone's name) that Analytics shows as "Your audience", the
   best-time grid weighs in and the insights list takes as ESTIMATED insights. Rules from @contentbee/shared/rules/insights. */
import type { TrendStatus } from "@contentbee/shared/contract";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { checkPicks, fill, ruleSuggestions, signalGroups, stopNoticeText, trendPace, trendPlatforms, trendTargets, trendTexts, type TrendPicks, type TrendSignalRow } from "@contentbee/shared/rules/trends";
import { registry } from "@contentbee/shared/platforms/registry";
import type { AudienceInsight, Insight, PlatformSignal } from "@contentbee/shared/types";
import { audienceGrid, audienceInsights, blendGrids, INSIGHTS_DEFAULTS, insightsPlatforms, insightsStopNoticeText, onlineText } from "@contentbee/shared/rules/insights";
import { regionFmt } from "@contentbee/shared/rules/region";
import { commentsPlatforms } from "@contentbee/shared/rules/comments";
import { addDays } from "@contentbee/shared/rules/region";
import { addAudit, addNotification, getDb, me, nextId, nowWall } from "../state";
import { duplicatesPlan, ruleTrendIdea, TREND_CHECK_WHY, trendCandidates, trendCheckDecision, trendCheckTexts, trendCheckViewOf, trendPlanOf, trendSlot, trendWhy, trendWindow, type TrendCheckSkip, type TrendCheckView } from "@contentbee/shared/rules/trend-check";
import { simplePostAi } from "@contentbee/shared/rules/captions";
import { formatMoney, instantToWallTime } from "@contentbee/shared/rules/format";
import { defaultRatio } from "@contentbee/shared/rules/studio";
import { promotable } from "@contentbee/shared/rules/brand-kit";
import { ideaPost, bestGrid } from "./planning";
import { ApiError, read, write } from "./core";

export type MockTrends = {
  on: boolean;
  picks: TrendPicks;
  stops: Record<string, { code: string; at: string; message: string }>;
  today: Record<string, number>;
  lastReadAt: string | null;
  read: string[];
  recent: TrendStatus["recent"];
  rows: TrendSignalRow[];
  /** (R2) */
  insightsOn?: boolean;
  insightsRead?: Record<string, string>;
  /** (R3) The twice-weekly trend check: its switch (default on) and the checks made, newest first. */
  checkOn?: boolean;
  checks?: MockCheck[];
  /** (R3) The scenario panel's "new window" count (the demo clock stands still). */
  checkRound?: number;
  /** (R4) The comment helper's switch (default off). */
  commentsOn?: boolean;
};

/** (R3) One check of the demo's trend check. */
export type MockCheck = { window: string; at: string; outcome: "suggested" | "none"; skip: TrendCheckSkip | null; text: string; postId: string | null; trend: string | null };

function state(): MockTrends {
  const db = getDb() as ReturnType<typeof getDb> & { trends?: MockTrends };
  db.trends ??= { on: false, picks: { hashtags: [], competitors: [] }, stops: {}, today: {}, lastReadAt: null, read: [], recent: [], rows: [] };
  return db.trends;
}

const pname = (p: string) => (registry.has(p) ? registry.manifest(p as PlatformId).name : p);

function browserPaired(): boolean {
  const db = getDb() as ReturnType<typeof getDb> & { browser?: { devices: unknown[] } };
  return (db.browser?.devices.length ?? 0) > 0;
}

function view(): TrendStatus {
  const t = state();
  const targets = trendTargets(t.picks);
  const platforms = { hashtag: trendPlatforms("hashtag"), explore: trendPlatforms("explore"), competitor: trendPlatforms("competitor") };
  const readers = [...new Set([...platforms.hashtag, ...platforms.explore, ...platforms.competitor])];
  const limit = trendPace().dailyPages;
  const pending = targets.filter((x) => !t.read.includes(x.key) && !t.stops[x.platform]);
  const wait: TrendStatus["wait"] = !t.on ? "off" : !targets.length ? "no_picks" : !pending.length ? (Object.keys(t.stops).length && targets.some((x) => t.stops[x.platform] && !t.read.includes(x.key)) ? "stopped" : "done") : !browserPaired() ? "offline" : "gap";
  return {
    on: t.on,
    picks: t.picks,
    platforms,
    dailyLimit: limit,
    today: readers.map((p) => ({ platform: p, pages: t.today[p] ?? 0 })),
    lastReadAt: t.lastReadAt,
    stops: Object.entries(t.stops).map(([platform, s]) => ({ platform: platform as PlatformId, ...s })),
    wait,
    browser: browserPaired(),
    progress: { read: targets.filter((x) => t.read.includes(x.key)).length, total: targets.length },
    recent: t.recent.slice(0, 8),
    insights: insightsView(t),
    check: mockCheckView(),
    comments: commentsView(t),
  };
}

/** (R4) The comment helper's line in Settings: on/off, what it waits for, how many comments wait for a person. */
function commentsView(t: MockTrends): TrendStatus["comments"] {
  const db = getDb() as ReturnType<typeof getDb> & { comments?: { list: { status: string }[] } };
  const open = (db.comments?.list ?? []).filter((c) => ["suggested", "flagged", "failed"].includes(c.status)).length;
  const can = new Set<string>(commentsPlatforms());
  const accounts = db.accounts.filter((a) => can.has(a.platform));
  const posts = db.posts.filter((p) => p.status === "published" && p.platforms.some((x) => can.has(x)));
  const wait: TrendStatus["comments"]["wait"] = !t.commentsOn ? "off" : !accounts.length ? "no_account" : !posts.length ? "no_posts" : accounts.every((a) => t.stops[a.platform]) ? "stopped" : !browserPaired() ? "offline" : "gap";
  return { on: !!t.commentsOn, wait, open };
}

/** (R2) The demo's own accounts that can be read (connected, on a platform that reads insights). */
function ownAccounts() {
  const can = new Set<string>(insightsPlatforms());
  const seen = new Set<string>();
  return getDb().accounts.filter((a) => can.has(a.platform) && !seen.has(a.platform) && seen.add(a.platform));
}

function insightsView(t: MockTrends): TrendStatus["insights"] {
  const on = !!t.insightsOn;
  const accounts = ownAccounts();
  const read = t.insightsRead ?? {};
  const next = (p: string) => (read[p] ? nowWallPlus(read[p], INSIGHTS_DEFAULTS.refreshMs) : nowWall());
  const due = accounts.filter((a) => !t.stops[a.platform] && (!read[a.platform] || next(a.platform) <= nowWall()));
  const wait: TrendStatus["insights"]["wait"] = !on ? "off" : !accounts.length ? "no_account" : !due.length ? (accounts.every((a) => t.stops[a.platform]) ? "stopped" : "done") : !browserPaired() ? "offline" : "gap";
  return {
    on,
    wait,
    accounts: accounts.map((a) => ({ platform: a.platform, name: a.name, lastReadAt: read[a.platform] ?? null, nextReadAt: on && !t.stops[a.platform] ? next(a.platform) : null, state: read[a.platform] ? "done" : null })),
  };
}

/** A wall time `ms` later (wall times are read as UTC for the arithmetic, as everywhere in the demo). */
function nowWallPlus(wall: string, ms: number): string {
  return new Date(Date.parse(`${wall}:00Z`) + ms).toISOString().slice(0, 16);
}

export const trendsApi = {
  get: () => read("page", view, view),
  save: (input: { on?: boolean; picks?: TrendPicks; insightsOn?: boolean; checkOn?: boolean; commentsOn?: boolean }) =>
    write(() => {
      const t = state();
      const on = input.on ?? t.on;
      // the picks' minimum counts only matter when trend reading itself changes (insights need no picks)
      const { picks, problems } = checkPicks(input.picks ?? t.picks, on && (input.on !== undefined || input.picks !== undefined));
      if (problems.length) throw new ApiError(problems.join(" "), "invalid");
      t.on = on;
      t.picks = picks;
      if (input.insightsOn !== undefined && input.insightsOn !== !!t.insightsOn) {
        t.insightsOn = input.insightsOn;
        addAudit(me().name, "web", input.insightsOn ? `Turned on reading your insights (${insightsPlatforms().map(pname).join(", ")})` : "Turned off reading your insights");
      }
      if (input.commentsOn !== undefined && input.commentsOn !== !!t.commentsOn) {
        t.commentsOn = input.commentsOn;
        addAudit(me().name, "web", input.commentsOn ? `Turned on the comment helper (${commentsPlatforms().map(pname).join(", ")})` : "Turned off the comment helper");
      }
      if (input.checkOn !== undefined && input.checkOn !== (t.checkOn ?? true)) {
        t.checkOn = input.checkOn;
        addAudit(me().name, "web", input.checkOn ? "Turned on the twice-weekly trend check" : "Turned off the twice-weekly trend check");
      }
      if (input.picks) addAudit(me().name, "web", `Changed trend reading picks: ${picks.hashtags.length} hashtags, ${picks.competitors.length} competitors`);
      if (input.on !== undefined) addAudit(me().name, "web", input.on ? "Turned on trend reading" : "Turned off trend reading");
      return view();
    }),
  resume: (platform: PlatformId) =>
    write(() => {
      const t = state();
      if (t.stops[platform]) {
        delete t.stops[platform];
        addAudit(me().name, "web", `Resumed trend reading on ${pname(platform)}`);
      }
      return view();
    }),
  /** (R3) "Check now": the trend check for the current window (a checked window answers with its result). */
  check: () =>
    write((): TrendCheckView => {
      if (!(state().checkOn ?? true)) throw new ApiError(trendCheckTexts.off, "invalid");
      runDemoCheck();
      return mockCheckView();
    }),
  suggest: () =>
    write((): TrendPicks & { by: "ai" | "rules" } => {
      const db = getDb();
      const competitors = (db.research.competitors ?? []).map((c) => ({ name: c.name, url: c.url ?? null, handle: c.handle }));
      const candidates = competitors
        .map((c) => ({ platform: "instagram" as PlatformId, handle: c.handle.replace(/^@/, ""), name: c.name }))
        .filter((c) => /^[\p{L}\p{M}\p{N}_.-]+$/u.test(c.handle));
      const s = ruleSuggestions({ brandHashtags: db.workspace.brand.hashtags, category: db.workspace.category, products: db.products.map((p) => p.name), city: db.workspace.city, candidates });
      return { ...s, by: "rules" };
    }),
};

/* ---------- demo controls (scenario panel) ---------- */

const DEMO_HOOKS = ["Three ways to wear it this week", "Behind the scenes: how we make it", "New in, and it sold out once already"];

/** The demo "reads" the next due page: made-up public counts (no names), shown on the Research page as platform signals. */
export function demoReadTrends(): { ok: boolean; message: string } {
  const t = state();
  const target = trendTargets(t.picks).find((x) => !t.read.includes(x.key) && !t.stops[x.platform]);
  if (!t.on || !target) return { ok: false, message: t.on ? "Every page was read this week (or reading is stopped)." : "Turn on trend reading in Settings first." };
  const db = getDb();
  const at = nowWall();
  const readAt = new Date(db.nowMs).toISOString();
  const formats = target.platform === "facebook" ? ["image", "video", "text"] : ["reel", "reel", "carousel", "reel", "image"];
  formats.forEach((format, i) =>
    t.rows.push({ id: nextId("sig"), platform: target.platform, kind: target.kind, target: target.value.toLowerCase(), url: `${registry.manifest(target.platform).browser?.homeUrl ?? ""}p/DEMO${i}/`, format, likes: 900 + 350 * i, comments: 20 + 7 * i, views: format === "reel" ? 12_000 + 3_000 * i : null, snippet: DEMO_HOOKS[i % DEMO_HOOKS.length], hook: DEMO_HOOKS[i % DEMO_HOOKS.length], hashtags: [], sound: format === "reel" ? "Original audio" : null, readAt }),
  );
  const pages = target.platform === "facebook" ? 1 : 4;
  t.read.push(target.key);
  t.today[target.platform] = (t.today[target.platform] ?? 0) + pages;
  t.lastReadAt = at;
  t.recent.unshift({ platform: target.platform, kind: target.kind, target: target.value, state: "done", pages, items: formats.length, at });
  db.research.signals = signalGroups(t.rows).map(
    (g): PlatformSignal => ({ platform: g.platform as PlatformId, kind: g.kind, target: g.target, title: g.title, posts: g.posts, formats: g.formats, medianLikes: g.medianLikes, medianComments: g.medianComments, medianViews: g.medianViews, hooks: g.hooks, sounds: g.sounds, readAt: at, url: g.url }),
  );
  addAudit("Chrome on this computer", "system", `Read ${target.kind === "explore" ? `${pname(target.platform)} Explore` : target.kind === "hashtag" ? `#${target.value} on ${pname(target.platform)}` : `@${target.value} on ${pname(target.platform)}`}: ${formats.length} public posts (${pages} pages)`);
  return { ok: true, message: `Read ${target.key.split(":").slice(1).join(" ")}: ${formats.length} public posts.` };
}

/** The demo's next read hits a checkpoint: reading stops on that platform with a notice, until Resume. */
export function demoTrendCheckpoint(platform: PlatformId = trendPlatforms("hashtag")[0] ?? "instagram"): { ok: boolean; message: string } {
  const t = state();
  if (t.stops[platform]) return { ok: false, message: `Trend reading is already stopped on ${pname(platform)}.` };
  const lang = getDb().workspace.languages.default;
  t.stops[platform] = { code: "checkpoint", at: nowWall(), message: `${pname(platform)} showed a check, a warning or a login page.` };
  t.recent.unshift({ platform, kind: "hashtag", target: t.picks.hashtags[0] ?? "", state: "failed", pages: 1, items: 0, at: nowWall() });
  addNotification("trends_stopped", stopNoticeText(platform, lang));
  addAudit("ContentBee", "system", `Stopped reading trends on ${pname(platform)}: the page showed a checkpoint`);
  return { ok: true, message: fill(trendTexts(lang).stoppedTitle, { platform: pname(platform) }) };
}

/* ---------- (R2) the page's own insights in the demo ---------- */

/** The demo "reads" the next due own account's insights: made-up totals for the own account only (no names, no
 *  captions), stored as Analytics' "Your audience", weighed into the best-time grid and added as ESTIMATED insights. */
export function demoReadInsights(): { ok: boolean; message: string } {
  const t = state();
  const view = insightsView(t);
  const next = view.accounts.find((a) => !t.stops[a.platform] && (!a.lastReadAt || (a.nextReadAt ?? "") <= nowWall()));
  if (!t.insightsOn) return { ok: false, message: "Turn on insights reading in Settings → Trend reading first." };
  if (!next) return { ok: false, message: view.accounts.length ? "Every account was read recently (or reading is stopped)." : "Connect a Page or account first." };
  const db = getDb();
  const at = nowWall();
  const p = next.platform;
  const fmt = regionFmt(db.workspace.region, at);
  const reel = registry.manifest(p).formats.includes("reel");
  // the browser's hours are already the workspace's in the demo
  const hours = Array.from({ length: 24 }, (_, h) => (h >= 18 && h <= 20 ? 100 : h >= 11 && h <= 13 ? 70 : h >= 8 && h <= 22 ? 35 : 5));
  const days = [70, 75, 80, 85, 100, 90, 60];
  const formats = reel ? [{ format: "reel", share: 58 }, { format: "image", share: 27 }, { format: "carousel", share: 15 }] : [{ format: "image", share: 52 }, { format: "video", share: 33 }, { format: "text", share: 15 }];
  const home = registry.manifest(p).browser?.homeUrl ?? "";
  const base = db.accounts.find((a) => a.platform === p)?.followers ?? 1000;
  const prev = (db.analytics.audience ?? []).find((a) => a.platform === p);
  const followers = (prev?.followers ?? base) + 24;
  const hour = (h: number) => fmt.time(`2026-01-05T${String(h).padStart(2, "0")}:00`);
  const day = (d: number) => fmt.weekday(addDays("2026-01-05", d), "long");
  const row: AudienceInsight = {
    platform: p,
    readAt: at,
    periodDays: 28,
    reach: reel ? 8_900 : 5_400,
    engaged: reel ? 640 : 320,
    followers,
    followersChange: 42,
    profileVisits: 210,
    hours,
    days,
    online: onlineText(hours, days, { hour, day }),
    formats,
    topPosts: [0, 1, 2].map((i) => ({ url: `${home}p/OWN${i + 1}/`, format: formats[i % formats.length].format, reach: 2_100 - 600 * i, views: null, likes: 140 - 40 * i, comments: 12 - 3 * i, shares: null })),
    notes: [],
    followersTrend: [...(prev?.followersTrend ?? [{ day: addDays(at.slice(0, 10), -2), followers: followers - 24 }]), { day: at.slice(0, 10), followers }],
  };
  db.analytics.audience = [...(db.analytics.audience ?? []).filter((a) => a.platform !== p), row];
  // the best-time grid weighs the online hours in; the insights list takes them (ESTIMATED, from your browser)
  const g = audienceGrid(hours, days);
  const own = db.analytics.bestTime[p];
  if (g) db.analytics.bestTime = { ...db.analytics.bestTime, ...blendGrids(own ? { [p]: own } : {}, { [p]: g }) };
  const now = new Date(Date.parse(`${at}:00Z`));
  const extra = audienceInsights([{ platform: p, readAt: now, periodDays: 28, hours, days, formats }], now, { hour, day, date: () => fmt.date(at, { day: "numeric", month: "short" }), number: fmt.number });
  db.analytics.insights = [...extra.map((x): Insight => ({ ...x, id: nextId("ins") })), ...db.analytics.insights.filter((i) => !extra.some((x) => x.key === i.key))];
  t.insightsRead = { ...(t.insightsRead ?? {}), [p]: at };
  t.today[p] = (t.today[p] ?? 0) + 3;
  addAudit("Chrome on this computer", "system", `Read the insights of your ${pname(p)} account (3 pages)`);
  return { ok: true, message: `Read your ${pname(p)} insights.` };
}

/** (R2) The demo's next insights read hits a checkpoint: reading stops on that platform (trend reads too) until Resume. */
export function demoInsightsCheckpoint(): { ok: boolean; message: string } {
  const t = state();
  const p = ownAccounts().find((a) => !t.stops[a.platform])?.platform;
  if (!p) return { ok: false, message: "No account to stop (connect one, or reading is already stopped)." };
  const lang = getDb().workspace.languages.default;
  t.stops[p] = { code: "checkpoint", at: nowWall(), message: `${pname(p)} showed a check, a warning or a login page.` };
  addNotification("trends_stopped", insightsStopNoticeText(p, lang));
  addAudit("ContentBee", "system", `Stopped reading insights on ${pname(p)}: the page showed a checkpoint`);
  return { ok: true, message: fill(trendTexts(lang).stoppedTitle, { platform: pname(p) }) };
}

/* ---------- (R3) the twice-weekly trend check in the demo ---------- */

/** The demo's current check window (its clock stands still: the scenario panel's "new window" moves to the next). */
function demoWindow() {
  const db = getDb();
  const r = db.workspace.region;
  const w = trendWindow(db.nowMs, r.timezone, r.weekStart);
  const round = state().checkRound ?? 0;
  return { ...w, key: round ? `${w.key}#${round}` : w.key };
}

const wallOf = (ms: number) => instantToWallTime(ms, getDb().workspace.region.timezone);

export function mockCheckView(): TrendCheckView {
  const t = state();
  const w = demoWindow();
  const last = t.checks?.[0] ?? null;
  const checked = t.checks?.some((c) => c.window === w.key);
  const next = checked ? w.nextDueAt : Math.max(w.dueAt, getDb().nowMs);
  return trendCheckViewOf({ on: t.checkOn ?? true, last: last ? { at: last.at, outcome: last.outcome, text: last.text, postId: last.postId, trend: last.trend ? { title: last.trend } : null } : null, next: wallOf(next) });
}

/** The demo's check for the current window, with the same rules as the real one (code's idea: the demo never calls a
 *  model). A strong trend that fits makes one extra post, written (the simple version) and waiting in Approvals. */
export function runDemoCheck(): { ok: boolean; message: string } {
  const t = state();
  const db = getDb();
  const w = demoWindow();
  const done = t.checks?.find((c) => c.window === w.key);
  if (done) return { ok: false, message: `${trendCheckTexts.already} ${done.text}` };
  const now = db.nowMs;
  const at = nowWall();
  const connected = new Set(db.accounts.map((a) => a.platform));
  const formats: Record<string, readonly string[]> = {};
  for (const m of registry.enabled()) if (connected.has(m.id)) formats[m.id] = m.formats;
  const findings = db.research.findings.filter((f) => f.label !== "ai").map((f) => ({ id: f.id, label: f.label, title: f.title, detail: f.detail }));
  const insights = db.analytics.insights.map((i) => ({ id: i.id ?? i.key ?? "", key: i.key ?? "", title: i.title, undone: !!i.undone }));
  const groups = signalGroups(t.rows);
  const candidates = trendCandidates(groups, { now, formats, name: pname, findings, insights });
  const paused = db.workspace.pausedUntil === "forever";
  const recentTrendKeys = db.posts.filter((p) => p.plan?.trend).map((p) => p.plan!.trend!.key);
  const today = at.slice(0, 10);
  const planned = db.posts.filter((p) => p.scheduledAt >= addDays(today, -1) && p.scheduledAt < addDays(today, 8)).map((p) => ({ title: p.title, at: p.scheduledAt }));
  const record = (c: Omit<MockCheck, "window" | "at">) => {
    t.checks = [{ window: w.key, at, ...c }, ...(t.checks ?? [])];
    addAudit("ContentBee", "web", c.outcome === "suggested" ? `Trend check: suggested an extra post “${db.posts.find((p) => p.id === c.postId)?.title ?? ""}” for approval` : `Trend check: no extra post. ${c.text}`);
  };
  const none = (skip: TrendCheckSkip) => {
    record({ outcome: "none", skip, text: TREND_CHECK_WHY[skip], postId: null, trend: null });
    return { ok: true, message: TREND_CHECK_WHY[skip] };
  };
  const decision = trendCheckDecision({ on: t.checkOn ?? true, candidates, signalCount: groups.length, paused, postsLeft: null, recentTrendKeys });
  if (!decision.go) return none(decision.skip);
  const c = decision.candidates[0];
  const products = db.products.filter((p) => promotable({ stock: p.stock, promote: p.promote })).map((p) => ({ id: p.id, name: p.name }));
  const idea = ruleTrendIdea(c, products, planned);
  if (duplicatesPlan(idea.title, planned)) return none("duplicate");
  const slot = trendSlot(db.analytics.bestTime[c.platform] ?? bestGrid(), at, planned.map((p) => p.at), { pausedUntil: db.workspace.pausedUntil && db.workspace.pausedUntil !== "forever" ? db.workspace.pausedUntil : null });
  if (!slot) return none("no_room");
  const fmt = regionFmt(db.workspace.region, at);
  const plan = { why: trendWhy(c, (d) => fmt.date(`${d}T00:00`, { day: "numeric", month: "long" })), by: "rules" as const, auto: true, trend: trendPlanOf(c, w.key, pname) };
  const post = ideaPost({ title: idea.title, at: slot, productId: idea.productId, format: c.format, platforms: [c.platform], pillar: idea.productId ? "Product" : "Behind the scenes", plan });
  writeSimple(post);
  post.status = "review";
  db.posts.push(post);
  addNotification("approval_waiting", `Extra post from the trend check: “${post.title}” is written and waiting for your approval`);
  addAudit("ContentBee", "web", `ContentBee wrote the trend check's extra post “${post.title}” and sent it for approval`);
  record({ outcome: "suggested", skip: null, text: trendCheckTexts.suggested(post.title), postId: post.id, trend: c.title });
  return { ok: true, message: trendCheckTexts.suggested(post.title) };
}

/** The simple version of a post's captions (the demo never calls a model), as the studio's "Write it" writes it. */
function writeSimple(p: ReturnType<typeof ideaPost>): void {
  const db = getDb();
  const ws = db.workspace;
  const product = p.productId ? db.products.find((x) => x.id === p.productId) : undefined;
  const money = product && product.priceKnown !== false ? formatMoney(product.price, ws.region) : null;
  const ai = simplePostAi(
    { title: p.title, product: product ? { name: product.name, sizes: product.sizes, names: product.names, tags: product.tags, category: product.category } : null, money, cta: ws.brand.ctas[0] ?? "", ctas: ws.brand.ctas, platforms: p.platforms, defaultLanguage: ws.languages.default, languages: ws.languages.captions, brandHashtags: ws.brand.hashtags },
    ws.region,
    (pid) => registry.manifest(pid),
    { at: new Date(db.nowMs).toISOString(), fallback: "off" },
  );
  p.ai = ai;
  p.versions = Object.fromEntries(
    p.platforms.map((pid) => {
      const v = ai.versions[pid]!;
      const captions = { ...p.captions, ...Object.fromEntries(Object.entries(v.captions).map(([l, set]) => [l, set.options[set.best].text])) };
      return [pid, { captions, hashtags: v.hashtags, ratio: defaultRatio(registry.manifest(pid)) }];
    }),
  );
  p.captions = { ...p.versions[p.platforms[0]]!.captions };
  p.score = 80;
}

/** (R3) Scenario panel: the next check window (the demo clock stands still), so the check can run again. */
export function demoNextCheckWindow(): { ok: boolean; message: string } {
  const t = state();
  t.checkRound = (t.checkRound ?? 0) + 1;
  return { ok: true, message: "A new trend-check window started." };
}
