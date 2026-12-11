// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import client from 'prom-client';

import { POSTPROD_JOB_KINDS } from '@/lib/ai/job-classes';

const register = new client.Registry();

const METRICS_APP_LABEL = process.env['METRICS_APP_LABEL'] || 'pa-webinar';
register.setDefaultLabels({ app: METRICS_APP_LABEL });

export { METRICS_APP_LABEL };

client.collectDefaultMetrics({ register });

export const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

export const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'] as const,
  registers: [register],
});

export const activeEventsGauge = new client.Gauge({
  name: 'eventi_active_events',
  help: 'Number of currently LIVE events',
  registers: [register],
});

export const totalRegistrationsGauge = new client.Gauge({
  name: 'eventi_registrations_total',
  help: 'Total registrations across all events',
  registers: [register],
});

export const totalEventsGauge = new client.Gauge({
  name: 'eventi_events_total',
  help: 'Total events by status',
  labelNames: ['status'] as const,
  registers: [register],
});

export const questionsTotal = new client.Counter({
  name: 'eventi_questions_total',
  help: 'Total Q&A questions submitted',
  registers: [register],
});

// ── Chat ─────────────────────────────────────────────────────
//
// The in-app chat (Postgres + Redis pub/sub + SSE) has two metrics
// worth watching on a live event: the rate of submitted messages
// and the number of SSE subscribers currently connected to this
// pod. The latter is what drives the pod's keepalive + fan-out
// cost — monitoring the gauge makes horizontal scaling decisions
// easy ("300 SSE per pod → add a replica").
export const chatMessagesTotal = new client.Counter({
  name: 'eventi_chat_messages_total',
  help: 'Total chat messages persisted (after auth + rate-limit)',
  labelNames: ['event_id'] as const,
  registers: [register],
});

export const chatSseConnectionsGauge = new client.Gauge({
  name: 'eventi_chat_sse_connections',
  help: 'Active chat SSE connections handled by this pod',
  labelNames: ['event_id'] as const,
  registers: [register],
});

export const jitsiTokensIssued = new client.Counter({
  name: 'eventi_jitsi_tokens_issued_total',
  help: 'Total Jitsi JWT tokens issued',
  labelNames: ['role'] as const,
  registers: [register],
});

export const jvbParticipantsGauge = new client.Gauge({
  name: 'eventi_jvb_participants',
  help: 'Current number of JVB participants',
  registers: [register],
});

export const jvbConferencesGauge = new client.Gauge({
  name: 'eventi_jvb_conferences',
  help: 'Current number of active JVB conferences',
  registers: [register],
});

export const jvbStressLevelGauge = new client.Gauge({
  name: 'eventi_jvb_stress_level',
  help: 'Current JVB stress level (0.0 - 1.0)',
  registers: [register],
});

// Octo (cascaded bridges). When a conference is spread across multiple
// JVB pods these gauges reflect the inter-bridge relay traffic. Value 0
// with octo disabled is indistinguishable from octo-enabled-but-idle.
export const jvbOctoConferencesGauge = new client.Gauge({
  name: 'eventi_jvb_octo_conferences',
  help: 'Number of conferences this JVB is participating in via Octo relay',
  registers: [register],
});

export const jvbOctoEndpointsGauge = new client.Gauge({
  name: 'eventi_jvb_octo_endpoints',
  help: 'Number of remote endpoints this JVB is forwarding from peer bridges',
  registers: [register],
});

export const jvbOctoSendBitrateGauge = new client.Gauge({
  name: 'eventi_jvb_octo_send_bitrate_bps',
  help: 'Outbound bitrate of Octo relay traffic (bytes per second)',
  registers: [register],
});

export const jvbOctoReceiveBitrateGauge = new client.Gauge({
  name: 'eventi_jvb_octo_receive_bitrate_bps',
  help: 'Inbound bitrate of Octo relay traffic (bytes per second)',
  registers: [register],
});

export const jvbScalingEventsTotal = new client.Counter({
  name: 'eventi_jvb_scaling_events_total',
  help: 'Total JVB scaling events',
  labelNames: ['direction'] as const,
  registers: [register],
});

export const eventParticipantsHistogram = new client.Histogram({
  name: 'eventi_event_participants_total',
  help: 'Number of participants per event at end',
  buckets: [5, 10, 25, 50, 100, 150, 200, 300],
  registers: [register],
});

export const eventDurationHistogram = new client.Histogram({
  name: 'eventi_event_duration_seconds',
  help: 'Duration of events in seconds',
  buckets: [300, 900, 1800, 3600, 5400, 7200, 10800],
  registers: [register],
});

// ── Postprod AI pipeline ─────────────────────────────────────
//
// Metriche emesse solo quando la pipeline AI è abilitata e in uso. I
// gauge restano a 0 quando il chart è installato ma `aiPipelineEnabled`
// è false (graceful degradation: nessun rumore in Prometheus). Tutti i
// counter/histogram sono lazy-incremented dagli endpoint
// `/api/internal/postprod-*` e dal cron reclaim/retention.

// Stato della coda — gauge popolato dal cron `postprod-reclaim` ogni
// minuto leggendo COUNT(*) GROUP BY status su postprod_jobs.
export const postprodJobsByStatusGauge = new client.Gauge({
  name: 'eventi_postprod_jobs_by_status',
  help: 'Number of postprod jobs by status',
  labelNames: ['status'] as const, // PENDING|CLAIMED|RUNNING|DONE|FAILED
  registers: [register],
});

// Pipeline enabled? 0=off, 1=on. Read da SiteSetting.aiPipelineEnabled.
// Utile per alert "pipeline-down": se questa è 1 ma jobs_by_status[PENDING]
// resta alto per >15min senza CLAIMED, l'orchestrator è bloccato.
export const postprodPipelineEnabledGauge = new client.Gauge({
  name: 'eventi_postprod_pipeline_enabled',
  help: 'Whether the postprod AI pipeline is enabled (1) or off (0)',
  registers: [register],
});

// Counter per kind+terminal-status (DONE o FAILED). Permette il
// classic SLO ratio: rate(eventi_postprod_jobs_completed_total{status="DONE"}[1h])
// / rate(eventi_postprod_jobs_completed_total[1h]) >= 0.95.
export const postprodJobsCompletedTotal = new client.Counter({
  name: 'eventi_postprod_jobs_completed_total',
  help: 'Total postprod jobs that reached a terminal status',
  labelNames: ['kind', 'status'] as const, // kind: TRANSCRIBE|SUMMARIZE|TRANSLATE|SUBTITLE; status: DONE|FAILED
  registers: [register],
});
// The FAILED series exist from the start: `increase()` does not count the
// step from no series to the first failure, and the alert reads it.
for (const kind of POSTPROD_JOB_KINDS) postprodJobsCompletedTotal.labels(kind, 'FAILED').inc(0);

// Durata end-to-end per kind. Buckets espressi in secondi tarati sui
// tempi reali misurati: TRANSCRIBE 60-3600s (Whisper x4-realtime su
// A100), SUMMARIZE 5-120s, TRANSLATE 10-180s per lingua.
export const postprodJobDurationSeconds = new client.Histogram({
  name: 'eventi_postprod_job_duration_seconds',
  help: 'Duration of postprod jobs from claim to terminal status',
  labelNames: ['kind'] as const,
  buckets: [5, 15, 60, 180, 600, 1800, 3600, 7200],
  registers: [register],
});

// Tentativi falliti prima del successo (counter). Alta media indica
// instabilità del worker / GPU node che fatica a partire.
export const postprodJobAttemptsTotal = new client.Counter({
  name: 'eventi_postprod_job_attempts_total',
  help: 'Total claim attempts on postprod jobs (cumulative across retries)',
  labelNames: ['kind'] as const,
  registers: [register],
});

// Artefatti prodotti. Una riga ogni POST /postprod-artifact che va
// in DB con successo. Permette di tracciare il fan-out multilingua
// (es. 1 evento → 1 TRANSCRIBE → N TRANSLATION per lingua).
export const postprodArtifactsTotal = new client.Counter({
  name: 'eventi_postprod_artifacts_total',
  help: 'Total artifacts registered by postprod workers',
  labelNames: ['type', 'language'] as const, // language: '' for type-agnostic (TRANSCRIPT_JSON)
  registers: [register],
});

// Bytes complessivi scritti su storage. Aiuta a stimare i costi blob.
export const postprodArtifactBytesTotal = new client.Counter({
  name: 'eventi_postprod_artifact_bytes_total',
  help: 'Total bytes written across postprod artifacts',
  labelNames: ['type'] as const,
  registers: [register],
});

// How long the oldest runnable job has been waiting: PENDING, due, and with
// its dependency done. Recomputed from the database on each scrape, so every
// replica reports the same value.
export const postprodOldestPendingSeconds = new client.Gauge({
  name: 'eventi_postprod_oldest_pending_seconds',
  help: 'Seconds the oldest runnable post-production job has waited since it was due; 0 when none waits',
  registers: [register],
});

// The email outbox, recomputed from the database on each scrape.
export const emailOutboxPendingGauge = new client.Gauge({
  name: 'eventi_email_outbox_pending',
  help: 'Emails waiting in the outbox (PENDING), due or not',
  registers: [register],
});

export const emailOutboxOldestDueSeconds = new client.Gauge({
  name: 'eventi_email_outbox_oldest_due_seconds',
  help: 'Seconds the oldest due email has waited past its next attempt; 0 when none is due',
  registers: [register],
});

export const emailOutboxFailedGauge = new client.Gauge({
  name: 'eventi_email_outbox_failed',
  help: 'Emails the outbox gave up on (FAILED) and still holds',
  registers: [register],
});

// Each send attempt of the outbox job: sent, failed and retried later, or
// failed for the last time. Every series exists from the start.
export const emailOutboxAttemptsTotal = new client.Counter({
  name: 'eventi_email_outbox_attempts_total',
  help: 'Send attempts of the email outbox, by outcome (sent, retry, gave_up)',
  labelNames: ['outcome'] as const,
  registers: [register],
});
for (const outcome of ['sent', 'retry', 'gave_up']) emailOutboxAttemptsTotal.labels(outcome).inc(0);

// Object storage calls that failed, counted by the provider wrapper in
// lib/storage/index.ts. Per pod: sum across replicas.
export const storageErrorsTotal = new client.Counter({
  name: 'eventi_storage_errors_total',
  help: 'Object storage operations that failed',
  labelNames: ['domain', 'operation'] as const,
  registers: [register],
});

export { register };

export async function getAppProcessMetrics(): Promise<{
  cpuUsagePercent: number | null;
  memoryUsedMB: number | null;
  heapUsedMB: number | null;
  eventLoopLagMs: number | null;
  uptimeHours: number | null;
}> {
  try {
    const metrics = await register.getMetricsAsJSON();

    const findGaugeValue = (name: string, labels?: Record<string, string>): number | null => {
      const metric = metrics.find(m => m.name === name);
      if (!metric || !('values' in metric)) return null;
      const values = (metric as { values: { value: number; labels: Record<string, string> }[] }).values;
      if (labels) {
        const entry = values.find(v =>
          Object.entries(labels).every(([k, val]) => v.labels[k] === val),
        );
        return entry?.value ?? null;
      }
      return values[0]?.value ?? null;
    };

    const cpuSeconds = findGaugeValue('process_cpu_seconds_total');
    const startTime = findGaugeValue('process_start_time_seconds');
    const nowSec = Date.now() / 1000;
    let cpuPercent: number | null = null;
    if (cpuSeconds !== null && startTime !== null) {
      const elapsed = nowSec - startTime;
      cpuPercent = elapsed > 0 ? Math.round((cpuSeconds / elapsed) * 10000) / 100 : null;
    }

    const rssBytes = findGaugeValue('process_resident_memory_bytes');
    const heapBytes = findGaugeValue('nodejs_heap_size_used_bytes');
    const elLag = findGaugeValue('nodejs_eventloop_lag_seconds');

    let uptimeHours: number | null = null;
    if (startTime !== null) {
      uptimeHours = Math.round(((nowSec - startTime) / 3600) * 10) / 10;
    }

    return {
      cpuUsagePercent: cpuPercent,
      memoryUsedMB: rssBytes !== null ? Math.round(rssBytes / 1048576) : null,
      heapUsedMB: heapBytes !== null ? Math.round(heapBytes / 1048576) : null,
      eventLoopLagMs: elLag !== null ? Math.round(elLag * 1000 * 100) / 100 : null,
      uptimeHours,
    };
  } catch {
    return { cpuUsagePercent: null, memoryUsedMB: null, heapUsedMB: null, eventLoopLagMs: null, uptimeHours: null };
  }
}
