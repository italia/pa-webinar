// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  event: { updateMany: vi.fn(async () => ({ count: 1 })) },
  staffAccount: {
    findMany: vi.fn(async () => [] as { id: string; email: string; name: string }[]),
  },
}));
const queue = vi.hoisted(() => vi.fn(async (_email: Record<string, unknown>) => true));
vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/email/outbox', () => ({ enqueueEmailOnce: queue }));
vi.mock('@/lib/settings', () => ({
  getSettings: vi.fn(async () => ({ siteName: 'PA Webinar', defaultLocale: 'it' })),
}));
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

import {
  type NoticeEvent,
  noticeDue,
  RECORDING_DELETION_NOTICE_DAYS,
  sendRecordingDeletionNotices,
} from './deletion-notice';

const DAY = 86_400_000;
const NOW = new Date('2026-12-11T03:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

/** Ended long ago, 60 days chosen `60 - inDays` days ago: deleted in `inDays`. */
function event(inDays: number, over: Partial<NoticeEvent> = {}): NoticeEvent {
  return {
    id: 'evt-1',
    status: 'ENDED',
    startsAt: daysAgo(400),
    endsAt: daysAgo(399),
    dataRetentionDays: 365,
    recordingPublished: false,
    recordingPublishedAt: null,
    recordingDeleteAfterDays: 60,
    recordingRetentionFrom: daysAgo(60 - inDays),
    title: { it: 'Seminario' },
    timezone: 'Europe/Rome',
    recordingDeletionNoticeAt: null,
    recordingDeletionNoticeFor: null,
    moderatorEmail: encryptPII('primary@example.org'),
    moderatorName: 'Carla',
    createdBy: {
      id: 'acc-1',
      active: true,
      email: encryptPII('organizer@example.org'),
      name: encryptPII('Anna'),
    },
    additionalMods: [
      { id: 'g-1', email: encryptPII('mod@example.org'), name: encryptPII('Bruno') },
      // The creator also holds a grant: one email to the address.
      { id: 'g-2', email: encryptPII('Organizer@example.org'), name: encryptPII('Anna') },
    ],
    ...over,
  } as NoticeEvent;
}

beforeEach(() => {
  process.env.PII_ENCRYPTION_KEY = 'a'.repeat(64);
  queue.mockClear();
  db.event.updateMany.mockClear();
  db.staffAccount.findMany.mockClear();
});

afterEach(() => {
  delete process.env.PII_ENCRYPTION_KEY;
});

describe('noticeDue', () => {
  it('opens RECORDING_DELETION_NOTICE_DAYS before the deletion and not before', () => {
    expect(RECORDING_DELETION_NOTICE_DAYS).toBe(30);
    expect(noticeDue(event(31), NOW)).toBeNull();
    expect(noticeDue(event(30), NOW)).toEqual(new Date(NOW.getTime() + 30 * DAY));
    expect(noticeDue(event(1), NOW)).not.toBeNull();
  });

  it('nothing for a date already noticed, a recording with no date, or one already due', () => {
    expect(
      noticeDue(event(20, { recordingDeletionNoticeAt: daysAgo(5) }), NOW)
    ).toBeNull();
    expect(noticeDue(event(20, { recordingDeleteAfterDays: null }), NOW)).toBeNull();
    expect(noticeDue(event(-1), NOW)).toBeNull();
  });

  it('a notice from before the current window does not count: the date moved later', () => {
    expect(
      noticeDue(event(20, { recordingDeletionNoticeAt: daysAgo(11) }), NOW)
    ).not.toBeNull();
  });

  it('a date earlier than the one told gets a new notice at once', () => {
    const told = new Date(NOW.getTime() + 25 * DAY);
    const sent = {
      recordingDeletionNoticeAt: daysAgo(1),
      recordingDeletionNoticeFor: told,
    };
    expect(noticeDue(event(12, sent), NOW)).toEqual(new Date(NOW.getTime() + 12 * DAY));
    // The same date, or a later one within the window: nothing.
    expect(noticeDue(event(25, sent), NOW)).toBeNull();
    expect(noticeDue(event(28, sent), NOW)).toBeNull();
  });
});

describe('sendRecordingDeletionNotices', () => {
  const expires = new Date(NOW.getTime() + 20 * DAY).toISOString();

  it('writes once to each address, with the date, and records the notice', async () => {
    expect(
      await sendRecordingDeletionNotices([event(20), event(45, { id: 'evt-2' })], NOW)
    ).toEqual({ sent: 1, failed: 0, unaddressed: 0 });
    expect(queue.mock.calls.map(([e]) => e.to)).toEqual([
      'organizer@example.org',
      'primary@example.org',
      'mod@example.org',
    ]);
    const [first] = queue.mock.calls[0]!;
    expect(first.subject).toBe('La registrazione di «Seminario» sarà cancellata');
    expect(first.text).toContain('Ciao Anna');
    expect(first.text).toContain('2026');
    expect(first.dedupKey).toBe(
      `recording-deletion-notice:evt-1:account:acc-1:${expires}:first`
    );
    expect(db.event.updateMany).toHaveBeenCalledWith({
      where: { id: 'evt-1', recordingDeletionNoticeAt: null },
      data: {
        recordingDeletionNoticeAt: NOW,
        recordingDeletionNoticeFor: new Date(NOW.getTime() + 20 * DAY),
      },
    });
  });

  it('a later notice for a date already told is not taken for a retry', async () => {
    const before = daysAgo(1);
    await sendRecordingDeletionNotices(
      [
        event(20, {
          recordingDeletionNoticeAt: before,
          recordingDeletionNoticeFor: new Date(NOW.getTime() + 25 * DAY),
        }),
      ],
      NOW
    );
    expect(queue.mock.calls[0]![0].dedupKey).toBe(
      `recording-deletion-notice:evt-1:account:acc-1:${expires}:${before.toISOString()}`
    );
  });

  it('with no one running the event, the active administrators are told', async () => {
    db.staffAccount.findMany.mockResolvedValueOnce([
      { id: 'adm-1', email: encryptPII('admin@example.org'), name: encryptPII('Dora') },
    ]);
    const orphan = {
      createdBy: null,
      moderatorEmail: null,
      additionalMods: [],
    };
    expect(
      await sendRecordingDeletionNotices(
        [event(20, orphan), event(20, { ...orphan, id: 'evt-2' })],
        NOW
      )
    ).toEqual({ sent: 2, failed: 0, unaddressed: 0 });
    expect(queue.mock.calls.map(([e]) => e.to)).toEqual([
      'admin@example.org',
      'admin@example.org',
    ]);
    expect(queue.mock.calls[0]![0].text).toContain('Ciao Dora');
    // Read once per run.
    expect(db.staffAccount.findMany).toHaveBeenCalledTimes(1);
  });

  it('with no one to write to, the notice is neither recorded nor counted as sent', async () => {
    expect(
      await sendRecordingDeletionNotices(
        [
          event(20, {
            createdBy: { id: 'acc-1', active: false, email: 'x', name: 'x' },
            moderatorEmail: null,
            additionalMods: [],
          }),
        ],
        NOW
      )
    ).toEqual({ sent: 0, failed: 0, unaddressed: 1 });
    expect(queue).not.toHaveBeenCalled();
    expect(db.event.updateMany).not.toHaveBeenCalled();
  });

  it('a failure is counted and not recorded; a notice another run recorded is not counted', async () => {
    queue.mockRejectedValueOnce(new Error('outbox down'));
    expect(await sendRecordingDeletionNotices([event(20)], NOW)).toEqual({
      sent: 0,
      failed: 1,
      unaddressed: 0,
    });
    expect(db.event.updateMany).not.toHaveBeenCalled();

    db.event.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await sendRecordingDeletionNotices([event(20)], NOW)).toMatchObject({
      sent: 0,
    });
  });
});
