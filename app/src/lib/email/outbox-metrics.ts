// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The email outbox gauges, recomputed from the database on each scrape of
 * `/api/metrics`, so every replica reports the same values. Counts only: no
 * address or subject leaves the table. The three queries use the
 * `(status, next_attempt_at)` index.
 */

import { prisma } from '@/lib/db';
import {
  emailOutboxFailedGauge,
  emailOutboxOldestDueSeconds,
  emailOutboxPendingGauge,
} from '@/lib/metrics';

export async function refreshEmailOutboxGauges(now: Date = new Date()): Promise<void> {
  const [pending, failed, oldestDue] = await Promise.all([
    prisma.emailOutbox.count({ where: { status: 'PENDING' } }),
    prisma.emailOutbox.count({ where: { status: 'FAILED' } }),
    prisma.emailOutbox.findFirst({
      where: { status: 'PENDING', nextAttemptAt: { lte: now } },
      orderBy: { nextAttemptAt: 'asc' },
      select: { nextAttemptAt: true },
    }),
  ]);
  emailOutboxPendingGauge.set(pending);
  emailOutboxFailedGauge.set(failed);
  emailOutboxOldestDueSeconds.set(
    oldestDue
      ? Math.max(0, (now.getTime() - oldestDue.nextAttemptAt.getTime()) / 1000)
      : 0
  );
}
