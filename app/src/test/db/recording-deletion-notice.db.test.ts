// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The recording's period on a real database: the notice to the people running
 * the event before the deletion (`/api/cron/cleanup`), the default period and
 * the "no deletion" choice that the instance may refuse, and the
 * administrator's action that gives a period to the recordings without one.
 */
import { randomUUID } from 'node:crypto';

import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ deleteVideo: vi.fn(async (_url: string) => true) }));
vi.mock('@/lib/storage/recordings', () => ({
  assertVideoNelloStorage: vi.fn(),
  assertVideoDellEvento: vi.fn(async () => undefined),
  deleteRecordingBlob: m.deleteVideo,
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

import { POST as applyRetention } from '@/app/api/admin/settings/recording-retention/route';
import { GET as cleanup } from '@/app/api/cron/cleanup/route';
import { PUT as updateEvent } from '@/app/api/events/[param]/route';
import { decryptPII, encryptPII, hashEmail } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { invalidateSettingsCache } from '@/lib/settings';

import {
  creaEvento,
  entraCome,
  esci,
  organizza,
  richiesta,
  svuotaDatabase,
} from './fixtures';

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const VIDEO = 'https://storage.example.com/recordings/room.mp4';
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

/** The notices in the outbox, with address and text decrypted. */
async function notices() {
  const rows = await prisma.emailOutbox.findMany({
    where: { metadata: { path: ['kind'], equals: 'recording-deletion-notice' } },
    select: { toAddress: true, subject: true, text: true },
  });
  return rows.map((r) => ({
    toAddress: decryptPII(r.toAddress),
    subject: r.subject,
    text: r.text ? decryptPII(r.text) : '',
  }));
}

async function grant(eventId: string, role: 'MODERATOR' | 'SPEAKER', revoked = false) {
  const email = `${randomUUID()}@example.org`;
  await prisma.eventModerator.create({
    data: {
      eventId,
      name: encryptPII('Persona'),
      email: encryptPII(email),
      emailHash: hashEmail(email),
      role,
      token: randomUUID(),
      revokedAt: revoked ? new Date() : null,
    },
  });
  return email;
}

async function allowKeepForever(allowed: boolean) {
  await prisma.siteSetting.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton', recordingKeepForeverAllowed: allowed },
    update: { recordingKeepForeverAllowed: allowed },
  });
  invalidateSettingsCache();
}

/** Ended long ago, its recording deleted `inDays` from now. */
async function recordedEvent(inDays: number) {
  return creaEvento({
    status: 'ENDED',
    startsAt: daysAgo(200),
    endsAt: daysAgo(199),
    dataRetentionDays: 365,
    recordingUrl: VIDEO,
    recordingDeleteAfterDays: 60,
    recordingRetentionFrom: daysAgo(60 - inDays),
  });
}

beforeEach(async () => {
  await svuotaDatabase();
  m.deleteVideo.mockClear();
});

describe('the notice before the recording is deleted', () => {
  it('goes once to the creator and to the moderators with an address, 30 days before', async () => {
    const creator = await entraCome('ORGANIZER');
    const event = await recordedEvent(20);
    await organizza(event.id);
    const moderator = await grant(event.id, 'MODERATOR');
    await grant(event.id, 'SPEAKER');
    await grant(event.id, 'MODERATOR', true);

    expect(await cleanupRun()).toMatchObject({
      recordingDeletionNoticesSent: 1,
      recordingsExpired: 0,
    });
    const sent = await notices();
    expect(sent.map((n) => n.toAddress).sort()).toEqual(
      [moderator, await creatorAddress(creator.id)].sort()
    );
    for (const notice of sent) {
      expect(notice.subject).toContain('Evento di prova');
      expect(notice.text).toContain('altrove');
    }
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: event.id } }))
        .recordingDeletionNoticeAt
    ).not.toBeNull();

    // The next runs send nothing more.
    expect(await cleanupRun()).toMatchObject({ recordingDeletionNoticesSent: 0 });
    expect(await notices()).toHaveLength(2);
  });

  it('nothing more than 30 days before; with no one to write to it waits for someone', async () => {
    const creator = await entraCome('ORGANIZER');
    const far = await recordedEvent(45);
    await organizza(far.id);
    expect(await cleanupRun()).toMatchObject({ recordingDeletionNoticesSent: 0 });

    await prisma.staffAccount.update({
      where: { id: creator.id },
      data: { active: false },
    });
    await prisma.event.update({
      where: { id: far.id },
      data: { recordingRetentionFrom: daysAgo(40) },
    });
    // No one to write to: reported, not recorded.
    expect(await cleanupRun()).toMatchObject({
      recordingDeletionNoticesSent: 0,
      recordingDeletionNoticesUnaddressed: 1,
    });
    expect(await notices()).toHaveLength(0);

    // The primary moderator, given an address later, is told at the next run.
    await prisma.event.update({
      where: { id: far.id },
      data: { moderatorEmail: encryptPII('primary@example.org') },
    });
    expect(await cleanupRun()).toMatchObject({
      recordingDeletionNoticesSent: 1,
      recordingDeletionNoticesUnaddressed: 0,
    });
    expect((await notices()).map((n) => n.toAddress)).toEqual(['primary@example.org']);
  });

  it('an event no one runs any more tells the administrators', async () => {
    const admin = await entraCome('ADMIN');
    await recordedEvent(20);
    expect(await cleanupRun()).toMatchObject({
      recordingDeletionNoticesSent: 1,
      recordingDeletionNoticesUnaddressed: 0,
    });
    expect((await notices()).map((n) => n.toAddress)).toEqual([
      await creatorAddress(admin.id),
    ]);
  });

  it('a new date gets a new notice, the deletion does not wait for one', async () => {
    const event = await recordedEvent(20);
    const moderator = await grant(event.id, 'MODERATOR');
    await cleanupRun();
    expect(await notices()).toHaveLength(1);

    // The period changed: the old notice is from before the new window.
    await prisma.event.update({
      where: { id: event.id },
      data: {
        recordingDeletionNoticeAt: daysAgo(40),
        recordingRetentionFrom: daysAgo(50),
      },
    });
    expect(await cleanupRun()).toMatchObject({ recordingDeletionNoticesSent: 1 });
    expect((await notices()).filter((n) => n.toAddress === moderator)).toHaveLength(2);

    // The period was shortened: the date is earlier than the one told.
    await prisma.event.update({
      where: { id: event.id },
      data: { recordingRetentionFrom: daysAgo(55) },
    });
    expect(await cleanupRun()).toMatchObject({ recordingDeletionNoticesSent: 1 });
    expect((await notices()).filter((n) => n.toAddress === moderator)).toHaveLength(3);
    expect(await cleanupRun()).toMatchObject({ recordingDeletionNoticesSent: 0 });

    // Past the date, the recording goes even with no notice for it.
    await prisma.event.update({
      where: { id: event.id },
      data: { recordingDeletionNoticeAt: null, recordingRetentionFrom: daysAgo(61) },
    });
    expect(await cleanupRun()).toMatchObject({
      recordingsExpired: 1,
      recordingDeletionNoticesSent: 0,
    });
    expect(m.deleteVideo).toHaveBeenCalledWith(VIDEO);
  });
});

async function creatorAddress(accountId: string): Promise<string> {
  const account = await prisma.staffAccount.findUniqueOrThrow({
    where: { id: accountId },
  });
  return decryptPII(account.email);
}

describe('"no deletion" only where the instance allows it', () => {
  async function put(eventId: string, token: string, body: Record<string, unknown>) {
    return updateEvent(richiesta(`/api/events/${eventId}`, 'PUT', body, token) as never, {
      params: Promise.resolve({ param: eventId }),
    });
  }

  it('refuses a change to "no deletion", keeps one already there', async () => {
    const event = await recordedEvent(200);
    const refused = await put(event.id, event.moderatorToken, {
      recordingDeleteAfterDays: null,
    });
    expect(refused.status).toBe(422);
    expect((await refused.json()).code).toBe('RECORDING_KEEP_FOREVER_NOT_ALLOWED');

    const kept = await creaEvento({ recordingDeleteAfterDays: null });
    expect(
      (await put(kept.id, kept.moderatorToken, { recordingDeleteAfterDays: null })).status
    ).toBe(200);

    await allowKeepForever(true);
    expect(
      (await put(event.id, event.moderatorToken, { recordingDeleteAfterDays: null }))
        .status
    ).toBe(200);
  });
});

describe('the period applied to the recordings without one', () => {
  it('gives 365 days from now, deletes nothing at the next run, and is recorded', async () => {
    const old = await creaEvento({
      status: 'ENDED',
      startsAt: daysAgo(900),
      endsAt: daysAgo(899),
      dataRetentionDays: 365,
      recordingUrl: VIDEO,
      recordingPublished: true,
      recordingPublishedAt: daysAgo(800),
      recordingDeleteAfterDays: null,
    });
    const chosen = await recordedEvent(200);
    // Created before recordings were separated from participant data, not
    // published: its promise counts from the end of the event, and stays.
    const legacy = await creaEvento({
      status: 'ENDED',
      startsAt: daysAgo(11),
      endsAt: daysAgo(10),
      dataRetentionDays: 30,
      recordingUrl: VIDEO,
      recordingDeleteAfterDays: null,
      legacyRecordingRetention: true,
    });

    await entraCome('ORGANIZER');
    expect(
      (
        await applyRetention(
          richiesta('/api/admin/settings/recording-retention', 'POST') as never,
          context as never
        )
      ).status
    ).toBe(401);
    esci();

    await entraCome('ADMIN');
    const res = await applyRetention(
      richiesta('/api/admin/settings/recording-retention', 'POST') as never,
      context as never
    );
    expect(await res.json()).toEqual({ ok: true, events: 2, days: 365 });
    expect(
      await prisma.event.findUniqueOrThrow({
        where: { id: legacy.id },
        select: { recordingDeleteAfterDays: true, recordingRetentionFrom: true },
      })
    ).toEqual({ recordingDeleteAfterDays: 365, recordingRetentionFrom: null });
    const after = await prisma.event.findUniqueOrThrow({ where: { id: old.id } });
    expect(after.recordingDeleteAfterDays).toBe(365);
    expect(Date.now() - after.recordingRetentionFrom!.getTime()).toBeLessThan(60_000);
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: chosen.id } }))
        .recordingDeleteAfterDays
    ).toBe(60);
    expect(
      await prisma.adminAuditLog.count({
        where: { action: 'RECORDING_RETENTION_APPLIED' },
      })
    ).toBe(1);

    // Published 800 days ago, it stays: the period counts from the action.
    expect(await cleanupRun()).toMatchObject({ recordingsExpired: 0 });
    expect(m.deleteVideo).not.toHaveBeenCalled();
  });
});
