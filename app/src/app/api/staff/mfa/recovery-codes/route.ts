// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/staff/mfa/recovery-codes — new recovery codes for the signed-in
 * account, in place of the old ones, with a current code from the app
 * (ADR-024). The codes are in the answer, once.
 */
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { parseJsonBody, withErrorHandling } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { replaceRecoveryCodes, staffActor, verifySecondStep } from '@/lib/auth/staff-mfa';
import { requireStaff } from '@/lib/auth/staff-session';
import { prisma } from '@/lib/db';
import {
  AppError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
} from '@/lib/errors';
import { sharedRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const schema = z.object({ code: z.string().trim().min(6).max(10) }).strict();

export const POST = withErrorHandling(async (request) => {
  const session = await requireStaff(await cookies());
  if (!session.accountId) throw new AppError('no_account', 400, 'BAD_REQUEST');
  const account = await prisma.staffAccount.findUnique({
    where: { id: session.accountId },
    select: { id: true, role: true, totpEnabledAt: true },
  });
  if (!account) throw new UnauthorizedError();
  if (!account.totpEnabledAt) throw new AppError('not_enabled', 409, 'CONFLICT');
  const rl = await sharedRateLimit(`staff-mfa-account:${account.id}`, { limit: 5, windowMs: 60_000 });
  if (!rl.allowed) throw new RateLimitError((rl.resetAt - Date.now()) / 1000);
  const parsed = schema.safeParse(await parseJsonBody(request));
  if (!parsed.success) throw new ValidationError('invalid_code');
  if (!(await verifySecondStep(account.id, { code: parsed.data.code }))) {
    await logAdminAction({
      request,
      action: 'STAFF_MFA_FAILED',
      target: account.id,
      actor: staffActor(account),
      details: { kind: 'recovery-codes' },
    });
    throw new UnauthorizedError('invalid_code');
  }
  const recoveryCodes = await replaceRecoveryCodes(account.id);
  if (!recoveryCodes) throw new AppError('not_enabled', 409, 'CONFLICT');
  await logAdminAction({
    request,
    action: 'STAFF_RECOVERY_CODES_REPLACED',
    target: account.id,
    actor: staffActor(account),
  });
  return NextResponse.json({ ok: true, recoveryCodes });
});
