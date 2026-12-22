/* (R1) Trend reading in the demo: the same functions as the real API (Settings → Trend reading, onboarding). The demo
   has no browser reading anything: the scenario panel "reads" a page (made-up public counts, never anyone's name) and
   can show the stop after a checkpoint. Texts and rules come from @contentbee/shared/rules/trends. */
import type { TrendStatus } from "@contentbee/shared/contract";
import type { PlatformId } from "@contentbee/shared/platforms/types";
import { checkPicks, fill, ruleSuggestions, signalGroups, stopNoticeText, trendPace, trendPlatforms, trendTargets, trendTexts, type TrendPicks, type TrendSignalRow } from "@contentbee/shared/rules/trends";
import { registry } from "@contentbee/shared/platforms/registry";
import type { PlatformSignal } from "@contentbee/shared/types";
import { addAudit, addNotification, getDb, me, nextId, nowWall } from "../state";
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
};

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
  };
}

export const trendsApi = {
  get: () => read("page", view, view),
  save: (input: { on?: boolean; picks?: TrendPicks }) =>
    write(() => {
      const t = state();
      const on = input.on ?? t.on;
      const { picks, problems } = checkPicks(input.picks ?? t.picks, on);
      if (problems.length) throw new ApiError(problems.join(" "), "invalid");
      t.on = on;
      t.picks = picks;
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
