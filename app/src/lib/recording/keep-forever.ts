// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * "No deletion" for an event's recording (`recordingDeleteAfterDays` null) is
 * accepted only where the instance allows it
 * (`SiteSetting.recordingKeepForeverAllowed`). The check applies when the
 * value changes: saving other fields of an event or template that already
 * has no deletion date keeps working.
 */
import { AppError } from '@/lib/errors';
import { getSettings } from '@/lib/settings';

export const KEEP_FOREVER_NOT_ALLOWED = 'RECORDING_KEEP_FOREVER_NOT_ALLOWED';

/**
 * Throws 422 `RECORDING_KEEP_FOREVER_NOT_ALLOWED` when `next` sets "no
 * deletion" where the value was something else (`current` undefined: a new
 * row) and the instance does not allow it.
 */
export async function assertKeepForeverAllowed(
  next: number | null | undefined,
  current: number | null | undefined
): Promise<void> {
  if (next !== null || current === null) return;
  const { recordingKeepForeverAllowed } = await getSettings();
  if (recordingKeepForeverAllowed) return;
  throw new AppError(
    'This instance does not keep recordings with no deletion date',
    422,
    KEEP_FOREVER_NOT_ALLOWED
  );
}
