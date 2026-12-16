/* Daily and weekly Telegram reports (jobs.md §3 `reports:tick`, every 15 minutes). A workspace's report hour comes
   from its automation rules ("Daily at 21:00 on Telegram"; 21:00 when none is set). Each linked chat whose alert is on
   gets the daily summary once a day, after that hour (not more than 3 hours late, so a stopped worker doesn't send
   yesterday's news at breakfast), and the weekly report on the first day of the workspace's week. The day already
   sent is kept on the link, so restarts and overlapping ticks never send twice. */
import { automationRepo, postsRepo, systemRepo, telegramRepo, withSystem, withWorkspace } from "@contentbee/db";
import { analyticsPlace, weeklyReportFor } from "@contentbee/engine";
import { instantToWallTime, wallTimeToInstant } from "@contentbee/shared/rules/format";
import { approvalTimePassed, waitingForApproval } from "@contentbee/shared/rules/posts";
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
  const waiting = await waitingLine(p);
  const next = (await postsRepo.list(p.s, { statuses: ["scheduled", "approved"], from: wallTimeToInstant(p.nowWall, p.tz) }))
    .filter((x) => x.scheduledAt)
    .sort((a, b) => a.scheduledAt!.getTime() - b.scheduledAt!.getTime())
    .slice(0, 2);
  const nextText = next.map((x) => p.fmt.when(toWall(p, x.scheduledAt!))).join(", ") || "nothing scheduled";
  // Reach and engagement of the last full day the platforms have numbers for (yesterday).
  const place = await analyticsPlace(p.s, wallTimeToInstant(p.nowWall, p.tz));
  const yesterday = place.days.filter((d) => d.day === addDays(today, -1));
  const reach = yesterday.reduce((n, d) => n + d.reach, 0);
  const rate = reach ? (yesterday.reduce((n, d) => n + d.engagementRate * d.reach, 0) / reach) : 0;
  const results = reach ? [`👀 ${p.fmt.number(reach)} people reached yesterday · ${p.fmt.percent(rate)} engagement`] : [];
  return [`🌙 Today in short:`, `📣 ${plural(published.length, "post")} published`, ...results, `✅ ${viaTelegram} approved on Telegram`, waiting, `⏭️ Next: ${nextText}`].join("\n");
}

/** The weekly report (the same lines as the app and the PDF: posts, reach and engagement against the week before, the
 *  best post, what was learned, what is planned), plus what waits for the reader. */
export async function weeklyText(p: Place): Promise<string> {
  const { report } = await weeklyReportFor(p.s, await analyticsPlace(p.s, wallTimeToInstant(p.nowWall, p.tz)));
  return [`📊 Your week at ${p.name}:`, ...report.lines, await waitingLine(p)].join("\n");
}

/** (A6 fix) What waits for the reader, with the app's one definition (in review, no changes asked; A3 fix): the same
 *  count as the approvals page, and the ones whose time already passed said apart (they need a new time, not a yes). */
export function waitingText(rows: { status: string; changesRequested: boolean | null; scheduledAt: Date | null }[], nowWall: WallTime, tz: string): string {
  const waiting = rows.filter((x) => waitingForApproval({ status: x.status as "review", changesRequested: !!x.changesRequested }));
  const passed = waiting.filter((x) => x.scheduledAt && approvalTimePassed({ status: "review", scheduledAt: instantToWallTime(x.scheduledAt, tz) }, nowWall)).length;
  return `⏳ ${waiting.length} waiting for you${passed ? ` · ${passed} with the time passed: pick a new time in the app` : ""}`;
}

const waitingLine = async (p: Place) => waitingText(await postsRepo.list(p.s, { statuses: ["review"] }), p.nowWall, p.tz);

const toWall = (p: Place, d: Date) => instantToWallTime(d, p.tz);
