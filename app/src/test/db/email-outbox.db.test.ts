// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The email-outbox job on a real database: each attempt is counted under its
 * outcome, which the email alerts read (sent, retry, gave_up).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/email/send', () => ({ sendEmail: send }));
vi.mock('@/lib/auth/cron', () => ({ assertCronApiKey: vi.fn() }));

import { GET } from '@/app/api/cron/email-outbox/route';
import { encryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { MAX_EMAIL_OUTBOX_ATTEMPTS } from '@/lib/email/outbox';
import { emailOutboxAttemptsTotal } from '@/lib/metrics';

import { svuotaDatabase } from './fixtures';

beforeEach(async () => {
  await svuotaDatabase();
  emailOutboxAttemptsTotal.reset();
  send.mockReset();
});

async function counted(outcome: string): Promise<number> {
  return (
    (await emailOutboxAttemptsTotal.get()).values.find(
      (v) => v.labels.outcome === outcome
    )?.value ?? 0
  );
}

const email = (to: string, attempts = 0) =>
  prisma.emailOutbox.create({
    data: {
      toAddress: encryptPII(to),
      subject: 'Subject',
      html: encryptPII('<p>Body</p>'),
      attempts,
      nextAttemptAt: new Date(Date.now() - 60_000),
    },
  });

describe('GET /api/cron/email-outbox', () => {
  it('counts each attempt under its outcome', async () => {
    send.mockImplementation(async ({ to }: { to: string }) => {
      if (to !== 'ok@example.org') throw new Error('relay refused');
    });
    await email('ok@example.org');
    await email('retry@example.org');
    await email('last@example.org', MAX_EMAIL_OUTBOX_ATTEMPTS - 1);

    const res = await GET(
      new Request('http://localhost/api/cron/email-outbox') as never,
      {
        params: Promise.resolve({}),
      } as never
    );
    expect(await res.json()).toMatchObject({
      processed: 3,
      sent: 1,
      retried: 1,
      failed: 1,
    });

    expect(await counted('sent')).toBe(1);
    expect(await counted('retry')).toBe(1);
    expect(await counted('gave_up')).toBe(1);
    expect(await prisma.emailOutbox.count({ where: { status: 'FAILED' } })).toBe(1);
  });
});
