// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Post-event follow-up emails (opt-in per event).
 *
 * Invoked from the reminders cron (no dedicated CronJob). For each ENDED event
 * that opted in and hasn't been finalized yet, it ensures the recap exists,
 * emails every registrant a thank-you + recap/feedback link, and emails the
 * moderator a short recap.
 *
 * Idempotency: the event is CLAIMED (postEventEmailSentAt set) with a guarded
 * updateMany BEFORE any email is enqueued, so two overlapping cron runs can't
 * double-send. enqueueEmail is durable (writes the outbox row), so claiming
 * first is safe — the actual SMTP send + retry is the email-outbox cron's job.
 */

import { lingueIscrizione } from '@/lib/email/lingua';
import { issueRatingToken } from '@/lib/feedback/rating-link';
import { decryptPII, tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { enqueueEmail } from '@/lib/email/outbox';
import {
  postEventParticipantEmail,
  postEventModeratorEmail,
} from '@/lib/email/post-event-templates';
import { ensureEventRecap, formatRecapSummary } from '@/lib/events/recap';
import { rubricaOptOutUrl } from '@/lib/persons/opt-out-link';
import { videoPerTutti } from '@/lib/recording/audience';
import { getLocalized, type LocalizedField } from '@/lib/utils/locale';
import { localizedUrl } from '@/lib/utils/localized-url';

// Don't retroactively email events that ended long before the opt-in was
// flipped on: only finalize events that ended within this window.
const MAX_AGE_DAYS = 7;

function linkPaginaEvento(
  baseUrl: string,
  event: { id: string; slug: string },
  pagina: string,
  reg: { id: string; joinedAt: Date | null },
): string {
  const pagina_ = localizedUrl(baseUrl, `/events/${event.slug}`, pagina);
  const token = reg.joinedAt ? issueRatingToken(event.id, reg.id) : null;
  return token ? `${pagina_}?valuta=${encodeURIComponent(token)}` : pagina_;
}

export async function finalizePostEventEmails(opts: {
  now: Date;
  baseUrl: string;
  siteName: string;
  /** Lingua dell'istanza: quella dell'email a chi conduce, che non ha
   *  un'iscrizione da cui ricavarla. */
  defaultLocale?: string;
}): Promise<{ eventsFinalized: number; emailsSent: number; emailsFailed: number }> {
  const { now, baseUrl, siteName } = opts;
  const cutoff = new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000);

  const events = await prisma.event.findMany({
    where: {
      status: 'ENDED',
      postEventEmailEnabled: true,
      postEventEmailSentAt: null,
      endsAt: { gte: cutoff },
      eventType: { not: 'LEGACY' },
    },
    select: {
      id: true,
      slug: true,
      title: true,
      moderatorEmail: true,
      recordingPublished: true,
      recordingUrl: true,
      // Il link al video va nell'email solo se il video e' aperto a tutti:
      // chi la riceve puo' non avere una sessione dello staff ne'
      // un'iscrizione (lib/recording/audience).
      transcriptPublished: true,
      recordingAudience: true,
      recordingDestination: true,
      postEventPublic: true,
      postEventPublicUntil: true,
    },
  });

  let eventsFinalized = 0;
  let emailsSent = 0;
  let emailsFailed = 0;

  for (const event of events) {
    // Claim first: atomic guard against a concurrent run double-sending.
    const claim = await prisma.event.updateMany({
      where: { id: event.id, postEventEmailSentAt: null },
      data: { postEventEmailSentAt: now },
    });
    if (claim.count === 0) continue;
    eventsFinalized++;

    // Ensure the recap exists (covers events nobody opened) for the summary.
    const recap = await ensureEventRecap(event.id);

    // Participant thank-you + recap/feedback link.
    const registrations = await prisma.registration.findMany({
      where: { eventId: event.id },
      select: {
        id: true,
        email: true,
        locale: true,
        joinedAt: true,
        // Chi e' in rubrica riceve anche qui il link per uscirne.
        person: { select: { id: true, optedInToAddressBook: true } },
      },
    });
    for (const reg of registrations) {
      try {
        // Nella lingua in cui ci si e' iscritti (link e titolo nella lingua
        // della pagina, testi nella lingua email corrispondente).
        const { pagina, testi } = lingueIscrizione(reg.locale, opts.defaultLocale);
        const to = decryptPII(reg.email);
        const mail = postEventParticipantEmail({
          locale: testi,
          eventTitle: getLocalized(event.title as LocalizedField, pagina),
          // Chi e' entrato in sala riceve il link della valutazione: un token
          // che serve solo a quello (lib/feedback/rating-link), non il token
          // d'iscrizione. Gli altri ricevono il riepilogo, senza la promessa
          // di una valutazione che non potrebbero dare.
          eventPageUrl: linkPaginaEvento(baseUrl, event, pagina, reg),
          inviteRating: !!reg.joinedAt,
          siteName,
          addressBookOptOutUrl: rubricaOptOutUrl(reg.person, baseUrl, pagina),
        });
        await enqueueEmail({
          to,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          metadata: {
            kind: 'post_event_participant',
            eventId: event.id,
            registrationId: reg.id,
          },
        });
        emailsSent++;
      } catch (err) {
        console.error(
          `[post-event-finalize] participant email failed (event ${event.id}, reg ${reg.id}):`,
          err,
        );
        emailsFailed++;
      }
    }

    // Moderator recap.
    const moderatorEmail = tryDecryptPII(event.moderatorEmail);
    if (moderatorEmail) {
      try {
        const { pagina, testi } = lingueIscrizione(opts.defaultLocale);
        const mail = postEventModeratorEmail({
          locale: testi,
          eventTitle: getLocalized(event.title as LocalizedField, pagina),
          eventPageUrl: localizedUrl(baseUrl, `/events/${event.slug}`, pagina),
          siteName,
          recapSummary: recap ? formatRecapSummary(recap, testi) : '',
          // La rotta dell'app, che ripete il controllo, e solo per un video
          // aperto a tutti: mai l'indirizzo dello storage in un'email, ne' un
          // link che chi la riceve non potrebbe aprire (lib/recording/audience).
          recordingUrl: (() => {
            const percorso = videoPerTutti(event, now);
            return percorso ? `${baseUrl.replace(/\/+$/, '')}${percorso}` : null;
          })(),
        });
        await enqueueEmail({
          to: moderatorEmail,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          metadata: { kind: 'post_event_moderator', eventId: event.id },
        });
        emailsSent++;
      } catch (err) {
        console.error(
          `[post-event-finalize] moderator email failed (event ${event.id}):`,
          err,
        );
        emailsFailed++;
      }
    }
  }

  return { eventsFinalized, emailsSent, emailsFailed };
}
