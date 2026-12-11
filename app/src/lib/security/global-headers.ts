// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Headers on every response of the application, pages, API and static files
 * alike (next.config.ts `headers()`). The middleware sets the page headers,
 * and runs on pages only: without these, an API response or a static file
 * would carry HSTS and `nosniff` only if the ingress added them.
 */
export const HSTS = 'max-age=63072000; includeSubDomains; preload';

export const GLOBAL_HEADERS: readonly { key: string; value: string }[] = [
  { key: 'Strict-Transport-Security', value: HSTS },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
];

/**
 * The policy of a JSON response of the API: it loads nothing and is framed
 * by nobody. A JSON body is never a document, so this costs nothing and
 * stops a response opened in a tab from running anything.
 */
export const API_JSON_CSP = "default-src 'none'; frame-ancestors 'none'";
