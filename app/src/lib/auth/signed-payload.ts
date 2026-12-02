// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { createHmac, timingSafeEqual } from 'crypto';

import { requireAppSecret } from '@/lib/auth/app-secret';

/**
 * Busta firmata dei token a uso singolo che viaggiano in un link o in un
 * campo di una richiesta: `<payload base64url>.<firma base64url>`, con la
 * firma HMAC-SHA256 calcolata con `APP_SECRET` sul payload gia' codificato.
 *
 * Qui stanno solo la codifica e la firma. Il contenuto del payload, la
 * scadenza e il legame con chi presenta il token restano al modulo che lo
 * emette: e' li' che un token di un tipo viene distinto da quello di un altro.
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

/** Codifica e firma `raw`. Lancia se `APP_SECRET` non e' utilizzabile. */
export function sealPayload(raw: string): string {
  const payload = b64urlEncode(Buffer.from(raw, 'utf8'));
  const sig = createHmac('sha256', requireAppSecret()).update(payload).digest();
  return `${payload}.${b64urlEncode(sig)}`;
}

/**
 * Restituisce il payload in chiaro se la firma e' valida, altrimenti `null`.
 * Non lancia mai: un segreto mancante vale come firma non valida.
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
