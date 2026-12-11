// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The second sign-in step of the signed-in account (ADR-024).
 *
 * - GET: whether it is on, whether the account must have it, and how many
 *   recovery codes are left.
 * - DELETE: an organizer turns it off, with a current code. Administrators
 *   must keep it: another administrator resets it if the app is lost.
 *   Turning it off closes every other session of the account.
 */
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { parseJsonBody, withErrorHandling } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { setAdminSessionCookie } from '@/lib/auth/admin-session';
import {
  MFA_ACCOUNT_SELECT,
  secondStepOff,
  staffActor,
  verifySecondStep,
} from '@/lib/auth/staff-mfa';
import { requireStaff, signStaffSession } from '@/lib/auth/staff-session';
import { prisma } from '@/lib/db';
import {
  AppError,
  ForbiddenError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
} from '@/lib/errors';
import { sharedRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

async function signedInAccount() {
  const session = await requireStaff(await cookies());
  if (!session.accountId) throw new AppError('no_account', 400, 'BAD_REQUEST');
  const account = await prisma.staffAccount.findUnique({
    where: { id: session.accountId },
    select: MFA_ACCOUNT_SELECT,
  });
  if (!account) throw new UnauthorizedError();
  return account;
}

export const GET = withErrorHandling(async () => {
  const account = await signedInAccount();
  return NextResponse.json({
    enabled: account.totpEnabledAt !== null,
    required: account.role === 'ADMIN',
    recoveryCodesLeft: account.totpEnabledAt ? account.recoveryCodeHashes.length : 0,
  });
});

const deleteSchema = z.object({ code: z.string().trim().min(6).max(10) }).strict();

export const DELETE = withErrorHandling(async (request) => {
  const account = await signedInAccount();
  if (account.role === 'ADMIN') throw new ForbiddenError('required_for_admins');
  if (!account.totpEnabledAt) throw new AppError('not_enabled', 409, 'CONFLICT');
  const rl = await sharedRateLimit(`staff-mfa-account:${account.id}`, { limit: 5, windowMs: 60_000 });
  if (!rl.allowed) throw new RateLimitError((rl.resetAt - Date.now()) / 1000);
  const parsed = deleteSchema.safeParse(await parseJsonBody(request));
  if (!parsed.success) throw new ValidationError('invalid_code');
  if (!(await verifySecondStep(account.id, { code: parsed.data.code }))) {
    await logAdminAction({
      request,
      action: 'STAFF_MFA_FAILED',
      target: account.id,
      actor: staffActor(account),
      details: { kind: 'disable' },
    });
    throw new UnauthorizedError('invalid_code');
  }
  const updated = await prisma.staffAccount.update({
    where: { id: account.id },
    data: secondStepOff(),
    select: { id: true, role: true, sessionVersion: true },
  });
  await logAdminAction({
    request,
    action: 'STAFF_MFA_DISABLED',
    target: account.id,
    actor: staffActor(account),
  });
  // This session continues under the new version; the others are closed.
  const response = NextResponse.json({ ok: true });
  setAdminSessionCookie(response, await signStaffSession(updated, { mfa: false }));
  return response;
});
