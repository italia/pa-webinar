-- Proof of the entry box "I have read the privacy notice and accept the
-- terms" for whoever enters without a registration, and the versions a
-- registrant accepted on the registration form.
--
-- Additive only: a new table and two nullable columns. The release before this
-- one, running on the same schema during the rollout, reads neither.

ALTER TABLE "registrations"
  ADD COLUMN "privacy_policy_version" INTEGER,
  ADD COLUMN "terms_version" INTEGER;

CREATE TABLE "entry_acknowledgements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_id" UUID NOT NULL,
    "jitsi_user_id" VARCHAR(80) NOT NULL,
    "event_moderator_id" UUID,
    "staff_account_id" UUID,
    "email_hash" VARCHAR(64),
    "privacy_policy_version" INTEGER NOT NULL,
    "terms_version" INTEGER NOT NULL,
    "locale" VARCHAR(8),
    "acknowledged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entry_acknowledgements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "entry_acknowledgements_event_id_jitsi_user_id_key" ON "entry_acknowledgements"("event_id", "jitsi_user_id");
CREATE INDEX "entry_acknowledgements_event_moderator_id_idx" ON "entry_acknowledgements"("event_moderator_id");
CREATE INDEX "entry_acknowledgements_staff_account_id_idx" ON "entry_acknowledgements"("staff_account_id");
CREATE INDEX "entry_acknowledgements_email_hash_idx" ON "entry_acknowledgements"("email_hash");

ALTER TABLE "entry_acknowledgements" ADD CONSTRAINT "entry_acknowledgements_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "entry_acknowledgements" ADD CONSTRAINT "entry_acknowledgements_event_moderator_id_fkey" FOREIGN KEY ("event_moderator_id") REFERENCES "event_moderators"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "entry_acknowledgements" ADD CONSTRAINT "entry_acknowledgements_staff_account_id_fkey" FOREIGN KEY ("staff_account_id") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
