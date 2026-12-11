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

  it('subtitles and dubbing of any recording newer than what is approved in their language', async () => {
    await prisma.siteSetting.create({
      data: { id: 'singleton', aiPipelineEnabled: true },
    });
    invalidateSettingsCache();
    const evento = await creaEvento({
      status: 'ENDED',
      endsAt: new Date(Date.now() - 3_600_000),
      recordingPublished: true,
    });
    const vecchia = await creaRegistrazione(evento.id, 'POSTPROD_DONE');
    const lavoroVecchio = await creaLavoro(vecchia.id, 'DONE');
    const pubblica = await creaRegistrazione(evento.id, 'POSTPROD_DONE');
    const lavoro = await creaLavoro(pubblica.id, 'DONE');
    const ora = Date.now();
    const output = (
      recordingId: string,
      jobId: string,
      type: 'TRANSCRIPT_JSON' | 'TRANSCRIPT_VTT' | 'TRANSLATION_VTT' | 'DUBBED_AUDIO',
      language: string | null,
      minuti: number,
      approvato: boolean
    ) =>
      prisma.postprodArtifact.create({
        data: {
          recordingId,
          jobId,
          type,
          language,
          blobKey: '',
          mimeType: 'text/vtt',
          contentHash: H1,
          createdAt: new Date(ora + minuti * 60_000),
          ...(approvato && { approvedAt: new Date(), approvedContentHash: H1 }),
        },
      });
    await output(pubblica.id, lavoro.id, 'TRANSCRIPT_JSON', null, 1, true);
    // The source subtitles of the public recording wait: counted.
    await output(pubblica.id, lavoro.id, 'TRANSCRIPT_VTT', 'it', 1, false);
    // English subtitles and dubbing exist only on the older recording, which
    // the public routes would serve once approved: counted.
    await output(vecchia.id, lavoroVecchio.id, 'TRANSLATION_VTT', 'en', 0, false);
    await output(vecchia.id, lavoroVecchio.id, 'DUBBED_AUDIO', 'en', 0, false);
    // French: an older pending one under a newer approved one changes nothing.
    await output(vecchia.id, lavoroVecchio.id, 'TRANSLATION_VTT', 'fr', 0, false);
    await output(pubblica.id, lavoro.id, 'TRANSLATION_VTT', 'fr', 1, true);

    expect((await caricaDatiChiusura(evento.id))?.daApprovare).toEqual({
      recordingId: pubblica.id,
      count: 3,
    });
  });
});
