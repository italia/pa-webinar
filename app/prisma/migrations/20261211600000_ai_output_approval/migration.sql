-- Human review of AI outputs before they reach the public.
--
-- Additive: three nullable columns on the outputs, a setting that is on by
-- default, and a trigger. The previous release, which runs on this schema
-- during the upgrade or after a rollback, does not read them and keeps
-- serving what it served.
--
-- An approval holds for the content a person approved, recorded as its hash
-- (approved_content_hash). The trigger clears it whenever a write changes the
-- content and does not carry the new hash as approved, so a new run, a
-- correction or a rebuild needs a new approval whichever release writes it.
--
-- What is already public stays public: every output of an event whose video
-- is published, and the transcript of an event whose transcript alone is
-- published. Those are approved here, with one row in the admin audit log
-- that says so and how many. Everything else waits for a person.

ALTER TABLE "postprod_artifacts" ADD COLUMN "approved_at" TIMESTAMP(3);
ALTER TABLE "postprod_artifacts" ADD COLUMN "approved_by_staff_id" UUID;
ALTER TABLE "postprod_artifacts" ADD COLUMN "approved_content_hash" VARCHAR(64);

ALTER TABLE "site_settings" ADD COLUMN "ai_outputs_require_approval" BOOLEAN NOT NULL DEFAULT true;

CREATE FUNCTION "postprod_artifacts_clear_stale_approval"() RETURNS trigger AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM OLD."content_hash"
     AND NEW."approved_content_hash" IS DISTINCT FROM NEW."content_hash" THEN
    NEW."approved_at" := NULL;
    NEW."approved_by_staff_id" := NULL;
    NEW."approved_content_hash" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "postprod_artifacts_clear_stale_approval"
  BEFORE UPDATE ON "postprod_artifacts"
  FOR EACH ROW EXECUTE FUNCTION "postprod_artifacts_clear_stale_approval"();

WITH approved AS (
  UPDATE "postprod_artifacts" AS a
  SET "approved_at" = CURRENT_TIMESTAMP,
      "approved_content_hash" = a."content_hash"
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
