// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_RECORDING_RETENTION_DAYS,
  NESSUNA_CANCELLAZIONE,
  RETENTION_OPTIONS,
  retentionChoices,
  startingRetention,
} from './retention-options';

const offersKeepForever = (allowed: boolean, current: number | null) =>
  retentionChoices(allowed, current).some((o) => o.value === NESSUNA_CANCELLAZIONE);

describe('retentionChoices', () => {
  it('offers "no deletion" only where allowed, or while it is the saved value', () => {
    expect(offersKeepForever(false, 365)).toBe(false);
    expect(offersKeepForever(false, null)).toBe(true);
    expect(offersKeepForever(true, 365)).toBe(true);
    expect(retentionChoices(true, 30)).toHaveLength(RETENTION_OPTIONS.length);
    expect(retentionChoices(false, 30)).toHaveLength(RETENTION_OPTIONS.length - 1);
  });
});

describe('startingRetention', () => {
  it('starts from 365 days with nothing given, or "no deletion" not allowed', () => {
    expect(startingRetention(false, undefined)).toBe(DEFAULT_RECORDING_RETENTION_DAYS);
    expect(startingRetention(true, undefined)).toBe(DEFAULT_RECORDING_RETENTION_DAYS);
    expect(startingRetention(false, null)).toBe(DEFAULT_RECORDING_RETENTION_DAYS);
    expect(startingRetention(true, null)).toBeNull();
    expect(startingRetention(false, 30)).toBe(30);
  });
});
