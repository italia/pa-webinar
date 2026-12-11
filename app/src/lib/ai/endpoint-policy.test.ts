// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it } from 'vitest';

import { checkAiEndpoints, endpointProblem, isInternalName } from './endpoint-policy';

const noDns = async (host: string): Promise<string[]> => {
  throw new Error(`resolved ${host}`);
};

describe('endpointProblem', () => {
  it.each([
    'http://pa-webinar-vllm:8000/v1',
    'http://pa-webinar-vllm.ai.svc:8000/v1',
    'http://pa-webinar-vllm.ai.svc.cluster.local:8000/v1',
    'http://host.docker.internal:11434/v1',
    'http://localhost:8000/v1',
    'http://127.0.0.1:8000/v1',
    'http://10.0.12.7:8000/v1',
    'http://172.20.0.5:8080/v1',
    'http://192.168.1.10:8000/v1',
    'http://100.64.3.2:8000/v1',
    'http://[::1]:8000/v1',
    'http://[fd12:3456::7]:8000/v1',
    'http://[::ffff:10.0.0.7]:8000/v1',
  ])('%s is inside the cluster, with no lookup', async (url) => {
    expect(await endpointProblem(url, noDns)).toBeNull();
  });

  it.each([
    'https://203.0.113.5/v1',
    'http://169.254.169.254/latest',
    'http://[fe80::1]/v1',
    'http://[2001:db8::1]/v1',
    'http://[::ffff:203.0.113.5]/v1',
    'http://0.0.0.0:8000/v1',
    'ftp://pa-webinar-vllm/v1',
    'not a url',
  ])('%s is refused', async (url) => {
    expect(await endpointProblem(url, noDns)).not.toBeNull();
  });

  it('a dotted name passes only when every address it resolves to is inside', async () => {
    // <service>.<namespace>: the pod's search domains resolve it.
    expect(
      await endpointProblem('http://vllm.ai:8000/v1', async () => ['10.0.40.12'])
    ).toBeNull();
    expect(
      await endpointProblem('https://api.example.com/v1', async () => [
        '10.0.0.1',
        '203.0.113.9',
      ])
    ).toMatch(/outside the cluster/);
    expect(
      await endpointProblem('https://api.example.com/v1', async () => [])
    ).not.toBeNull();
    expect(
      await endpointProblem('http://vllm.ai:8000/v1', async () => ['::ffff:10.0.40.12'])
    ).toBeNull();
  });

  it('a name that does not resolve cannot be checked, so it is refused', async () => {
    expect(await endpointProblem('http://vllm.example.org/v1', noDns)).toMatch(
      /does not resolve/
    );
  });

  it('look-alike names are not cluster names', () => {
    for (const host of [
      'svc.example.com',
      'localhost.example.com',
      'cluster.local.example.com',
    ]) {
      expect(isInternalName(host)).toBe(false);
    }
  });
});

describe('checkAiEndpoints', () => {
  it('names each variable that leaves the cluster', async () => {
    const problems = await checkAiEndpoints(
      {
        AI_VLLM_BASE_URL: 'https://203.0.113.5/v1',
        AI_MT_BASE_URL: 'http://pa-webinar-mt:8080/v1',
      },
      noDns
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^AI_VLLM_BASE_URL points to 203\.0\.113\.5/);
  });

  it('checks nothing that is not set: the defaults are cluster names', async () => {
    expect(await checkAiEndpoints({}, noDns)).toEqual([]);
    expect(await checkAiEndpoints({ AI_VLLM_BASE_URL: '  ' }, noDns)).toEqual([]);
  });

  it('accepts an external engine when the installation declares it', async () => {
    expect(
      await checkAiEndpoints(
        {
          AI_VLLM_BASE_URL: 'https://203.0.113.5/v1',
          AI_ALLOW_EXTERNAL_ENDPOINT: 'true',
        },
        noDns
      )
    ).toEqual([]);
  });
});
