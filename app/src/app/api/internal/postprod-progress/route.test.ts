// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Il resoconto dell'evento ha regole sue per la chiusura (lib/report/job);
 * gli altri lavori seguono quelle di sempre.
 */
const m = vi.hoisted(() => ({
  job: vi.fn(),
  aggiorna: vi.fn(),
  registrazione: vi.fn(),
  impostazioni: vi.fn(async () => ({ aiJobMaxAttempts: 2 })),
  resoconto: vi.fn(),
  audit: vi.fn(async () => ({})),
}));
vi.mock('@/lib/auth/cron', () => ({ assertCronApiKey: vi.fn() }));
vi.mock('@/lib/report/job', () => ({ avanzamentoLavoroEvento: m.resoconto }));
const riconcilia = vi.hoisted(() => vi.fn(async () => ({ avviata: false, lingue: [] })));
vi.mock('@/lib/text-translation/auto', () => ({ riconciliaTraduzioni: riconcilia }));
vi.mock('@/lib/db', () => ({
  prisma: {
    postprodJob: { findUnique: m.job, update: m.aggiorna },
    recording: { update: m.registrazione },
    siteSetting: { findUnique: m.impostazioni },
    adminAuditLog: { create: m.audit },
  },
}));

import { POST } from './route';

const JOB = '11111111-2222-4333-8444-555555555555';
const avanza = (body: unknown) =>
  POST(
    new Request('http://x/api/internal/postprod-progress', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jobId: JOB, ...(body as object) }),
    }) as never,
    { params: Promise.resolve({}) } as never,
  );
const lavoro = (extra: object) => ({
  id: JOB,
  kind: 'REPORT',
  status: 'RUNNING',
  attempts: 1,
  startedAt: null,
  recordingId: null,
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/internal/postprod-progress', () => {
  it('il resoconto risponde con le sue regole, senza i dettagli interni', async () => {
    m.job.mockResolvedValue(lavoro({}));
    m.resoconto.mockResolvedValueOnce({ status: 'DONE', chiusoOra: true });
    const res = await avanza({ status: 'FAILED', error: 'x', workerId: 'w1', attempt: 1 });
    expect(await res.json()).toEqual({ ok: true, status: 'DONE' });
    expect(m.resoconto.mock.calls[0]![1]).toMatchObject({ status: 'FAILED', workerId: 'w1', attempt: 1 });
    expect(m.resoconto.mock.calls[0]![2]).toMatchObject({ ritardoMs: 30_000 });
    expect(m.aggiorna).not.toHaveBeenCalled();
  });

  it('la traduzione dei testi dell\'evento segue le stesse regole del resoconto', async () => {
    m.job.mockResolvedValue(lavoro({ kind: 'TRANSLATE_TEXT' }));
    m.resoconto.mockResolvedValueOnce({ status: 'RUNNING' });
    const res = await avanza({ status: 'DONE', attempt: 1 });
    expect(await res.json()).toEqual({ ok: true, status: 'RUNNING' });
    expect(m.resoconto).toHaveBeenCalledTimes(1);
    // Un DONE del worker non chiude il lavoro: lo chiude solo la consegna.
    expect(m.aggiorna).not.toHaveBeenCalled();
  });

  it('una traduzione dei testi fallita del tutto fa guardare di nuovo le lingue dell evento', async () => {
    m.job.mockResolvedValue(lavoro({ kind: 'TRANSLATE_TEXT', eventId: 'ev-1' }));
    m.resoconto.mockResolvedValueOnce({ status: 'FAILED', chiusoOra: true });
    await avanza({ status: 'FAILED', error: 'x', attempt: 1 });
    expect(riconcilia).toHaveBeenCalledWith('ev-1', expect.objectContaining({ dopoConsegna: true }));
    // Un tentativo che torna in coda, o un resoconto fallito, no.
    riconcilia.mockClear();
    m.resoconto.mockResolvedValueOnce({ status: 'PENDING' });
    await avanza({ status: 'FAILED', error: 'x', attempt: 1 });
    m.job.mockResolvedValue(lavoro({ eventId: 'ev-1' }));
    m.resoconto.mockResolvedValueOnce({ status: 'FAILED', chiusoOra: true });
    await avanza({ status: 'FAILED', error: 'x', attempt: 1 });
    expect(riconcilia).not.toHaveBeenCalled();
  });

  it('a failure that no retry can fix closes the job at the first attempt', async () => {
    m.job.mockResolvedValue(lavoro({ kind: 'SUMMARIZE', recordingId: 'rec-1', attempts: 1 }));
    await avanza({ status: 'FAILED', error: 'llmBaseUrl points outside', retryable: false });
    expect(m.aggiorna.mock.calls[0]![0].data).toMatchObject({ status: 'FAILED' });
    expect(m.impostazioni).not.toHaveBeenCalled();
    // Event jobs follow their own rules, with no attempts left.
    m.job.mockResolvedValue(lavoro({ attempts: 1 }));
    m.resoconto.mockResolvedValueOnce({ status: 'FAILED', chiusoOra: true });
    await avanza({ status: 'FAILED', error: 'x', attempt: 1, retryable: false });
    expect(await m.resoconto.mock.calls[0]![2].tentativiMassimi()).toBe(0);
    // Without the flag the usual retries apply.
    vi.clearAllMocks();
    m.job.mockResolvedValue(lavoro({ kind: 'SUMMARIZE', recordingId: 'rec-1', attempts: 1 }));
    await avanza({ status: 'FAILED', error: 'x' });
    expect(m.aggiorna.mock.calls[0]![0].data).toMatchObject({ status: 'PENDING' });
  });

  it('gli altri lavori restano come prima', async () => {
    m.job.mockResolvedValue(lavoro({ kind: 'SUMMARIZE', recordingId: 'rec-1', attempts: 2 }));
    await avanza({ status: 'FAILED', error: 'x' });
    expect(m.resoconto).not.toHaveBeenCalled();
    expect(m.aggiorna.mock.calls[0]![0].data).toMatchObject({ status: 'FAILED' });
    expect(m.registrazione).toHaveBeenCalledWith({ where: { id: 'rec-1' }, data: { status: 'POSTPROD_PARTIAL' } });
  });

  describe('the audit register', () => {
    const rows = () => m.audit.mock.calls.map((c) => (c as unknown as [{ data: Record<string, unknown> }])[0].data);

    it('a failure is recorded with the attempt, never with the error text', async () => {
      m.job.mockResolvedValue(lavoro({ kind: 'SUMMARIZE', recordingId: 'rec-1' }));
      await avanza({ status: 'FAILED', error: 'prompt quoting what Anna said', attempt: 1 });
      expect(rows()).toHaveLength(1);
      expect(rows()[0]).toMatchObject({
        action: 'POSTPROD_JOB_FAILED',
        actorHash: 'system:postprod-worker',
        target: JOB,
        ip: null,
      });
      expect(JSON.parse(rows()[0]!.details as string)).toEqual({
        kind: 'SUMMARIZE',
        recordingId: 'rec-1',
        attempt: 1,
        terminal: false,
      });
      expect(JSON.stringify(rows())).not.toContain('Anna');
    });

    it('an event job that fails for good is recorded here; its success belongs to the delivery', async () => {
      m.job.mockResolvedValue(lavoro({}));
      m.resoconto.mockResolvedValueOnce({ status: 'FAILED', chiusoOra: true });
      await avanza({ status: 'FAILED', error: 'x', attempt: 1 });
      expect(rows().map((r) => r.action)).toEqual(['POSTPROD_JOB_FAILED']);

      m.audit.mockClear();
      m.job.mockResolvedValue(lavoro({ kind: 'SUMMARIZE', recordingId: 'rec-1' }));
      await avanza({ status: 'RUNNING', percent: 10, attempt: 1 });
      expect(m.audit).not.toHaveBeenCalled();
    });

    it('a DONE ping for a job the last artifact already closed adds no second outcome', async () => {
      m.job.mockResolvedValue(lavoro({ kind: 'TRANSCRIBE', recordingId: 'rec-1', status: 'DONE' }));
      await avanza({ status: 'DONE', attempt: 1 });
      expect(m.audit).not.toHaveBeenCalled();

      m.job.mockResolvedValue(lavoro({ kind: 'TRANSCRIBE', recordingId: 'rec-1', status: 'RUNNING' }));
      await avanza({ status: 'DONE', attempt: 1 });
      expect(rows().map((r) => r.action)).toEqual(['POSTPROD_JOB_DONE']);
    });
  });
});
