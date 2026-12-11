// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * GET /api/events/[param]/postprod/subtitle/[lang]
 *
 * Public subtitle endpoint for the `<video><track>` element. The
 * `[param]` is the event slug; `[lang]` is the ISO code requested
 * (it/en/fr/...). Returns the latest run's SUBTITLE_VTT artifact:
 * either the source-language transcript or a translation.
 *
 * The route serves the VTT text directly (it's small — <500KB even
 * for a 2h call) rather than redirecting to a signed URL, so the
 * <track> element keeps the same origin as the player page (no CORS
 * preflight, no expiring URLs in the DOM).
 *
 * Access control: same as the recording — when the recording is
 * `recordingPublished=true` on its event, anyone can fetch the
 * subtitle. Otherwise an admin or moderator token is required (same
 * pattern as `/api/events/[param]/recording`).
 */

import type { Prisma } from '@prisma/client';

import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE, markVtt } from '@/lib/ai/marking';
import { withErrorHandling } from '@/lib/api-handler';
import { prisma } from '@/lib/db';
import { NotFoundError } from '@/lib/errors';
import { presignArtifactDownload, isPostprodStorageConfigured } from '@/lib/storage/postprod';
import { tryDecryptPII } from '@/lib/crypto/pii';
import { assertPostprodAccessible } from '@/lib/ai/access';
import { filtroApprovati } from '@/lib/ai/approval';

export const dynamic = 'force-dynamic';

const ALLOWED_TYPES = [
  'TRANSCRIPT_VTT',
  'TRANSLATION_VTT',
  'SUBTITLE_VTT',
] satisfies Prisma.PostprodArtifactWhereInput['type'][];

export const GET = withErrorHandling(async (request, context) => {
  const { param: slug, lang } = (await (context as { params: Promise<{ param: string; lang: string }> }).params);

  const { eventId, ambito, soloApprovati } = await assertPostprodAccessible(slug);
  // Sottotitoli e doppiaggio accompagnano il video pubblicato, con la pipeline
  // AI accesa (lib/ai/access).
  if (ambito !== 'tutto') throw new NotFoundError('Postprod');

  const artifact = await prisma.postprodArtifact.findFirst({
    where: {
      type: { in: ALLOWED_TYPES },
      language: lang.toLowerCase(),
      recording: { eventId },
      ...filtroApprovati(soloApprovati),
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      blobKey: true,
      inlineBody: true,
      mimeType: true,
      revisedAt: true,
      original: { select: { id: true } },
    },
  });
  if (!artifact) throw new NotFoundError('Subtitle');

  const cached = tryDecryptPII(artifact.inlineBody ?? '');
  if (cached) {
    return new Response(markVtt(cached, { revised: !!artifact.revisedAt || !!artifact.original }), {
      status: 200,
      headers: {
        [AI_GENERATED_HEADER]: AI_GENERATED_HEADER_VALUE,
        'content-type': 'text/vtt; charset=utf-8',
        // Subtitles are small + immutable per run; let the browser
        // cache them for the live session. The blobKey already
        // encodes the runId so a re-run produces a different URL.
        // Privata: chi la riceve dipende dalla richiesta (lib/recording/audience).
        'cache-control': 'private, max-age=300',
      },
    });
  }

  if (!isPostprodStorageConfigured()) throw new NotFoundError('Subtitle storage');

  // No inline body — redirect (302) to a presigned GET. We could
  // proxy the bytes through the app, but redirect keeps the app
  // off the hot path for binary fetches.
  const url = await presignArtifactDownload({
    blobKey: artifact.blobKey,
    expiresInMinutes: 60,
  });
  return Response.redirect(url, 302);
});
