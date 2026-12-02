// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { prisma } from '@/lib/db';
import { ValidationError } from '@/lib/errors';

/**
 * Il modello dell'informativa scelto per un evento esiste. E' una chiave
 * esterna: un id inesistente farebbe fallire la scrittura con un codice che
 * `errorResponse` non mappa, cioe' con un 500 al posto di un errore sul campo.
 * La verifica costa una lettura solo quando un modello e' stato scelto davvero.
 */
export async function assertGdprTemplateExists(
  gdprTemplateId: string | null | undefined
): Promise<void> {
  if (!gdprTemplateId) return;
  const modello = await prisma.gdprTemplate.findUnique({
    where: { id: gdprTemplateId },
    select: { id: true },
  });
  if (!modello) {
    throw new ValidationError('Validation failed', [
      { path: ['gdprTemplateId'], message: 'Unknown GDPR template' },
    ]);
  }
}
