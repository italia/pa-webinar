-- The code of the public administration a staff account belongs to, in the
-- index of public administrations (IPA): optional, written by an
-- administrator.
--
-- Additive: one nullable column. The previous release neither reads nor
-- writes it.
ALTER TABLE "staff_accounts" ADD COLUMN "ipa_code" VARCHAR(20);
