// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/internal/postprod-progress
 *
 * Worker → app: push intermediate status. The body shape is
 * `progressPayloadSchema` from `lib/ai/schemas`.
 *
 * Side effects:
 *   - status=RUNNING: bumps `started_at` (first transition) and
 *     refreshes the lease so a long-running job isn't reclaimed.
 *   - status=FAILED: stores `last_error`, computes the next backoff,
 *     and either re-enqueues (attempts < max) or transitions to FAILED
 *     terminally. Mirrors EmailOutbox `nextAttemptDelayMs`. With
 *     `retryable: false` it is terminal at once.
 *   - status=DONE: marked here for convenience but the artifact
 *     register endpoint is the authoritative signal of completion;
 *     workers typically post DONE only after all artifacts are
 *     registered.
 *
 * Auth: CRON_API_KEY.
 */

import { withErrorHandling } from '@/lib/api-handler';
import { assertCronApiKey } from '@/lib/auth/cron';
import { NotFoundError } from '@/lib/errors';
import { prisma } from '@/lib/db';
import { progressPayloadSchema } from '@/lib/ai/schemas';
import { EVENT_JOB_KINDS } from '@/lib/ai/job-classes';
import { avanzamentoLavoroEvento } from '@/lib/report/job';
import { riconciliaTraduzioni } from '@/lib/text-translation/auto';
import { riapriRichiesteSenzaLavoro } from '@/lib/recording/redaction/requests';
import {
  postprodJobDurationSeconds,
  postprodJobsCompletedTotal,
} from '@/lib/metrics';
import { logPostprodJob } from '@/lib/audit/admin-audit';

export const dynamic = 'force-dynamic';

/**
 * Exponential backoff with cap. Mirrors lib/email/outbox.ts so the
 * behaviour is consistent across all queues in the project.
 *   attempt 1 → 30s
 *   attempt 2 → 2m
 *   attempt 3 → 10m
 *   attempt 4 → 30m
 *   attempt 5 → 2h (cap)
 */
function nextAttemptDelayMs(attempt: number): number {
  switch (attempt) {
    case 1:
      return 30_000;
    case 2:
      return 2 * 60_000;
    case 3:
      return 10 * 60_000;
    case 4:
      return 30 * 60_000;
    default:
      return 2 * 60 * 60_000;
  }
}

export const POST = withErrorHandling(async (request) => {
  assertCronApiKey(request);

  const body = (await request.json()) as unknown;
  const parsed = progressPayloadSchema.parse(body);

  const job = await prisma.postprodJob.findUnique({
    where: { id: parsed.jobId },
    select: {
      id: true,
      kind: true,
      status: true,
      attempts: true,
      startedAt: true,
      recordingId: true,
      eventId: true,
    },
  });
  if (!job) throw new NotFoundError('PostprodJob');

  // Fetch the cap from SiteSetting (default 5) so an operator can
  // tune retries without a code change. A failure that no retry can fix
  // (`retryable: false`) has no attempts left, for every kind of job.
  const tentativiMassimi = async () =>
    parsed.retryable === false
      ? 0
      : ((
          await prisma.siteSetting.findUnique({
            where: { id: 'singleton' },
            select: { aiJobMaxAttempts: true },
          })
        )?.aiJobMaxAttempts ?? 5);

  // I lavori dell'evento (resoconto, traduzione dei testi) hanno regole loro
  // (lib/report/job): li conclude solo la consegna, un lavoro chiuso non si
  // riapre, e vale solo il messaggio del worker che ha il lease.
  if (EVENT_JOB_KINDS.includes(job.kind)) {
    const { chiusoOra, ...risposta } = await avanzamentoLavoroEvento(job, parsed, {
      tentativiMassimi,
      ritardoMs: nextAttemptDelayMs(job.attempts),
    });
    if (chiusoOra) {
      // Event jobs close here only when they fail for good; their success is
      // the delivery, recorded by the delivery routes.
      if (risposta.status === 'FAILED') {
        await logPostprodJob('POSTPROD_JOB_FAILED', job, { attempt: job.attempts, terminal: true });
      }
      postprodJobsCompletedTotal.labels(job.kind, risposta.status).inc();
      const secs = job.startedAt ? (Date.now() - job.startedAt.getTime()) / 1000 : 0;
      if (secs > 0) postprodJobDurationSeconds.labels(job.kind).observe(secs);
      // Una traduzione dei testi fallita: se intanto il testo principale e'
      // cambiato, quello nuovo si traduce adesso (lo stesso testo no: si
      // riprova a mano, lib/text-translation/auto).
      if (job.kind === 'TRANSLATE_TEXT' && risposta.status === 'FAILED' && job.eventId) {
        await riconciliaTraduzioni(job.eventId, { request, actor: 'system', dopoConsegna: true });
      }
      // Una rimozione fallita per sempre torna allo staff, che la invia di nuovo.
      if (job.kind === 'REDACT' && risposta.status === 'FAILED') {
        await riapriRichiesteSenzaLavoro(prisma, job.id);
      }
    }
    return Response.json({ ok: true, ...risposta });
  }

  if (parsed.status === 'RUNNING') {
    await prisma.postprodJob.update({
      where: { id: job.id },
      data: {
        status: 'RUNNING',
        startedAt: job.startedAt ?? new Date(),
        // Refresh lease so we don't reclaim during a long stage.
        nextAttemptAt: new Date(Date.now() + 30 * 60_000),
      },
    });
    return Response.json({ ok: true, status: 'RUNNING' });
  }

  if (parsed.status === 'FAILED') {
    const maxAttempts = await tentativiMassimi();
    const terminal = job.attempts >= maxAttempts;

    await prisma.postprodJob.update({
      where: { id: job.id },
      data: {
        status: terminal ? 'FAILED' : 'PENDING',
        lastError: parsed.error ?? parsed.message ?? null,
        leasedAt: null,
        leasedBy: null,
        nextAttemptAt: terminal
          ? new Date()
          : new Date(Date.now() + nextAttemptDelayMs(job.attempts)),
        completedAt: terminal ? new Date() : null,
      },
    });
    // The error text stays on the job: it can quote the content it failed on.
    await logPostprodJob('POSTPROD_JOB_FAILED', job, { attempt: job.attempts, terminal });

    // I lavori dell'evento non hanno registrazione: il loro fallimento non
    // cambia lo stato di nessuna.
    if (terminal && job.recordingId) {
      // Propagate to recording status: if any job for this recording
      // is FAILED, the recording is marked PARTIAL (some artifacts
      // may still be ok) or FAILED (no artifacts produced). We pick
      // PARTIAL conservatively here; the orchestrator's reconcile
      // tick re-aggregates.
      await prisma.recording.update({
        where: { id: job.recordingId },
        data: { status: 'POSTPROD_PARTIAL' },
      });
    }
    if (terminal) {
      postprodJobsCompletedTotal.labels(job.kind, 'FAILED').inc();
      if (job.startedAt) {
        const secs = (Date.now() - job.startedAt.getTime()) / 1000;
        if (secs > 0) postprodJobDurationSeconds.labels(job.kind).observe(secs);
      }
    }

    return Response.json({ ok: true, status: terminal ? 'FAILED' : 'PENDING' });
  }

  // DONE — see route comment: workers typically signal DONE via the
  // artifact-register endpoint. We still allow the explicit ping so
  // the worker can release its lease early when there's nothing to
  // register (degenerate edge case).
  await prisma.postprodJob.update({
    where: { id: job.id },
    data: {
      status: 'DONE',
      completedAt: new Date(),
      lastError: null,
    },
  });
  // The last artifact usually closed the job already, with its model: one
  // outcome per job in the register.
  if (job.status !== 'DONE') await logPostprodJob('POSTPROD_JOB_DONE', job, { attempt: job.attempts });
  return Response.json({ ok: true, status: 'DONE' });
});
