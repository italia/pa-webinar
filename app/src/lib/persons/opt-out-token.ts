// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { openPayload, sealPayload } from '@/lib/auth/signed-payload';

/**
 * Signed token for unauthenticated rubrica opt-out links.
 *
 * Format: `<base64url-payload>.<base64url-signature>`, where the payload
 * is `<personId>:<issuedAt-seconds>`. Tokens are valid for 90 days —
 * long enough that a stale email link still works, short enough that
 * a leaked token is not a permanent liability.
 *
 * We intentionally avoid JWT here: this is a single-purpose token, the
 * extra algorithm headers give attackers more surface, and the email
 * lives forever in an inbox.
 */

const TOKEN_TTL_SECONDS = 90 * 86400;

export function issueRubricaOptOutToken(personId: string, now: Date = new Date()): string {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return sealPayload(`${personId}:${issuedAt}`);
}

export function verifyRubricaOptOutToken(
  token: string,
  now: Date = new Date(),
): { personId: string } | null {
  const payloadRaw = openPayload(token);
  if (payloadRaw === null) return null;
  const [personId, issuedAtStr] = payloadRaw.split(':');
  if (!personId || !issuedAtStr) return null;

  const issuedAt = parseInt(issuedAtStr, 10);
  if (!Number.isFinite(issuedAt)) return null;
  const age = Math.floor(now.getTime() / 1000) - issuedAt;
  if (age < 0 || age > TOKEN_TTL_SECONDS) return null;

  return { personId };
}
