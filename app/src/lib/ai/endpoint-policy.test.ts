// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it } from 'vitest';

import { checkAiEndpoints, endpointProblem } from './endpoint-policy';

const noDns = async (host: string): Promise<string[]> => {
  throw new Error(`resolved ${host}`);
};
const resolvesTo =
  (...addresses: string[]) =>
  async () =>
    addresses;

describe('endpointProblem', () => {
  it.each([
    'http://127.0.0.1:8000/v1',
    'http://10.0.12.7:8000/v1',
    'http://172.20.0.5:8080/v1',
    'http://192.168.1.10:8000/v1',
    'http://100.64.3.2:8000/v1',
    'http://[::1]:8000/v1',
    'http://[fd12:3456::7]:8000/v1',
    'http://[::ffff:10.0.0.7]:8000/v1',
    // 10.0.0.7 written as one number: URL normalises it.
    'http://167772167:8000/v1',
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
    // 203.0.113.5 as one number, and in hex.
    'http://3405803781/v1',
    'http://0xcb.0x0.0x71.0x5/v1',
    'ftp://pa-webinar-vllm/v1',
    'not a url',
  ])('%s is refused', async (url) => {
    expect(await endpointProblem(url, noDns)).toHaveProperty('outside');
  });

  it.each([
    'pa-webinar-vllm',
    'vllm.ai',
    'pa-webinar-vllm.ai.svc.cluster.local',
    'host.docker.internal',
    'localhost',
  ])('the name %s passes when it resolves inside', async (host) => {
    expect(
      await endpointProblem(`http://${host}:8000/v1`, resolvesTo('10.0.40.12'))
    ).toBeNull();
    expect(
      await endpointProblem(`http://${host}:8000/v1`, resolvesTo('::ffff:10.0.40.12'))
    ).toBeNull();
  });

  it.each([
    // An ExternalName Service, and the cloud metadata name: cluster-shaped
    // suffixes, but they resolve outside.
    'llm.ai.svc.cluster.local',
    'metadata.google.internal',
    'api.example.com',
  ])('the name %s is refused when any address is outside', async (host) => {
    expect(
      await endpointProblem(
        `http://${host}/v1`,
        resolvesTo('10.0.0.1', '169.254.169.254')
      )
    ).toEqual({
      outside: expect.stringMatching(/outside the cluster \(169\.254\.169\.254\)/),
    });
  });

  it('a name that does not resolve now cannot be checked: reported, not refused', async () => {
    expect(await endpointProblem('http://pa-webinar-vllm.ai:8000/v1', noDns)).toEqual({
      unverified: expect.stringMatching(/does not resolve now/),
    });
    expect(
      await endpointProblem('http://pa-webinar-vllm.ai:8000/v1', resolvesTo())
    ).toHaveProperty('unverified');
  });
});

describe('checkAiEndpoints', () => {
  it('names each variable that leaves the cluster or cannot be checked', async () => {
    const found = await checkAiEndpoints(
      {
        AI_VLLM_BASE_URL: 'https://203.0.113.5/v1',
        AI_MT_BASE_URL: 'http://pa-webinar-mt:8080/v1',
      },
      noDns
    );
    expect(found.outside).toEqual([
      expect.stringMatching(/^AI_VLLM_BASE_URL points to 203\.0\.113\.5/),
    ]);
    expect(found.unverified).toEqual([
      expect.stringMatching(/^AI_MT_BASE_URL names pa-webinar-mt/),
    ]);
  });

  it('checks nothing that is not set', async () => {
    expect(await checkAiEndpoints({}, noDns)).toEqual({ outside: [], unverified: [] });
    expect(await checkAiEndpoints({ AI_VLLM_BASE_URL: '  ' }, noDns)).toEqual({
      outside: [],
      unverified: [],
    });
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
    ).toEqual({ outside: [], unverified: [] });
  });
});
