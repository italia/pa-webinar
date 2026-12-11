// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The second sign-in step of the staff (ADR-024): after the link sent by
 * email, a code from an authenticator app (TOTP, lib/auth/totp) or one of the
 * recovery codes. Required for every administrator, optional for organizers.
 *
 * Between the two steps the browser holds a short-lived pending token in its
 * own cookie: it names the account and opens nothing. Only a correct code
 * turns it into a staff session.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { StaffRole } from '@prisma/client';
import { jwtVerify, SignJWT } from 'jose';
import type { ReadonlyRequestCookies } from 'next/dist/server/web/spec-extension/adapters/request-cookies';
import type { NextResponse } from 'next/server';

import { encryptPII, tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { isUuid } from '@/lib/events/event-param';

import { requireAppSecretKey, tryGetAppSecret } from './app-secret';
import { base32Decode, base32Encode, newTotpSecret, verifyTotp } from './totp';

export const MFA_PENDING_COOKIE = 'staff_mfa_pending';
const MFA_PENDING_SECONDS = 10 * 60;
const MFA_PENDING_PURPOSE = 'staff-mfa-pending';
export const RECOVERY_CODE_COUNT = 10;

/** Who must give a code after the link: every administrator, and an organizer who turned it on. */
export function secondStepRequired(account: {
  role: StaffRole;
  totpEnabledAt?: Date | null;
}): boolean {
  return account.role === 'ADMIN' || Boolean(account.totpEnabledAt);
}

/** The pending token between the link and the code. */
export async function signPendingMfa(account: {
  id: string;
  sessionVersion: number;
}): Promise<string> {
  return new SignJWT({ purpose: MFA_PENDING_PURPOSE, sv: account.sessionVersion })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(account.id)
    .setIssuedAt()
    .setExpirationTime(`${MFA_PENDING_SECONDS}s`)
    .sign(requireAppSecretKey());
}

/** The account waiting for its second step, or null. */
export async function readPendingMfa(
  cookies: ReadonlyRequestCookies
): Promise<{ accountId: string; sessionVersion: number } | null> {
  const secret = tryGetAppSecret();
  const token = cookies.get(MFA_PENDING_COOKIE)?.value;
  if (!secret || !token) return null;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret));
    if (payload.purpose !== MFA_PENDING_PURPOSE) return null;
    if (typeof payload.sub !== 'string' || !isUuid(payload.sub)) return null;
    if (typeof payload.sv !== 'number') return null;
    return { accountId: payload.sub, sessionVersion: payload.sv };
  } catch {
    return null;
  }
}

export function setPendingMfaCookie(response: NextResponse, token: string): void {
  response.cookies.set(MFA_PENDING_COOKIE, token, {
    httpOnly: true,
    path: '/',
    sameSite: 'lax',
    maxAge: MFA_PENDING_SECONDS,
    secure: process.env.NODE_ENV === 'production',
  });
}

export function clearPendingMfaCookie(response: NextResponse): void {
  response.cookies.set(MFA_PENDING_COOKIE, '', { path: '/', maxAge: 0 });
}

/** A recovery code as stored: lowercase, separators removed, SHA-256. */
export function hashRecoveryCode(code: string): string {
  const normal = code.toLowerCase().replace(/[^a-z2-7]/g, '');
  return createHash('sha256').update(normal).digest('hex');
}

/**
 * New recovery codes: 80 random bits each, shown once and stored as hashes.
 * With that much entropy a plain hash is enough against a leaked database.
 */
export function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = base32Encode(randomBytes(10)).toLowerCase();
    return raw.match(/.{4}/g)!.join('-');
  });
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

/**
 * Checks a second step for an account. A code is accepted once: the step it
 * matched is stored, and a code of that step or an earlier one is refused,
 * also when two requests race. A recovery code is removed as it is used.
 */
export async function verifySecondStep(
  accountId: string,
  input: { code: string } | { recoveryCode: string },
  now = Date.now()
): Promise<'totp' | 'recovery' | null> {
  if ('recoveryCode' in input) {
    const hash = hashRecoveryCode(input.recoveryCode);
    const removed = await prisma.$executeRaw`
      UPDATE staff_accounts
      SET recovery_code_hashes = array_remove(recovery_code_hashes, ${hash})
      WHERE id = ${accountId}::uuid AND totp_enabled_at IS NOT NULL
        AND ${hash} = ANY(recovery_code_hashes)
    `;
    return removed > 0 ? 'recovery' : null;
  }
  const account = await prisma.staffAccount.findUnique({
    where: { id: accountId },
    select: { totpSecret: true, totpEnabledAt: true, totpLastStep: true },
  });
  if (!account?.totpEnabledAt || !account.totpSecret) return null;
  const secret = decodeSecret(account.totpSecret);
  if (!secret) return null;
  const step = verifyTotp(secret, input.code, now, account.totpLastStep);
  if (step === null) return null;
  const { count } = await prisma.staffAccount.updateMany({
    where: {
      id: accountId,
      OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }],
    },
    data: { totpLastStep: step },
  });
  return count > 0 ? 'totp' : null;
}

function decodeSecret(stored: string): Buffer | null {
  const plain = tryDecryptPII(stored);
  return plain ? base32Decode(plain) : null;
}

/**
 * Starts the setup: a new secret, stored encrypted and not yet in force.
 * Null when the second step is already on (it is reset, not set up again).
 */
export async function startEnrolment(accountId: string): Promise<string | null> {
  const secret = newTotpSecret();
  const { count } = await prisma.staffAccount.updateMany({
    where: { id: accountId, totpEnabledAt: null },
    data: { totpSecret: encryptPII(secret) },
  });
  return count > 0 ? secret : null;
}

/**
 * Confirms the setup with a first code from the app: the second step is on
 * from now, and the recovery codes are returned, once. Null when the code
 * does not match the secret being set up.
 */
export async function confirmEnrolment(
  accountId: string,
  code: string,
  now = Date.now()
): Promise<string[] | null> {
  const account = await prisma.staffAccount.findUnique({
    where: { id: accountId },
    select: { totpSecret: true, totpEnabledAt: true },
  });
  if (!account || account.totpEnabledAt || !account.totpSecret) return null;
  const secret = decodeSecret(account.totpSecret);
  if (!secret) return null;
  const step = verifyTotp(secret, code, now);
  if (step === null) return null;
  const { codes, hashes } = newRecoveryCodes();
  // Conditional on the same secret: a setup started again meanwhile wins.
  const { count } = await prisma.staffAccount.updateMany({
    where: { id: accountId, totpEnabledAt: null, totpSecret: account.totpSecret },
    data: {
      totpEnabledAt: new Date(now),
      totpLastStep: step,
      recoveryCodeHashes: hashes,
    },
  });
  return count > 0 ? codes : null;
}

/** New recovery codes in place of the old ones; null if the second step is off. */
export async function replaceRecoveryCodes(accountId: string): Promise<string[] | null> {
  const { codes, hashes } = newRecoveryCodes();
  const { count } = await prisma.staffAccount.updateMany({
    where: { id: accountId, totpEnabledAt: { not: null } },
    data: { recoveryCodeHashes: hashes },
  });
  return count > 0 ? codes : null;
}

/**
 * Turns the second step off and closes every open session of the account
 * (a reset by an administrator, or an organizer turning it off).
 */
export function secondStepOff() {
  return {
    totpSecret: null,
    totpEnabledAt: null,
    totpLastStep: null,
    recoveryCodeHashes: [] as string[],
    sessionVersion: { increment: 1 },
  };
}

/** The audit actor of an account. */
export function staffActor(account: { id: string; role: StaffRole }): string {
  return `${account.role === 'ADMIN' ? 'admin' : 'organizer'}:${account.id}`;
}

/** What the routes of the second step read of an account. */
export const MFA_ACCOUNT_SELECT = {
  id: true,
  role: true,
  active: true,
  email: true,
  sessionVersion: true,
  totpEnabledAt: true,
  recoveryCodeHashes: true,
} as const;

/**
 * The account waiting for its second step through the pending token, if it
 * is still active and no session of it was closed since the link was used.
 */
export async function pendingAccount(cookies: ReadonlyRequestCookies) {
  const pending = await readPendingMfa(cookies);
  if (!pending) return null;
  const account = await prisma.staffAccount.findUnique({
    where: { id: pending.accountId },
    select: MFA_ACCOUNT_SELECT,
  });
  if (!account?.active || account.sessionVersion !== pending.sessionVersion) return null;
  return account;
}
