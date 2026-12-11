// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Versions of the documents a person accepts on entry: the privacy notice and
 * the terms and conditions.
 *
 * A version is an integer on the site settings that the settings route raises
 * by one when the text of that document changes, and only then: saving the
 * form with the same text, or with another field changed, keeps it. The entry
 * acknowledgement stores the versions it was given against, so a change of
 * text asks everyone to accept again.
 */
import { pruneEmptyTranslations, type LocalizedField } from '@/lib/utils/locale';

/** The settings columns that hold a versioned document, with their version. */
export const VERSIONED_DOCUMENTS = {
  privacyPolicy: 'privacyPolicyVersion',
  termsAndConditions: 'termsVersion',
} as const;

type DocumentField = keyof typeof VERSIONED_DOCUMENTS;
type VersionField = (typeof VERSIONED_DOCUMENTS)[DocumentField];

/** Columns the server manages: a client that sends them back is ignored. */
export const SERVER_MANAGED_SETTING_FIELDS = Object.values(VERSIONED_DOCUMENTS);

function sameText(a: LocalizedField, b: LocalizedField): boolean {
  const left = pruneEmptyTranslations(a);
  const right = pruneEmptyTranslations(b);
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((k) => left[k] === right[k]);
}

/**
 * The version increments for an update: one `{ increment: 1 }` for each
 * document whose text the update changes. A document the update does not
 * carry keeps its version.
 */
export function documentVersionIncrements(
  current: Partial<Record<DocumentField, unknown>>,
  update: Partial<Record<DocumentField, unknown>>
): Partial<Record<VersionField, { increment: 1 }>> {
  const out: Partial<Record<VersionField, { increment: 1 }>> = {};
  for (const [field, version] of Object.entries(VERSIONED_DOCUMENTS) as [
    DocumentField,
    VersionField,
  ][]) {
    if (!(field in update)) continue;
    if (sameText(current[field] as LocalizedField, update[field] as LocalizedField))
      continue;
    out[version] = { increment: 1 };
  }
  return out;
}

/** Whether the instance publishes terms and conditions, in any language. */
export function hasTerms(termsAndConditions: unknown): boolean {
  return (
    Object.keys(pruneEmptyTranslations(termsAndConditions as LocalizedField)).length > 0
  );
}
