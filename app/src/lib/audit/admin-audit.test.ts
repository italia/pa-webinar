// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const create = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@/lib/db', () => ({ prisma: { adminAuditLog: { create } } }));

import {
  changedFields,
  failureSource,
  logAdminAction,
  logPostprodJob,
  logRetentionPurge,
  moderatorSeatActor,
} from './admin-audit';

const rows = () =>
  create.mock.calls.map(
    (c) => (c as unknown as [{ data: Record<string, unknown> }])[0].data
  );

beforeEach(() => create.mockClear());

describe('changedFields', () => {
  it('keeps only the listed fields that the update sent and changed', () => {
    const before = { a: true, b: 'x', c: new Date('2026-01-01T00:00:00Z'), d: 1 };
    expect(
      changedFields(
        before,
        { a: false, b: 'x', c: new Date('2026-02-01T00:00:00Z'), d: 2 },
        ['a', 'b', 'c']
      )
    ).toEqual({
      a: { from: true, to: false },
      c: { from: '2026-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' },
    });
  });

  it('treats undefined as null, so a missing value is not a change', () => {
    expect(changedFields({ a: null as string | null }, { a: undefined }, ['a'])).toEqual(
      {}
    );
  });
});

describe('failureSource', () => {
  it('keeps an IPv4 address and reduces IPv6 to its /64', () => {
    expect(failureSource('198.51.100.7')).toBe('198.51.100.7');
    expect(failureSource('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(failureSource('2001:db8:0:1:aaaa::5')).toBe('2001:db8:0:1::/64');
    expect(failureSource('2001:0db8:00a0:0001:1:2:3:4')).toBe('2001:db8:a0:1::/64');
    expect(failureSource('::1')).toBe('0:0:0:0::/64');
    expect(failureSource('unknown')).toBe('unknown');
  });
});

describe('moderatorSeatActor', () => {
  it('names the seat, never the person or the token', () => {
    expect(moderatorSeatActor({ isPrimaryShared: true, grantId: null })).toBe(
      'moderator:primary'
    );
    expect(moderatorSeatActor({ isPrimaryShared: false, grantId: 'g-1' })).toBe(
      'moderator:grant:g-1'
    );
  });
});

describe('logAdminAction without a request', () => {
  it('records no address and no user agent', async () => {
    await logAdminAction({ action: 'X', actor: 'system:cleanup' });
    expect(rows()[0]).toMatchObject({
      actorHash: 'system:cleanup',
      ip: null,
      userAgent: null,
    });
  });
});

describe('logAdminAction with a moderator seat', () => {
  const request = (cookie?: string) =>
    new Request('http://x/api', { headers: cookie ? { cookie } : {} });

  it('the seat is the actor when no staff session came with the request', async () => {
    await logAdminAction({
      request: request(),
      action: 'X',
      seat: 'moderator:primary',
      details: { a: 1 },
    });
    expect(rows()[0]).toMatchObject({
      actorHash: 'moderator:primary',
      details: JSON.stringify({ a: 1 }),
    });
  });

  it('a staff session stays the actor, and the seat goes into the details', async () => {
    await logAdminAction({
      request: request('admin_session=abc'),
      action: 'X',
      seat: 'moderator:grant:g-1',
    });
    const row = rows()[0]!;
    expect(row.actorHash).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.parse(row.details as string)).toEqual({ seat: 'moderator:grant:g-1' });
  });
});

describe('logRetentionPurge', () => {
  it('records the non-zero counts as the cleanup system', async () => {
    await logRetentionPurge('RETENTION_PURGE', { registrations: 3, chat: 0 });
    expect(rows()[0]).toMatchObject({
      action: 'RETENTION_PURGE',
      actorHash: 'system:cleanup',
    });
    expect(JSON.parse(rows()[0]!.details as string)).toEqual({ registrations: 3 });
  });

  it('records nothing when nothing was removed', async () => {
    await logRetentionPurge('RETENTION_PURGE', { registrations: 0 });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('logPostprodJob', () => {
  it('records the job as the worker, with its kind and recording', async () => {
    await logPostprodJob(
      'POSTPROD_JOB_FAILED',
      { id: 'job-1', kind: 'TRANSLATE', recordingId: 'rec-1' },
      { attempt: 2 }
    );
    expect(rows()[0]).toMatchObject({
      action: 'POSTPROD_JOB_FAILED',
      actorHash: 'system:postprod-worker',
      target: 'job-1',
    });
    expect(JSON.parse(rows()[0]!.details as string)).toEqual({
      kind: 'TRANSLATE',
      recordingId: 'rec-1',
      attempt: 2,
    });
  });
});
