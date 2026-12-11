-- Two-step sign-in for the staff and sessions that can be closed (ADR-024).
--
-- Additive: nullable columns, an empty array and a counter at zero. The
-- previous release, which runs on this schema during the upgrade, does not
-- read them: it neither asks for the code nor closes sessions by version.

ALTER TABLE "staff_accounts" ADD COLUMN "totp_secret" TEXT;
ALTER TABLE "staff_accounts" ADD COLUMN "totp_enabled_at" TIMESTAMP(3);
ALTER TABLE "staff_accounts" ADD COLUMN "totp_last_step" BIGINT;
ALTER TABLE "staff_accounts" ADD COLUMN "recovery_code_hashes" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "staff_accounts" ADD COLUMN "session_version" INTEGER NOT NULL DEFAULT 0;
