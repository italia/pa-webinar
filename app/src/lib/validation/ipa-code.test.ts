// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it } from 'vitest';

import { ipaCodeSchema } from './ipa-code';

describe('ipaCodeSchema', () => {
  it('keeps letters, digits and underscores, trimmed; empty or null clears', () => {
    expect(ipaCodeSchema.parse(' c_h501 ')).toBe('c_h501');
    expect(ipaCodeSchema.parse('PCM')).toBe('PCM');
    expect(ipaCodeSchema.parse('')).toBeNull();
    expect(ipaCodeSchema.parse('   ')).toBeNull();
    expect(ipaCodeSchema.parse(null)).toBeNull();
  });

  it.each(['c-h501', 'a b', 'x'.repeat(21), 'è', 'pcm;'])('refuses %s', (value) => {
    expect(ipaCodeSchema.safeParse(value).success).toBe(false);
  });
});
