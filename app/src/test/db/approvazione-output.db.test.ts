// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * An approval of an AI output holds for the content a person approved. The
 * database clears it when a write changes the content without carrying the
 * new hash as approved, whichever release writes (migration
 * 20261211600000_ai_output_approval).
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { prisma } from '@/lib/db';
import { caricaDatiChiusura } from '@/lib/events/closing';
import { invalidateSettingsCache } from '@/lib/settings';

import { creaEvento, creaLavoro, creaRegistrazione, svuotaDatabase } from './fixtures';

const H1 = '1'.repeat(64);
const H2 = '2'.repeat(64);

async function artefattoApprovato() {
  const evento = await creaEvento();
  const registrazione = await creaRegistrazione(evento.id, 'POSTPROD_DONE');
  const lavoro = await creaLavoro(registrazione.id, 'DONE');
  return prisma.postprodArtifact.create({
    data: {
      recordingId: registrazione.id,
      jobId: lavoro.id,
      type: 'SUMMARY_MD',
      language: 'it',
      blobKey: '',
      mimeType: 'text/markdown',
      contentHash: H1,
      approvedAt: new Date(),
      approvedContentHash: H1,
    },
  });
}

const statoDi = (id: string) =>
  prisma.postprodArtifact.findUniqueOrThrow({
    where: { id },
    select: { approvedAt: true, approvedByStaffId: true, approvedContentHash: true },
  });

beforeEach(svuotaDatabase);

describe('approval of an AI output in the database', () => {
  it('a write that changes the content clears the approval, as an older release would write', async () => {
    const a = await artefattoApprovato();
    await prisma.$executeRaw`UPDATE postprod_artifacts SET content_hash = ${H2} WHERE id = ${a.id}::uuid`;
    expect(await statoDi(a.id)).toEqual({
      approvedAt: null,
      approvedByStaffId: null,
      approvedContentHash: null,
    });
  });

  it('a write that carries the new hash as approved keeps it', async () => {
    const a = await artefattoApprovato();
    await prisma.postprodArtifact.update({
      where: { id: a.id },
      data: { contentHash: H2, approvedContentHash: H2 },
    });
    expect(await statoDi(a.id)).toMatchObject({
      approvedContentHash: H2,
      approvedAt: expect.any(Date),
    });
  });

  it('a write that leaves the content as it is keeps it', async () => {
    const a = await artefattoApprovato();
    await prisma.postprodArtifact.update({
      where: { id: a.id },
      data: { sizeBytes: BigInt(10) },
    });
    expect(await statoDi(a.id)).toMatchObject({
      approvedContentHash: H1,
      approvedAt: expect.any(Date),
    });
  });
});

describe('the close-the-event card counts what the public would get', () => {
  it('only the outputs of the published recording that the public endpoints serve', async () => {
    await prisma.siteSetting.create({
      data: { id: 'singleton', aiPipelineEnabled: true },
    });
    invalidateSettingsCache();
    const evento = await creaEvento({
      status: 'ENDED',
      endsAt: new Date(Date.now() - 3_600_000),
      transcriptPublished: true,
    });
    const pubblica = await creaRegistrazione(evento.id, 'POSTPROD_DONE');
    const lavoro = await creaLavoro(pubblica.id, 'DONE');
    const output = (
      type: 'TRANSCRIPT_JSON' | 'WAVEFORM_JSON' | 'SUMMARY_MD',
      language: string | null
    ) =>
      prisma.postprodArtifact.create({
        data: {
          recordingId: pubblica.id,
          jobId: lavoro.id,
          type,
          language,
          blobKey: '',
          mimeType: 'application/json',
          contentHash: H1,
        },
      });
    const trascrizione = await output('TRANSCRIPT_JSON', null);
    // Never served to the public, or not with only the transcript published.
    await output('WAVEFORM_JSON', null);
    await output('SUMMARY_MD', 'it');

    expect((await caricaDatiChiusura(evento.id))?.daApprovare).toEqual({
      recordingId: pubblica.id,
      count: 1,
    });

    await prisma.postprodArtifact.update({
      where: { id: trascrizione.id },
      data: { approvedAt: new Date(), approvedContentHash: H1 },
    });
    expect((await caricaDatiChiusura(evento.id))?.daApprovare).toBeNull();
  });
});
