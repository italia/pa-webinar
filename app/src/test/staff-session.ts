// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Session claims for tests that sign a staff token by hand (ADR-024): an
 * account session carries `mfa: true` unless the test says otherwise, and an
 * instance-key session the fingerprint of the configured key.
 */
import { instanceKeyFingerprint } from '@/lib/auth/instance-key';

/** The instance key the tests configure when none is set. */
export const TEST_INSTANCE_KEY = 'test-instance-key-long-enough-for-the-checks';

export function withSessionFactors(
  claims: Record<string, unknown>,
  subject?: string
): Record<string, unknown> {
  if (subject) return { mfa: true, ...claims };
  if (!process.env.ADMIN_API_KEY) process.env.ADMIN_API_KEY = TEST_INSTANCE_KEY;
  return { kf: instanceKeyFingerprint(), ...claims };
}
