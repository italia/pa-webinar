// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The AI quality indicators on a real database: the machine text kept at the
 * first correction against the corrected one, and the approvals.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { qualityIndicators } from '@/lib/ai/quality';
import { encryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';

import { creaEvento, creaRegistrazione, svuotaDatabase } from './fixtures';

beforeEach(svuotaDatabase);

const HOUR = 3_600_000;

async function artifact(
  recordingId: string,
  eventId: string,
  fields: {
    type: 'TRANSCRIPT_JSON' | 'SUMMARY_MD' | 'SUMMARY_JSON' | 'SUBTITLE_VTT';
    body: string;
    machine?: string;
    certain?: boolean;
    createdAt?: Date;
    /** When the pipeline wrote the current content; null for a previous release. */
    producedAt?: Date | null;
    approvedAt?: Date;
    upgradeApprovedAt?: Date;
    language?: string;
    /** When the job that wrote the content started: by default, just before it. */
    jobStartedAt?: Date;
    jobCompletedAt?: Date;
  }
) {
  const producedAt = fields.producedAt === undefined ? new Date() : fields.producedAt;
  const jobStartedAt =
    fields.jobStartedAt ??
    new Date((producedAt ?? fields.createdAt ?? new Date()).getTime() - 60_000);
  const job = await prisma.postprodJob.create({
    data: {
      recordingId,
      kind: 'SUMMARIZE',
      payload: {},
      idempotencyKey: randomUUID(),
      status: 'DONE',
      createdAt: jobStartedAt,
      startedAt: jobStartedAt,
      completedAt: fields.jobCompletedAt ?? new Date(),
    },
  });
  const a = await prisma.postprodArtifact.create({
    data: {
      recordingId,
      jobId: job.id,
      type: fields.type,
      language: fields.language ?? 'it',
      blobKey: `postprod/${eventId}/${randomUUID()}`,
      mimeType: 'text/plain',
      inlineBody: encryptPII(fields.body),
      contentHash: randomUUID(),
      createdAt: fields.createdAt,
      producedAt,
      approvedAt: fields.approvedAt,
      upgradeApprovedAt: fields.upgradeApprovedAt,
      revisedAt: fields.machine ? new Date() : null,
    },
  });
  if (fields.machine) {
    await prisma.postprodOriginalBody.create({
      data: {
        artifactId: a.id,
        recordingId,
        eventId,
        type: fields.type,
        language: fields.language ?? 'it',
        body: encryptPII(fields.machine),
        contentHash: randomUUID(),
        certainMachineOrigin: fields.certain ?? true,
      },
    });
  }
  return a;
}

const transcript = (...segments: [string, string][]) =>
  JSON.stringify({
    segments: segments.map(([speaker, text], i) => ({
      start: i,
      end: i + 1,
      speaker,
      text,
    })),
  });

describe('qualityIndicators', () => {
  it('reads only numbers from the kept machine text, the corrections and the approvals', async () => {
    const event = await creaEvento({ status: 'ENDED' });
    const corrected = await creaRegistrazione(event.id);
    const untouched = await creaRegistrazione(event.id);
    const uncertain = await creaRegistrazione(event.id);
    const now = Date.now();

    // Corrected: one word of eight changed, one segment of two reassigned.
    await artifact(corrected.id, event.id, {
      type: 'TRANSCRIPT_JSON',
      body: transcript(
        ['SPEAKER_00', 'buongiorno a tutti quanti'],
        ['SPEAKER_01', 'parliamo di intelligenza artificiale']
      ),
      machine: transcript(
        ['SPEAKER_00', 'buongiorno a tutti quanti'],
        ['SPEAKER_00', 'parliamo di intelligenza artificale']
      ),
    });
    // Produced and never corrected: counted as produced, not as error-free.
    await artifact(untouched.id, event.id, {
      type: 'TRANSCRIPT_JSON',
      body: transcript(['SPEAKER_00', 'ciao']),
    });
    // Corrected before the machine text was kept: its origin is uncertain, left out.
    await artifact(uncertain.id, event.id, {
      type: 'TRANSCRIPT_JSON',
      body: transcript(['SPEAKER_00', 'testo corretto']),
      machine: transcript(['SPEAKER_00', 'testo tutto diverso']),
      certain: false,
    });
    // Summaries. Corrected in the editor, which saves the structured summary:
    // two words of five changed, the Markdown left as it was.
    await artifact(corrected.id, event.id, { type: 'SUMMARY_MD', body: 'Sintesi' });
    await artifact(corrected.id, event.id, {
      type: 'SUMMARY_JSON',
      body: '{"overall_summary":"Il webinar ha presentato tutto"}',
      machine: '{"overall_summary":"Il seminario ha presentato niente"}',
    });
    // Saved without a change: not a corrected summary.
    await artifact(uncertain.id, event.id, {
      type: 'SUMMARY_MD',
      body: 'Testo giusto',
      machine: 'Testo giusto',
    });
    await artifact(uncertain.id, event.id, {
      type: 'SUMMARY_JSON',
      body: '{"overall_summary":"Testo giusto"}',
      machine: '{"overall_summary":"Testo giusto"}',
    });
    // Only the Markdown changed by hand: one word of three.
    await artifact(untouched.id, event.id, {
      type: 'SUMMARY_MD',
      body: 'Sintesi breve finale',
      machine: 'Sintesi lunga finale',
    });
    await artifact(untouched.id, event.id, {
      type: 'SUMMARY_JSON',
      body: '{"overall_summary":"Sintesi"}',
      machine: '{"overall_summary":"Sintesi"}',
    });
    // The structured copy of a translation: not the summary of the event.
    await artifact(corrected.id, event.id, {
      type: 'SUMMARY_JSON',
      language: 'en',
      body: '{"overall_summary":"The webinar showed everything"}',
      machine: '{"overall_summary":"The seminar showed nothing"}',
    });
    // Review: subtitles approved 2 and 4 hours after they were produced, and
    // one not approved.
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'it',
      producedAt: new Date(now - 10 * HOUR),
      approvedAt: new Date(now - 8 * HOUR),
    });
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'en',
      producedAt: new Date(now - 10 * HOUR),
      approvedAt: new Date(now - 6 * HOUR),
    });
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'fr',
    });
    // Run again: the row is from long ago, its current content from 5 hours
    // ago, approved an hour later. Its job ended after the approval, as a job
    // that writes several outputs does: the job's time plays no part.
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'de',
      createdAt: new Date(now - 200 * 24 * HOUR),
      producedAt: new Date(now - 5 * HOUR),
      approvedAt: new Date(now - 4 * HOUR),
      jobCompletedAt: new Date(now - 1 * HOUR),
    });
    // Rewritten by a previous release after a rollback: the production time
    // stayed at an earlier run, the job that wrote it started 3 hours ago.
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'lt',
      producedAt: new Date(now - 90 * 24 * HOUR),
      jobStartedAt: new Date(now - 3 * HOUR),
      approvedAt: new Date(now - 1 * HOUR),
    });
    // Written by a previous release, with no production time: its creation.
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'pt',
      createdAt: new Date(now - 3 * HOUR),
      producedAt: null,
      approvedAt: new Date(now - 1 * HOUR),
    });
    // Approved by the upgrade because it was already public: no person did.
    const upgrade = new Date(now - 30 * 24 * HOUR);
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'es',
      producedAt: new Date(now - 9 * HOUR),
      approvedAt: upgrade,
      upgradeApprovedAt: upgrade,
    });
    // Approved by the upgrade once, then run again and approved by a person.
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'nl',
      producedAt: new Date(now - 4 * HOUR),
      approvedAt: new Date(now - 2 * HOUR),
      upgradeApprovedAt: upgrade,
    });
    // Outside the period: not counted.
    const old = await creaRegistrazione(event.id);
    await artifact(old.id, event.id, {
      type: 'SUMMARY_MD',
      body: 'vecchio',
      producedAt: new Date(now - 90 * 24 * HOUR),
    });

    const q = await qualityIndicators(
      new Date(now - 29 * 24 * HOUR),
      new Date(now + HOUR)
    );
    expect(q.transcripts).toEqual({
      produced: 3,
      corrected: 1,
      wordErrorRate: { value: 1 / 8, basis: 1 },
      speakerReassigned: { value: 1 / 2, basis: 1 },
    });
    expect(q.summaries.produced).toBe(3);
    expect(q.summaries.corrected).toBe(2);
    expect(q.summaries.wordsChanged).toEqual({ value: 3 / 8, basis: 2 });
    // Public outputs: three transcripts, three summaries in Markdown, four in
    // JSON, seven subtitles; not the one the upgrade approved.
    expect(q.review.produced).toBe(17);
    expect(q.review.approvedCount).toBe(6);
    expect(q.review.approved).toEqual({ value: 6 / 17, basis: 17 });
    // 1, 2, 2, 2, 2 and 4 hours.
    expect(q.review.medianHoursToApproval).toBeCloseTo(2, 5);
    // Nothing but numbers.
    expect(JSON.stringify(q)).not.toMatch(/buongiorno|webinar|SPEAKER/);
  });

  it('says nothing rather than zero when nothing was corrected', async () => {
    const q = await qualityIndicators(new Date(Date.now() - HOUR), new Date());
    expect(q.transcripts.wordErrorRate).toEqual({ value: null, basis: 0 });
    expect(q.review.approved).toEqual({ value: null, basis: 0 });
    expect(q.review.medianHoursToApproval).toBeNull();
  });
});

describe('migration 20261211800000_ai_output_produced_at', () => {
  it('dates each output by its job and recognizes the approvals the upgrade gave', async () => {
    const event = await creaEvento({ status: 'ENDED' });
    const rec = await creaRegistrazione(event.id);
    const upgrade = new Date(Date.now() - 10 * 24 * HOUR);
    const ended = new Date(Date.now() - 20 * 24 * HOUR);
    await prisma.adminAuditLog.create({
      data: {
        actorHash: 'system:migration',
        action: 'AI_OUTPUT_APPROVE',
        createdAt: upgrade,
      },
    });
    const byUpgrade = await artifact(rec.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'it',
      producedAt: null,
      approvedAt: upgrade,
      jobCompletedAt: ended,
    });
    const byPerson = await artifact(rec.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'en',
      producedAt: null,
      approvedAt: new Date(upgrade.getTime() + 1),
      jobCompletedAt: ended,
    });

    // The data steps of the migration, as they ran on upgrade.
    const sql = readFileSync(
      path.join(
        __dirname,
        '../../../prisma/migrations/20261211800000_ai_output_produced_at/migration.sql'
      ),
      'utf8'
    );
    const steps = sql
      .replace(/^--.*$/gm, '')
      .split(';')
      .map((x) => x.trim())
      .filter((x) => x.startsWith('UPDATE'));
    expect(steps).toHaveLength(2);
    for (const step of steps) await prisma.$executeRawUnsafe(step);

    const [a, b] = await Promise.all([
      prisma.postprodArtifact.findUniqueOrThrow({ where: { id: byUpgrade.id } }),
      prisma.postprodArtifact.findUniqueOrThrow({ where: { id: byPerson.id } }),
    ]);
    expect(a.producedAt).toEqual(ended);
    expect(a.upgradeApprovedAt).toEqual(upgrade);
    expect(b.upgradeApprovedAt).toBeNull();
  });
});
