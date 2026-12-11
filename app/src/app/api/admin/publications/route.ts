// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Publications hub — unified feed of every event that has a playable
 * recording (self-hosted or YouTube) or is otherwise relevant to an
 * admin curating the public library.
 *
 * Sources aggregated:
 *   1. SCHEDULED event with `recordingPublished=true` and a blob URL
 *   2. SCHEDULED/INSTANT event with a `youtubeUrl`
 *   3. LEGACY import (always has a youtubeUrl)
 *   4. INSTANT event with at least one CallSession.recordingUrl — the
 *      session recording is pending admin promotion to a proper library
 *      entry. Surfaced so the admin notices and decides.
 *
 * Each row carries enough metadata for the admin UI (title, type,
 * library-listed flag, cover preview, number of linked recordings, …)
 * without returning the bulky per-row prisma payload.
 */

import { randomUUID } from 'crypto';

import { cookies } from 'next/headers';
import type { EventType, RecordingAudience } from '@prisma/client';

import { withErrorHandling, parseJsonBody } from '@/lib/api-handler';
import { isAdminAuthenticated } from '@/lib/auth/admin-session';
import { requireAdmin } from '@/lib/auth/staff-session';
import { assertVideoDellEvento } from '@/lib/storage/recordings';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { prisma } from '@/lib/db';
import { UnauthorizedError, ValidationError } from '@/lib/errors';
import { getLocalized, type LocalizedField } from '@/lib/utils/locale';
import { resolveLocale } from '@/lib/utils/locale';
import { createLegacyEventSchema } from '@/lib/validation/schemas';
import { generateUniqueSlug } from '@/lib/utils/slug';
import { DEFAULT_RECORDING_RETENTION_DAYS } from '@/lib/recording/retention-options';
import { getSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

type PublicationSource = 'scheduled' | 'instant' | 'legacy';

interface PublicationRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  source: PublicationSource;
  eventType: EventType;
  status: string;
  startsAt: string;
  endsAt: string;
  libraryListed: boolean;
  postEventPublic: boolean;
  /** Chi vede la registrazione: la libreria mostra solo quelle per tutti. */
  recordingAudience: RecordingAudience;
  recordingDestination: RecordingAudience | null;
  coverImageUrl: string | null;
  imageUrl: string | null;
  youtubeUrl: string | null;
  hasPublishedRecording: boolean;
  recordingPublishedAt: string | null;
  pendingSessionRecordings: number;
  registrationCount: number;
}

export const GET = withErrorHandling(async (request) => {
  const isAdmin = await isAdminAuthenticated(await cookies());
  if (!isAdmin) throw new UnauthorizedError();

  const url = new URL(request.url);
  const locale = resolveLocale(request);
  const sourceFilter = url.searchParams.get('source'); // scheduled|instant|legacy|pending|all
  const listedFilter = url.searchParams.get('listed'); // yes|no|any
  const search = url.searchParams.get('q')?.trim() ?? '';

  // Pull every event that *could* be a publication: ENDED schedule with
  // a recording or youtubeUrl, legacy imports, and instant calls that
  // have ever had a recording. We then post-process into PublicationRow.
  const events = await prisma.event.findMany({
    where: {
      OR: [
        { AND: [{ recordingPublished: true }, { recordingUrl: { not: null } }] },
        { youtubeUrl: { not: null } },
        { eventType: 'LEGACY' },
        {
          AND: [
            { eventType: 'INSTANT' },
            { callSessions: { some: { recordingUrl: { not: null } } } },
          ],
        },
      ],
    },
    orderBy: [{ recordingPublishedAt: 'desc' }, { endsAt: 'desc' }],
    include: {
      _count: {
        select: {
          registrations: true,
          callSessions: true,
        },
      },
      callSessions: {
        where: { recordingUrl: { not: null } },
        select: { id: true },
      },
    },
  });

  const rowsRaw: PublicationRow[] = events.map((e) => {
    const source: PublicationSource =
      e.eventType === 'LEGACY'
        ? 'legacy'
        : e.eventType === 'INSTANT'
          ? 'instant'
          : 'scheduled';
    return {
      id: e.id,
      slug: e.slug,
      title: getLocalized(e.title as LocalizedField, locale),
      description: getLocalized(e.description as LocalizedField, locale),
      source,
      eventType: e.eventType,
      status: e.status,
      startsAt: e.startsAt.toISOString(),
      endsAt: e.endsAt.toISOString(),
      libraryListed: e.libraryListed,
      postEventPublic: e.postEventPublic,
      recordingAudience: e.recordingAudience,
      recordingDestination: e.recordingDestination,
      coverImageUrl: e.coverImageUrl,
      imageUrl: e.imageUrl,
      youtubeUrl: e.youtubeUrl,
      hasPublishedRecording: Boolean(e.recordingPublished && e.recordingUrl),
      recordingPublishedAt: e.recordingPublishedAt?.toISOString() ?? null,
      pendingSessionRecordings: e.callSessions.length,
      registrationCount: e._count.registrations,
    };
  });

  // Client-side filters (post-fetch to keep the Prisma query simple and
  // able to fall back to sourceFilter=pending without a second query).
  const rows = rowsRaw.filter((r) => {
    if (sourceFilter && sourceFilter !== 'all') {
      if (sourceFilter === 'pending') {
        if (r.pendingSessionRecordings === 0 || r.libraryListed) return false;
      } else if (r.source !== sourceFilter) {
        return false;
      }
    }
    if (listedFilter === 'yes' && !r.libraryListed) return false;
    if (listedFilter === 'no' && r.libraryListed) return false;
    if (search) {
      const q = search.toLowerCase();
      if (
        !r.title.toLowerCase().includes(q) &&
        !r.description.toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    return true;
  });

  return Response.json(
    {
      rows,
      total: rows.length,
      counters: {
        scheduled: rowsRaw.filter((r) => r.source === 'scheduled').length,
        instant: rowsRaw.filter((r) => r.source === 'instant').length,
        legacy: rowsRaw.filter((r) => r.source === 'legacy').length,
        pending: rowsRaw.filter((r) => r.pendingSessionRecordings > 0 && !r.libraryListed).length,
        listed: rowsRaw.filter((r) => r.libraryListed).length,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});

/**
 * Create a LEGACY publication. The client has already uploaded the
 * video to object storage through the upload opened by /upload-url, so
 * all we do here is persist the metadata row and point at the blob URL.
 */
export const POST = withErrorHandling(async (request) => {
  const session = await requireAdmin(await cookies());

  const body = await parseJsonBody(request);
  const parsed = createLegacyEventSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      'Validation failed',
      parsed.error.issues.map((i) => ({ path: i.path, message: i.message })),
    );
  }
  const data = parsed.data;

  const titleIt = data.title.it ?? '';
  const slug = await generateUniqueSlug({ it: titleIt });

  // L'evento nasce qui: il file caricato non deve essere quello di un altro
  // evento (lib/storage/recordings), che l'app firmerebbe per questo.
  const id = randomUUID();
  await assertVideoDellEvento(id, data.recordingUrl);

  const event = await prisma.event.create({
    data: {
      id,
      slug,
      // Chi la carica ne e' l'organizzatore: ne vede il contenuto anche se la
      // si ritira dalla pubblicazione (lib/recording/content-access). Con la
      // chiave dell'istanza non c'e' una persona, e nessuno la organizza.
      createdById: session.accountId,
      // LEGACY has no live Jitsi room — the unique placeholder is kept
      // so downstream joins / queries that assume jitsiRoomName is set
      // don't trip.
      jitsiRoomName: `legacy-${randomUUID()}`,
      moderatorToken: randomUUID(),
      eventType: 'LEGACY',
      status: 'ENDED',
      title: data.title,
      description: data.description ?? { it: '' },
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      timezone: 'Europe/Rome',
      maxParticipants: 0,
      qaEnabled: false,
      chatEnabled: false,
      recordingEnabled: true,
      participantsCanUnmute: false,
      participantsCanStartVideo: false,
      participantsCanShareScreen: false,
      dataRetentionDays: 3650,
      speakersInfo: data.speakersInfo ?? {},
      organizerName: data.organizerName ?? null,
      recordingUrl: data.recordingUrl,
      recordingPublished: true,
      recordingPublishedAt: new Date(),
      // A video for the library: no deletion date where the instance allows
      // recordings without one, the default period otherwise.
      recordingDeleteAfterDays: (await getSettings()).recordingKeepForeverAllowed
        ? null
        : DEFAULT_RECORDING_RETENTION_DAYS,
      recordingFileSize: data.recordingFileSize ? BigInt(data.recordingFileSize) : null,
      recordingDuration: data.recordingDuration ?? null,
      youtubeUrl: data.youtubeUrl ?? null,
      coverImageUrl: data.coverImageUrl ?? null,
      libraryListed: data.libraryListed ?? true,
      postEventPublic: true,
      feedbackEnabled: false,
    },
  });

  await logAdminAction({
    request,
    action: 'LEGACY_EVENT_CREATE',
    target: event.id,
  });

  // BigInt: JSON.stringify non lo sa scrivere. Esce come numero, come nella
  // GET di un evento.
  return Response.json(
    {
      ...event,
      recordingFileSize: event.recordingFileSize === null ? null : Number(event.recordingFileSize),
    },
    { status: 201 },
  );
});
