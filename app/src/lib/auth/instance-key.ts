// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The session opened with the instance key (`ADMIN_API_KEY`), kept for first
 * access, emergencies and automation (ADR-015, ADR-024). It lasts a fixed
 * time and is never renewed, and it is bound to a fingerprint of the key:
 * changing the key closes every session opened with the old one.
 */
import { createHmac } from 'node:crypto';

import { SignJWT } from 'jose';

import { requireAppSecretKey, tryGetAppSecret } from './app-secret';

/** How long a session opened with the instance key lasts, with no renewal. */
export const INSTANCE_KEY_SESSION_SECONDS = 8 * 60 * 60;

/**
 * A fingerprint of the configured key, or null when there is none. Keyed with
 * the application secret, so the token never carries a plain hash of the key.
 */
export function instanceKeyFingerprint(): string | null {
  const key = process.env.ADMIN_API_KEY?.trim();
  const secret = tryGetAppSecret();
  if (!key || !secret) return null;
  return createHmac('sha256', secret)
    .update(`instance-key:${key}`)
    .digest('hex')
    .slice(0, 32);
}

/** The session token after a successful sign-in with the key. */
export async function signInstanceKeySession(): Promise<string> {
  const kf = instanceKeyFingerprint();
  if (!kf) throw new Error('ADMIN_API_KEY is not configured');
  return new SignJWT({ role: 'admin', kf })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${INSTANCE_KEY_SESSION_SECONDS}s`)
    .sign(requireAppSecretKey());
}
