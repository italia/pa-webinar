-- When the current content of an AI output was produced, and which approvals
-- the upgrade that introduced the review gave.
--
-- Additive: two nullable columns. The previous release neither reads nor
-- writes them: an output it creates or rewrites, during the rollout or after
-- a rollback, keeps produced_at empty or at an earlier run, and readers take
-- the start of the job that wrote the row when that is later.
--
-- produced_at: a new run rewrites the same row, so created_at stays at the
-- first run. It is set on every write by the pipeline. Here it is filled with
-- the end of the job that wrote the current content, or created_at.
--
-- upgrade_approved_at: the migration 20261211600000_ai_output_approval
-- approved every output already public, with no person, at the instant of its
-- audit row. That instant is copied here, so the approval stays recognizable
-- whatever the retention of the audit log; a later approval by a person has
-- another instant.

ALTER TABLE "postprod_artifacts" ADD COLUMN "produced_at" TIMESTAMP(3);
ALTER TABLE "postprod_artifacts" ADD COLUMN "upgrade_approved_at" TIMESTAMP(3);

UPDATE "postprod_artifacts" AS a
SET "produced_at" = COALESCE(j."completed_at", a."created_at")
FROM "postprod_jobs" AS j
WHERE j."id" = a."job_id";

UPDATE "postprod_artifacts"
SET "upgrade_approved_at" = "approved_at"
WHERE "approved_by_staff_id" IS NULL
  AND "approved_at" IN (
    SELECT "created_at" FROM "admin_audit_logs"
    WHERE "actor_hash" = 'system:migration' AND "action" = 'AI_OUTPUT_APPROVE'
  );
