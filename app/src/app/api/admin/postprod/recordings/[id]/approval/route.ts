// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * PUT /api/admin/postprod/recordings/[id]/approval
 *
 * A person approves the AI outputs of a recording, or withdraws the approval,
 * before the public sees them (lib/ai/access). Without `artifactIds` the
 * change applies to every output of the recording ("approve all"). Only who
 * may publish the event's content decides it (lib/recording/content-access).
 * A new run of the pipeline clears the approval of what it produces again.
 */
import { cookies } from 'next/headers';
import { z } from 'zod';

import { parseJsonBody, withErrorHandling } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { prisma } from '@/lib/db';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { requireRecordingContent } from '@/lib/recording/content-access';

const bodySchema = z
  .object({
    approved: z.boolean(),
    artifactIds: z.array(z.string().uuid()).min(1).max(200).optional(),
  })
  .strict();

export const PUT = withErrorHandling(async (request, context) => {
  const { id } = await (context as { params: Promise<{ id: string }> }).params;
  const { session } = await requireRecordingContent(await cookies(), id, 'pubblicazione');
  const parsed = bodySchema.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    throw new ValidationError(
      'Validation failed',
      parsed.error.issues.map((i) => ({ path: i.path, message: i.message }))
    );
  }
  const { approved, artifactIds } = parsed.data;

  const where = { recordingId: id, ...(artifactIds && { id: { in: artifactIds } }) };
  const artifacts = await prisma.postprodArtifact.findMany({
    where,
    select: { id: true, type: true, language: true, approvedAt: true },
  });
  // Ids of another recording are not silently skipped.
  if (artifactIds && artifacts.length !== new Set(artifactIds).size)
    throw new NotFoundError('Artifact');

  const changed = artifacts.filter((a) => (a.approvedAt !== null) !== approved);
  if (changed.length > 0) {
    await prisma.postprodArtifact.updateMany({
      where: { id: { in: changed.map((a) => a.id) } },
      data: approved
        ? { approvedAt: new Date(), approvedByStaffId: session.accountId }
        : { approvedAt: null, approvedByStaffId: null },
    });
    await logAdminAction({
      request,
      action: approved ? 'AI_OUTPUT_APPROVE' : 'AI_OUTPUT_APPROVAL_WITHDRAW',
      target: id,
      details: {
        all: !artifactIds,
        artifacts: changed.map((a) => ({ id: a.id, type: a.type, language: a.language })),
      },
    });
  }

  return Response.json({ approved, changed: changed.length });
});
