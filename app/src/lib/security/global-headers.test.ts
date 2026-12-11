// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { GLOBAL_HEADERS, HSTS } from './global-headers';

describe('headers on every response', () => {
  it('are HSTS for two years with subdomains, and nosniff', () => {
    expect(Object.fromEntries(GLOBAL_HEADERS.map((h) => [h.key, h.value]))).toEqual({
      'Strict-Transport-Security': HSTS,
      'X-Content-Type-Options': 'nosniff',
    });
    expect(HSTS).toMatch(/max-age=63072000/);
    expect(HSTS).toContain('includeSubDomains');
  });

  it('are applied by next.config.ts to every path, and the middleware sends the same HSTS', () => {
    const config = readFileSync(path.join(__dirname, '../../../next.config.ts'), 'utf8');
    expect(config).toMatch(/source: '\/:path\*', headers: \[\.\.\.GLOBAL_HEADERS\]/);
    const middleware = readFileSync(path.join(__dirname, '../../middleware.ts'), 'utf8');
    expect(middleware).toContain(
      "response.headers.set('Strict-Transport-Security', HSTS)"
    );
  });
});
