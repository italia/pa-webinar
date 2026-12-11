// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, it, expect, vi } from 'vitest';
import type { NextRequest } from 'next/server';

import { normalizeRoute, redactPath, withErrorHandling } from './api-handler';
import { httpRequestsTotal } from './metrics';

const JSON_TYPE = { 'content-type': 'application/json' };

describe('normalizeRoute', () => {
  it('replaces UUIDs with :id', () => {
    expect(normalizeRoute('/api/events/550e8400-e29b-41d4-a716-446655440000'))
      .toBe('/api/events/:id');
  });

  it('replaces numeric IDs with :id', () => {
    expect(normalizeRoute('/api/events/123/registrations'))
      .toBe('/api/events/:id/registrations');
  });

  it('leaves non-ID paths unchanged', () => {
    expect(normalizeRoute('/api/status/infrastructure'))
      .toBe('/api/status/infrastructure');
  });

  it('lascia intero uno slug che comincia con delle cifre', () => {
    expect(normalizeRoute('/api/events/2026-forum/registrations'))
      .toBe('/api/events/2026-forum/registrations');
    expect(normalizeRoute('/api/events/un-evento/polls/42'))
      .toBe('/api/events/un-evento/polls/:id');
  });

  it('handles multiple UUIDs', () => {
    expect(normalizeRoute('/api/events/550e8400-e29b-41d4-a716-446655440000/qa/660e8400-e29b-41d4-a716-446655440001'))
      .toBe('/api/events/:id/qa/:id');
  });
});

/**
 * Una rotta porta il token di accesso dell'iscritto nel percorso: il token
 * non deve arrivare né al log né all'etichetta `route` delle metriche.
 */
describe('redactPath', () => {
  it('toglie il token di accesso dal percorso', () => {
    expect(redactPath('/api/events/un-evento/registrations/sample-access-token'))
      .toBe('/api/events/un-evento/registrations/:token');
    expect(redactPath('/api/events/un-evento/registrations/sample-access-token/'))
      .toBe('/api/events/un-evento/registrations/:token/');
  });

  it('lascia leggibili le rotte sorelle e la raccolta', () => {
    for (const path of [
      '/api/events/un-evento/registrations',
      '/api/events/un-evento/registrations/enter',
      '/api/events/un-evento/registrations/resend',
      '/api/events/un-evento/qa/abc',
      '/api/admin/events/un-evento/registrations/abc',
    ]) {
      expect(redactPath(path)).toBe(path);
    }
  });
});

/**
 * Le rotte a nome fisso accanto a `[accessToken]` sono escluse a mano: una
 * rotta nuova non elencata finirebbe nel log e nelle metriche come `:token`.
 */
describe('redactPath: rotte sorelle', () => {
  it('ogni rotta a nome fisso sotto registrations resta leggibile', () => {
    const cartella = join(__dirname, '../app/api/events/[param]/registrations');
    const sorelle = readdirSync(cartella, { withFileTypes: true })
      .filter((voce) => voce.isDirectory() && !voce.name.startsWith('['))
      .map((voce) => voce.name);
    expect(sorelle.length).toBeGreaterThan(0);
    for (const nome of sorelle) {
      const path = `/api/events/un-evento/registrations/${nome}`;
      expect(redactPath(path)).toBe(path);
    }
  });
});

describe('withErrorHandling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    httpRequestsTotal.reset();
  });

  it('non scrive il token di accesso nel log né nelle metriche', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const token = 'sample-access-token';
    const handler = withErrorHandling(async () => Response.json({ ok: true }));
    const req = new Request(`https://x.example/api/events/un-evento/registrations/${token}?x=1`);
    await handler(req as NextRequest, { params: Promise.resolve({}) });

    const riga = String(log.mock.calls[0]?.[0]);
    expect(riga).not.toContain(token);
    expect(JSON.parse(riga).path).toBe('/api/events/un-evento/registrations/:token');
    const metriche = await httpRequestsTotal.get();
    const etichette = metriche.values.map((v) => v.labels.route);
    expect(etichette).toEqual(['/api/events/un-evento/registrations/:token']);
  });
});

/**
 * Il corpo di una rotta JSON ha un tetto suo. L'ingress lascia passare corpi
 * più grandi perché i file caricati attraverso il portale ne hanno bisogno:
 * senza questo tetto, qualunque rotta JSON pubblica leggerebbe e
 * interpreterebbe in memoria un corpo grande quanto quel limite.
 */
describe('parseJsonBody', () => {
  async function codice(p: Promise<unknown>): Promise<unknown> {
    try {
      await p;
      return null;
    } catch (err) {
      return (err as { statusCode?: number }).statusCode;
    }
  }

  it('legge un corpo JSON normale', async () => {
    const { parseJsonBody } = await import('./api-handler');
    const req = new Request('https://x.example/api', {
      method: 'POST',
      headers: JSON_TYPE,
      body: JSON.stringify({ testo: 'ciao', città: 'Roma' }),
    });
    await expect(parseJsonBody(req)).resolves.toEqual({ testo: 'ciao', città: 'Roma' });
  });

  it('accepts JSON media types with parameters or a +json suffix', async () => {
    const { parseJsonBody } = await import('./api-handler');
    for (const type of ['application/json; charset=utf-8', 'Application/JSON', 'application/merge-patch+json']) {
      const req = new Request('https://x.example/api', {
        method: 'POST',
        headers: { 'content-type': type },
        body: '{"a":1}',
      });
      await expect(parseJsonBody(req)).resolves.toEqual({ a: 1 });
    }
  });

  it('refuses a body that does not declare JSON: 415, unread', async () => {
    const { parseJsonBody } = await import('./api-handler');
    // What another site can make a browser send without a preflight, and a
    // body with no type at all.
    for (const headers of <Record<string, string>[]>[
      { 'content-type': 'text/plain;charset=UTF-8' },
      { 'content-type': 'application/x-www-form-urlencoded' },
      { 'content-type': 'multipart/form-data; boundary=x' },
      { 'content-type': 'application/jsonp' },
      {},
    ]) {
      const req = new Request('https://x.example/api', { method: 'POST', headers, body: '{"a":1}' });
      expect(await codice(parseJsonBody(req))).toBe(415);
      expect(req.bodyUsed).toBe(false);
    }
  });

  it('un corpo che non è JSON: 400', async () => {
    const { parseJsonBody } = await import('./api-handler');
    const req = new Request('https://x.example/api', {
      method: 'POST',
      headers: JSON_TYPE,
      body: 'non json',
    });
    expect(await codice(parseJsonBody(req))).toBe(400);
    const vuoto = new Request('https://x.example/api', { method: 'POST', headers: JSON_TYPE });
    expect(await codice(parseJsonBody(vuoto))).toBe(400);
  });

  it('oltre il tetto dichiarato: 413 senza leggere il corpo', async () => {
    const { parseJsonBody, JSON_BODY_MAX_BYTES } = await import('./api-handler');
    let letto = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          letto = true;
        },
      },
      // Nessuna lettura anticipata: `pull` parte solo se qualcuno legge.
      { highWaterMark: 0 },
    );
    const req = new Request('https://x.example/api', {
      method: 'POST',
      body,
      headers: { ...JSON_TYPE, 'content-length': String(JSON_BODY_MAX_BYTES + 1) },
      // @ts-expect-error -- richiesto da undici per i corpi in streaming
      duplex: 'half',
    });
    expect(await codice(parseJsonBody(req))).toBe(413);
    expect(letto).toBe(false);
  });

  it('senza Content-Length conta i byte mentre arrivano', async () => {
    const { parseJsonBody } = await import('./api-handler');
    const pezzo = new TextEncoder().encode('x'.repeat(64));
    let inviati = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        inviati++;
        controller.enqueue(pezzo);
        if (inviati > 1000) controller.close();
      },
    });
    const req = new Request('https://x.example/api', {
      method: 'POST',
      body,
      headers: JSON_TYPE,
      // @ts-expect-error -- richiesto da undici per i corpi in streaming
      duplex: 'half',
    });
    expect(await codice(parseJsonBody(req, 256))).toBe(413);
    // Si ferma appena passa il tetto, non alla fine del corpo.
    expect(inviati).toBeLessThan(10);
  });
});

describe('requests from another site', () => {
  const ORIGINAL = process.env.NEXT_PUBLIC_APP_URL;
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = ORIGINAL;
  });

  const call = async (method: string, headers: Record<string, string>) => {
    const handler = vi.fn(async () => new Response(null, { status: 204 }));
    const request = new Request('http://app:3000/api/events', {
      method,
      headers: { host: 'webinar.example.it', ...headers },
    });
    const response = await withErrorHandling(handler)(request as unknown as NextRequest, {
      params: Promise.resolve({}),
    });
    return { status: response.status, called: handler.mock.calls.length > 0 };
  };

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    '%s: refused when the browser says another site made it',
    async (method) => {
      process.env.NEXT_PUBLIC_APP_URL = 'https://webinar.example.it';
      for (const headers of <Record<string, string>[]>[
        { 'sec-fetch-site': 'cross-site' },
        { 'sec-fetch-site': 'cross-site', origin: 'https://webinar.example.it' },
        { origin: 'https://evil.example' },
        // A sibling host: same site for the browser, another origin.
        { 'sec-fetch-site': 'same-site', origin: 'https://meet.example.it' },
        { origin: 'null' },
        { origin: 'not an origin' },
        // A plain-http page on the portal's own host, when the portal is https.
        { origin: 'http://webinar.example.it' },
      ]) {
        expect(await call(method, headers)).toEqual({ status: 403, called: false });
      }
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    '%s: accepted from the portal or from a server',
    async (method) => {
      process.env.NEXT_PUBLIC_APP_URL = 'https://webinar.example.it';
      for (const headers of <Record<string, string>[]>[
        { 'sec-fetch-site': 'same-origin', origin: 'https://webinar.example.it' },
        // The configured origin, whatever the Host.
        { origin: 'https://webinar.example.it', host: 'app:3000' },
        // No Origin: webhooks, the recorder, the worker, the scheduled jobs.
        {},
        { 'sec-fetch-site': 'none' },
      ]) {
        expect(await call(method, headers)).toEqual({ status: 204, called: true });
      }
    },
  );

  it('accepts a plain-http loopback page on an https portal: a port-forward', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://webinar.example.it';
    for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000']) {
      expect(await call('POST', { origin: `http://${host}`, host })).toEqual({
        status: 204,
        called: true,
      });
    }
  });

  it('refuses a loopback page that does not match the Host, and look-alike hosts', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://webinar.example.it';
    for (const headers of <Record<string, string>[]>[
      // The default Host of these tests is the portal's.
      { origin: 'http://localhost:3000' },
      { origin: 'http://127.0.0.1:3000', host: 'localhost:3000' },
      { origin: 'http://localhost.evil.example', host: 'localhost.evil.example' },
      { origin: 'http://127.0.0.1.evil.example', host: '127.0.0.1.evil.example' },
    ]) {
      expect(await call('POST', headers)).toEqual({ status: 403, called: false });
    }
  });

  it('accepts the host the request was sent to, as in a local stack', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    expect(await call('POST', { origin: 'http://127.0.0.1:3000', host: '127.0.0.1:3000' })).toEqual({
      status: 204,
      called: true,
    });
    expect(await call('POST', { origin: 'http://evil.example', host: '127.0.0.1:3000' })).toEqual({
      status: 403,
      called: false,
    });
  });

  it.each(['GET', 'HEAD', 'OPTIONS'])('%s is never refused', async (method) => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://webinar.example.it';
    expect(
      await call(method, { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' }),
    ).toEqual({ status: 204, called: true });
  });

  it('answers 403 with its own code', async () => {
    const handler = vi.fn(async () => new Response(null, { status: 204 }));
    const request = new Request('http://app:3000/api/events', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    const response = await withErrorHandling(handler)(request as unknown as NextRequest, {
      params: Promise.resolve({}),
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'CROSS_SITE_REQUEST' });
  });
});

describe('every route that changes state goes through the check', () => {
  // The check lives in withErrorHandling: a mutation exported any other way
  // (a plain function, a re-export, another wrapper) would skip it.
  const routes = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return routes(path);
      return /^route\.tsx?$/.test(entry.name) ? [path] : [];
    });

  it('exports POST, PUT, PATCH and DELETE only as withErrorHandling(...)', () => {
    const files = routes(join(__dirname, '..', 'app', 'api'));
    expect(files.length).toBeGreaterThan(100);
    const unwrapped: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const exported = source.match(/export[^;=(]*\b(POST|PUT|PATCH|DELETE)\b[^;]*/g) ?? [];
      for (const declaration of exported) {
        if (!/^export const (POST|PUT|PATCH|DELETE)\s*=\s*withErrorHandling\(/.test(declaration)) {
          unwrapped.push(`${file}: ${declaration.slice(0, 60)}`);
        }
      }
    }
    expect(unwrapped).toEqual([]);
  });
});

describe('headers of the API responses', () => {
  const ctx = { params: Promise.resolve({}) };
  const run = (body: () => Response | Promise<Response>) =>
    withErrorHandling(async () => body())(
      new Request('http://localhost/api/x') as unknown as NextRequest,
      ctx,
    );

  it('gives a JSON response, an error included, a policy that loads nothing', async () => {
    for (const r of [
      await run(() => Response.json({ ok: true })),
      await run(() => {
        throw new Error('boom');
      }),
    ]) {
      expect(r.headers.get('content-security-policy')).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
    }
  });

  it('leaves a file, a redirect and a policy the route chose as they are', async () => {
    const file = await run(() => new Response('a,b', { headers: { 'content-type': 'text/csv' } }));
    expect(file.headers.get('content-security-policy')).toBeNull();
    const redirect = await run(() => Response.redirect('http://localhost/it', 302));
    expect(redirect.status).toBe(302);
    const own = await run(() =>
      Response.json({}, { headers: { 'content-security-policy': "default-src 'self'" } }),
    );
    expect(own.headers.get('content-security-policy')).toBe("default-src 'self'");
  });
});
