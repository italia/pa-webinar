// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The notice that comes before a staff account is deactivated for inactivity
 * (GDPR cleanup, `STAFF_INACTIVE_DEACTIVATE_DAYS`). Once the inactivity
 * reaches the deactivation period minus `STAFF_INACTIVE_NOTICE_DAYS`, the
 * owner gets one email with the date, and the account records when it was
 * sent. The cleanup deactivates only accounts whose notice is at least that
 * old, so an account past the threshold with no notice is told first.
 *
 * A notice counts only for the period it was sent in: one sent before the
 * current notice window opened (a sign-in or a reactivation since, or a
 * longer deactivation period set afterwards) is replaced by a new one, with
 * the new date, before any deactivation.
 *
 * Inactivity counts from the latest of creation, last completed sign-in and
 * last reactivation.
 */
import { getTranslations } from 'next-intl/server';

import { tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { getPublicEnv } from '@/lib/env';
import { lingueIscrizione } from '@/lib/email/lingua';
import { enqueueEmailOnce } from '@/lib/email/outbox';
import { ctaButton, escapeHtml, layout } from '@/lib/email/templates';
import { getSettings } from '@/lib/settings';
import { formatDate } from '@/lib/utils/date-format';
import { localizedUrl } from '@/lib/utils/localized-url';

const DAY_MS = 86_400_000;

/** The outbox key of a notice: one per account and period of inactivity. */
const NOTICE_KEY_PREFIX = 'staff-deactivation-notice:';

interface ActivityTimes {
  createdAt: Date;
  lastLoginAt: Date | null;
  reactivatedAt: Date | null;
}

function lastActivity(a: ActivityTimes): Date {
  const times = [a.createdAt, a.lastLoginAt, a.reactivatedAt].filter(
    (t): t is Date => t !== null
  );
  return new Date(Math.max(...times.map((t) => t.getTime())));
}

/**
 * The condition of an account inactive since before `cutoff`: created,
 * signed in and reactivated before it.
 */
export function inactiveSince(cutoff: Date) {
  return {
    createdAt: { lt: cutoff },
    AND: [
      { OR: [{ lastLoginAt: null }, { lastLoginAt: { lt: cutoff } }] },
      { OR: [{ reactivatedAt: null }, { reactivatedAt: { lt: cutoff } }] },
    ],
  };
}

/** When the notice window of the current period of inactivity opened. */
function noticeWindowOpens(
  a: ActivityTimes,
  deactivateDays: number,
  noticeDays: number
): Date {
  return new Date(lastActivity(a).getTime() + (deactivateDays - noticeDays) * DAY_MS);
}

/** The account holds a notice sent for its current period and settings. */
function hasCurrentNotice(
  a: ActivityTimes & { deactivationNoticeAt: Date | null },
  deactivateDays: number,
  noticeDays: number
): boolean {
  return (
    a.deactivationNoticeAt !== null &&
    a.deactivationNoticeAt.getTime() >=
      noticeWindowOpens(a, deactivateDays, noticeDays).getTime()
  );
}

/**
 * Deactivates the active accounts inactive for `deactivateDays` whose
 * current notice is at least `noticeDays` old (with `noticeDays` 0, all of
 * them). Returns how many were deactivated. Unlike a manual deactivation, the
 * moderator links of the account's events stay as they are.
 */
export async function deactivateInactiveAccounts(
  now: Date,
  deactivateDays: number,
  noticeDays: number
): Promise<number> {
  if (deactivateDays <= 0) return 0;
  const cutoff = new Date(now.getTime() - deactivateDays * DAY_MS);
  const where = {
    active: true,
    ...inactiveSince(cutoff),
    ...(noticeDays > 0 && {
      deactivationNoticeAt: { lte: new Date(now.getTime() - noticeDays * DAY_MS) },
    }),
  };
  if (noticeDays <= 0) {
    return (await prisma.staffAccount.updateMany({ where, data: { active: false } }))
      .count;
  }
  const candidates = await prisma.staffAccount.findMany({
    where,
    select: {
      id: true,
      createdAt: true,
      lastLoginAt: true,
      reactivatedAt: true,
      deactivationNoticeAt: true,
    },
  });
  const ids = candidates
    .filter((a) => hasCurrentNotice(a, deactivateDays, noticeDays))
    .map((a) => a.id);
  if (ids.length === 0) return 0;
  // The same conditions again: a sign-in since the read keeps the account.
  return (
    await prisma.staffAccount.updateMany({
      where: { ...where, id: { in: ids } },
      data: { active: false },
    })
  ).count;
}

/**
 * Emails the notice to each active account that reached its notice window
 * and holds no notice for it, and records it. Returns how many accounts were
 * told and how many failed: a failure on one account is logged, leaves it for
 * the next run and does not stop the others, but the cleanup reports it, since
 * an account that is never told is never deactivated either.
 */
export async function sendDeactivationNotices(
  now: Date,
  deactivateDays: number,
  noticeDays: number
): Promise<{ sent: number; failed: number }> {
  if (deactivateDays <= 0 || noticeDays <= 0) return { sent: 0, failed: 0 };
  const cutoff = new Date(now.getTime() - (deactivateDays - noticeDays) * DAY_MS);
  // Staff accounts are few: the check of the notice runs here, on the rows.
  const accounts = (
    await prisma.staffAccount.findMany({
      where: { active: true, ...inactiveSince(cutoff) },
      select: {
        id: true,
        email: true,
        name: true,
        createdAt: true,
        lastLoginAt: true,
        reactivatedAt: true,
        deactivationNoticeAt: true,
      },
      orderBy: { createdAt: 'asc' },
    })
  ).filter((a) => !hasCurrentNotice(a, deactivateDays, noticeDays));
  if (accounts.length === 0) return { sent: 0, failed: 0 };

  const { siteName, defaultLocale, supportEmail } = await getSettings();
  const { pagina, testi: lingua } = lingueIscrizione(null, defaultLocale);
  const t = await getTranslations({
    locale: lingua,
    namespace: 'email.staffDeactivationNotice',
  });
  const accessUrl = localizedUrl(
    getPublicEnv('NEXT_PUBLIC_APP_URL'),
    '/admin/access',
    pagina
  );

  let sent = 0;
  let failed = 0;
  for (const account of accounts) {
    try {
      const since = lastActivity(account);
      // Never earlier than the notice period from now: an account already past
      // the threshold still gets the whole notice.
      const deactivationOn = new Date(
        Math.max(
          since.getTime() + deactivateDays * DAY_MS,
          now.getTime() + noticeDays * DAY_MS
        )
      );
      const to = tryDecryptPII(account.email);
      if (to) {
        const intro = t('intro', {
          name: tryDecryptPII(account.name) ?? '',
          site: siteName,
          date: formatDate(deactivationOn, lingua),
        });
        const lines = [
          t('keep'),
          t('contents'),
          ...(supportEmail ? [t('contact', { email: supportEmail })] : []),
        ];
        const body = `
<p style="margin:0 0 16px;">${escapeHtml(intro)}</p>
${lines.map((x) => `<p style="margin:0 0 16px;">${escapeHtml(x)}</p>`).join('\n')}
${ctaButton(t('cta'), accessUrl)}`;
        await enqueueEmailOnce({
          to,
          subject: t('subject', { site: siteName }),
          html: layout(escapeHtml(t('heading')), body, '', lingua, siteName),
          text: [
            t('heading'),
            '',
            intro,
            '',
            ...lines,
            '',
            `${t('cta')}: ${accessUrl}`,
          ].join('\n'),
          metadata: { kind: 'staff-deactivation-notice', accountId: account.id },
          // One per account and notice window: a retry after a failed write
          // below finds the email already queued, a new window gets its own.
          dedupKey: `${NOTICE_KEY_PREFIX}${account.id}:${noticeWindowOpens(
            account,
            deactivateDays,
            noticeDays
          ).toISOString()}`,
        });
      } else {
        // No address to write to: the account still counts as told, or it
        // would never be deactivated.
        console.warn('[staff-inactivity] account without an address', {
          accountId: account.id,
        });
      }
      // Only if nothing happened since the read: a sign-in in between starts a
      // new period, which must get its own notice.
      const marked = await prisma.staffAccount.updateMany({
        where: {
          id: account.id,
          active: true,
          deactivationNoticeAt: account.deactivationNoticeAt,
          lastLoginAt: account.lastLoginAt,
          reactivatedAt: account.reactivatedAt,
        },
        data: { deactivationNoticeAt: now },
      });
      sent += marked.count;
    } catch (err) {
      failed += 1;
      console.error('[staff-inactivity] notice not sent', { accountId: account.id, err });
    }
  }
  return { sent, failed };
}
