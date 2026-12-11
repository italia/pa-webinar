-- Recording retention: whether the instance allows recordings with no
-- deletion date, and when the people running an event were told that its
-- recording is about to be deleted, and which date they were told.
--
-- Additive: three columns, two nullable, one with a default. The previous
-- release neither reads nor writes them: during the rollout or after a
-- rollback it offers and accepts "no deletion" as before, and sends no
-- notice. No existing event changes: its period stays as it is.
ALTER TABLE "site_settings" ADD COLUMN "recording_keep_forever_allowed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "events" ADD COLUMN "recording_deletion_notice_at" TIMESTAMP(3);
ALTER TABLE "events" ADD COLUMN "recording_deletion_notice_for" TIMESTAMP(3);
