// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup }));

import { register } from './instrumentation';

describe('register: AI engines inside the cluster', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('APP_SECRET', 'a'.repeat(64));
    vi.stubEnv('AI_MT_BASE_URL', '');
    vi.stubEnv('AI_ALLOW_EXTERNAL_ENDPOINT', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('refuses to start in production with an engine outside the cluster', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AI_VLLM_BASE_URL', 'https://203.0.113.5/v1');
    await expect(register()).rejects.toThrow(/AI_VLLM_BASE_URL points to 203\.0\.113\.5/);
  });

  it('starts when the installation declares the external engine', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AI_VLLM_BASE_URL', 'https://203.0.113.5/v1');
    vi.stubEnv('AI_ALLOW_EXTERNAL_ENDPOINT', 'true');
    await expect(register()).resolves.toBeUndefined();
  });

  it('starts, with a warning, when the engine name does not resolve yet', async () => {
    // An engine not deployed yet, or DNS slow while the pod starts: the
    // portal must not stop for an address it cannot check.
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AI_VLLM_BASE_URL', 'http://pa-webinar-vllm.ai:8000/v1');
    lookup.mockRejectedValueOnce(
      Object.assign(new Error('not found'), { code: 'ENOTFOUND' })
    );
    await expect(register()).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('not checked'));
  });

  it('refuses to start in production with a name that resolves outside', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AI_VLLM_BASE_URL', 'http://llm.ai.svc.cluster.local/v1');
    lookup.mockResolvedValueOnce([{ address: '203.0.113.9', family: 4 }]);
    await expect(register()).rejects.toThrow(/resolves outside the cluster/);
  });

  it('starts with an engine in the cluster, and only warns outside production', async () => {
    lookup.mockResolvedValueOnce([{ address: '10.0.40.12', family: 4 }]);
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AI_VLLM_BASE_URL', 'http://pa-webinar-vllm:8000/v1');
    await expect(register()).resolves.toBeUndefined();
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('AI_VLLM_BASE_URL', 'https://203.0.113.5/v1');
    await expect(register()).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('AI_VLLM_BASE_URL')
    );
  });
});
