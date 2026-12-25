-- Down for 0031_platform_notices (LI1): the accepted notices of platforms that need their own.
ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "platform_notices";
