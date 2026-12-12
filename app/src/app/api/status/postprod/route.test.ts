// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { access, findUnique, refreshGauges } = vi.hoisted(() => ({
  access: vi.fn(),
  findUnique: vi.fn(),
  refreshGauges: vi.fn(async () => ({ byStatus: {}, total: 0 })),
}));

vi.mock('@/lib/status-page', () => ({
  statusDataAccess: access,
  ADMIN_ONLY_CACHE_CONTROL: 'private, no-store',
}));
vi.mock('@/lib/db', () => ({ prisma: { siteSetting: { findUnique } } }));
vi.mock('@/lib/ai/metrics', () => ({ refreshPostprodGauges: refreshGauges }));

import { __resetProbeCache } from '@/lib/status/probes';

import { GET } from './route';

function get() {
  return GET(new Request('http://localhost:3000/api/status/postprod') as never, {
    params: Promise.resolve({}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetProbeCache();
  access.mockResolvedValue('public');
  findUnique.mockResolvedValue({ aiPipelineEnabled: false });
});

describe('GET /api/status/postprod', () => {
  it('status page off and no administrator: 404 without reading the database', async () => {
    access.mockResolvedValue('none');
    const res = await get();
    expect(res.status).toBe(404);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('readers within a few seconds share one computation', async () => {
    const first = await get();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ status: 'disabled' });

    await get();
    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(refreshGauges).toHaveBeenCalledTimes(1);

    __resetProbeCache();
    await get();
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it("the administrator's answer, with the page off, stays out of shared caches", async () => {
    access.mockResolvedValue('admin');
    const res = await get();
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });
});
