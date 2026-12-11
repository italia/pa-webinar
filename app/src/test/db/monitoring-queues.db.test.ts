// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The queue gauges read by the alert rules, against the real tables: the
 * post-production queries are raw SQL, and the email ones lean on the
 * (status, next_attempt_at) index.
 */

import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { refreshPostprodGauges } from '@/lib/ai/metrics';
import { prisma } from '@/lib/db';
import { refreshEmailOutboxGauges } from '@/lib/email/outbox-metrics';
import {
  emailOutboxFailedGauge,
  emailOutboxOldestDueSeconds,
  emailOutboxPendingGauge,
} from '@/lib/metrics';

import { creaEvento, svuotaDatabase } from './fixtures';

const MINUTE = 60_000;
let eventId: string;

function job(fields: {
  status: 'PENDING' | 'DONE' | 'FAILED';
  dueMinutesAgo: number;
  dependsOnId?: string;
}) {
  return prisma.postprodJob.create({
    data: {
      eventId,
      kind: 'REPORT',
      payload: {},
      idempotencyKey: randomUUID(),
      status: fields.status,
      nextAttemptAt: new Date(Date.now() - fields.dueMinutesAgo * MINUTE),
      dependsOnId: fields.dependsOnId,
    },
  });
}

const gauge = async (g: { get: () => Promise<{ values: { value: number }[] }> }) =>
  (await g.get()).values[0]?.value;

describe('queue gauges', () => {
  beforeEach(async () => {
    await svuotaDatabase();
    eventId = (await creaEvento()).id;
  });

  it('the oldest runnable post-production job: due, and its dependency done', async () => {
    const done = await job({ status: 'DONE', dueMinutesAgo: 500 });
    const failed = await job({ status: 'FAILED', dueMinutesAgo: 500 });
    await job({ status: 'PENDING', dueMinutesAgo: 120, dependsOnId: done.id });
    // Behind a failed dependency: never runs, so it does not count.
    await job({ status: 'PENDING', dueMinutesAgo: 300, dependsOnId: failed.id });
    // Not due yet.
    await job({ status: 'PENDING', dueMinutesAgo: -30 });
    await job({ status: 'PENDING', dueMinutesAgo: 45 });

    const stats = await refreshPostprodGauges();
    expect(stats.oldestPendingSeconds).toBeGreaterThan(119 * 60);
    expect(stats.oldestPendingSeconds).toBeLessThan(121 * 60);
    expect(stats.byStatus).toMatchObject({ PENDING: 4, DONE: 1, FAILED: 1 });
  });

  it('reads zero when no post-production job can run', async () => {
    await job({ status: 'PENDING', dueMinutesAgo: -30 });
    expect((await refreshPostprodGauges()).oldestPendingSeconds).toBe(0);
  });

  it('counts the email outbox without reading any email', async () => {
    const now = new Date();
    const email = (status: 'PENDING' | 'SENT' | 'FAILED', dueMinutesAgo: number) =>
      prisma.emailOutbox.create({
        data: {
          toAddress: 'person@example.com',
          subject: 'Subject',
          html: '<p>Body</p>',
          status,
          nextAttemptAt: new Date(now.getTime() - dueMinutesAgo * MINUTE),
        },
      });
    await email('PENDING', 20);
    await email('PENDING', -5);
    await email('SENT', 90);
    await email('FAILED', 60);

    await refreshEmailOutboxGauges(now);
    expect(await gauge(emailOutboxPendingGauge)).toBe(2);
    expect(await gauge(emailOutboxFailedGauge)).toBe(1);
    expect(await gauge(emailOutboxOldestDueSeconds)).toBe(20 * 60);
  });
});
