// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The setup of the second sign-in step (ADR-024).
 *
 * - POST starts it: a new secret, returned with the `otpauth://` link for the
 *   authenticator app. Not yet in force.
 * - PUT confirms it with a first code from the app: from then on every
 *   sign-in asks for a code. The answer carries the recovery codes, once.
 *
 * An administrator sets it up at the first sign-in, between the link and the
 * area, with the pending token; an organizer from the account page, with the
 * session. A second step already on is reset by an administrator, not set up
 * again.
 */
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { parseJsonBody, withErrorHandling } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { setAdminSessionCookie } from '@/lib/auth/admin-session';
import {
  clearPendingMfaCookie,
  confirmEnrolment,
  MFA_ACCOUNT_SELECT,
  pendingAccount,
  staffActor,
  startEnrolment,
} from '@/lib/auth/staff-mfa';
import { recordSignIn } from '@/lib/auth/staff-login';
import { getStaffSession, signStaffSession } from '@/lib/auth/staff-session';
import { otpauthUri } from '@/lib/auth/totp';
import { tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import {
  AppError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
} from '@/lib/errors';
import { sharedRateLimit } from '@/lib/rate-limit';
import { getSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

/**
 * Which way the setup goes, said by the page that starts it: the sign-in
 * page finishes the pending step of a link (`sign-in`), Account security
 * works on the signed-in account (`account`). Neither falls back on the
 * other, so a session and a pending step of two different accounts in one
 * browser never mix: the instance key still signed in during the first
 * install does not stop the administrator's setup, and an organizer who
 * turns the step on never sets up the account of a link left half done.
 */
const viaSchema = z.enum(['sign-in', 'account']);
type Via = z.infer<typeof viaSchema>;

async function enrolling(via: Via) {
  const cookieStore = await cookies();
  if (via === 'sign-in') {
    const signingIn = await pendingAccount(cookieStore);
    if (!signingIn) throw new UnauthorizedError('mfa_expired');
    return { account: signingIn, pending: true };
  }
  const session = await getStaffSession(cookieStore);
  if (!session) throw new UnauthorizedError('mfa_expired');
  if (!session.accountId) throw new AppError('no_account', 400, 'BAD_REQUEST');
  const account = await prisma.staffAccount.findUnique({
    where: { id: session.accountId },
    select: MFA_ACCOUNT_SELECT,
  });
  if (!account) throw new UnauthorizedError('mfa_expired');
  return { account, pending: false };
}

const startSchema = z.object({ via: viaSchema }).strict();

export const POST = withErrorHandling(async (request) => {
  const start = startSchema.safeParse(await parseJsonBody(request));
  if (!start.success) throw new ValidationError('invalid_request');
  const { account } = await enrolling(start.data.via);
  if (account.totpEnabledAt) throw new AppError('already_enabled', 409, 'CONFLICT');
  const secret = await startEnrolment(account.id);
  if (!secret) throw new AppError('already_enabled', 409, 'CONFLICT');
  const site = await getSettings();
  const label = tryDecryptPII(account.email) ?? account.id;
  return NextResponse.json({ secret, uri: otpauthUri(secret, site.siteName, label) });
});

const confirmSchema = z
  .object({ code: z.string().trim().min(6).max(10), via: viaSchema })
  .strict();

export const PUT = withErrorHandling(async (request) => {
  const parsed = confirmSchema.safeParse(await parseJsonBody(request));
  if (!parsed.success) throw new ValidationError('invalid_code');
  const { account, pending } = await enrolling(parsed.data.via);
  const rl = await sharedRateLimit(`staff-mfa-account:${account.id}`, { limit: 5, windowMs: 60_000 });
  if (!rl.allowed) throw new RateLimitError((rl.resetAt - Date.now()) / 1000);

  const recoveryCodes = await confirmEnrolment(account.id, parsed.data.code);
  if (!recoveryCodes) {
    await logAdminAction({
      request,
      action: 'STAFF_MFA_FAILED',
      target: account.id,
      actor: staffActor(account),
      details: { kind: 'setup' },
    });
    throw new UnauthorizedError('invalid_code');
  }
  await logAdminAction({
    request,
    action: 'STAFF_MFA_ENABLED',
    target: account.id,
    actor: staffActor(account),
  });
  if (pending) {
    await recordSignIn(account.id);
    await logAdminAction({
      request,
      action: 'STAFF_LOGIN',
      target: account.id,
      actor: staffActor(account),
      details: { secondStep: 'setup' },
    });
  }
  // The session continues with the second step passed; any other session of
  // the account, opened without it, no longer holds (getStaffSession).
  const response = NextResponse.json({ ok: true, recoveryCodes });
  setAdminSessionCookie(response, await signStaffSession(account, { mfa: true }));
  if (pending) clearPendingMfaCookie(response);
  return response;
});
