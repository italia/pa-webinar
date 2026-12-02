// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { createHmac, timingSafeEqual } from 'crypto';

import { requireAppSecret } from '@/lib/auth/app-secret';

/**
 * The signed envelope of the single-purpose tokens that travel in a link or
 * in a request field: `<base64url payload>.<base64url signature>`, where the
 * signature is HMAC-SHA256 under `APP_SECRET` over the encoded payload.
 *
 * Only the encoding and the signature live here. What the payload holds, when
 * it expires and who may present it stay with the module that issues the
 * token: that is where one kind of token is told apart from another.
 */

function b64urlEncode(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function b64urlDecode(s: string): Buffer {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

/** Encodes and signs `raw`. Throws when `APP_SECRET` is not usable. */
export function sealPayload(raw: string): string {
  const payload = b64urlEncode(Buffer.from(raw, 'utf8'));
  const sig = createHmac('sha256', requireAppSecret()).update(payload).digest();
  return `${payload}.${b64urlEncode(sig)}`;
}

/**
 * Returns the plain payload when the signature is valid, otherwise `null`.
 * Never throws: a missing secret counts as an invalid signature.
 */
export function openPayload(token: string): string | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const providedSig = token.slice(dot + 1);

  let expected: Buffer;
  try {
    expected = createHmac('sha256', requireAppSecret()).update(payload).digest();
  } catch {
    return null;
  }
  const provided = b64urlDecode(providedSig);
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(provided, expected)) return null;

  return b64urlDecode(payload).toString('utf8');
}
