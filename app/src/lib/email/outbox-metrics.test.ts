// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { beforeEach, describe, expect, it, vi } from 'vitest';

const prisma = vi.hoisted(() => ({
  emailOutbox: { count: vi.fn(), findFirst: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ prisma }));

import {
  emailOutboxFailedGauge,
  emailOutboxOldestDueSeconds,
  emailOutboxPendingGauge,
} from '@/lib/metrics';

import { refreshEmailOutboxGauges } from './outbox-metrics';

const value = async (gauge: { get: () => Promise<{ values: { value: number }[] }> }) =>
  (await gauge.get()).values[0]?.value;

describe('refreshEmailOutboxGauges', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reports pending, failed and how long the oldest due email has waited', async () => {
    const now = new Date('2026-12-11T10:00:00Z');
    prisma.emailOutbox.count.mockImplementation(
      async ({ where }: { where: { status: string } }) =>
        where.status === 'PENDING' ? 7 : 2
    );
    prisma.emailOutbox.findFirst.mockResolvedValue({
      nextAttemptAt: new Date('2026-12-11T09:40:00Z'),
    });
    await refreshEmailOutboxGauges(now);
    expect(await value(emailOutboxPendingGauge)).toBe(7);
    expect(await value(emailOutboxFailedGauge)).toBe(2);
    expect(await value(emailOutboxOldestDueSeconds)).toBe(1200);
    expect(prisma.emailOutbox.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'PENDING', nextAttemptAt: { lte: now } },
        orderBy: { nextAttemptAt: 'asc' },
      })
    );
  });

  it('reads zero when no email is due', async () => {
    prisma.emailOutbox.count.mockResolvedValue(3);
    prisma.emailOutbox.findFirst.mockResolvedValue(null);
    await refreshEmailOutboxGauges();
    expect(await value(emailOutboxOldestDueSeconds)).toBe(0);
  });
});
