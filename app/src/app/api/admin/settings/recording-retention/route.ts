// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/admin/settings/recording-retention — gives every event whose
 * recording has no deletion date (`recordingDeleteAfterDays` null) the
 * default period, counted from now (`recordingRetentionFrom`): no recording
 * is deleted at the next run because it is old, and the people running each
 * event are told before the deletion (lib/recording/deletion-notice).
 *
 * On an event created before recordings were separated from participant
 * data (`legacyRecordingRetention`) whose video is not published, the start
 * stays where it is: its registrants were told that such a video goes with
 * their data, counted from the end of the event, and a start moved to now
 * would keep it longer (lib/recording/legacy-retention). A period counted
 * from the event's end never shortens that promise, so nothing goes earlier.
 *
 * Administrators only, on request: nothing runs it by itself. One audit row
 * with the number of events.
 */
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';

import { withErrorHandling } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { isAdminAuthenticated } from '@/lib/auth/admin-session';
import { prisma } from '@/lib/db';
import { UnauthorizedError } from '@/lib/errors';
import { DEFAULT_RECORDING_RETENTION_DAYS } from '@/lib/recording/retention-options';

export const dynamic = 'force-dynamic';

export const POST = withErrorHandling(async (request) => {
  if (!(await isAdminAuthenticated(await cookies()))) throw new UnauthorizedError();
  const legacyUnpublished = { legacyRecordingRetention: true, recordingPublished: false };
  const [fromNow, legacy] = await prisma.$transaction([
    prisma.event.updateMany({
      where: { recordingDeleteAfterDays: null, NOT: legacyUnpublished },
      data: {
        recordingDeleteAfterDays: DEFAULT_RECORDING_RETENTION_DAYS,
        recordingRetentionFrom: new Date(),
      },
    }),
    prisma.event.updateMany({
      where: { recordingDeleteAfterDays: null, ...legacyUnpublished },
      data: { recordingDeleteAfterDays: DEFAULT_RECORDING_RETENTION_DAYS },
    }),
  ]);
  const count = fromNow.count + legacy.count;
  await logAdminAction({
    request,
    action: 'RECORDING_RETENTION_APPLIED',
    details: { events: count, days: DEFAULT_RECORDING_RETENTION_DAYS },
  });
  return NextResponse.json({
    ok: true,
    events: count,
    days: DEFAULT_RECORDING_RETENTION_DAYS,
  });
});
