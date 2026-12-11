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
  keyRotation: 'system:pii-key-rotation',
} as const;

/** The instance key has no holder: failed attempts are recorded under this. */
export const INSTANCE_KEY_ACTOR = 'instance-key';

/**
 * Failed instance-key sign-ins need no authentication, so what they write is
 * bounded by sources and time, not by requests. In each minute, each replica
 * counts the failures of each source (an IPv4 address, or an IPv6 /64, since
 * one host can rotate addresses inside it) for up to this many sources, and
 * those of any further source in one summary row without an address
 * (`reason: over_limit`). One writer per replica stores the counts, one row
 * at a time: a new row at once, later counts every few seconds. The sign-in
 * does not wait for it. When a write fails, the round stops and the next one
 * waits longer, up to a minute; a count still unwritten ten minutes after its
 * minute began is dropped. The counts of the last seconds before a replica
 * stops may be missing.
 */
const SIGN_IN_FAILURE_SOURCES_PER_MINUTE = 100;
const SIGN_IN_FAILURE_FLUSH_MS = 5_000;
const SIGN_IN_FAILURE_MAX_RETRY_MS = 60_000;
const SIGN_IN_FAILURE_MAX_AGE_MS = 10 * 60_000;

interface FailureRow {
  since: number;
  count: number;
  written: number;
  rowId: string | null;
  ip: string | null;
  userAgent: string | null;
  reason: string;
}

interface SignInFailureWindow {
  start: number;
  sources: Map<string, FailureRow>;
  overflow: FailureRow | null;
}

let signInFailures: SignInFailureWindow = { start: 0, sources: new Map(), overflow: null };
const dirtyRows = new Set<FailureRow>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing: Promise<boolean> | null = null;
/** The wait before the next round: longer after each failed round. */
let retryDelay = SIGN_IN_FAILURE_FLUSH_MS;

/** For tests: start from an empty minute. */
export function resetSignInFailureBudget(): void {
  signInFailures = { start: 0, sources: new Map(), overflow: null };
  dirtyRows.clear();
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  retryDelay = SIGN_IN_FAILURE_FLUSH_MS;
}

/** The source a failure is counted under: IPv4 as is, IPv6 by its /64. */
export function failureSource(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail !== undefined && tail !== '' ? tail.split(':') : [];
  const groups = [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** Writes one row; false when the write failed. */
async function writeFailureRow(row: FailureRow): Promise<boolean> {
  const count = row.count;
  const details = JSON.stringify({ reason: row.reason, count, since: new Date(row.since).toISOString() });
  try {
    if (row.rowId) {
      await prisma.adminAuditLog.update({ where: { id: row.rowId }, data: { details } });
    } else {
      const created = await prisma.adminAuditLog.create({
        data: {
          actorHash: INSTANCE_KEY_ACTOR,
          action: 'ADMIN_LOGIN_FAILED',
          target: null,
          ip: row.ip,
          userAgent: row.userAgent,
          details,
        },
        select: { id: true },
      });
      row.rowId = created.id;
    }
    row.written = count;
    return true;
  } catch {
    return false;
  }
}

/** One round over the pending rows; false when a write failed. */
async function flushRound(): Promise<boolean> {
  let dropped = 0;
  for (const row of [...dirtyRows]) {
    dirtyRows.delete(row);
    if (row.written >= row.count) continue;
    if (Date.now() - row.since > SIGN_IN_FAILURE_MAX_AGE_MS) {
      dropped += 1;
      continue;
    }
    if (!(await writeFailureRow(row))) {
      // The database is likely unreachable: keep this row and the rest for
      // a later round instead of waiting on every one of them now.
      dirtyRows.add(row);
      retryDelay = Math.min(retryDelay * 2, SIGN_IN_FAILURE_MAX_RETRY_MS);
      console.error('[admin-audit] failed to record failed sign-ins', { pending: dirtyRows.size, dropped });
      return false;
    }
  }
  retryDelay = SIGN_IN_FAILURE_FLUSH_MS;
  if (dropped > 0) console.error('[admin-audit] dropped unwritten failed sign-ins', { dropped });
  return true;
}

function startFlush(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (flushing) return;
  const round = flushRound();
  flushing = round;
  void round.then(() => {
    flushing = null;
    if (dirtyRows.size > 0) scheduleFlush();
  });
}

function scheduleFlush(): void {
  if (flushTimer || flushing) return;
  flushTimer = setTimeout(startFlush, retryDelay);
  flushTimer.unref?.();
}

/**
 * For tests: run rounds now until nothing is pending or a round fails, and
 * wait for them. A failed round leaves the rest to the timer.
 */
export async function flushSignInFailureWrites(): Promise<void> {
  for (;;) {
    if (!flushing) {
      if (dirtyRows.size === 0) break;
      startFlush();
    }
    const ok = await flushing;
    // Let the writer's own completion run before looking again.
    await Promise.resolve();
    if (!ok) break;
  }
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
}

export function logInstanceKeyFailure(request: Request, reason: string): void {
  const now = Date.now();
  if (now - signInFailures.start >= 60_000) {
    signInFailures = { start: now, sources: new Map(), overflow: null };
  }
  const window = signInFailures;
  const ip = getClientIp(request);
  const source = failureSource(ip);
  let row = window.sources.get(source);
  if (!row && window.sources.size < SIGN_IN_FAILURE_SOURCES_PER_MINUTE) {
    row = { since: window.start, count: 0, written: 0, rowId: null, ip, userAgent: request.headers.get('user-agent'), reason };
    window.sources.set(source, row);
  }
  if (!row) {
    window.overflow ??= {
      since: window.start,
      count: 0,
      written: 0,
      rowId: null,
      ip: null,
      userAgent: null,
      reason: 'over_limit',
    };
    row = window.overflow;
  }
  row.count += 1;
  dirtyRows.add(row);
  // A new row is written at once, unless the writer is waiting after a
  // failure; later counts are merged every few seconds.
  if (row.count === 1 && retryDelay === SIGN_IN_FAILURE_FLUSH_MS) startFlush();
  else scheduleFlush();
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
