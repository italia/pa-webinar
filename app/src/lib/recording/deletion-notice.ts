// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The notice to the people running an event that its recording is about to
 * be deleted (GDPR cleanup, phase 2). `RECORDING_DELETION_NOTICE_DAYS` before
 * the deletion date (`recordingExpiresAt`), or at once when the period is
 * shorter, the staff account that created the event, the primary moderator
 * (`Event.moderatorEmail`) and every active named grant with the moderator
 * role and an address get one email (the active administrators when
 * none of them can be written to): the date, what
 * goes, that copies published elsewhere are theirs to remove, and that the
 * organizers can change the period before then.
 *
 * `Event.recordingDeletionNoticeAt` records when it went and
 * `recordingDeletionNoticeFor` the date it announced. A new notice goes when
 * the date moves earlier than the one announced (the period was shortened),
 * or when the last notice was sent before the window of the current date
 * opened (the period was lengthened, the video was published again).
 *
 * The texts are in the instance's email language (`email.recordingDeletionNotice`).
 */
import type { Prisma } from '@prisma/client';
import { getTranslations } from 'next-intl/server';

import { tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { lingueIscrizione } from '@/lib/email/lingua';
import { enqueueEmailOnce } from '@/lib/email/outbox';
import { escapeHtml, layout } from '@/lib/email/templates';
import {
  recordingExpiresAt,
  type RecordingRetentionRow,
} from '@/lib/gdpr/cleanup-selection';
import { getSettings } from '@/lib/settings';
import { formatDate } from '@/lib/utils/date-format';
import { getLocalized, type LocalizedField } from '@/lib/utils/locale';

const DAY_MS = 86_400_000;

/** Days before the deletion in which the people running the event are told. */
export const RECORDING_DELETION_NOTICE_DAYS = 30;

const NOTICE_KEY_PREFIX = 'recording-deletion-notice:';

export interface NoticeEvent extends RecordingRetentionRow {
  id: string;
  title: unknown;
  timezone: string | null;
  recordingDeletionNoticeAt: Date | null;
  recordingDeletionNoticeFor: Date | null;
  /** The primary moderator, who holds the link that can change the period. */
  moderatorEmail: string | null;
  moderatorName: string | null;
  createdBy: { id: string; active: boolean; email: string; name: string } | null;
  /** The named grants (`EventModerator`) the select keeps: moderators with an address. */
  additionalMods: { id: string; email: string | null; name: string }[];
}

/** The `select` that gives the fields of `NoticeEvent` beyond the retention row. */
export const NOTICE_EVENT_SELECT = {
  title: true,
  timezone: true,
  recordingDeletionNoticeAt: true,
  recordingDeletionNoticeFor: true,
  moderatorEmail: true,
  moderatorName: true,
  createdBy: { select: { id: true, active: true, email: true, name: true } },
  additionalMods: {
    where: { role: 'MODERATOR' as const, revokedAt: null, email: { not: null } },
    select: { id: true, email: true, name: true },
  },
} satisfies Prisma.EventSelect;

interface Recipient {
  key: string;
  email: string | null;
  name: string;
}

/** The recipients with a readable address, one per address. */
function withAddresses(recipients: readonly Recipient[]) {
  const seen = new Set<string>();
  const out: { key: string; to: string; name: string }[] = [];
  for (const r of recipients) {
    const to = tryDecryptPII(r.email);
    // One email per address: the creator may also hold a grant.
    if (!to || seen.has(to.toLowerCase())) continue;
    seen.add(to.toLowerCase());
    out.push({ key: r.key, to, name: r.name });
  }
  return out;
}

/** The deletion date the event needs a notice for now, or null. */
export function noticeDue(evt: NoticeEvent, now: Date): Date | null {
  const expires = recordingExpiresAt(evt);
  if (!expires || expires.getTime() < now.getTime()) return null;
  const opens = expires.getTime() - RECORDING_DELETION_NOTICE_DAYS * DAY_MS;
  if (opens > now.getTime()) return null;
  const sentAt = evt.recordingDeletionNoticeAt;
  const told = evt.recordingDeletionNoticeFor;
  // Told within this date's window, and not of a later date than the real one.
  if (
    sentAt &&
    sentAt.getTime() >= opens &&
    !(told && expires.getTime() < told.getTime())
  ) {
    return null;
  }
  return expires;
}

/**
 * Sends the notice for each event that needs one and records it. Returns how
 * many events were noticed and how many failed: a failure is logged and the
 * event is tried again at the next run, while the cleanup reports it.
 */
export async function sendRecordingDeletionNotices(
  events: readonly NoticeEvent[],
  now: Date
): Promise<{ sent: number; failed: number; unaddressed: number }> {
  const due = events
    .map((evt) => ({ evt, expires: noticeDue(evt, now) }))
    .filter((x): x is { evt: NoticeEvent; expires: Date } => x.expires !== null);
  if (due.length === 0) return { sent: 0, failed: 0, unaddressed: 0 };

  const { siteName, defaultLocale } = await getSettings();
  const { pagina, testi: lingua } = lingueIscrizione(null, defaultLocale);
  const t = await getTranslations({
    locale: lingua,
    namespace: 'email.recordingDeletionNotice',
  });

  let sent = 0;
  let failed = 0;
  let unaddressed = 0;
  let admins: Recipient[] | null = null;
  for (const { evt, expires } of due) {
    try {
      const recipients = [
        ...(evt.createdBy?.active
          ? [
              {
                key: `account:${evt.createdBy.id}`,
                email: evt.createdBy.email,
                name: evt.createdBy.name,
              },
            ]
          : []),
        ...(evt.moderatorEmail
          ? [{ key: 'primary', email: evt.moderatorEmail, name: evt.moderatorName ?? '' }]
          : []),
        ...evt.additionalMods.map((m) => ({
          key: `grant:${m.id}`,
          email: m.email,
          name: m.name,
        })),
      ];
      let addressed = withAddresses(recipients);
      // No one runs the event any more, or it was made with the instance key
      // (a library upload): the administrators, who can still act on it.
      if (addressed.length === 0) {
        admins ??= (
          await prisma.staffAccount.findMany({
            where: { role: 'ADMIN', active: true },
            select: { id: true, email: true, name: true },
          })
        ).map((a) => ({ key: `admin:${a.id}`, email: a.email, name: a.name }));
        addressed = withAddresses(admins);
      }
      const title = getLocalized(evt.title as LocalizedField, pagina);
      const date = formatDate(expires, lingua, evt.timezone ?? undefined);
      for (const r of addressed) {
        const to = r.to;
        const intro = t('intro', {
          name: tryDecryptPII(r.name) ?? '',
          event: title,
          date,
        });
        const lines = [t('contents'), t('copies'), t('change')];
        const body = `
<p style="margin:0 0 16px;">${escapeHtml(intro)}</p>
${lines.map((x) => `<p style="margin:0 0 16px;">${escapeHtml(x)}</p>`).join('\n')}`;
        await enqueueEmailOnce({
          to,
          subject: t('subject', { event: title }),
          html: layout(escapeHtml(t('heading')), body, '', lingua, siteName),
          text: [t('heading'), '', intro, '', ...lines].join('\n'),
          metadata: { kind: 'recording-deletion-notice', eventId: evt.id },
          // One per person and notice: a retry of this notice finds it queued,
          // a later notice for the same date (it moved away and back) does not.
          dedupKey: `${NOTICE_KEY_PREFIX}${evt.id}:${r.key}:${expires.toISOString()}:${
            evt.recordingDeletionNoticeAt?.toISOString() ?? 'first'
          }`,
        });
      }
      // No one to write to: not recorded, so a moderator added later in the
      // window is told; the cleanup reports how many.
      if (addressed.length === 0) {
        unaddressed += 1;
        console.warn('[recording-deletion-notice] no one to notify', { eventId: evt.id });
        continue;
      }
      // Only if no other run recorded one in the meantime.
      const { count } = await prisma.event.updateMany({
        where: { id: evt.id, recordingDeletionNoticeAt: evt.recordingDeletionNoticeAt },
        data: { recordingDeletionNoticeAt: now, recordingDeletionNoticeFor: expires },
      });
      sent += count;
    } catch (err) {
      failed += 1;
      console.error('[recording-deletion-notice] notice not sent', {
        eventId: evt.id,
        err,
      });
    }
  }
  return { sent, failed, unaddressed };
}
