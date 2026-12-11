// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * An inactive staff account is told before it is deactivated, on a real
 * database through the GDPR cleanup (`/api/cron/cleanup`): one notice per
 * period of inactivity, the deactivation only once the notice is old enough,
 * and a sign-in or a reactivation that starts a new period.
 */
import { createHash, randomUUID } from 'node:crypto';

import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/storage/recordings', () => ({
  assertVideoNelloStorage: vi.fn(),
  assertVideoDellEvento: vi.fn(async () => undefined),
  deleteRecordingBlob: vi.fn(async () => true),
  deleteRecordingBlobByName: vi.fn(async () => true),
}));
// The real catalogs, with ICU placeholders filled in: outside Next
// `getTranslations` has no request to read the language from.
vi.mock('next-intl/server', () => ({
  getTranslations: async ({
    locale,
    namespace,
  }: {
    locale: string;
    namespace: string;
  }) => {
    const { default: messages } = await import(`@/i18n/messages/${locale}.json`);
    const root = namespace
      .split('.')
      .reduce<Record<string, unknown>>(
        (o, k) => o[k] as Record<string, unknown>,
        messages
      );
    return (key: string, values: Record<string, string> = {}) =>
      (root[key] as string).replace(
        /\{(\w+)\}/g,
        (_, k: string) => values[k] ?? `{${k}}`
      );
  },
}));

import { PATCH as editAccount } from '@/app/api/admin/organizers/[id]/route';
import { GET as cleanup } from '@/app/api/cron/cleanup/route';
import { POST as openLink } from '@/app/api/staff/login-link/verify/route';
import { encryptPII, hashEmail } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';

import { entraCome, richiesta, svuotaDatabase } from './fixtures';

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const context = { params: Promise.resolve({}) };
const withKey = (url: string) =>
  new Request(`http://localhost${url}`, {
    headers: { 'x-api-key': process.env.CRON_API_KEY ?? '' },
  }) as unknown as NextRequest;

async function cleanupRun(): Promise<Record<string, unknown>> {
  const res = await cleanup(withKey('/api/cron/cleanup'), context);
  const body = (await res.json()) as Record<string, unknown>;
  expect(res.status, JSON.stringify(body)).toBe(200);
  return body;
}

/** An organizer whose last sign-in was `inactiveDays` ago. */
async function inactiveAccount(inactiveDays: number) {
  const email = `${randomUUID()}@example.org`;
  return prisma.staffAccount.create({
    data: {
      email: encryptPII(email),
      emailHash: hashEmail(email),
      name: encryptPII('Persona dello staff'),
      role: 'ORGANIZER',
      createdAt: daysAgo(inactiveDays + 30),
      lastLoginAt: daysAgo(inactiveDays),
    },
  });
}

const notices = () =>
  prisma.emailOutbox.count({
    where: { metadata: { path: ['kind'], equals: 'staff-deactivation-notice' } },
  });

const state = (id: string) =>
  prisma.staffAccount.findUniqueOrThrow({
    where: { id },
    select: { active: true, deactivationNoticeAt: true },
  });

beforeEach(async () => {
  await svuotaDatabase();
});

afterEach(() => {
  delete process.env.STAFF_INACTIVE_NOTICE_DAYS;
  delete process.env.STAFF_INACTIVE_DEACTIVATE_DAYS;
});

/** A one-time sign-in link of the account, as the email carries it. */
async function signInLink(accountId: string): Promise<string> {
  const token = randomUUID();
  await prisma.staffLoginToken.create({
    data: {
      accountId,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return token;
}

describe('notice before the deactivation of an inactive staff account', () => {
  it('an account already past the threshold is told first, once, and deactivated after the notice', async () => {
    const account = await inactiveAccount(400);

    expect(await cleanupRun()).toMatchObject({
      staffDeactivationNoticesSent: 1,
      staffAccountsDeactivated: 0,
    });
    expect((await state(account.id)).active).toBe(true);
    expect((await state(account.id)).deactivationNoticeAt).not.toBeNull();
    expect(await notices()).toBe(1);

    // The next runs within the notice send nothing more.
    expect(await cleanupRun()).toMatchObject({
      staffDeactivationNoticesSent: 0,
      staffAccountsDeactivated: 0,
    });
    expect(await notices()).toBe(1);

    // 44 days into the notice: still active.
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: { deactivationNoticeAt: daysAgo(44) },
    });
    expect(await cleanupRun()).toMatchObject({ staffAccountsDeactivated: 0 });
    expect((await state(account.id)).active).toBe(true);

    // The notice is 45 days old: deactivated.
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: { deactivationNoticeAt: daysAgo(45) },
    });
    expect(await cleanupRun()).toMatchObject({ staffAccountsDeactivated: 1 });
    expect((await state(account.id)).active).toBe(false);
  });

  it('an account short of the notice period gets nothing yet', async () => {
    const account = await inactiveAccount(300);
    expect(await cleanupRun()).toMatchObject({ staffDeactivationNoticesSent: 0 });
    expect((await state(account.id)).deactivationNoticeAt).toBeNull();
    // 321 days: past 365 - 45.
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: { lastLoginAt: daysAgo(321) },
    });
    expect(await cleanupRun()).toMatchObject({ staffDeactivationNoticesSent: 1 });
  });

  it('a sign-in empties the notice, and the next period gets its own', async () => {
    const account = await inactiveAccount(400);
    await cleanupRun();
    const res = await openLink(
      richiesta('/api/staff/login-link/verify', 'POST', {
        token: await signInLink(account.id),
      }) as never,
      context
    );
    expect(await res.json()).toMatchObject({ next: 'done' });
    expect((await state(account.id)).deactivationNoticeAt).toBeNull();

    // Inactive again for long: a new notice, not the old one's deactivation.
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: { lastLoginAt: daysAgo(400) },
    });
    expect(await cleanupRun()).toMatchObject({
      staffDeactivationNoticesSent: 1,
      staffAccountsDeactivated: 0,
    });
    expect(await notices()).toBe(2);
  });

  it('a sign-in link opened without the second step it needs changes nothing', async () => {
    const account = await inactiveAccount(400);
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: { role: 'ADMIN' },
    });
    await cleanupRun();
    const before = await prisma.staffAccount.findUniqueOrThrow({
      where: { id: account.id },
      select: { lastLoginAt: true, deactivationNoticeAt: true },
    });
    const res = await openLink(
      richiesta('/api/staff/login-link/verify', 'POST', {
        token: await signInLink(account.id),
      }) as never,
      context
    );
    expect(await res.json()).toMatchObject({ next: 'setup' });
    expect(
      await prisma.staffAccount.findUniqueOrThrow({
        where: { id: account.id },
        select: { lastLoginAt: true, deactivationNoticeAt: true },
      })
    ).toEqual(before);
  });

  it('a longer period set after the notice gets a new notice before any deactivation', async () => {
    const account = await inactiveAccount(400);
    await cleanupRun();
    // A year later the period is 730 days: the account is 740 days inactive,
    // and its notice came with the 365-day period.
    process.env.STAFF_INACTIVE_DEACTIVATE_DAYS = '730';
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: {
        createdAt: daysAgo(900),
        lastLoginAt: daysAgo(740),
        deactivationNoticeAt: daysAgo(420),
      },
    });
    expect(await cleanupRun()).toMatchObject({
      staffDeactivationNoticesSent: 1,
      staffAccountsDeactivated: 0,
    });
    expect(await notices()).toBe(2);
    expect((await state(account.id)).active).toBe(true);
  });

  it('a reactivation empties the notice', async () => {
    const account = await inactiveAccount(400);
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: { active: false, deactivationNoticeAt: daysAgo(50) },
    });
    await entraCome('ADMIN');
    const res = await editAccount(
      richiesta(`/api/admin/organizers/${account.id}`, 'PATCH', {
        active: true,
      }) as never,
      { params: Promise.resolve({ id: account.id }) }
    );
    expect(res.status).toBe(200);
    expect(await state(account.id)).toEqual({ active: true, deactivationNoticeAt: null });
    // Reactivated today: no notice and no deactivation.
    expect(await cleanupRun()).toMatchObject({
      staffDeactivationNoticesSent: 0,
      staffAccountsDeactivated: 0,
    });
  });

  it('with the notice off, an account past the threshold is deactivated at once, as before', async () => {
    process.env.STAFF_INACTIVE_NOTICE_DAYS = '0';
    const account = await inactiveAccount(400);
    expect(await cleanupRun()).toMatchObject({
      staffDeactivationNoticesSent: 0,
      staffAccountsDeactivated: 1,
    });
    expect(await state(account.id)).toEqual({
      active: false,
      deactivationNoticeAt: null,
    });
    expect(await notices()).toBe(0);
  });
});
