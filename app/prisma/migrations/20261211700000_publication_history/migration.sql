-- The history of the publication consent: when a registration's publication
-- was given again, the withdrawn periods a new one replaced, and where a
-- proof's current publication was given when not where the proof was; on a
-- kept proof, the record that held its publication and what it ended with.
-- Additive: existing rows have none.
ALTER TABLE "registrations" ADD COLUMN "consent_publication_at" TIMESTAMP(3);
ALTER TABLE "registrations" ADD COLUMN "publication_earlier_periods" JSONB;

ALTER TABLE "recording_consents" ADD COLUMN "publication_earlier_periods" JSONB;
ALTER TABLE "recording_consents" ADD COLUMN "publication_source" VARCHAR(20);

ALTER TABLE "multitrack_consents" ADD COLUMN "publication_earlier_periods" JSONB;
ALTER TABLE "multitrack_consents" ADD COLUMN "publication_source" VARCHAR(20);

ALTER TABLE "retained_consent_proofs" ADD COLUMN "carrier" VARCHAR(32);
