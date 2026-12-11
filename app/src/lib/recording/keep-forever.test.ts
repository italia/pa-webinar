// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ recordingKeepForeverAllowed: false }));
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn(async () => settings) }));

import { assertKeepForeverAllowed, KEEP_FOREVER_NOT_ALLOWED } from './keep-forever';

beforeEach(() => {
  settings.recordingKeepForeverAllowed = false;
});

describe('assertKeepForeverAllowed', () => {
  it('refuses a change to "no deletion" where the instance does not allow it', async () => {
    await expect(assertKeepForeverAllowed(null, 365)).rejects.toMatchObject({
      statusCode: 422,
      code: KEEP_FOREVER_NOT_ALLOWED,
    });
    // A new row asking for it.
    await expect(assertKeepForeverAllowed(null, undefined)).rejects.toMatchObject({
      code: KEEP_FOREVER_NOT_ALLOWED,
    });
  });

  it('accepts a period, a value left out, one already there, or an instance that allows it', async () => {
    await expect(assertKeepForeverAllowed(30, 365)).resolves.toBeUndefined();
    await expect(assertKeepForeverAllowed(undefined, 365)).resolves.toBeUndefined();
    await expect(assertKeepForeverAllowed(null, null)).resolves.toBeUndefined();
    settings.recordingKeepForeverAllowed = true;
    await expect(assertKeepForeverAllowed(null, 365)).resolves.toBeUndefined();
  });
});
