// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/staff/login-link/verify — consuma il link e apre la sessione
 * dell'account dello staff, organizzatore o amministratore (ADR-014).
 *
 * Who needs a second step (ADR-024) gets a pending token instead of the
 * session, and `next` says what the page asks for: `code`, or `setup` for an
 * administrator with no authenticator app yet; `done` means signed in.
 *
 * POST e non GET: il link nella email apre una pagina che chiede un clic, e
 * solo quel clic arriva qui. Un filtro antispam che visita il link non
 * brucia l'accesso.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { withErrorHandling, parseJsonBody } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { setAdminSessionCookie } from '@/lib/auth/admin-session';
import { consumaLinkAccesso, recordSignIn } from '@/lib/auth/staff-login';
import {
  clearPendingMfaCookie,
  secondStepRequired,
  setPendingMfaCookie,
  signPendingMfa,
} from '@/lib/auth/staff-mfa';
import { signStaffSession } from '@/lib/auth/staff-session';
import { prisma } from '@/lib/db';
import { RateLimitError, ValidationError } from '@/lib/errors';
import { getClientIp, sharedRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const schema = z.object({ token: z.string().min(10).max(200) });

export const POST = withErrorHandling(async (request) => {
  const ip = getClientIp(request);
  const rl = await sharedRateLimit(`staff-verify:${ip}`, { limit: 10, windowMs: 60_000 });
  if (!rl.allowed) throw new RateLimitError((rl.resetAt - Date.now()) / 1000);

  const parsed = schema.safeParse(await parseJsonBody(request));
  if (!parsed.success) throw new ValidationError('invalid_link');

  const accountId = await consumaLinkAccesso(parsed.data.token);
  // Scaduto, gia' usato, inesistente, account disattivato: una sola risposta.
  if (!accountId) throw new ValidationError('invalid_link');

  const account = await prisma.staffAccount.findUnique({
    where: { id: accountId },
    select: { id: true, role: true, sessionVersion: true, totpEnabledAt: true },
  });
  // Eliminato fra il consumo del link e questa lettura: stessa risposta.
  if (!account) throw new ValidationError('invalid_link');

  // An administrator, and an organizer who turned it on, give a code too
  // (ADR-024): the link opens only the pending step. An administrator who
  // has no authenticator app yet sets one up now.
  if (secondStepRequired(account)) {
    const response = NextResponse.json({ ok: true, next: account.totpEnabledAt ? 'code' : 'setup' });
    setPendingMfaCookie(response, await signPendingMfa(account));
    return response;
  }

  await recordSignIn(accountId);
  await logAdminAction({
    request,
    action: 'STAFF_LOGIN',
    target: accountId,
    actor: `organizer:${accountId}`,
  });
  const response = NextResponse.json({ ok: true, next: 'done' });
  setAdminSessionCookie(response, await signStaffSession(account, { mfa: false }));
  // Another account's sign-in left halfway in this browser ends.
  clearPendingMfaCookie(response);
  return response;
});
