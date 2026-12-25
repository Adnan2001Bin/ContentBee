/* (B11a, from A10) The real AI cost per workspace per month from `ai_usage` (recorded calls only; reserved and released
   ones cost nothing), by task and model. `pnpm --filter @contentbee/db cost-report [YYYY-MM]` prints it; the numbers
   in specs/ai/providers.md §6 come from it. Read as cb_system: the report spans every workspace. */
import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../client";
import { withSystem, type SystemTx } from "../scope";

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

/** (AD2) The same numbers over a range of UTC days, for the admin AI page: totals, per day, per model, per task (agent)
 *  and the most expensive workspaces. The same rules: recorded calls only, and "per post" counts every post made in the
 *  range, also deleted ones (their AI cost was spent). */
export type AiUsageReport = {
  total: { cost: number; calls: number; inputTokens: number; outputTokens: number; posts: number; perPost: number | null };
  daily: { day: string; cost: number }[];
  byModel: { model: string; provider: string; calls: number; cost: number }[];
  byTask: { task: string; calls: number; cost: number }[];
  workspaces: { id: string; name: string; calls: number; cost: number; posts: number; perPost: number | null }[];
  workspaceCount: number;
};

/** `from` and `to`: UTC days, both included. */
export async function aiUsageBetween(s: SystemTx, from: string, to: string, top = 20): Promise<AiUsageReport> {
  const start = sql`${`${from}T00:00:00Z`}::timestamptz`;
  const end = sql`${`${to}T00:00:00Z`}::timestamptz + interval '1 day'`;
  const used = sql`u.status = 'recorded' and u.at >= ${start} and u.at < ${end}`;
  const rows = async (q: SQL) => (await s.tx.execute(q)).rows;
  const usd = (micros: unknown) => n(micros) / 1e6;
  const [t] = await rows(sql`select count(*) as calls, sum(u.cost_micros) as micros, sum(u.input_tokens) as input, sum(u.output_tokens) as output, count(distinct u.workspace_id) as ws from ai_usage u where ${used}`);
  const [p] = await rows(sql`select count(*) as posts from posts where created_at >= ${start} and created_at < ${end}`);
  const cost = usd(t?.micros);
  const posts = n(p?.posts);
  return {
    total: { cost, calls: n(t?.calls), inputTokens: n(t?.input), outputTokens: n(t?.output), posts, perPost: posts ? cost / posts : null },
    daily: (await rows(sql`select to_char(u.at at time zone 'UTC', 'YYYY-MM-DD') as day, sum(u.cost_micros) as micros from ai_usage u where ${used} group by 1 order by 1`)).map((r) => ({ day: String(r.day), cost: usd(r.micros) })),
    byModel: (await rows(sql`select u.model, u.provider, count(*) as calls, sum(u.cost_micros) as micros from ai_usage u where ${used} group by 1, 2 order by 4 desc, 1`)).map((r) => ({ model: String(r.model), provider: String(r.provider), calls: n(r.calls), cost: usd(r.micros) })),
    byTask: (await rows(sql`select u.task, count(*) as calls, sum(u.cost_micros) as micros from ai_usage u where ${used} group by 1 order by 3 desc, 1`)).map((r) => ({ task: String(r.task), calls: n(r.calls), cost: usd(r.micros) })),
    workspaces: (
      await rows(sql`
        select w.id, w.name, x.calls, x.micros,
               (select count(*) from posts po where po.workspace_id = w.id and po.created_at >= ${start} and po.created_at < ${end}) as posts
          from (select u.workspace_id, count(*) as calls, sum(u.cost_micros) as micros from ai_usage u where ${used} group by 1 order by 3 desc, 1 limit ${top}) x
          join workspaces w on w.id = x.workspace_id
         order by x.micros desc, w.id`)
    ).map((r) => {
      const c = usd(r.micros);
      const made = n(r.posts);
      return { id: String(r.id), name: String(r.name ?? ""), calls: n(r.calls), cost: c, posts: made, perPost: made ? c / made : null };
    }),
    workspaceCount: n(t?.ws),
  };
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
