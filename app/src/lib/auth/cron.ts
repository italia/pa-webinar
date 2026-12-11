// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { appBaseUrl } from '@/lib/env';
import { NotFoundError, UnauthorizedError } from '@/lib/errors';

import { constantTimeEqual } from './moderator';

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|.+\.localhost)$/;

function hostnameOf(value: string): string | null {
  const host = value.trim().replace(/^"|"$/g, '');
  if (!host) return null;
  try {
    // `Host: webinar.example.org.` names the same host as without the dot.
    return new URL(`http://${host}`).hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return null;
  }
}

/**
 * Every host a request names: `Host` (or the URL's), each entry of
 * `X-Forwarded-Host`, and each `host=` of `Forwarded` (RFC 7239). A proxy may
 * append to a list the client started, so no entry is trusted to be the last.
 */
function hostsOf(request: Request): string[] {
  const h = request.headers;
  const values = [
    h.get('host') ?? new URL(request.url).host,
    ...(h.get('x-forwarded-host')?.split(',') ?? []),
    ...[
      ...(h.get('forwarded') ?? '').matchAll(/(?:^|[;,\s])host=("[^"]*"|[^;,\s]*)/gi),
    ].map((m) => m[1]!),
  ];
  return values.map(hostnameOf).filter((x): x is string => x !== null);
}

/**
 * The internal routes (`/api/internal`, `/api/cron`, `/api/metrics`) answer
 * only on an internal address: the cluster's jobs and components call the
 * application's Service directly. A request gets `404`, with or without the
 * key, when it came through the ingress or names the public host:
 *
 * - `X-Real-IP` is set by ingress-nginx and Traefik on every request they
 *   forward, whatever `Host` the client sent (a request line in absolute
 *   form, another host of the Ingress), and no caller in the cluster sends it;
 * - the host of `NEXT_PUBLIC_APP_URL` in `Host`, in any entry of
 *   `X-Forwarded-Host` or in a `host=` of `Forwarded` covers the other
 *   proxies, unless the public address is on loopback (local development).
 *
 * Headers are what the check reads: behind a proxy that sets neither and
 * passes another host, only the key is left. `ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST=true`
 * turns the check off, for callers that can reach only the public address (a
 * Jitsi or Jibri on another network, an external scheduler).
 */
export function assertInternalAddress(request: Request): void {
  if (process.env.ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST === 'true') return;
  if (request.headers.has('x-real-ip')) throw new NotFoundError('Route');
  const pubblico = appBaseUrl()?.hostname.toLowerCase().replace(/\.+$/, '');
  if (!pubblico || LOOPBACK.test(pubblico)) return;
  if (hostsOf(request).includes(pubblico)) throw new NotFoundError('Route');
}

/**
 * Cron endpoints are authenticated with a shared secret passed via x-api-key.
 * We keep the contract centralized so routes and infrastructure stay aligned.
 */
export function assertCronApiKey(request: Request): void {
  assertInternalAddress(request);
  const apiKey = process.env.CRON_API_KEY;
  const providedKey = request.headers.get('x-api-key') ?? '';

  if (!apiKey || !constantTimeEqual(providedKey, apiKey)) {
    throw new UnauthorizedError();
  }
}

/**
 * `/api/metrics`: `Authorization: Bearer` with `METRICS_API_KEY`, a key that
 * reads only the metrics. Without it, the cron key as before, which also runs
 * every internal route: set `METRICS_API_KEY` so that Prometheus holds only
 * what it needs.
 */
export function assertMetricsApiKey(request: Request): void {
  assertInternalAddress(request);
  const apiKey = process.env.METRICS_API_KEY || process.env.CRON_API_KEY;
  const header = request.headers.get('authorization');
  const provided = header?.startsWith('Bearer ') ? header.slice(7) : '';
  if (!apiKey || !constantTimeEqual(provided, apiKey)) {
    throw new UnauthorizedError();
  }
}
