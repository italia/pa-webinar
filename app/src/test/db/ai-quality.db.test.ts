// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The AI quality indicators on a real database: the machine text kept at the
 * first correction against the corrected one, and the approvals.
 */
import { randomUUID } from 'node:crypto';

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
    type: 'TRANSCRIPT_JSON' | 'SUMMARY_MD' | 'SUBTITLE_VTT';
    body: string;
    machine?: string;
    certain?: boolean;
    createdAt?: Date;
    approvedAt?: Date;
    language?: string;
  }
) {
  const job = await prisma.postprodJob.create({
    data: {
      recordingId,
      kind: 'SUMMARIZE',
      payload: {},
      idempotencyKey: randomUUID(),
      status: 'DONE',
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
      approvedAt: fields.approvedAt,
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
    // A summary with two words of four changed.
    await artifact(corrected.id, event.id, {
      type: 'SUMMARY_MD',
      body: 'Il webinar ha presentato tutto',
      machine: 'Il seminario ha presentato niente',
    });
    // Review: two of three public outputs approved, after 2 and 4 hours.
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'it',
      createdAt: new Date(now - 10 * HOUR),
      approvedAt: new Date(now - 8 * HOUR),
    });
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'en',
      createdAt: new Date(now - 10 * HOUR),
      approvedAt: new Date(now - 6 * HOUR),
    });
    await artifact(corrected.id, event.id, {
      type: 'SUBTITLE_VTT',
      body: 'WEBVTT',
      language: 'fr',
    });
    // Outside the period: not counted.
    await artifact(untouched.id, event.id, {
      type: 'SUMMARY_MD',
      body: 'vecchio',
      createdAt: new Date(now - 90 * 24 * HOUR),
    });

    const q = await qualityIndicators(
      new Date(now - 30 * 24 * HOUR),
      new Date(now + HOUR)
    );
    expect(q.transcripts).toEqual({
      produced: 3,
      corrected: 1,
      wordErrorRate: { value: 1 / 8, basis: 1 },
      speakerReassigned: { value: 1 / 2, basis: 1 },
    });
    expect(q.summaries.produced).toBe(1);
    expect(q.summaries.wordsChanged).toEqual({ value: 2 / 5, basis: 1 });
    expect(q.review.produced).toBe(4);
    expect(q.review.approved).toEqual({ value: 2 / 4, basis: 4 });
    expect(q.review.medianHoursToApproval).toBeCloseTo(3, 5);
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
