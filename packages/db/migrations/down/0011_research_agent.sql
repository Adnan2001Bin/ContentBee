-- Down for 0011_research_agent: the research agent's report fields (A4).
ALTER TABLE "research_competitors" DROP COLUMN IF EXISTS "label";
ALTER TABLE "research_competitors" DROP COLUMN IF EXISTS "basis";
ALTER TABLE "research_competitors" DROP COLUMN IF EXISTS "url";
ALTER TABLE "research_findings" DROP COLUMN IF EXISTS "sources";
ALTER TABLE "research_findings" DROP COLUMN IF EXISTS "basis";
ALTER TABLE "research_reports" DROP COLUMN IF EXISTS "made_by";
ALTER TABLE "research_reports" DROP COLUMN IF EXISTS "fallback";
ALTER TABLE "research_reports" DROP COLUMN IF EXISTS "searches";
ALTER TABLE "research_reports" DROP COLUMN IF EXISTS "run_id";
ALTER TABLE "research_reports" DROP COLUMN IF EXISTS "sources";
