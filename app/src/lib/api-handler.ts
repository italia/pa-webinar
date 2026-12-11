// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { type NextRequest } from 'next/server';

import { appBaseUrl } from './env';
import { AppError, errorResponse } from './errors';
import { httpRequestDuration, httpRequestsTotal } from './metrics';
import { API_JSON_CSP } from './security/global-headers';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RouteContext = { params: Promise<any> };
type RouteHandler = (
  request: NextRequest,
  context: RouteContext
) => Promise<Response>;

/**
 * `GET /api/events/{slug}/registrations/{accessToken}` porta il token di
 * accesso dell'iscritto come segmento del percorso: una credenziale non deve
 * arrivare né al log né all'etichetta `route` delle metriche. `enter` e
 * `resend` sono le rotte sorelle a nome fisso e restano leggibili.
 */
const REGISTRATION_TOKEN_PATH =
  /^(\/api\/events\/[^/]+\/registrations\/)(?!(?:enter|resend)\/?$)[^/]+(\/?)$/;

export function redactPath(pathname: string): string {
  return pathname.replace(REGISTRATION_TOKEN_PATH, '$1:token$2');
}

export function normalizeRoute(pathname: string): string {
  return pathname
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;

function crossSite(): AppError {
  return new AppError('Request from another site refused', 403, 'CROSS_SITE_REQUEST');
}

/**
 * Whether `origin` is the portal's: the origin of `NEXT_PUBLIC_APP_URL`, or
 * the host the request was sent to. A page on another site cannot choose the
 * `Host` of the requests it makes the browser send to the portal.
 */
function isOwnOrigin(origin: string, request: Request): boolean {
  const app = appBaseUrl();
  if (app?.origin === origin) return true;
  const host = request.headers.get('host');
  if (!host) return false;
  try {
    const url = new URL(origin);
    // A portal served over https takes nothing from a plain-http page, even
    // on its own host: that page could be anyone's on the way. A loopback
    // address (a port-forward to the pod) is no one else's.
    if (app?.protocol === 'https:' && url.protocol !== 'https:' && !LOOPBACK.test(url.hostname)) {
      return false;
    }
    return url.host === host.toLowerCase();
  } catch {
    // "null", sent by sandboxed frames and opaque origins.
    return false;
  }
}

/**
 * Refuses a request that changes state when a browser says another site made
 * it: `Sec-Fetch-Site: cross-site`, or an `Origin` that is not the portal's.
 * A request without `Origin` passes: browsers send it on every such request,
 * while servers (webhooks, the recorder, the post-production worker, the
 * scheduled jobs) do not, and authenticate with headers.
 */
export function refuseCrossSite(request: Request): void {
  if (!MUTATING_METHODS.has(request.method)) return;
  if (request.headers.get('sec-fetch-site') === 'cross-site') throw crossSite();
  const origin = request.headers.get('origin');
  if (origin !== null && !isOwnOrigin(origin, request)) throw crossSite();
}

export function withErrorHandling(handler: RouteHandler): RouteHandler {
  return async (request, context) => {
    const start = Date.now();
    let response: Response;
    let previsto = false;
    try {
      refuseCrossSite(request);
      response = await handler(request, context);
    } catch (error) {
      response = errorResponse(error);
      previsto = error instanceof AppError && error.expected === true;
    }
    // A JSON body loads nothing and is framed by nobody. Other responses (a
    // file, a stream, a redirect) keep the headers their route chose.
    if (
      response.headers.get('content-type')?.startsWith('application/json') &&
      !response.headers.has('content-security-policy')
    ) {
      response.headers.set('Content-Security-Policy', API_JSON_CSP);
    }
    const duration = Date.now() - start;
    const url = new URL(request.url);
    const path = redactPath(url.pathname);
    const route = normalizeRoute(path);
    const statusCode = String(response.status);

    httpRequestDuration.observe(
      { method: request.method, route, status_code: statusCode },
      duration / 1000,
    );
    httpRequestsTotal.inc({ method: request.method, route, status_code: statusCode });

    console.log(
      JSON.stringify({
        // Un 5xx previsto dalla configurazione (AppError.expected) non e' un
        // guasto da allarme: resta `warn`, come i 4xx.
        level:
          response.status >= 500 && !previsto
            ? 'error'
            : response.status >= 400
              ? 'warn'
              : 'info',
        method: request.method,
        path,
        status: response.status,
        duration_ms: duration,
      }),
    );
    return response;
  };
}

/**
 * Il corpo JSON più grande che una rotta legge: 10 MiB, il limite che
 * l'ingress applicava a ogni richiesta prima di salire per i file caricati
 * attraverso il portale (`proxy-body-size` in infra/helm/pa-webinar/
 * values.yaml). Il limite più alto serve solo ai caricamenti multipart, che
 * controllano da sé la propria dimensione; senza questo tetto qualunque rotta
 * JSON pubblica leggerebbe e interpreterebbe in memoria un corpo grande quanto
 * il limite dell'ingress.
 */
export const JSON_BODY_MAX_BYTES = 10 * 1024 * 1024;

function bodyTooLarge(): AppError {
  return new AppError('Request body too large', 413, 'PAYLOAD_TOO_LARGE');
}

/**
 * Legge il corpo fermandosi appena supera `maxBytes`: non lo tiene mai tutto.
 * Vale anche senza Content-Length (corpo a pezzi): conta i byte mentre
 * arrivano. Oltre il tetto, 413.
 */
export async function readBodyBytes(request: Request, maxBytes: number): Promise<Uint8Array> {
  const dichiarati = Number(request.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(dichiarati) && dichiarati > maxBytes) throw bodyTooLarge();
  if (!request.body) return new Uint8Array(await request.arrayBuffer());
  const reader = request.body.getReader();
  const parti: Uint8Array[] = [];
  let letti = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    letti += value.byteLength;
    if (letti > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw bodyTooLarge();
    }
    parti.push(value);
  }
  const tutto = new Uint8Array(letti);
  let posizione = 0;
  for (const parte of parti) {
    tutto.set(parte, posizione);
    posizione += parte.byteLength;
  }
  return tutto;
}

/**
 * Whether the request declares a JSON body (`application/json`, or a type
 * ending in `+json`). A form or a `text/plain` body is what a page on another
 * site can make a browser send without asking the portal first.
 */
export function declaresJson(request: Request): boolean {
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return type === 'application/json' || /^application\/[a-z0-9.+-]+\+json$/.test(type);
}

/**
 * Il corpo JSON della richiesta, o un errore 400 se non è JSON. Un corpo oltre
 * `maxBytes` riceve 413 prima di essere letto per intero: dal Content-Length
 * quando c'è, contando i byte mentre arrivano quando manca. A request that does
 * not declare a JSON body gets 415 before it is read.
 */
export async function parseJsonBody(
  request: Request,
  maxBytes: number = JSON_BODY_MAX_BYTES,
): Promise<unknown> {
  if (!declaresJson(request)) {
    throw new AppError('Content-Type must be application/json', 415, 'UNSUPPORTED_MEDIA_TYPE');
  }
  let testo: string;
  try {
    testo = new TextDecoder().decode(await readBodyBytes(request, maxBytes));
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('Invalid JSON body', 400, 'INVALID_BODY');
  }
  try {
    return JSON.parse(testo);
  } catch {
    throw new AppError('Invalid JSON body', 400, 'INVALID_BODY');
  }
}
