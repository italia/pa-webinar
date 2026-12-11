// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it } from 'vitest';

import { documentVersionIncrements, hasTerms } from './document-versions';

describe('documentVersionIncrements', () => {
  it('raises the version of a document whose text changes', () => {
    expect(
      documentVersionIncrements(
        { termsAndConditions: { it: 'A' } },
        { termsAndConditions: { it: 'B' } }
      )
    ).toEqual({ termsVersion: { increment: 1 } });
    expect(
      documentVersionIncrements(
        { privacyPolicy: {} },
        { privacyPolicy: { en: 'Notice' } }
      )
    ).toEqual({ privacyPolicyVersion: { increment: 1 } });
  });

  it('raises it when a language is added or removed', () => {
    expect(
      documentVersionIncrements(
        { termsAndConditions: { it: 'A' } },
        { termsAndConditions: { it: 'A', en: 'A' } }
      )
    ).toEqual({ termsVersion: { increment: 1 } });
    expect(
      documentVersionIncrements(
        { termsAndConditions: { it: 'A', en: 'A' } },
        { termsAndConditions: { it: 'A' } }
      )
    ).toEqual({ termsVersion: { increment: 1 } });
  });

  it('keeps it when the same text comes back, empty languages included', () => {
    expect(
      documentVersionIncrements(
        { privacyPolicy: { it: 'A' }, termsAndConditions: { it: 'T' } },
        { privacyPolicy: { it: 'A', en: '' }, termsAndConditions: { it: 'T', fr: '  ' } }
      )
    ).toEqual({});
  });

  it('keeps the version of a document the update does not carry', () => {
    expect(
      documentVersionIncrements(
        { termsAndConditions: { it: 'A' } },
        { privacyPolicy: {} }
      )
    ).toEqual({});
  });

  it('treats a missing stored value as no text', () => {
    expect(documentVersionIncrements({}, { termsAndConditions: {} })).toEqual({});
    expect(documentVersionIncrements({}, { termsAndConditions: { it: 'T' } })).toEqual({
      termsVersion: { increment: 1 },
    });
  });
});

describe('hasTerms', () => {
  it('is true only with a text in some language', () => {
    expect(hasTerms({ en: '<p>Terms</p>' })).toBe(true);
    expect(hasTerms({})).toBe(false);
    expect(hasTerms({ it: ' ' })).toBe(false);
    expect(hasTerms(null)).toBe(false);
  });
});
