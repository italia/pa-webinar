// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Human review of AI outputs before they reach the public. Who gets only
 * approved outputs is decided in lib/ai/access; this is the filter the
 * public routes add to their queries.
 */

/** The Prisma filter for the outputs a caller may get. */
export function filtroApprovati(soloApprovati: boolean): { approvedAt?: { not: null } } {
  return soloApprovati ? { approvedAt: { not: null } } : {};
}
