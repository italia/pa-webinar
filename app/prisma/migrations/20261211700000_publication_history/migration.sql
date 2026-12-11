-- The history of the publication consent: when a registration's publication
-- was given again, and the withdrawn periods a new one replaced. Additive:
-- existing rows have none.
ALTER TABLE "registrations" ADD COLUMN "consent_publication_at" TIMESTAMP(3);
ALTER TABLE "registrations" ADD COLUMN "publication_earlier_periods" JSONB;

ALTER TABLE "recording_consents" ADD COLUMN "publication_earlier_periods" JSONB;

ALTER TABLE "multitrack_consents" ADD COLUMN "publication_earlier_periods" JSONB;
