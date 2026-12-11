// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/internal/pii-reencrypt[?from=<next>]
 *
 * The last step of a rotation of `PII_ENCRYPTION_KEY`: encrypts again with
 * the current key every stored value that only `PII_ENCRYPTION_KEY_PREVIOUS`
 * opens (`lib/crypto/pii-rotation`). The operator calls it from inside the
 * cluster with `CRON_API_KEY` in `x-api-key`, passing back `next` as `from`
 * until it is null; a whole pass that encrypts nothing again and skips
 * nothing ends the rotation.
 *
 *   { "previousKey": true, "complete": false, "next": "registrations.email:WyIx…",
 *     "reencrypted": 1200, "skipped": 0, "columns": { "registrations.email": 800, … },
 *     "unscanned": [] }
 *
 * Without a previous key it reads nothing and answers `previousKey: false`;
 * with a previous key equal to the current one it answers 409.
 * Each call stops within a time budget.
 */

import { NextResponse } from 'next/server';

import { withErrorHandling } from '@/lib/api-handler';
import { logAdminAction, SYSTEM_ACTOR } from '@/lib/audit/admin-audit';
import { assertCronApiKey } from '@/lib/auth/cron';
import { previousPiiKeyState } from '@/lib/crypto/pii';
import { parseCursor, reencryptPersonalData } from '@/lib/crypto/pii-rotation';
import { ConflictError, ValidationError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

export const POST = withErrorHandling(async (request) => {
  assertCronApiKey(request);
  const from = new URL(request.url).searchParams.get('from') || null;
  if (from !== null && parseCursor(from) === null) {
    throw new ValidationError('from must be a next value of an earlier answer');
  }
  // Equal keys read nothing, and mean that the swap of step 3 was not made.
  if (previousPiiKeyState() === 'same') {
    throw new ConflictError(
      'PII_ENCRYPTION_KEY_PREVIOUS is the same as PII_ENCRYPTION_KEY'
    );
  }
  const result = await reencryptPersonalData({ budgetMs: 50_000, from });
  if (result.previousKey) {
    await logAdminAction({
      action: 'PII_KEY_REENCRYPT',
      actor: SYSTEM_ACTOR.keyRotation,
      details: {
        from,
        complete: result.complete,
        reencrypted: result.reencrypted,
        skipped: result.skipped,
      },
    });
  }
  return NextResponse.json(result);
});
