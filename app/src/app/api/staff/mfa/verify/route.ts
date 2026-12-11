// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/staff/mfa/verify — the second sign-in step (ADR-024): a code
 * from the authenticator app, or a recovery code, for the account that used
 * its link. A correct one turns the pending token into the staff session.
 */
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { parseJsonBody, withErrorHandling } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { setAdminSessionCookie } from '@/lib/auth/admin-session';
import {
  clearPendingMfaCookie,
  pendingAccount,
  staffActor,
  verifySecondStep,
} from '@/lib/auth/staff-mfa';
import { recordSignIn } from '@/lib/auth/staff-login';
import { signStaffSession } from '@/lib/auth/staff-session';
import {
  AppError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
} from '@/lib/errors';
import { getClientIp, sharedRateLimit, sharedRateLimitReached } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const schema = z.union([
  z.object({ code: z.string().trim().min(6).max(10) }).strict(),
  z.object({ recoveryCode: z.string().trim().min(16).max(40) }).strict(),
]);

/**
 * Wrong codes an account may have in a day. Five tries a minute alone would
 * still be some seven thousand a day for whoever holds the account's
 * mailbox, about a two per cent chance a day of guessing a code. A correct
 * code does not count, so the owner's own sign-ins never use it up; once it
 * is used, the account waits for the day to end or signs in with the
 * instance key.
 */
const DAILY_FAILURES = 20;
const DAY_MS = 86_400_000;

export const POST = withErrorHandling(async (request) => {
  const ip = getClientIp(request);
  const rl = await sharedRateLimit(`staff-mfa:${ip}`, { limit: 10, windowMs: 60_000 });
  if (!rl.allowed) throw new RateLimitError((rl.resetAt - Date.now()) / 1000);

  const account = await pendingAccount(await cookies());
  if (!account) throw new UnauthorizedError('mfa_expired');
  if (!account.totpEnabledAt) throw new AppError('setup_required', 409, 'CONFLICT');
  // Six digits are a million codes: five tries a minute per account, from
  // any address, keep guessing out of reach.
  const perAccount = await sharedRateLimit(`staff-mfa-account:${account.id}`, {
    limit: 5,
    windowMs: 60_000,
  });
  if (!perAccount.allowed)
    throw new RateLimitError((perAccount.resetAt - Date.now()) / 1000);
  const failuresKey = `staff-mfa-failures:${account.id}`;
  if (await sharedRateLimitReached(failuresKey, DAILY_FAILURES)) {
    throw new RateLimitError(3600);
  }

  const parsed = schema.safeParse(await parseJsonBody(request));
  if (!parsed.success) throw new ValidationError('invalid_code');

  const how = await verifySecondStep(account.id, parsed.data);
  if (!how) {
    const failures = await sharedRateLimit(failuresKey, {
      limit: DAILY_FAILURES,
      windowMs: DAY_MS,
    });
    await logAdminAction({
      request,
      action: 'STAFF_MFA_FAILED',
      target: account.id,
      actor: staffActor(account),
      details: {
        kind: 'code' in parsed.data ? 'totp' : 'recovery',
        ...(failures.remaining === 0 && { dailyLimitReached: true }),
      },
    });
    throw new UnauthorizedError('invalid_code');
  }
  await recordSignIn(account.id);
  await logAdminAction({
    request,
    action: 'STAFF_LOGIN',
    target: account.id,
    actor: staffActor(account),
    details: {
      secondStep: how,
      ...(how === 'recovery' && {
        recoveryCodesLeft: account.recoveryCodeHashes.length - 1,
      }),
    },
  });
  const response = NextResponse.json({
    ok: true,
    ...(how === 'recovery' && {
      recoveryCodesLeft: account.recoveryCodeHashes.length - 1,
    }),
  });
  setAdminSessionCookie(response, await signStaffSession(account, { mfa: true }));
  clearPendingMfaCookie(response);
  return response;
});
