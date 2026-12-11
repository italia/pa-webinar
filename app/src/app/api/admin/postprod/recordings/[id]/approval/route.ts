// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * PUT /api/admin/postprod/recordings/[id]/approval
 *
 * A person approves AI outputs of a recording for the public, or withdraws
 * the approval (lib/ai/access). Each output is named with the content hash
 * the person saw: an approval holds for that content only, and a database
 * trigger clears it when the content changes. An output whose content changed
 * since the page was loaded answers 409, and nothing is approved. Only who
 * may publish the event's content decides it (lib/recording/content-access).
 */
import { cookies } from 'next/headers';
import { z } from 'zod';

import { parseJsonBody, withErrorHandling } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { prisma } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors';
import { requireRecordingContent } from '@/lib/recording/content-access';

const bodySchema = z
  .object({
    approved: z.boolean(),
    artifacts: z
      .array(
        z.object({
          id: z.string().uuid(),
          contentHash: z.string().regex(/^[0-9a-f]{64}$/),
        })
      )
      .min(1)
      .max(300),
    /** The request comes from "Approve all": recorded, nothing else. */
    all: z.boolean().optional(),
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
  const { approved, artifacts, all } = parsed.data;
  const now = new Date();

  const changed = await prisma.$transaction(
    async (tx) => {
      const touched: Array<{ id: string; type: string; language: string | null }> = [];
      for (const a of artifacts) {
        // The condition carries the state to change and, to approve, the
        // content the person saw: two requests at once change a row once.
        const { count } = await tx.postprodArtifact.updateMany({
          where: approved
            ? { id: a.id, recordingId: id, contentHash: a.contentHash, approvedAt: null }
            : { id: a.id, recordingId: id, approvedAt: { not: null } },
          data: approved
            ? {
                approvedAt: now,
                approvedByStaffId: session.accountId,
                approvedContentHash: a.contentHash,
              }
            : { approvedAt: null, approvedByStaffId: null, approvedContentHash: null },
        });
        const row = await tx.postprodArtifact.findFirst({
          where: { id: a.id, recordingId: id },
          select: { type: true, language: true, contentHash: true },
        });
        // Ids of another recording are not silently skipped.
        if (!row) throw new NotFoundError('Artifact');
        if (approved && row.contentHash !== a.contentHash) {
          throw new ConflictError('The output changed since it was loaded', {
            artifactId: a.id,
          });
        }
        if (count > 0) touched.push({ id: a.id, type: row.type, language: row.language });
      }
      return touched;
    },
    { timeout: 30_000 }
  );

  if (changed.length > 0) {
    await logAdminAction({
      request,
      action: approved ? 'AI_OUTPUT_APPROVE' : 'AI_OUTPUT_APPROVAL_WITHDRAW',
      target: id,
      details: { all: all === true, artifacts: changed },
    });
  }

  return Response.json({ approved, changed: changed.length });
});
