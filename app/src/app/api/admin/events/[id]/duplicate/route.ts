// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/admin/events/:id/duplicate
 *
 * Admin-only: creates a DRAFT copy of an existing event so an operator
 * can tweak the next occurrence without re-entering all the config
 * (privacy policy, feature toggles, speakers, branding, …).
 *
 * What we copy: the ENTIRE configuration — titles (with "(copia)" appended),
 * description, schedule, every feature toggle, the capture/AI flags,
 * registration rules, privacy text, speakers/organiser info, GDPR template
 * link, cover image, event type, sizing overrides. The scalar side is
 * enumerated in lib/events/duplicate-fields.
 *
 * Relations follow the same rule — the copy inherits the configuration, not the
 * life of the occurrence: tags, organisers, named moderator/speaker grants (each
 * with a fresh token), the agenda, questionnaires and the reminder schedule.
 * Which ones, and why the others are left behind, is enumerated in
 * lib/events/duplicate-relations.
 *
 * What we reset: status (→ DRAFT), moderatorToken, jitsiRoomName, slug,
 * runtime/analytics state (lastActiveAt, provisioningStartedAt,
 * peakParticipants, recording URLs/metadata, capacityEstimateJson) and the join
 * password — a fresh copy must not inherit a secret the operator cannot see.
 *
 * What we fill in: a source that records without a recording destination gives a
 * copy that starts reserved, except instant calls and imported archives, which
 * stay without one (lib/recording/destination).
 *
 * Optional body:
 *   { "nextOccurrence": true }        project the date from the source's RRULE,
 *                                     in the event's timezone, to the first
 *                                     occurrence after the source that is not
 *                                     in the past (minute resolution)
 *   { "startsAt": ISO, "endsAt": ISO } explicit reschedule
 * Neither, or an exhausted rule → same dates as the source, and the response
 * says so with `scheduleProjected: false`. The 201 carries `startsAt`/`endsAt`.
 */
import { randomUUID } from 'crypto';

import type { RecordingAudience } from '@prisma/client';
import { cookies } from 'next/headers';
import { z } from 'zod';

import { declaresJson, withErrorHandling } from '@/lib/api-handler';
import { requireEventManager } from '@/lib/auth/staff-session';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { prisma } from '@/lib/db';
import {
  AppError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';
import { duplicatedConfig } from '@/lib/events/duplicate-fields';
import {
  DUPLICATE_SOURCE_INCLUDE,
  duplicatedRelations,
} from '@/lib/events/duplicate-relations';
import { destinazioneDiPartenza } from '@/lib/recording/destination';
import { nextOccurrenceAfter } from '@/lib/utils/recurrence';
import { generateUniqueSlug } from '@/lib/utils/slug';
import type { LocalizedField } from '@/lib/utils/locale';
import { isUuid } from '@/lib/events/event-param';
import { startingRetention } from '@/lib/recording/retention-options';
import { getSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

/**
 * Append "(copia)" / "(copy)" to each locale's title so the duplicate
 * is visually distinct in event lists. Non-standard locales get the
 * Italian suffix (admin UI is primarily IT).
 */
function suffixTitle(title: LocalizedField): Record<string, string> {
  if (!title || typeof title !== 'object') {
    return { it: '(copia)' };
  }
  const out: Record<string, string> = {};
  for (const [locale, value] of Object.entries(title)) {
    if (typeof value !== 'string') continue;
    const suffix = locale === 'en' ? '(copy)' : '(copia)';
    out[locale] = value.trim().length > 0 ? `${value} ${suffix}` : suffix;
  }
  return out;
}

/**
 * The body is validated rather than cast: `{ "startsAt": 1 }` used to reach
 * `new Date(1)` and return a 201 for a copy dated 1970, and a truthy string
 * `"false"` in `nextOccurrence` used to silently reschedule the copy.
 */
const duplicateOptionsSchema = z
  .object({
    nextOccurrence: z.boolean().optional(),
    // `local: true` accetta anche un ISO senza fuso (`2026-09-01T10:00:00`):
    // rifiutarlo restringerebbe ciò che l'endpoint accettava prima.
    startsAt: z.string().datetime({ offset: true, local: true }).optional(),
    endsAt: z.string().datetime({ offset: true, local: true }).optional(),
  })
  .strict()
  // Le date si validano anche fra loro, non solo una per una: da sole
  // passavano richieste che l'endpoint poi ignorava, rispondendo 201 con le
  // date dell'originale — cioè programmando la copia dove nessuno ha chiesto.
  .refine((o) => !(o.endsAt && !o.startsAt), {
    message: 'endsAt requires startsAt',
    path: ['startsAt'],
  })
  .refine((o) => !(o.startsAt && o.endsAt && new Date(o.endsAt) <= new Date(o.startsAt)), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  });

type DuplicateOptions = z.infer<typeof duplicateOptionsSchema>;

/**
 * Body is optional: an empty POST (no body at all, or `{}`) keeps the historic
 * "same dates as the source" behaviour. A body that IS present must be valid —
 * silently ignoring a malformed one would schedule the copy somewhere the
 * operator never asked for.
 */
async function readOptions(request: Request): Promise<DuplicateOptions> {
  const raw = await request.text();
  if (raw.trim().length === 0) return {};
  if (!declaresJson(request)) {
    throw new AppError('Content-Type must be application/json', 415, 'UNSUPPORTED_MEDIA_TYPE');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError('Invalid JSON body', 400, 'INVALID_BODY');
  }

  const result = duplicateOptionsSchema.safeParse(parsed);
  if (!result.success) {
    throw new ValidationError(result.error.issues[0]?.message ?? 'Invalid body');
  }
  return result.data;
}

/**
 * Dates for the copy. Explicit values win; `nextOccurrence` projects the first
 * date the source's RRULE yields strictly after the source occurrence, and
 * never in the past, keeping the original duration and the original time of day
 * in the event's own timezone. With no rule to project from — or a rule already
 * exhausted by COUNT/UNTIL — we fall back to the source dates rather than
 * inventing a cadence, and report it as `projected: false`: a wrong guessed date
 * is worse than an obvious placeholder, but only if the caller can tell it is
 * one.
 *
 * The copy inherits the rule verbatim while its own start moves forward, so a
 * COUNT restarts on the copy, and it is deliberately not linked to the series
 * (see lib/events/duplicate-fields).
 */
function resolveSchedule(
  source: {
    startsAt: Date;
    endsAt: Date;
    recurrenceRule: string | null;
    timezone: string;
  },
  options: DuplicateOptions,
): { startsAt: Date; endsAt: Date; projected: boolean } {
  const durationMs = source.endsAt.getTime() - source.startsAt.getTime();

  // Le date arrivano già validate dallo schema: sono ISO parsabili, `endsAt`
  // non viaggia mai da solo ed è sempre successivo a `startsAt`. Qui resta solo
  // la scelta della durata quando la fine non è stata indicata.
  if (options.startsAt) {
    const explicitStart = new Date(options.startsAt);
    return {
      startsAt: explicitStart,
      endsAt: options.endsAt
        ? new Date(options.endsAt)
        : new Date(explicitStart.getTime() + durationMs),
      projected: false,
    };
  }

  if (options.nextOccurrence && source.recurrenceRule) {
    // The anchor is not "now": `after()` returns the first occurrence STRICTLY
    // later, and with a source in the future — the normal case for this route —
    // the first occurrence after now is the source itself. The copy was born
    // with the original's dates, and since the value wasn't null the fallback
    // below was never reached either: a 201, no signal, and the operator ended
    // up with two events at the same time.
    // The max with the current time covers the opposite extreme: on a series
    // running for months, the occurrence after the source is still in the past.
    const anchor = new Date(Math.max(source.startsAt.getTime(), Date.now()));
    const upcoming = nextOccurrenceAfter(
      source.recurrenceRule,
      source.startsAt,
      anchor,
      source.timezone,
    );
    if (upcoming) {
      // The duration stays additive across a daylight-saving change: an hour
      // of meeting lasts an hour.
      return {
        startsAt: upcoming,
        endsAt: new Date(upcoming.getTime() + durationMs),
        projected: true,
      };
    }
  }

  return { startsAt: source.startsAt, endsAt: source.endsAt, projected: false };
}

/**
 * La destinazione di una copia che eredita un evento senza destinazione: e' un
 * evento nuovo, e un evento nuovo che registra la dichiara. Parte riservata con
 * il pubblico allineato, come POST /api/events: senza, una serie duplicata da un
 * evento nato prima di questa scelta resterebbe per sempre senza destinazione.
 * Chiamate rapide e archivi importati restano senza: li esclude la regola unica.
 */
function destinazioneDellaCopia(source: {
  eventType: string;
  recordingEnabled: boolean;
  recordingDestination: RecordingAudience | null;
}) {
  if (source.recordingDestination != null) return {};
  const destinazione = destinazioneDiPartenza(
    { recordingEnabled: false, eventType: source.eventType },
    source.recordingEnabled,
  );
  return destinazione
    ? { recordingDestination: destinazione, recordingAudience: destinazione }
    : {};
}

/** Se l'account che ha creato l'originale è ancora attivo: altrimenti la
 *  copia andrebbe a un account che nessuno usa più. */
async function creatoreAttivo(accountId: string): Promise<boolean> {
  const account = await prisma.staffAccount.findUnique({
    where: { id: accountId },
    select: { active: true },
  });
  return account?.active === true;
}

export const POST = withErrorHandling(async (request, context) => {
  const { id } = await context.params;
  // Chi gestisce l'evento: l'admin, chi l'ha creato o un altro organizzatore
  // con account (eventScope, ADR-014).
  const session = await requireEventManager(await cookies(), id);
  if (typeof id !== 'string' || !isUuid(id)) {
    throw new AppError('id must be a UUID', 400, 'BAD_REQUEST');
  }

  // L'include e il costruttore delle relazioni vivono insieme in
  // lib/events/duplicate-relations.ts: separarli significherebbe poter
  // aggiungere una relazione da copiare senza caricarla, e perderla in silenzio.
  const source = await prisma.event.findUnique({
    where: { id },
    include: DUPLICATE_SOURCE_INCLUDE,
  });
  if (!source) throw new NotFoundError('Event not found');

  const { startsAt, endsAt, projected } = resolveSchedule(
    source,
    await readOptions(request),
  );

  const newTitle = suffixTitle(source.title as LocalizedField);
  const newSlug = await generateUniqueSlug(newTitle);
  const moderatorToken = randomUUID();
  const jitsiRoomName = `evt-${randomUUID()}`;

  // La copia e' di chi la crea, perché possa gestirla (ADR-014); ma se a
  // duplicare è un co-organizzatore, la copia resta di chi ha creato
  // l'originale: il co-organizzatore la gestisce comunque, perché la sua
  // concessione da organizzatore passa alla copia, e chi ha creato la
  // serie non la perde.
  const createdById =
    session.role === 'organizer' &&
    source.createdById &&
    source.createdById !== session.accountId &&
    (await creatoreAttivo(source.createdById))
      ? source.createdById
      : session.accountId;
  const { nested, agendaItems } = duplicatedRelations(source);
  const { recordingKeepForeverAllowed: keepForeverAllowed } = await getSettings();
  const duplicate = await prisma.$transaction(async (tx) => {
    const copia = await tx.event.create({
      data: {
        createdById,
        // Everything the copy inherits, from the single classified list — see
        // lib/events/duplicate-fields.ts for why this is not spelled out inline.
        ...duplicatedConfig(source),
        ...destinazioneDellaCopia(source),
        // A new event: "no deletion" only where the instance allows it.
        recordingDeleteAfterDays: startingRetention(
          keepForeverAllowed,
          source.recordingDeleteAfterDays
        ),

        // …and the handful of values a copy must NOT inherit.
        slug: newSlug,
        title: newTitle,
        jitsiRoomName,
        moderatorToken,
        status: 'DRAFT',
        startsAt,
        endsAt,

        // Le relazioni ereditate, dallo stesso elenco classificato: tag,
        // organizzatori, co-moderatori (con token NUOVI), questionari e
        // promemoria. Prima qui c'erano solo i promemoria, scritti a mano — ed è
        // per questo che tutto il resto si perdeva a ogni duplicazione.
        ...nested,
      },
    });
    // Il programma dopo l'evento e le persone: chi interviene punta alla
    // copia della persona, che a questo punto esiste.
    if (agendaItems.length > 0) {
      await tx.eventAgendaItem.createMany({
        data: agendaItems.map((a) => ({ ...a, eventId: copia.id })),
      });
    }
    return copia;
  });

  await logAdminAction({
    request,
    action: 'EVENT_DUPLICATE',
    target: duplicate.id,
    details: { sourceId: source.id },
  });

  return Response.json(
    {
      id: duplicate.id,
      slug: duplicate.slug,
      moderatorToken: duplicate.moderatorToken,
      // The dates actually written, and whether they were really projected:
      // without this an exhausted rule returned the source's dates with the
      // same 201 as a successful projection, and the caller had no way to tell
      // the two apart. Read from the local values, not from the created row:
      // that keeps the response independent of what `create` selects back.
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      scheduleProjected: projected,
    },
    { status: 201 },
  );
});
