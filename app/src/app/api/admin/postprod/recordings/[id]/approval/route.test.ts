// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
/**
 * Approval of AI outputs: who may publish the event's content approves them,
 * one by one or all together, and every change leaves an audit row.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  updateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
  audit: vi.fn(async () => ({})),
  access: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/db', () => ({
  prisma: {
    postprodArtifact: { findMany: m.findMany, updateMany: m.updateMany },
    adminAuditLog: { create: m.audit },
  },
}));
vi.mock('@/lib/recording/content-access', () => ({ requireRecordingContent: m.access }));

import { ForbiddenError } from '@/lib/errors';

import { PUT } from './route';

const REC = '33333333-3333-4333-8333-333333333333';
const A1 = '44444444-4444-4444-8444-444444444441';
const A2 = '44444444-4444-4444-8444-444444444442';
const ACCOUNT = '11111111-1111-4111-8111-111111111111';

const chiama = (body: unknown) =>
  PUT(
    new Request(`http://localhost/api/admin/postprod/recordings/${REC}/approval`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ id: REC }) } as never
  );
const rows = () =>
  m.audit.mock.calls.map(
    (c) => (c as unknown as [{ data: Record<string, unknown> }])[0].data
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.access.mockResolvedValue({
    session: { role: 'organizer', accountId: ACCOUNT, emailHash: 'h' },
    eventId: 'ev',
    via: 'organizzatore',
  });
  m.findMany.mockResolvedValue([
    { id: A1, type: 'TRANSCRIPT_JSON', language: null, approvedAt: null },
    { id: A2, type: 'SUMMARY_MD', language: 'it', approvedAt: new Date() },
  ]);
});

describe('PUT approval', () => {
  it('approve all approves what was not approved, as the account, and records it', async () => {
    const res = await chiama({ approved: true });
    expect(await res.json()).toEqual({ approved: true, changed: 1 });
    expect(m.access).toHaveBeenCalledWith(expect.anything(), REC, 'pubblicazione');
    expect(m.findMany.mock.calls[0]![0].where).toEqual({ recordingId: REC });
    const update = m.updateMany.mock.calls[0]![0] as {
      where: unknown;
      data: { approvedAt: Date; approvedByStaffId: string };
    };
    expect(update.where).toEqual({ id: { in: [A1] } });
    expect(update.data.approvedAt).toBeInstanceOf(Date);
    expect(update.data.approvedByStaffId).toBe(ACCOUNT);
    expect(rows()[0]).toMatchObject({ action: 'AI_OUTPUT_APPROVE', target: REC });
    expect(JSON.parse(rows()[0]!.details as string)).toEqual({
      all: true,
      artifacts: [{ id: A1, type: 'TRANSCRIPT_JSON', language: null }],
    });
  });

  it('withdrawing one approval clears it and records it', async () => {
    m.findMany.mockResolvedValue([
      { id: A2, type: 'SUMMARY_MD', language: 'it', approvedAt: new Date() },
    ]);
    await chiama({ approved: false, artifactIds: [A2] });
    expect(m.findMany.mock.calls[0]![0].where).toEqual({
      recordingId: REC,
      id: { in: [A2] },
    });
    expect(m.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [A2] } },
      data: { approvedAt: null, approvedByStaffId: null },
    });
    expect(rows()[0]).toMatchObject({ action: 'AI_OUTPUT_APPROVAL_WITHDRAW' });
  });

  it('nothing to change writes nothing', async () => {
    m.findMany.mockResolvedValue([
      { id: A2, type: 'SUMMARY_MD', language: 'it', approvedAt: new Date() },
    ]);
    expect(await (await chiama({ approved: true, artifactIds: [A2] })).json()).toEqual({
      approved: true,
      changed: 0,
    });
    expect(m.updateMany).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('an output of another recording is a 404, not skipped', async () => {
    m.findMany.mockResolvedValue([]);
    expect((await chiama({ approved: true, artifactIds: [A1] })).status).toBe(404);
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it('who may not publish the content changes nothing', async () => {
    m.access.mockRejectedValue(new ForbiddenError());
    expect((await chiama({ approved: true })).status).toBe(403);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it('a malformed body is refused', async () => {
    expect((await chiama({ approved: 'yes' })).status).toBe(422);
    expect((await chiama({ approved: true, artifactIds: ['x'] })).status).toBe(422);
  });
});
