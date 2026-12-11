// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { NextResponse, type NextRequest } from 'next/server';

import { withErrorHandling, parseJsonBody } from '@/lib/api-handler';
import { UnauthorizedError, AppError, RateLimitError } from '@/lib/errors';
import { constantTimeEqual } from '@/lib/auth/moderator';
import { requireAppSecretKey } from '@/lib/auth/app-secret';
import { signInstanceKeySession } from '@/lib/auth/instance-key';
import { failureSource, logAdminAction, logInstanceKeyFailure } from '@/lib/audit/admin-audit';
import { setAdminSessionCookie } from '@/lib/auth/admin-session';
import { clearPendingMfaCookie } from '@/lib/auth/staff-mfa';
import { getClientIp, sharedRateLimit, sharedRateLimitReached } from '@/lib/rate-limit';

/** Sign-in attempts a minute for a whole IPv6 /64. */
const NET_LIMIT = 20;

export const POST = withErrorHandling(async (request: NextRequest) => {
  // Cap admin-key brute force. 5/min/IP is well above any legitimate
  // re-login pattern (operator typed the key wrong twice) and far
  // below what's useful for an enumeration attack.
  // An IPv6 host can rotate addresses inside its /64, so a /64 also has a
  // looser limit of its own. It is read first without counting, so rotating
  // addresses past it one request at a time adds no entries (a burst sent at
  // once still writes one per-address entry each); it counts only the attempts the
  // per-address limit lets through, so a host that keeps going after its own
  // five does not use up its neighbours' attempts. The read alone does not
  // decide: requests sent at once all read the count before any of them
  // adds to it, so the count each attempt adds is what lets it through.
  const ip = getClientIp(request);
  const source = failureSource(ip);
  const netKey = source !== ip ? `admin-login-net:${source}` : null;
  if (netKey && await sharedRateLimitReached(netKey, NET_LIMIT)) {
    throw new RateLimitError(60);
  }
  const rl = await sharedRateLimit(`admin-login:${ip}`, { limit: 5, windowMs: 60_000 });
  if (!rl.allowed) {
    throw new RateLimitError((rl.resetAt - Date.now()) / 1000);
  }
  if (netKey) {
    const net = await sharedRateLimit(netKey, { limit: NET_LIMIT, windowMs: 60_000 });
    if (!net.allowed) throw new RateLimitError((net.resetAt - Date.now()) / 1000);
  }

  const body = (await parseJsonBody(request)) as { key?: unknown } | null;
  // La chiave si copia da una chat o da un file: uno spazio o un a capo ai
  // lati non e' una chiave diversa, e ogni rifiuto consuma i tentativi che
  // chi accede dalla stessa rete condivide.
  const key = typeof body?.key === 'string' ? body.key.trim() : '';

  const adminKey = process.env.ADMIN_API_KEY;
  if (!adminKey || !constantTimeEqual(key, adminKey)) {
    // Recorded without the key that was tried: a near miss would leak it.
    logInstanceKeyFailure(request, adminKey ? 'invalid_key' : 'key_not_configured');
    throw new UnauthorizedError('invalid_key');
  }

  // A fixed lifetime with no renewal, bound to the key: changing the key
  // closes the session (lib/auth/instance-key).
  let token: string;
  try {
    requireAppSecretKey();
    token = await signInstanceKeySession();
  } catch {
    throw new AppError('server_misconfigured', 500, 'INTERNAL_ERROR');
  }

  await logAdminAction({ request, action: 'ADMIN_LOGIN' });

  const response = NextResponse.json({ success: true });
  setAdminSessionCookie(response, token);
  // Another account's sign-in left halfway in this browser ends.
  clearPendingMfaCookie(response);
  return response;
});
