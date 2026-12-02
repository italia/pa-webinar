// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { prisma } from '@/lib/db';
import { ValidationError } from '@/lib/errors';

/**
 * The GDPR template chosen for an event exists. It is a foreign key: an
 * unknown id would make the write fail with a code that `errorResponse` does
 * not map, so with a 500 instead of a field error. The check costs one read,
 * and only when a template was actually chosen.
 */
export async function assertGdprTemplateExists(
  gdprTemplateId: string | null | undefined
): Promise<void> {
  if (!gdprTemplateId) return;
  const template = await prisma.gdprTemplate.findUnique({
    where: { id: gdprTemplateId },
    select: { id: true },
  });
  if (!template) {
    throw new ValidationError('Validation failed', [
      { path: ['gdprTemplateId'], message: 'Unknown GDPR template' },
    ]);
  }
}
