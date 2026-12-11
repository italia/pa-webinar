// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
/**
 * Approval of AI outputs: who may publish the event's content approves the
 * version they saw, one by one or all together, and every change leaves an
 * audit row.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  updateMany: vi.fn(async (_args: unknown) => ({ count: 1 })),
  findFirst: vi.fn(async (_args: unknown): Promise<unknown> => null),
  audit: vi.fn(async (_args: unknown) => ({})),
  access: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/db', () => {
  const tx = { postprodArtifact: { updateMany: m.updateMany, findFirst: m.findFirst } };
  return {
    prisma: {
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
      adminAuditLog: { create: m.audit },
    },
  };
});
vi.mock('@/lib/recording/content-access', () => ({ requireRecordingContent: m.access }));

import { ForbiddenError } from '@/lib/errors';

import { PUT } from './route';

const REC = '33333333-3333-4333-8333-333333333333';
const A1 = '44444444-4444-4444-8444-444444444441';
const A2 = '44444444-4444-4444-8444-444444444442';
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);

const chiama = (body: unknown) =>
  PUT(
    new Request(`http://localhost/api/admin/postprod/recordings/${REC}/approval`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ id: REC }) } as never
  );
type UpdateArgs = { where: Record<string, unknown>; data: Record<string, unknown> };
const updates = () => m.updateMany.mock.calls.map((c) => c[0] as UpdateArgs);
const auditRows = () =>
  m.audit.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);

beforeEach(() => {
  vi.clearAllMocks();
  m.access.mockResolvedValue({
    session: { role: 'organizer', accountId: ACCOUNT, emailHash: 'h' },
    eventId: 'ev',
    via: 'organizzatore',
  });
  m.updateMany.mockResolvedValue({ count: 1 });
  m.findFirst.mockImplementation(async (args: unknown) => {
    const id = (args as { where: { id: string } }).where.id;
    return id === A1
      ? { type: 'TRANSCRIPT_JSON', language: null, contentHash: H1 }
      : { type: 'SUMMARY_MD', language: 'it', contentHash: H2 };
  });
});

describe('PUT approval', () => {
  it('approves the version the person saw, as the account, and records it', async () => {
    const res = await chiama({
      approved: true,
      all: true,
      artifacts: [
        { id: A1, contentHash: H1 },
        { id: A2, contentHash: H2 },
      ],
    });
    expect(await res.json()).toEqual({ approved: true, changed: 2 });
    expect(m.access).toHaveBeenCalledWith(expect.anything(), REC, 'pubblicazione');
    const [first] = updates();
    // Only a row with that content and not approved yet.
    expect(first!.where).toEqual({
      id: A1,
      recordingId: REC,
      contentHash: H1,
      approvedAt: null,
    });
    expect(first!.data).toMatchObject({
      approvedByStaffId: ACCOUNT,
      approvedContentHash: H1,
    });
    expect(first!.data.approvedAt).toBeInstanceOf(Date);
    expect(auditRows()[0]).toMatchObject({ action: 'AI_OUTPUT_APPROVE', target: REC });
    expect(JSON.parse(auditRows()[0]!.details as string)).toEqual({
      all: true,
      artifacts: [
        { id: A1, type: 'TRANSCRIPT_JSON', language: null },
        { id: A2, type: 'SUMMARY_MD', language: 'it' },
      ],
    });
  });

  it('an output whose content changed since the page loaded is a 409, and nothing is recorded', async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    const res = await chiama({
      approved: true,
      artifacts: [{ id: A1, contentHash: H2 }],
    });
    expect(res.status).toBe(409);
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('withdrawing clears the approval and records it', async () => {
    await chiama({ approved: false, artifacts: [{ id: A2, contentHash: H2 }] });
    expect(updates()[0]).toEqual({
      where: { id: A2, recordingId: REC, approvedAt: { not: null } },
      data: { approvedAt: null, approvedByStaffId: null, approvedContentHash: null },
    });
    expect(auditRows()[0]).toMatchObject({ action: 'AI_OUTPUT_APPROVAL_WITHDRAW' });
  });

  it('an output already in the asked state writes nothing', async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    const res = await chiama({
      approved: true,
      artifacts: [{ id: A2, contentHash: H2 }],
    });
    expect(await res.json()).toEqual({ approved: true, changed: 0 });
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('an output of another recording is a 404, not skipped', async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    m.findFirst.mockResolvedValue(null);
    expect(
      (await chiama({ approved: true, artifacts: [{ id: A1, contentHash: H1 }] })).status
    ).toBe(404);
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('who may not publish the content changes nothing', async () => {
    m.access.mockRejectedValue(new ForbiddenError());
    expect(
      (await chiama({ approved: true, artifacts: [{ id: A1, contentHash: H1 }] })).status
    ).toBe(403);
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it('a malformed body is refused', async () => {
    expect(
      (await chiama({ approved: 'yes', artifacts: [{ id: A1, contentHash: H1 }] })).status
    ).toBe(422);
    expect((await chiama({ approved: true, artifacts: [] })).status).toBe(422);
    expect(
      (await chiama({ approved: true, artifacts: [{ id: A1, contentHash: 'x' }] })).status
    ).toBe(422);
    expect((await chiama({ approved: true })).status).toBe(422);
  });
});
