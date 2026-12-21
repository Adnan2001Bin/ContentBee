-- Down for 0018_auto_plan: the "Plan next week automatically" setting (AWP).
ALTER TABLE "automation_rules" DROP COLUMN IF EXISTS "plan_next_week";
