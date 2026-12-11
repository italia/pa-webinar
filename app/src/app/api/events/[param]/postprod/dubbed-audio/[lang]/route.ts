// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * GET /api/events/[param]/postprod/dubbed-audio/[lang]
 *
 * Pubblico (recording-published only). Redirige a un signed URL del
 * blob DUBBED_AUDIO per la lingua richiesta. Browser usa il <audio>
 * element del VideoPlayer per riprodurlo in sincrono col video.
 *
 * 302 redirect — semplice e CDN-friendly. Il blob è binario (m4a AAC)
 * e non lo proxiamo per non trasformare l'app in un transcoder.
 */

import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from '@/lib/ai/marking';
import { withErrorHandling } from '@/lib/api-handler';
import { prisma } from '@/lib/db';
import { NotFoundError } from '@/lib/errors';
import {
  isPostprodStorageConfigured,
  presignArtifactDownload,
} from '@/lib/storage/postprod';
import { assertPostprodAccessible } from '@/lib/ai/access';
import { filtroApprovati } from '@/lib/ai/approval';

export const dynamic = 'force-dynamic';

export const GET = withErrorHandling(async (_request, context) => {
  const { param: slug, lang } = (await (
    context as { params: Promise<{ param: string; lang: string }> }
  ).params);

  const { eventId, ambito, soloApprovati } = await assertPostprodAccessible(slug, 'sintesi');
  // Sottotitoli e doppiaggio accompagnano il video pubblicato, con la pipeline
  // AI accesa (lib/ai/access).
  if (ambito !== 'tutto') throw new NotFoundError('Postprod');

  const artifact = await prisma.postprodArtifact.findFirst({
    where: {
      type: 'DUBBED_AUDIO',
      language: lang.toLowerCase(),
      recording: { eventId },
      ...filtroApprovati(soloApprovati),
    },
    orderBy: { createdAt: 'desc' },
    select: { blobKey: true },
  });
  if (!artifact) throw new NotFoundError('Dubbed audio');

  if (!isPostprodStorageConfigured()) throw new NotFoundError('Storage');

  const url = await presignArtifactDownload({
    blobKey: artifact.blobKey,
    expiresInMinutes: 60,
  });
  // Il file porta la filigrana audio (AudioSeal); la risposta lo dichiara.
  // `Response.redirect` ha intestazioni immutabili: la si costruisce a mano.
  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      [AI_GENERATED_HEADER]: AI_GENERATED_HEADER_VALUE,
      'Cache-Control': 'private, no-store',
    },
  });
});
