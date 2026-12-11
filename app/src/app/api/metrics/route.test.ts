// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emailOutboxOldestDueSeconds, postprodOldestPendingSeconds } from '@/lib/metrics';

const m = vi.hoisted(() => ({
  postprod: vi.fn(),
  outbox: vi.fn(),
}));
vi.mock('@/lib/db', () => ({
  prisma: {
    event: { count: vi.fn(async () => 0), groupBy: vi.fn(async () => []) },
    registration: { count: vi.fn(async () => 0) },
  },
}));
vi.mock('@/lib/jvb-snapshot', () => ({ readJvbSnapshot: vi.fn(async () => null) }));
vi.mock('@/lib/status/bridge', () => ({ fetchColibriStats: vi.fn(async () => null) }));
vi.mock('@/lib/ai/metrics', () => ({ refreshPostprodGauges: m.postprod }));
vi.mock('@/lib/email/outbox-metrics', () => ({ refreshEmailOutboxGauges: m.outbox }));

import { GET } from './route';

const scrape = (key: string) =>
  GET(
    new Request('http://x/api/metrics', {
      headers: { authorization: `Bearer ${key}` },
    }) as never,
    { params: Promise.resolve({}) } as never
  );

describe('GET /api/metrics', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_API_KEY', 'k'.repeat(32));
    m.postprod.mockImplementation(async () => postprodOldestPendingSeconds.set(1234));
    m.outbox.mockImplementation(async () => emailOutboxOldestDueSeconds.set(42));
  });

  it('recomputes the queue gauges on each scrape, for every replica alike', async () => {
    const res = await scrape('k'.repeat(32));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toMatch(/^eventi_postprod_oldest_pending_seconds(\{[^}]*\})? 1234$/m);
    expect(text).toMatch(/^eventi_email_outbox_oldest_due_seconds(\{[^}]*\})? 42$/m);
    expect(text).toMatch(
      /^eventi_email_outbox_attempts_total\{outcome="sent"[^}]*\} 0$/m
    );
    expect(m.postprod).toHaveBeenCalledTimes(1);
    expect(m.outbox).toHaveBeenCalledTimes(1);
  });

  it('refuses a scrape without the key, before reading anything', async () => {
    const res = await scrape('wrong');
    expect(res.status).toBe(401);
    expect(m.outbox).not.toHaveBeenCalled();
  });
});
