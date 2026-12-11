-- Human review of AI outputs before they reach the public.
--
-- Additive: two nullable columns on the outputs and a setting that is on by
-- default. The previous release, which runs on this schema during the
-- upgrade, does not read them and keeps serving what it served.
--
-- What is already public stays public: every output of an event whose video
-- is published, and the transcript of an event whose transcript alone is
-- published. Those are approved here, with one row in the admin audit log
-- that says so and how many. Everything else waits for a person.

ALTER TABLE "postprod_artifacts" ADD COLUMN "approved_at" TIMESTAMP(3);
ALTER TABLE "postprod_artifacts" ADD COLUMN "approved_by_staff_id" UUID;

ALTER TABLE "site_settings" ADD COLUMN "ai_outputs_require_approval" BOOLEAN NOT NULL DEFAULT true;

WITH approved AS (
  UPDATE "postprod_artifacts" AS a
  SET "approved_at" = CURRENT_TIMESTAMP
  FROM "recordings" AS r
  JOIN "events" AS e ON e."id" = r."event_id"
  WHERE a."recording_id" = r."id"
    AND (e."recording_published" OR (e."transcript_published" AND a."type" = 'TRANSCRIPT_JSON'))
  RETURNING a."id"
)
INSERT INTO "admin_audit_logs" ("id", "actor_hash", "action", "target", "details", "created_at")
SELECT gen_random_uuid(), 'system:migration', 'AI_OUTPUT_APPROVE', NULL,
       json_build_object('reason', 'already-public', 'artifacts', COUNT(*))::text, CURRENT_TIMESTAMP
FROM approved
HAVING COUNT(*) > 0;
