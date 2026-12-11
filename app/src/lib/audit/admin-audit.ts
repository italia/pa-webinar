// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { createHash } from 'crypto';

import { jwtVerify } from 'jose';

import { prisma } from '@/lib/db';
import { getClientIp } from '@/lib/rate-limit';
import { tryGetAppSecret } from '@/lib/auth/app-secret';

/**
 * Append-only audit log for privileged admin actions. Every mutating
 * admin handler should call this so we can answer "who did what and
 * when" without depending on application logs (which rotate). Read-
 * only listings (GET /events, GET /registrations, ...) are explicitly
 * NOT recorded — that would explode the table without adding much
 * accountability beyond the access logs.
 *
 * Failures here are swallowed: an audit-log write must NOT block or
 * roll back the operation it accompanies. We surface the error in the
 * server log so it's still discoverable.
 */
export interface LogAdminActionInput {
  /**
   * The request that caused the action, for IP and user agent. Absent for an
   * action of the platform itself (a cron job, the AI pipeline): then `actor`
   * names it and the row has no network data.
   */
  request?: Request;
  action: string; // e.g. EVENT_CREATE, EVENT_UPDATE, RECORDING_DELETE
  target?: string | null;
  details?: Record<string, unknown> | null;
  /**
   * Chi agisce, quando la richiesta non lo porta ancora: all'accesso il
   * cookie della nuova sessione non c'e', e quello in arrivo puo' essere di
   * qualcun altro che ha usato lo stesso browser.
   */
  actor?: string;
  /**
   * The moderator seat, for an action taken through a moderator link
   * (`moderatorSeatActor`). It is the actor when the request carries no staff
   * session; with one, the staff account stays the actor and the seat goes
   * into the details, because staff pages also act through the link.
   */
  seat?: string;
}

/**
 * Chi ha agito. L'amministrazione dell'istanza e' una chiave condivisa, senza
 * persone: si registra un prefisso SHA-256 del cookie, che resta uguale per lo
 * stesso browser senza conservare nulla del token. L'organizzatore invece e'
 * un account (ADR-014), e si registra quello — `organizer:<id>` — cosi' «chi
 * ha fatto cosa» ha una risposta anche dopo i rinnovi della sessione, che
 * cambiano il cookie.
 */
async function deriveActor(request: Request): Promise<string> {
  const cookieHeader = request.headers.get('cookie') ?? '';
  const m = /(?:^|;\s*)admin_session=([^;]+)/.exec(cookieHeader);
  const cookieValue = m?.[1] ?? '';
  if (!cookieValue) return 'unknown';
  const secret = tryGetAppSecret();
  if (secret) {
    try {
      const { payload } = await jwtVerify(cookieValue, new TextEncoder().encode(secret));
      // Gli account dello staff si registrano per nome di account; la chiave
      // dell'istanza, che non ha un titolare, con l'impronta della sessione.
      // Il prefisso viene dall'account, non dal token: dopo una nomina o un
      // declassamento il token dice ancora il ruolo di prima.
      if (typeof payload.sub === 'string') {
        const account = await prisma.staffAccount.findUnique({
          where: { id: payload.sub },
          select: { role: true },
        });
        if (account) return `${account.role === 'ADMIN' ? 'admin' : 'organizer'}:${payload.sub}`;
      }
    } catch {
      // Firma non valida o scaduta: resta l'impronta del cookie.
    }
  }
  return createHash('sha256').update(cookieValue).digest('hex').slice(0, 16);
}

export async function logAdminAction(input: LogAdminActionInput): Promise<void> {
  const { request, action, seat } = input;
  try {
    const derived = input.actor ?? (request ? await deriveActor(request) : 'unknown');
    const actorHash = seat && derived === 'unknown' ? seat : derived;
    const details = seat && actorHash !== seat ? { ...input.details, seat } : input.details;
    await prisma.adminAuditLog.create({
      data: {
        actorHash,
        action,
        target: input.target ?? null,
        ip: request ? getClientIp(request) : null,
        userAgent: request?.headers.get('user-agent') ?? null,
        details: details ? JSON.stringify(details) : null,
      },
    });
  } catch (err) {
    // Never break the user-facing operation because of audit-log
    // failure. Log the error so it shows up in the structured logs.
    console.error('[admin-audit] failed to record action', {
      action,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Actors that are the platform itself, not a person. */
export const SYSTEM_ACTOR = {
  cleanup: 'system:cleanup',
  postprod: 'system:postprod-worker',
} as const;

/** The instance key has no holder: failed attempts are recorded under this. */
export const INSTANCE_KEY_ACTOR = 'instance-key';

/**
 * Failed instance-key sign-ins need no authentication, so their rows are
 * bounded per replica and per minute. The first failure from each address
 * gets its own row, for up to this many addresses; every other failure of
 * that minute is counted in one summary row (`reason: over_limit`), written
 * at the first one and updated with the count as more arrive, so the count
 * survives a restart and does not wait for later traffic.
 */
const SIGN_IN_FAILURE_ADDRESSES_PER_MINUTE = 100;

interface SignInFailureWindow {
  start: number;
  addresses: Set<string>;
  overflow: number;
  overflowRowId: string | null;
  writes: Promise<void>;
}

const newWindow = (start: number): SignInFailureWindow => ({
  start,
  addresses: new Set(),
  overflow: 0,
  overflowRowId: null,
  writes: Promise.resolve(),
});

let signInFailures = newWindow(0);

/** For tests: start from an empty minute. */
export function resetSignInFailureBudget(): void {
  signInFailures = newWindow(0);
}

async function writeOverflow(window: SignInFailureWindow, count: number): Promise<void> {
  const details = JSON.stringify({ reason: 'over_limit', count, since: new Date(window.start).toISOString() });
  try {
    if (window.overflowRowId) {
      await prisma.adminAuditLog.update({ where: { id: window.overflowRowId }, data: { details } });
    } else {
      const row = await prisma.adminAuditLog.create({
        data: { actorHash: INSTANCE_KEY_ACTOR, action: 'ADMIN_LOGIN_FAILED', target: null, ip: null, userAgent: null, details },
        select: { id: true },
      });
      window.overflowRowId = row.id;
    }
  } catch (err) {
    console.error('[admin-audit] failed to record sign-in failures over the limit', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function logInstanceKeyFailure(request: Request, reason: string): Promise<void> {
  const now = Date.now();
  if (now - signInFailures.start >= 60_000) signInFailures = newWindow(now);
  const window = signInFailures;
  const address = getClientIp(request);
  if (!window.addresses.has(address) && window.addresses.size < SIGN_IN_FAILURE_ADDRESSES_PER_MINUTE) {
    window.addresses.add(address);
    await logAdminAction({ request, action: 'ADMIN_LOGIN_FAILED', actor: INSTANCE_KEY_ACTOR, details: { reason } });
    return;
  }
  window.overflow += 1;
  const count = window.overflow;
  // One write at a time, so the row is created once and its count only grows.
  window.writes = window.writes.then(() => writeOverflow(window, count));
  await window.writes;
}

/**
 * The actor for an action taken through a moderator link: the seat, never the
 * token. The primary link is shared by the whole team, so it names no person;
 * a per-person grant is named by its row id.
 */
export function moderatorSeatActor(seat: { isPrimaryShared: boolean; grantId: string | null }): string {
  if (seat.isPrimaryShared || !seat.grantId) return 'moderator:primary';
  return `moderator:grant:${seat.grantId}`;
}

/**
 * The fields among `keys` whose value differs between `before` and `after`,
 * as `{ field: { from, to } }`. Only plain values (flags, enums, dates as
 * ISO strings) belong here: never a text written by a person.
 */
export function changedFields<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
  keys: ReadonlyArray<keyof T & string>,
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const plain = (v: unknown) => (v instanceof Date ? v.toISOString() : v ?? null);
  for (const key of keys) {
    if (!(key in after)) continue;
    const from = plain(before[key]);
    const to = plain(after[key]);
    if (from !== to) out[key] = { from, to };
  }
  return out;
}

/**
 * One row for a retention run that removed or scrubbed something, with the
 * counts only. A run that touched nothing leaves no row, so the register
 * does not fill with empty runs.
 */
export async function logRetentionPurge(
  action: 'RETENTION_PURGE' | 'AI_RETENTION_PURGE',
  counts: Record<string, number>,
): Promise<void> {
  const touched = Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
  if (Object.keys(touched).length === 0) return;
  await logAdminAction({ action, actor: SYSTEM_ACTOR.cleanup, details: touched });
}

/**
 * The life of an AI job in the register: claimed by a worker, finished,
 * failed. `details` carries plain facts (kind, attempt, the model and its
 * version), never the text the job worked on.
 */
export async function logPostprodJob(
  action: 'POSTPROD_JOB_STARTED' | 'POSTPROD_JOB_DONE' | 'POSTPROD_JOB_FAILED',
  job: { id: string; kind: string; recordingId?: string | null; eventId?: string | null },
  details: Record<string, unknown> = {},
): Promise<void> {
  await logAdminAction({
    action,
    actor: SYSTEM_ACTOR.postprod,
    target: job.id,
    details: {
      kind: job.kind,
      ...(job.recordingId && { recordingId: job.recordingId }),
      ...(job.eventId && { eventId: job.eventId }),
      ...details,
    },
  });
}
