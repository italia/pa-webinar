// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, it, expect, vi } from 'vitest';

import { normalizeRoute, redactPath, withErrorHandling } from './api-handler';

import type { NextRequest } from 'next/server';
import { httpRequestsTotal } from './metrics';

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
    expect(redactPath('/api/events/un-evento/registrations/V1StGXR8_Z5jdHi6B-myT'))
      .toBe('/api/events/un-evento/registrations/:token');
    expect(redactPath('/api/events/un-evento/registrations/V1StGXR8_Z5jdHi6B-myT/'))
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
    const cartella = join(process.cwd(), 'src/app/api/events/[param]/registrations');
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
    const token = 'V1StGXR8_Z5jdHi6B-myT';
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
      body: JSON.stringify({ testo: 'ciao', città: 'Roma' }),
    });
    await expect(parseJsonBody(req)).resolves.toEqual({ testo: 'ciao', città: 'Roma' });
  });

  it('un corpo che non è JSON: 400', async () => {
    const { parseJsonBody } = await import('./api-handler');
    const req = new Request('https://x.example/api', { method: 'POST', body: 'non json' });
    expect(await codice(parseJsonBody(req))).toBe(400);
    const vuoto = new Request('https://x.example/api', { method: 'POST' });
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
      headers: { 'content-length': String(JSON_BODY_MAX_BYTES + 1) },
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
      // @ts-expect-error -- richiesto da undici per i corpi in streaming
      duplex: 'half',
    });
    expect(await codice(parseJsonBody(req, 256))).toBe(413);
    // Si ferma appena passa il tetto, non alla fine del corpo.
    expect(inviati).toBeLessThan(10);
  });
});
