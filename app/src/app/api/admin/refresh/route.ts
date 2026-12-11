// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/admin/refresh
 *
 * Re-mint the admin_session cookie when the caller already holds a
 * valid one. AdminSessionKeepAlive calls this every ~10 min while the
 * admin is actively working (tab visible + recent activity), well inside
 * the 6h JWT TTL, so a working operator never gets logged out mid-session.
 * A walked-away laptop stops refreshing and decays to the 6h idle ceiling;
 * a session opened with the instance key is never renewed (8h, fixed);
 * the cookie itself lingers ~1 day (ADMIN_COOKIE_MAX_AGE_SECONDS) purely as
 * a "was an admin here" marker, granting no access.
 *
 * Returns 401 if the current cookie is missing or invalid, and keeps the
 * session's role (no implicit privilege escalation). Intentionally writes NO audit-log row:
 * this is a silent keepalive slide, not a meaningful admin action.
 */

import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { withErrorHandling } from '@/lib/api-handler';
import { UnauthorizedError, AppError } from '@/lib/errors';
import { requireAppSecretKey } from '@/lib/auth/app-secret';
import { setAdminSessionCookie } from '@/lib/auth/admin-session';
import { secondStepRequired } from '@/lib/auth/staff-mfa';
import { getStaffSession, signStaffSession } from '@/lib/auth/staff-session';
import { prisma } from '@/lib/db';

export const dynamic = 'force-dynamic';

export const POST = withErrorHandling(async (_request) => {
  const cookieStore = await cookies();
  // Si rinnova la sessione che c'e', con il suo ruolo: rinnovare tutti come
  // `admin` darebbe all'organizzatore la chiave dell'istanza al primo
  // rinnovo (ADR-014).
  const session = await getStaffSession(cookieStore);
  if (!session) throw new UnauthorizedError();

  // A session opened with the instance key has a fixed lifetime and is not
  // renewed (lib/auth/instance-key): the answer says so and sets nothing.
  if (session.accountId === null) {
    return NextResponse.json({ success: true, renewed: false });
  }

  // Il ruolo del nuovo token e' quello dell'account adesso: un rinnovo dopo
  // una nomina o un declassamento allinea anche il middleware. The version
  // and the second step are carried over: getStaffSession accepted this
  // session, so it holds the current version and, where the account needs
  // it, a passed second step.
  const account = await prisma.staffAccount.findUnique({
    where: { id: session.accountId },
    select: { id: true, role: true, sessionVersion: true, totpEnabledAt: true },
  });
  if (!account) throw new UnauthorizedError();
  let token: string;
  try {
    requireAppSecretKey();
    token = await signStaffSession(account, { mfa: secondStepRequired(account) });
  } catch {
    throw new AppError('server_misconfigured', 500, 'INTERNAL_ERROR');
  }

  // No audit-log row here: this is a silent keepalive slide (called every few
  // minutes per active tab by AdminSessionKeepAlive), not a meaningful admin
  // action — logging it would flood admin_audit_log and bury real actions.

  const response = NextResponse.json({ success: true });
  setAdminSessionCookie(response, token);
  return response;
});
