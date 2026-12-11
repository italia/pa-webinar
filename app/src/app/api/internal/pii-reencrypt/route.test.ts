// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as PiiModule from '@/lib/crypto/pii';
import type * as RotationModule from '@/lib/crypto/pii-rotation';

const m = vi.hoisted(() => ({ sweep: vi.fn(), log: vi.fn() }));
vi.mock('@/lib/crypto/pii-rotation', async (original) => ({
  ...(await original<typeof RotationModule>()),
  reencryptPersonalData: m.sweep,
}));
const keyState = vi.hoisted(() => ({ value: 'set' as 'unset' | 'same' | 'set' }));
vi.mock('@/lib/crypto/pii', async (original) => ({
  ...(await original<typeof PiiModule>()),
  previousPiiKeyState: () => keyState.value,
}));
vi.mock('@/lib/audit/admin-audit', () => ({
  logAdminAction: m.log,
  SYSTEM_ACTOR: { keyRotation: 'system:pii-key-rotation' },
}));

import { POST } from './route';

const call = (headers: Record<string, string> = {}, query = '') =>
  POST(
    new NextRequest(`http://pa-webinar:3000/api/internal/pii-reencrypt${query}`, {
      method: 'POST',
      headers,
    }),
    { params: Promise.resolve({}) } as never
  );

const CURSOR = `registrations.email:${Buffer.from(JSON.stringify(['11111111-2222-4333-8444-555555555555'])).toString('base64url')}`;

describe('POST /api/internal/pii-reencrypt', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_API_KEY', 'cron-key-for-the-test');
    m.sweep.mockReset();
    m.log.mockReset();
    keyState.value = 'set';
  });

  it('refuses a caller without the key, before reading anything', async () => {
    const res = await call();
    expect(res.status).toBe(401);
    expect(m.sweep).not.toHaveBeenCalled();
  });

  it('answers 404 through the ingress, even with the key', async () => {
    const res = await call({
      'x-api-key': 'cron-key-for-the-test',
      'x-real-ip': '203.0.113.9',
    });
    expect(res.status).toBe(404);
    expect(m.sweep).not.toHaveBeenCalled();
  });

  it('runs one pass and records it', async () => {
    const result = {
      previousKey: true,
      complete: false,
      next: CURSOR,
      reencrypted: 12,
      skipped: 0,
      columns: { 'registrations.email': 12 },
    };
    m.sweep.mockResolvedValue(result);
    const res = await call({ 'x-api-key': 'cron-key-for-the-test' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(m.log).toHaveBeenCalledWith({
      action: 'PII_KEY_REENCRYPT',
      actor: 'system:pii-key-rotation',
      details: { from: null, complete: false, reencrypted: 12, skipped: 0 },
    });
    expect(m.sweep).toHaveBeenCalledWith({ budgetMs: 50_000, from: null });
  });

  it('resumes from the cursor of an earlier answer', async () => {
    m.sweep.mockResolvedValue({
      previousKey: true,
      complete: true,
      next: null,
      reencrypted: 0,
      columns: {},
    });
    const res = await call({ 'x-api-key': 'cron-key-for-the-test' }, `?from=${CURSOR}`);
    expect(res.status).toBe(200);
    expect(m.sweep).toHaveBeenCalledWith({
      budgetMs: 50_000,
      from: CURSOR,
    });
  });

  it('refuses a second key equal to the current one: the swap was not made', async () => {
    keyState.value = 'same';
    const res = await call({ 'x-api-key': 'cron-key-for-the-test' });
    expect(res.status).toBe(409);
    expect(m.sweep).not.toHaveBeenCalled();
  });

  it('refuses a cursor it did not give', async () => {
    const res = await call(
      { 'x-api-key': 'cron-key-for-the-test' },
      '?from=x;drop%20table:1'
    );
    expect(res.status).toBe(422);
    expect(m.sweep).not.toHaveBeenCalled();
  });

  it('records nothing without a previous key', async () => {
    m.sweep.mockResolvedValue({
      previousKey: false,
      complete: false,
      next: null,
      reencrypted: 0,
      columns: {},
    });
    const res = await call({ 'x-api-key': 'cron-key-for-the-test' });
    expect((await res.json()).previousKey).toBe(false);
    expect(m.log).not.toHaveBeenCalled();
  });
});
