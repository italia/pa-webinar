// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

  it('starts with an engine in the cluster, and only warns outside production', async () => {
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
