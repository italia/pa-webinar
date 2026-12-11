// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { NextRequest } from 'next/server';
import { NextRequest as Request } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET } from './route';

/** The avatar route draws initials and contacts no one. */

const get = (query: string) =>
  GET(new Request(`http://localhost:3000/api/avatar?${query}`) as NextRequest);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /api/avatar', () => {
  it('answers the initials as an SVG image', async () => {
    const res = await get('name=Anna%20Bianchi&size=64');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    const svg = await res.text();
    expect(svg).toContain('>AB<');
    expect(svg).toContain('width="64"');
  });

  it('makes no outbound request, even for the parameters of older links', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const md5 = '0123456789abcdef0123456789abcdef';
    const res = await get(`name=Anna&gh=${md5}&g=anything`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<svg');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
