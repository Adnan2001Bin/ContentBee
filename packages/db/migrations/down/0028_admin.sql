-- Down for 0028_admin (AD1): the admin dashboard (staff, roles, admin audit, two-factor, suspensions).
DROP TABLE IF EXISTS "admin_audit";
DROP TABLE IF EXISTS "staff_sessions";
DROP TABLE IF EXISTS "staff";
DROP TABLE IF EXISTS "admin_roles";
DROP TABLE IF EXISTS "two_factors";
ALTER TABLE "users" DROP COLUMN IF EXISTS "two_factor_enabled";
ALTER TABLE "users" DROP COLUMN IF EXISTS "suspended_at";
ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "suspended_at";
