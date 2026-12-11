-- When the GDPR cleanup told a staff account that it will be deactivated for
-- inactivity. A sign-in or a reactivation empties it.
--
-- Additive: one nullable column. The previous release neither reads nor
-- writes it: during the rollout or after a rollback it deactivates on its own
-- rule, as it did before.
ALTER TABLE "staff_accounts" ADD COLUMN "deactivation_notice_at" TIMESTAMP(3);
