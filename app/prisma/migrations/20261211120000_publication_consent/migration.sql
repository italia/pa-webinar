-- The publication consent, separate from the recording consent where the
-- video is public. Additive: existing rows keep the publication in a PUBLIC
-- destination of their recording consent.
ALTER TABLE "registrations" ADD COLUMN "consent_publication" BOOLEAN;
ALTER TABLE "registrations" ADD COLUMN "consent_publication_withdrawn_at" TIMESTAMP(3);

ALTER TABLE "recording_consents" ADD COLUMN "publication_consented_at" TIMESTAMP(3);
ALTER TABLE "recording_consents" ADD COLUMN "publication_withdrawn_at" TIMESTAMP(3);

ALTER TABLE "multitrack_consents" ADD COLUMN "publication_consented_at" TIMESTAMP(3);
ALTER TABLE "multitrack_consents" ADD COLUMN "publication_withdrawn_at" TIMESTAMP(3);
