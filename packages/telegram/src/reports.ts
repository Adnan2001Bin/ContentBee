/* Daily and weekly Telegram reports (jobs.md §3 `reports:tick`, every 15 minutes). A workspace's report hour comes
   from its automation rules ("Daily at 21:00 on Telegram"; 21:00 when none is set). Each linked chat whose alert is on
   gets the daily summary once a day, after that hour (not more than 3 hours late, so a stopped worker doesn't send
   yesterday's news at breakfast), and the weekly report on the first day of the workspace's week. The day already
   sent is kept on the link, so restarts and overlapping ticks never send twice. */
import { automationRepo, postsRepo, systemRepo, telegramRepo, withSystem, withWorkspace } from "@contentbee/db";
import { instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import type { WallTime } from "@contentbee/shared/types";
import { place, platformNames, type Bot, type Outgoing, type Place } from "./bot";

const LATE_LIMIT_MIN = 180;
const WEEK_START_DOW: Record<string, number> = { sunday: 0, monday: 1, saturday: 6 };

/** "21:00" from the rules' report text, or null when reports are off. */
export function reportTime(report: string | null | undefined): string | null {
  if (report && /\boff\b|never|no report/i.test(report)) return null;
  const m = /(\d{1,2}):(\d{2})/.exec(report ?? "");
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "21:00";
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const dayOf = (wall: WallTime) => new Date(`${wall.slice(0, 10)}T12:00:00Z`).getUTCDay();
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export type ReportsResult = { workspaces: number; daily: number; weekly: number; soon: number };

/** "Going out soon" looks this far ahead (the tick runs every 15 minutes). */
export const SOON_MIN = 60;

export async function reportsTick(bot: Bot): Promise<ReportsResult> {
  const ids = await withSystem(bot.d.db, (s) => systemRepo.workspacesWithTelegram(s));
  const r: ReportsResult = { workspaces: ids.length, daily: 0, weekly: 0, soon: 0 };
  for (const id of ids) {
    try {
      const out = await withWorkspace(bot.d.db, id, async (s) => {
        const p = await place(s, bot.d.clock);
        const res: Outgoing[] = await soonReminders(bot, p, r);
        const at = reportTime((await automationRepo.rules(s))?.report);
        if (!at) return res;
        const late = minutes(p.nowWall.slice(11, 16)) - minutes(at);
        if (late < 0 || late > LATE_LIMIT_MIN) return res;
        const today = p.nowWall.slice(0, 10);
        for (const c of await bot.chatsFor(s, "daily_summary")) {
          if (!(await telegramRepo.markReport(s, c.linkId, "daily", today))) continue;
          res.push(await bot.say(p, c, { text: await dailyText(p), link: { href: "/app/analytics", label: "Full report" } }));
          r.daily++;
        }
        const weekStart = WEEK_START_DOW[p.fmt.region.weekStart] ?? 1;
        if (dayOf(p.nowWall) === weekStart) {
          for (const c of await bot.chatsFor(s, "weekly_report")) {
            if (!(await telegramRepo.markReport(s, c.linkId, "weekly", today))) continue;
            res.push(await bot.say(p, c, { text: await weeklyText(p), link: { href: "/app/analytics", label: "See the week" } }));
            r.weekly++;
          }
        }
        return res;
      });
      await bot.deliver(out);
    } catch (err) {
      bot.log.error({ err, workspaceId: id }, "telegram: report failed");
    }
  }
  return r;
}

/** Posts approved and going out within the hour: one reminder per member and post (a later time asks again). */
async function soonReminders(bot: Bot, p: Place, r: ReportsResult): Promise<Outgoing[]> {
  const now = bot.d.clock.now();
  const due = (await postsRepo.list(p.s, { statuses: ["scheduled", "approved"], from: now, to: new Date(now.getTime() + SOON_MIN * 60_000) })).filter((x) => x.scheduledAt);
  if (!due.length) return [];
  const chats = await bot.chatsFor(p.s, "post_soon");
  const res: Outgoing[] = [];
  for (const post of due) {
    const names = platformNames(post.versions.map((v) => v.platform));
    const text = `⏰ “${post.title}” goes out at ${p.fmt.time(toWall(p, post.scheduledAt!))} on ${names}.`;
    for (const c of chats) {
      if (await telegramRepo.remindedSince(p.s, c.memberId, post.id, new Date(now.getTime() - 2 * SOON_MIN * 60_000))) continue;
      res.push(await bot.say(p, c, { text, linkPostId: post.id, link: { href: `/app/studio/${post.id}`, label: "Open the post" } }));
      r.soon++;
    }
  }
  return res;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Today in short: published today, approved on Telegram today, waiting, and the next two times. */
export async function dailyText(p: Place): Promise<string> {
  const today = p.nowWall.slice(0, 10);
  const from = wallTimeToInstant(`${today}T00:00`, p.tz);
  const to = wallTimeToInstant(`${addDays(today, 1)}T00:00`, p.tz);
  const published = await postsRepo.list(p.s, { statuses: ["published"], from, to });
  const viaTelegram = await telegramRepo.approvalsVia(p.s, "telegram", from, to);
  const waiting = await postsRepo.list(p.s, { statuses: ["review"] });
  const next = (await postsRepo.list(p.s, { statuses: ["scheduled", "approved"], from: wallTimeToInstant(p.nowWall, p.tz) }))
    .filter((x) => x.scheduledAt)
    .sort((a, b) => a.scheduledAt!.getTime() - b.scheduledAt!.getTime())
    .slice(0, 2);
  const nextText = next.map((x) => p.fmt.when(toWall(p, x.scheduledAt!))).join(", ") || "nothing scheduled";
  return `🌙 Today in short:\n📣 ${plural(published.length, "post")} published\n✅ ${viaTelegram} approved on Telegram\n⏳ ${waiting.length} waiting for you\n⏭️ Next: ${nextText}`;
}

/** The last seven days: posts published, people reached so far, the best post, and what waits. */
export async function weeklyText(p: Place): Promise<string> {
  const today = p.nowWall.slice(0, 10);
  const from = wallTimeToInstant(`${addDays(today, -7)}T00:00`, p.tz);
  const to = wallTimeToInstant(`${today}T00:00`, p.tz);
  const published = await postsRepo.list(p.s, { statuses: ["published"], from, to });
  const metrics = await postsRepo.latestMetrics(p.s, published.map((x) => x.id));
  const reach = [...metrics.values()].reduce((n, m) => n + (m.reach ?? 0), 0);
  const best = [...published].sort((a, b) => (metrics.get(b.id)?.reach ?? 0) - (metrics.get(a.id)?.reach ?? 0))[0];
  const waiting = await postsRepo.list(p.s, { statuses: ["review"] });
  const lines = [
    `📊 Your week at ${p.name}:`,
    `📣 ${plural(published.length, "post")} published`,
    `👀 ${p.fmt.number(reach)} people reached so far`,
    ...(best && metrics.get(best.id) ? [`🏆 Best: “${best.title}” (${p.fmt.number(metrics.get(best.id)!.reach ?? 0)} reached)`] : []),
    `⏳ ${waiting.length} waiting for you`,
  ];
  return lines.join("\n");
}

const toWall = (p: Place, d: Date) => instantToWallTime(d, p.tz);
