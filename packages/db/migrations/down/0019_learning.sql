-- Down for 0019_learning: lessons, learning signals and insight explanations (A9).
DROP TABLE IF EXISTS "brain_lessons";
DROP TABLE IF EXISTS "brain_signals";
ALTER TABLE "insights" DROP COLUMN IF EXISTS "explanation";
