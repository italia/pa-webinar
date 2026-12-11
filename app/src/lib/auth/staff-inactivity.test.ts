// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  staffAccount: { findMany: vi.fn(), updateMany: vi.fn() },
}));
const queue = vi.hoisted(() => vi.fn(async () => true));
const settings = vi.hoisted(() => ({
  value: {
    siteName: 'PA Webinar',
    defaultLocale: 'it',
    supportEmail: null as string | null,
  },
}));

vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/email/outbox', () => ({ enqueueEmailOnce: queue }));
vi.mock('@/lib/settings', () => ({ getSettings: vi.fn(async () => settings.value) }));
// The real catalogs, with ICU placeholders filled in.
vi.mock('next-intl/server', () => ({
  getTranslations: async ({
    locale,
    namespace,
  }: {
    locale: string;
    namespace: string;
  }) => {
    const { default: messages } = await import(`@/i18n/messages/${locale}.json`);
    const root = namespace
      .split('.')
      .reduce<Record<string, unknown>>(
        (o, k) => o[k] as Record<string, unknown>,
        messages
      );
    return (key: string, values: Record<string, string> = {}) =>
      (root[key] as string).replace(
        /\{(\w+)\}/g,
        (_, k: string) => values[k] ?? `{${k}}`
      );
  },
}));

import { encryptPII } from '@/lib/crypto/pii';
import { staffInactiveNoticeDays } from '@/lib/gdpr/log-retention';
import italian from '@/i18n/messages/it.json';

import {
  deactivateInactiveAccounts,
  inactiveSince,
  sendDeactivationNotices,
} from './staff-inactivity';

const DAY = 86_400_000;
const NOW = new Date('2026-12-11T03:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
const copy = italian.email.staffDeactivationNotice;

function account(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'acc-1',
    email: encryptPII('persona@example.org'),
    name: encryptPII('Persona'),
    createdAt: daysAgo(400),
    lastLoginAt: daysAgo(330),
    reactivatedAt: null,
    deactivationNoticeAt: null,
    ...over,
  };
}

type Queued = {
  to: string;
  subject: string;
  text: string;
  html: string;
  dedupKey: string;
  metadata: Record<string, unknown>;
};
const queued = (i = 0) => (queue.mock.calls[i] as unknown as [Queued])[0];

beforeEach(() => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://webinar.example.org';
  process.env.PII_ENCRYPTION_KEY = 'a'.repeat(64);
  vi.clearAllMocks();
  settings.value = { siteName: 'PA Webinar', defaultLocale: 'it', supportEmail: null };
  db.staffAccount.findMany.mockResolvedValue([account()]);
  db.staffAccount.updateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => {
  delete process.env.STAFF_INACTIVE_NOTICE_DAYS;
});

describe('sendDeactivationNotices', () => {
  it('looks for active accounts inactive for the period minus the notice', async () => {
    await sendDeactivationNotices(NOW, 365, 45);
    const { where } = db.staffAccount.findMany.mock.calls[0]![0] as {
      where: Record<string, unknown>;
    };
    expect(where).toEqual({ active: true, ...inactiveSince(daysAgo(320)) });
  });

  it('skips an account that holds a notice for its current window', async () => {
    // Window opened 330 - 320 = 10 days ago; notice sent 5 days ago.
    db.staffAccount.findMany.mockResolvedValue([
      account({ deactivationNoticeAt: daysAgo(5) }),
    ]);
    expect((await sendDeactivationNotices(NOW, 365, 45)).sent).toBe(0);
    expect(queue).not.toHaveBeenCalled();
  });

  it('replaces a notice sent before the current window opened, with the new date', async () => {
    // Inactive 700 days. The notice of 380 days ago came with a 365-day
    // period; with 730 the window of this period opened 700 - 685 = 15 days ago.
    db.staffAccount.findMany.mockResolvedValue([
      account({
        createdAt: daysAgo(900),
        lastLoginAt: daysAgo(700),
        deactivationNoticeAt: daysAgo(380),
      }),
    ]);
    expect((await sendDeactivationNotices(NOW, 730, 45)).sent).toBe(1);
    // 700 days inactive, 730 the period: 30 days, the notice says 45.
    expect(queued().text).toContain('lunedì 25 gennaio 2027');
    expect(queued().dedupKey).toBe(
      `staff-deactivation-notice:acc-1:${daysAgo(15).toISOString()}`
    );
    expect(db.staffAccount.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ deactivationNoticeAt: daysAgo(380) }),
      })
    );
  });

  it('emails the date, the way to keep the account and the fact that nothing is deleted', async () => {
    const { sent } = await sendDeactivationNotices(NOW, 365, 45);
    expect(sent).toBe(1);
    const mail = queued();
    expect(mail.to).toBe('persona@example.org');
    expect(mail.subject).toBe(copy.subject.replace('{site}', 'PA Webinar'));
    // Last sign-in 330 days ago: deactivated 35 days from now, but the notice
    // is 45 days long, so not before 45 days from now.
    expect(mail.text).toContain('Persona');
    expect(mail.text).toContain('lunedì 25 gennaio 2027');
    expect(mail.text).toContain(copy.keep);
    expect(mail.text).toContain(copy.contents);
    expect(mail.text).toContain('https://webinar.example.org/it/admin/accesso');
    expect(mail.metadata).toEqual({
      kind: 'staff-deactivation-notice',
      accountId: 'acc-1',
    });
    // One per account and notice window (opened 330 - 320 = 10 days ago).
    expect(mail.dedupKey).toBe(
      `staff-deactivation-notice:acc-1:${daysAgo(10).toISOString()}`
    );
  });

  it('dates the deactivation at the end of the period when that is later than the notice', async () => {
    db.staffAccount.findMany.mockResolvedValue([account({ lastLoginAt: daysAgo(321) })]);
    await sendDeactivationNotices(NOW, 365, 45);
    // 365 - 321 = 44 days from now would come before the notice: 45 it is.
    // With a sign-in 300 days ago the account would not be listed at all.
    expect(queued().text).toContain('lunedì 25 gennaio 2027');
    db.staffAccount.findMany.mockResolvedValue([
      account({
        lastLoginAt: null,
        createdAt: daysAgo(500),
        reactivatedAt: daysAgo(330),
      }),
    ]);
    await sendDeactivationNotices(NOW, 365, 20);
    // Reactivated 330 days ago: 35 days from now, later than the 20-day notice.
    expect(queued(1).text).toContain('venerdì 15 gennaio 2027');
  });

  it('names the contact for the contents only when the instance has one', async () => {
    await sendDeactivationNotices(NOW, 365, 45);
    expect(queued().text).not.toContain('scrivi a');
    settings.value = { ...settings.value, supportEmail: 'supporto@example.org' };
    await sendDeactivationNotices(NOW, 365, 45);
    expect(queued(1).text).toContain(
      copy.contact.replace('{email}', 'supporto@example.org')
    );
  });

  it('records the notice only if nothing changed since the read', async () => {
    await sendDeactivationNotices(NOW, 365, 45);
    expect(db.staffAccount.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'acc-1',
        active: true,
        deactivationNoticeAt: null,
        lastLoginAt: daysAgo(330),
        reactivatedAt: null,
      },
      data: { deactivationNoticeAt: NOW },
    });
    // A sign-in in between: the email went, the notice is not recorded.
    db.staffAccount.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await sendDeactivationNotices(NOW, 365, 45)).sent).toBe(0);
  });

  it('records the notice of an account with no address, without an email', async () => {
    db.staffAccount.findMany.mockResolvedValue([account({ email: '' })]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await sendDeactivationNotices(NOW, 365, 45)).sent).toBe(1);
    expect(queue).not.toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example.org');
    warn.mockRestore();
  });

  it('goes on with the next account when one fails, and leaves it unrecorded', async () => {
    db.staffAccount.findMany.mockResolvedValue([account(), account({ id: 'acc-2' })]);
    queue.mockRejectedValueOnce(new Error('db down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendDeactivationNotices(NOW, 365, 45)).toEqual({ sent: 1, failed: 1 });
    expect(db.staffAccount.updateMany).toHaveBeenCalledTimes(1);
    expect(
      (db.staffAccount.updateMany.mock.calls[0]![0] as { where: { id: string } }).where.id
    ).toBe('acc-2');
    err.mockRestore();
  });

  it('does nothing when the notice or the deactivation is off', async () => {
    expect((await sendDeactivationNotices(NOW, 365, 0)).sent).toBe(0);
    expect((await sendDeactivationNotices(NOW, 0, 45)).sent).toBe(0);
    expect(db.staffAccount.findMany).not.toHaveBeenCalled();
  });
});

describe('deactivateInactiveAccounts', () => {
  it('with the notice off, deactivates every account past the threshold in one statement', async () => {
    db.staffAccount.updateMany.mockResolvedValue({ count: 3 });
    expect(await deactivateInactiveAccounts(NOW, 365, 0)).toBe(3);
    expect(db.staffAccount.findMany).not.toHaveBeenCalled();
    expect(db.staffAccount.updateMany).toHaveBeenCalledWith({
      where: { active: true, ...inactiveSince(daysAgo(365)) },
      data: { active: false },
    });
  });

  it('deactivates only accounts whose notice is old enough and for the current window', async () => {
    db.staffAccount.findMany.mockResolvedValue([
      // Inactive 760 days, notice 50 days ago: with 730 the window opened
      // 760 - 685 = 75 days ago, before the notice.
      account({
        id: 'told',
        createdAt: daysAgo(900),
        lastLoginAt: daysAgo(760),
        deactivationNoticeAt: daysAgo(50),
      }),
      // Inactive 740 days: the window opened 55 days ago, after the notice of
      // 420 days ago, sent for a shorter period.
      account({
        id: 'stale',
        createdAt: daysAgo(900),
        lastLoginAt: daysAgo(740),
        deactivationNoticeAt: daysAgo(420),
      }),
    ]);
    db.staffAccount.updateMany.mockResolvedValue({ count: 1 });
    expect(await deactivateInactiveAccounts(NOW, 730, 45)).toBe(1);
    const { where } = db.staffAccount.findMany.mock.calls[0]![0] as {
      where: Record<string, unknown>;
    };
    expect(where).toEqual({
      active: true,
      ...inactiveSince(daysAgo(730)),
      deactivationNoticeAt: { lte: daysAgo(45) },
    });
    expect(db.staffAccount.updateMany).toHaveBeenCalledWith({
      where: { ...where, id: { in: ['told'] } },
      data: { active: false },
    });
  });

  it('deactivates nothing when no candidate holds a current notice', async () => {
    db.staffAccount.findMany.mockResolvedValue([
      account({
        createdAt: daysAgo(900),
        lastLoginAt: daysAgo(740),
        deactivationNoticeAt: daysAgo(420),
      }),
    ]);
    expect(await deactivateInactiveAccounts(NOW, 730, 45)).toBe(0);
    expect(db.staffAccount.updateMany).not.toHaveBeenCalled();
  });
});

describe('staffInactiveNoticeDays', () => {
  it('is 45 days by default, and 0 turns it off', () => {
    expect(staffInactiveNoticeDays(365)).toBe(45);
    process.env.STAFF_INACTIVE_NOTICE_DAYS = '0';
    expect(staffInactiveNoticeDays(365)).toBe(0);
    process.env.STAFF_INACTIVE_NOTICE_DAYS = '60';
    expect(staffInactiveNoticeDays(365)).toBe(60);
    process.env.STAFF_INACTIVE_NOTICE_DAYS = 'many';
    expect(staffInactiveNoticeDays(365)).toBe(45);
  });

  it('never as long as the deactivation period: it drops to half of it', () => {
    expect(staffInactiveNoticeDays(45)).toBe(22);
    expect(staffInactiveNoticeDays(30)).toBe(15);
    expect(staffInactiveNoticeDays(46)).toBe(45);
  });
});
