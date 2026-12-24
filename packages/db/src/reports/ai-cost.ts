/* (B11a, from A10) The real AI cost per workspace per month from `ai_usage` (recorded calls only; reserved and released
   ones cost nothing), by task and model. `pnpm --filter @contentbee/db cost-report [YYYY-MM]` prints it; the numbers
   in specs/ai/providers.md §6 come from it. Read as cb_system: the report spans every workspace. */
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withSystem } from "../scope";

export type AiCostRow = {
  workspace: string;
  month: string;
  task: string;
  model: string;
  calls: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  /** US dollars (ai_usage keeps micro-dollars). */
  cost: number;
};

export type AiCostReport = {
  rows: AiCostRow[];
  /** Per workspace and month: the total, the posts made that month, and the cost per post. */
  totals: { workspace: string; month: string; cost: number; calls: number; posts: number; perPost: number | null }[];
  /** Per task and model, every workspace together. */
  byTask: { task: string; model: string; calls: number; cost: number; perCall: number }[];
};

const n = (v: unknown) => Number(v ?? 0);

export async function aiCostReport(db: Db, opts: { month?: string } = {}): Promise<AiCostReport> {
  if (opts.month && !/^\d{4}-\d{2}$/.test(opts.month)) throw new Error("month must look like 2026-12");
  return withSystem(db, async (s) => {
    const month = opts.month ? sql`and to_char(u.at at time zone 'UTC', 'YYYY-MM') = ${opts.month}` : sql``;
    const raw = await s.tx.execute(sql`
      select w.name as workspace, to_char(u.at at time zone 'UTC', 'YYYY-MM') as month, u.task, u.model,
             count(*) as calls, sum(u.input_tokens) as input, sum(u.cached_tokens) as cached, sum(u.output_tokens) as output,
             sum(u.cost_micros) as micros
        from ai_usage u join workspaces w on w.id = u.workspace_id
       where u.status = 'recorded' ${month}
       group by 1, 2, 3, 4
       order by 2, 1, 9 desc`);
    const rows: AiCostRow[] = raw.rows.map((r) => ({
      workspace: String(r.workspace), month: String(r.month), task: String(r.task), model: String(r.model),
      calls: n(r.calls), inputTokens: n(r.input), cachedTokens: n(r.cached), outputTokens: n(r.output), cost: n(r.micros) / 1e6,
    }));
    // posts made that month (every post row, also deleted ones: their AI cost was spent); the seed's posts count in
    // the month the seed ran
    const postsRaw = await s.tx.execute(sql`
      select w.name as workspace, to_char(p.created_at at time zone 'UTC', 'YYYY-MM') as month, count(*) as posts
        from posts p join workspaces w on w.id = p.workspace_id
       where true ${opts.month ? sql`and to_char(p.created_at at time zone 'UTC', 'YYYY-MM') = ${opts.month}` : sql``}
       group by 1, 2`);
    const posts = new Map(postsRaw.rows.map((r) => [`${r.workspace}|${r.month}`, n(r.posts)]));
    const totals = new Map<string, { workspace: string; month: string; cost: number; calls: number }>();
    const tasks = new Map<string, { task: string; model: string; calls: number; cost: number }>();
    for (const r of rows) {
      const t = totals.get(`${r.workspace}|${r.month}`) ?? { workspace: r.workspace, month: r.month, cost: 0, calls: 0 };
      t.cost += r.cost;
      t.calls += r.calls;
      totals.set(`${r.workspace}|${r.month}`, t);
      const k = tasks.get(`${r.task}|${r.model}`) ?? { task: r.task, model: r.model, calls: 0, cost: 0 };
      k.calls += r.calls;
      k.cost += r.cost;
      tasks.set(`${r.task}|${r.model}`, k);
    }
    return {
      rows,
      totals: [...totals.entries()].map(([key, t]) => {
        const p = posts.get(key) ?? 0;
        return { ...t, posts: p, perPost: p ? t.cost / p : null };
      }),
      byTask: [...tasks.values()].sort((a, b) => b.cost - a.cost).map((t) => ({ ...t, perCall: t.calls ? t.cost / t.calls : 0 })),
    };
  });
}

/** The report as Markdown tables (for specs/ai/providers.md §6). */
export function aiCostMarkdown(r: AiCostReport): string {
  const usd = (v: number) => `$${v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2)}`;
  const lines = ["| Workspace | Month | Calls | Posts | AI cost | Per post |", "|---|---|---:|---:|---:|---:|"];
  for (const t of r.totals) lines.push(`| ${t.workspace} | ${t.month} | ${t.calls} | ${t.posts} | ${usd(t.cost)} | ${t.perPost === null ? "–" : usd(t.perPost)} |`);
  lines.push("", "| Task | Model | Calls | Cost | Per call |", "|---|---|---:|---:|---:|");
  for (const t of r.byTask) lines.push(`| ${t.task} | ${t.model} | ${t.calls} | ${usd(t.cost)} | ${usd(t.perCall)} |`);
  return lines.join("\n");
}
