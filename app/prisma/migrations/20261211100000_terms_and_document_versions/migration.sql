-- The instance's terms and conditions, and the versions of the two documents
-- a person accepts on entry (privacy notice and terms).
--
-- Additive only: an empty JSON object and version 0 mean "no terms" and
-- "never edited", which is what every existing installation has. The release
-- before this one, running on the same schema during the rollout, does not
-- read the new columns.

ALTER TABLE "site_settings"
  ADD COLUMN "terms_and_conditions" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "terms_version" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "privacy_policy_version" INTEGER NOT NULL DEFAULT 0;
