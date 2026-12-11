// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { NotFoundError, UnauthorizedError } from '@/lib/errors';

import { assertCronApiKey, assertMetricsApiKey } from './cron';

describe('assertCronApiKey', () => {
  const originalCronApiKey = process.env.CRON_API_KEY;

  beforeEach(() => {
    process.env.CRON_API_KEY = 'test-cron-key';
  });

  afterEach(() => {
    if (originalCronApiKey === undefined) {
      delete process.env.CRON_API_KEY;
      return;
    }

    process.env.CRON_API_KEY = originalCronApiKey;
  });

  it('accepts requests authenticated via x-api-key', () => {
    const request = new Request('http://localhost/api/cron/reminders', {
      headers: { 'x-api-key': 'test-cron-key' },
    });

    expect(() => assertCronApiKey(request)).not.toThrow();
  });

  it('rejects bearer auth when x-api-key is missing', () => {
    const request = new Request('http://localhost/api/cron/reminders', {
      headers: { Authorization: 'Bearer test-cron-key' },
    });

    expect(() => assertCronApiKey(request)).toThrow(UnauthorizedError);
  });

  it('rejects requests when the configured cron key is missing', () => {
    delete process.env.CRON_API_KEY;

    const request = new Request('http://localhost/api/cron/reminders', {
      headers: { 'x-api-key': 'test-cron-key' },
    });

    expect(() => assertCronApiKey(request)).toThrow(UnauthorizedError);
  });
});

describe('internal routes on the public address', () => {
  const env = { ...process.env };

  beforeEach(() => {
    process.env.CRON_API_KEY = 'test-cron-key';
    process.env.NEXT_PUBLIC_APP_URL = 'https://webinar.example.org';
    delete process.env.ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST;
    delete process.env.METRICS_API_KEY;
  });

  afterEach(() => {
    process.env = { ...env };
  });

  const call = (url: string, headers: Record<string, string> = {}) =>
    new Request(url, { headers: { 'x-api-key': 'test-cron-key', ...headers } });

  it('answers on the internal Service', () => {
    expect(() =>
      assertCronApiKey(call('http://pa-webinar:3000/api/cron/lifecycle'))
    ).not.toThrow();
    expect(() =>
      assertCronApiKey(
        call('http://10.0.0.7:3000/api/cron/lifecycle', { host: '10.0.0.7:3000' })
      )
    ).not.toThrow();
  });

  it('refuses the public host with 404, with the right key too', () => {
    for (const req of [
      call('https://webinar.example.org/api/cron/lifecycle'),
      call('http://pa-webinar:3000/api/internal/postprod-claim', {
        host: 'WEBINAR.example.org',
      }),
      call('http://pa-webinar:3000/api/internal/postprod-claim', {
        'x-forwarded-host': 'webinar.example.org:443',
      }),
      // The same host with a trailing dot.
      call('http://pa-webinar:3000/api/cron/cleanup', { host: 'webinar.example.org.' }),
      // A proxy that appends to the list the client started.
      call('http://pa-webinar:3000/api/cron/cleanup', {
        'x-forwarded-host': 'pa-webinar, webinar.example.org',
      }),
      call('http://pa-webinar:3000/api/cron/cleanup', {
        forwarded:
          'for=203.0.113.9;host=pa-webinar, for=10.0.0.1;host="webinar.example.org"',
      }),
    ]) {
      expect(() => assertCronApiKey(req)).toThrow(NotFoundError);
    }
  });

  it('refuses whatever came through the ingress, whatever host it names', () => {
    // A request line in absolute form, or another host of the Ingress: the
    // controller forwards the client's Host, and always sets X-Real-IP.
    for (const host of ['pa-webinar', 'other.example.org', '10.0.0.7:3000']) {
      const req = call('http://pa-webinar:3000/api/cron/cleanup', {
        host,
        'x-real-ip': '203.0.113.9',
      });
      expect(() => assertCronApiKey(req)).toThrow(NotFoundError);
    }
    // Also with the public address unset or on loopback.
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    expect(() =>
      assertCronApiKey(
        call('http://localhost:3000/api/cron/cleanup', { 'x-real-ip': '203.0.113.9' })
      )
    ).toThrow(NotFoundError);
  });

  it('can be turned off, and does not apply to a public address on loopback', () => {
    process.env.ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST = 'true';
    expect(() =>
      assertCronApiKey(call('https://webinar.example.org/api/cron/lifecycle'))
    ).not.toThrow();
    expect(() =>
      assertCronApiKey(
        call('https://webinar.example.org/api/cron/lifecycle', {
          'x-real-ip': '203.0.113.9',
        })
      )
    ).not.toThrow();
    delete process.env.ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST;
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    expect(() =>
      assertCronApiKey(call('http://localhost:3000/api/cron/lifecycle'))
    ).not.toThrow();
  });

  it('reads the metrics with their own key, or with the cron key when there is none', () => {
    const scrape = (key: string) =>
      new Request('http://10.0.0.7:3000/api/metrics', {
        headers: { authorization: `Bearer ${key}` },
      });
    expect(() => assertMetricsApiKey(scrape('test-cron-key'))).not.toThrow();
    process.env.METRICS_API_KEY = 'metrics-only';
    expect(() => assertMetricsApiKey(scrape('metrics-only'))).not.toThrow();
    expect(() => assertMetricsApiKey(scrape('test-cron-key'))).toThrow(UnauthorizedError);
    expect(() =>
      assertMetricsApiKey(
        new Request('https://webinar.example.org/api/metrics', {
          headers: { authorization: 'Bearer metrics-only' },
        })
      )
    ).toThrow(NotFoundError);
  });
});
