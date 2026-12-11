// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The audit retention of the cleanup (`/api/cron/cleanup`): rows past
 * `AUDIT_LOG_RETENTION_DAYS` go, except the transcript edits and redactions
 * of a recording that still exists, which the transcript editor reads.
 */
import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it } from 'vitest';

import { GET as cleanup } from '@/app/api/cron/cleanup/route';
import { prisma } from '@/lib/db';

import { creaEvento, creaRegistrazione, svuotaDatabase } from './fixtures';

const DAY = 86_400_000;
const context = { params: Promise.resolve({}) };

beforeEach(svuotaDatabase);

async function row(action: string, target: string | null, daysAgo: number) {
  return prisma.adminAuditLog.create({
    data: {
      actorHash: 'admin:test',
      action,
      target,
      createdAt: new Date(Date.now() - daysAgo * DAY),
    },
  });
}

describe('the audit retention', () => {
  it('keeps the transcript revisions of a recording that exists, and deletes the rest', async () => {
    const event = await creaEvento();
    const kept = await creaRegistrazione(event.id);
    const gone = '0b9f3c1e-6a39-4c55-9d64-3b1f2a7c8e10';

    const old = [
      await row('POSTPROD_TRANSCRIPT_EDIT', kept.id, 400),
      await row('POSTPROD_TRANSCRIPT_REDACT', kept.id, 500),
    ];
    const deleted = [
      await row('POSTPROD_TRANSCRIPT_EDIT', gone, 400),
      await row('EVENT_UPDATE', kept.id, 400),
      await row('STAFF_LOGIN', null, 400),
    ];
    const recent = await row('EVENT_UPDATE', event.id, 10);

    const res = await cleanup(
      new Request('http://localhost/api/cron/cleanup', {
        headers: { 'x-api-key': process.env.CRON_API_KEY ?? '' },
      }) as unknown as NextRequest,
      context
    );
    const body = (await res.json()) as Record<string, unknown>;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.auditLogRowsDeleted).toBe(deleted.length);

    const left = await prisma.adminAuditLog.findMany({
      where: { id: { in: [...old, ...deleted, recent].map((r) => r.id) } },
      select: { id: true },
    });
    expect(left.map((r) => r.id).sort()).toEqual(
      [...old, recent].map((r) => r.id).sort()
    );
  });
});
