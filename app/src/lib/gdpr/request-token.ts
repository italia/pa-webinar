// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { openPayload, sealPayload } from '@/lib/auth/signed-payload';

/**
 * HMAC-signed token used to gate unauthenticated GDPR data-subject
 * requests (export, erasure). The token is generated server-side,
 * delivered out-of-band (email to the requester's address) and
 * verified at fulfilment time.
 *
 * Format: `<base64url-payload>.<base64url-signature>` where
 * payload = `<action>:<emailHash>:<issuedAt-seconds>`. We carry the
 * email *hash* — not the address — so a leaked token only authorises
 * fulfilment for one specific (already-hashed) subject and never lets
 * a third party recover the address.
 *
 * TTL: 1 hour. Long enough for a normal email round-trip, short
 * enough that a forwarded email cannot be re-used months later.
 */

const TOKEN_TTL_SECONDS = 60 * 60;
// `consents` non arriva per email: lo consegna la pagina dei propri dati a chi
// ha gia' aperto il link di accesso, cosi' quel link resta di sola lettura.
export type GdprAction = 'export' | 'erasure' | 'consents';

export function issueGdprToken(
  action: GdprAction,
  emailHash: string,
  now: Date = new Date(),
): string {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return sealPayload(`${action}:${emailHash}:${issuedAt}`);
}

export function verifyGdprToken(
  token: string,
  expectedAction: GdprAction,
  now: Date = new Date(),
): { emailHash: string } | null {
  const payloadRaw = openPayload(token);
  if (payloadRaw === null) return null;
  const parts = payloadRaw.split(':');
  if (parts.length !== 3) return null;
  const [action, emailHash, issuedAtStr] = parts;
  if (action !== expectedAction) return null;
  if (!emailHash || !issuedAtStr) return null;

  const issuedAt = parseInt(issuedAtStr, 10);
  if (!Number.isFinite(issuedAt)) return null;
  const age = Math.floor(now.getTime() / 1000) - issuedAt;
  if (age < 0 || age > TOKEN_TTL_SECONDS) return null;

  return { emailHash };
}

export const GDPR_TOKEN_TTL_SECONDS = TOKEN_TTL_SECONDS;
