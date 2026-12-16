-- Down for 0012_strategy_agent: how the planner made a post (A5) and the web quotes research rejected (A5 fix).
ALTER TABLE "posts" DROP COLUMN IF EXISTS "plan";
ALTER TABLE "research_findings" DROP COLUMN IF EXISTS "rejected";
