// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The publication consent on a real database: who holds it among the seats of
 * a public video's event, and how its withdrawal narrows a recording consent.
 */
import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endpointConPubblicazione, postiConPubblicazione } from '@/lib/captions/room';
import { costruisciTrascrizioneDaiSottotitoli } from '@/lib/captions/transcript';
import { prisma } from '@/lib/db';
import { encryptPII, tryDecryptPII } from '@/lib/crypto/pii';
import { daiConsenso } from '@/lib/gdpr/consent-giving';
import { leggiRigheProve, proveConsensoEvento } from '@/lib/gdpr/consent-proofs';
import {
  conservaProve,
  ritiraProvaConservata,
  ritiraProveDelleIscrizioni,
} from '@/lib/gdpr/retained-consent-proofs';
import { ritiraConsensi } from '@/lib/live/consent-withdrawal';
import { registrazioneDellIscrizione } from '@/lib/live/consents-in-force';

import { creaEvento, creaIscrizione, svuotaDatabase } from './fixtures';

beforeEach(svuotaDatabase);

const ORA = new Date('2026-12-11T10:00:00Z');

async function iscrizione(eventId: string, dati: Record<string, unknown>) {
  const r = await creaIscrizione(eventId);
  return prisma.registration.update({ where: { id: r.id }, data: dati });
}

function provaDiSala(
  eventId: string,
  jitsiUserId: string,
  dati: Record<string, unknown> = {}
) {
  return prisma.recordingConsent.create({
    data: {
      eventId,
      jitsiUserId,
      displayName: encryptPII('Ospite'),
      destination: 'PUBLIC',
      textVersion: 2,
      ...dati,
    },
  });
}

describe('postiConPubblicazione', () => {
  it('who holds the publication, seat by seat', async () => {
    const e = await creaEvento({
      recordingEnabled: true,
      recordingDestination: 'PUBLIC',
    });
    // Before the box: a recording consent on the public video's text included it.
    const prima = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
    });
    // The box left empty: the recording consent covers a reserved video only.
    const senza = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentPublication: false,
    });
    // The box ticked, then withdrawn.
    const ritirata = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentPublication: true,
      consentPublicationWithdrawnAt: ORA,
    });
    // Nothing at registration, given later in the room.
    const dallaSala = await iscrizione(e.id, {});
    await provaDiSala(e.id, `reg-${dallaSala.id}-aaaa1111`, {
      registrationId: dallaSala.id,
    });
    await provaDiSala(e.id, 'guest-con');
    await provaDiSala(e.id, 'guest-ritirata', { publicationWithdrawnAt: ORA });
    await provaDiSala(e.id, 'guest-riservata', { destination: 'REGISTRANTS' });
    await provaDiSala(e.id, 'guest-tutto-ritirato', { withdrawnAt: ORA });

    const posti = [
      `reg-${prima.id}-11111111`,
      `reg-${senza.id}-22222222`,
      `reg-${ritirata.id}-33333333`,
      `reg-${dallaSala.id}-44444444`,
      'guest-con',
      'guest-ritirata',
      'guest-riservata',
      'guest-tutto-ritirato',
      'guest-mai',
      `mod-${e.id}-primary`,
    ];
    expect([...(await postiConPubblicazione(e.id, posti))].sort()).toEqual(
      [
        `reg-${prima.id}-11111111`,
        `reg-${dallaSala.id}-44444444`,
        'guest-con',
        `mod-${e.id}-primary`,
      ].sort()
    );
  });

  it('from the endpoints of the room', async () => {
    const e = await creaEvento({
      recordingEnabled: true,
      recordingDestination: 'PUBLIC',
    });
    await provaDiSala(e.id, 'guest-con');
    await prisma.roomOccupant.createMany({
      data: [
        { eventId: e.id, endpointId: 'ep-con', seatId: 'guest-con', joinedAt: ORA },
        { eventId: e.id, endpointId: 'ep-senza', seatId: 'guest-senza', joinedAt: ORA },
      ],
    });
    expect([
      ...(await endpointConPubblicazione(e.id, ['ep-con', 'ep-senza', 'ep-ignoto'])),
    ]).toEqual(['ep-con']);
  });
});

describe('the publication withdrawn from a registration', () => {
  it('keeps the recording for a reserved video, not for a public one', async () => {
    const e = await creaEvento({ recordingEnabled: true });
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingVersion: 2,
      consentPublication: true,
      consentPublicationWithdrawnAt: ORA,
    });
    expect(await registrazioneDellIscrizione(e, r, 'PUBLIC', 'solo-voce')).toBe(false);
    expect(await registrazioneDellIscrizione(e, r, 'REGISTRANTS', 'solo-voce')).toBe(
      true
    );
  });
});

describe('the transcript from live captions of a public video', () => {
  beforeEach(() => {
    vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
    vi.stubEnv('RECORDING_PARTICIPANT_VOICE', 'true');
  });
  afterEach(() => vi.unstubAllEnvs());

  async function frase(eventId: string, posto: string, nome: string, n: number) {
    const inizio = Date.now() - 3_600_000 + n * 10_000;
    await prisma.captionSegment.create({
      data: {
        eventId,
        messageId: randomUUID(),
        endpointId: `ep-${n}`,
        seatId: posto,
        speakerName: encryptPII(nome),
        text: encryptPII(`Frase di ${nome}`),
        language: 'it',
        startedAt: new Date(inizio),
        endedAt: new Date(inizio + 5_000),
      },
    });
  }

  async function costruita(destinazione: 'PUBLIC' | 'REGISTRANTS') {
    const e = await creaEvento({
      recordingEnabled: true,
      recordingDestination: destinazione,
    });
    await provaDiSala(e.id, 'guest-con');
    await frase(e.id, `mod-${e.id}-primary`, 'Relatrice', 1);
    await frase(e.id, 'guest-con', 'Con pubblicazione', 2);
    await frase(e.id, 'guest-senza', 'Senza pubblicazione', 3);
    const esito = await costruisciTrascrizioneDaiSottotitoli(e.id);
    if (esito.stato !== 'scritta') throw new Error(esito.stato);
    const artefatto = await prisma.postprodArtifact.findFirstOrThrow({
      where: { recordingId: esito.recordingId, type: 'TRANSCRIPT_JSON' },
      select: { inlineBody: true },
    });
    return tryDecryptPII(artefatto.inlineBody!) ?? '';
  }

  it('keeps who holds the publication and who leads; the others become «not transcribed»', async () => {
    const corpo = await costruita('PUBLIC');
    expect(corpo).toContain('Frase di Relatrice');
    expect(corpo).toContain('Frase di Con pubblicazione');
    expect(corpo).not.toContain('Senza pubblicazione');
    expect(corpo).toContain('untranscribed');
  });

  it('a reserved video asks no publication', async () => {
    const corpo = await costruita('REGISTRANTS');
    expect(corpo).toContain('Frase di Senza pubblicazione');
  });

  it('built again, the same text keeps its approval and a changed one loses it', async () => {
    const e = await creaEvento({
      recordingEnabled: true,
      recordingDestination: 'REGISTRANTS',
    });
    await frase(e.id, `mod-${e.id}-primary`, 'Relatrice', 1);
    const prima = await costruisciTrascrizioneDaiSottotitoli(e.id);
    if (prima.stato !== 'scritta') throw new Error(prima.stato);
    const dove = { recordingId: prima.recordingId, type: 'TRANSCRIPT_JSON' as const };
    const artefatto = await prisma.postprodArtifact.findFirstOrThrow({ where: dove });
    await prisma.postprodArtifact.update({
      where: { id: artefatto.id },
      data: { approvedAt: ORA, approvedContentHash: artefatto.contentHash },
    });

    await costruisciTrascrizioneDaiSottotitoli(e.id);
    await expect(
      prisma.postprodArtifact.findFirstOrThrow({ where: dove })
    ).resolves.toMatchObject({
      contentHash: artefatto.contentHash,
      approvedAt: ORA,
      approvedContentHash: artefatto.contentHash,
    });

    await frase(e.id, `mod-${e.id}-primary`, 'Relatrice', 2);
    await costruisciTrascrizioneDaiSottotitoli(e.id);
    const dopo = await prisma.postprodArtifact.findFirstOrThrow({ where: dove });
    expect(dopo.contentHash).not.toBe(artefatto.contentHash);
    expect(dopo).toMatchObject({ approvedAt: null, approvedContentHash: null });
  });
});

describe("the publication given from the page of one's own data", () => {
  beforeEach(() => {
    vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
    vi.stubEnv('RECORDING_PARTICIPANT_VOICE', 'true');
  });
  afterEach(() => vi.unstubAllEnvs());

  const PUBBLICO = {
    recordingEnabled: true,
    participantsCanUnmute: true,
    multitrackRecordingEnabled: true,
    recordingDestination: 'PUBLIC' as const,
  };

  const dai = (r: { id: string; emailHash: string }) =>
    daiConsenso(r.emailHash, r.id, 'publication', { letto: { pubblicazione: true } });

  it('is not offered where the video is not public', async () => {
    const e = await creaEvento({ ...PUBBLICO, recordingDestination: 'REGISTRANTS' });
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentRecordingVersion: 4,
    });
    expect(await dai(r)).toBe('nonOfferto');
    expect(
      (await prisma.registration.findUniqueOrThrow({ where: { id: r.id } }))
        .consentPublication
    ).toBeNull();
  });

  it('needs a recording or a transcription to publish', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: false,
      consentMultitrack: false,
    });
    expect(await dai(r)).toBe('serveRegistrazione');
    expect(
      await prisma.gdprAuditLog.count({ where: { action: 'CONSENT_RECORDED' } })
    ).toBe(0);
  });

  it('already held: nothing is written', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingVersion: 4,
      consentPublication: true,
    });
    expect(await dai(r)).toBe('gia');
    expect(
      await prisma.gdprAuditLog.count({ where: { action: 'CONSENT_RECORDED' } })
    ).toBe(0);
  });

  it('a recording given without it gains it, on the registration and on its proofs', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentRecordingVersion: 4,
      consentPublication: false,
      consentMultitrack: true,
      consentMultitrackVersion: 3,
    });
    await provaDiSala(e.id, `reg-${r.id}-aaaa1111`, {
      registrationId: r.id,
      destination: 'REGISTRANTS',
      textVersion: 4,
    });
    await prisma.multitrackConsent.create({
      data: {
        eventId: e.id,
        jitsiUserId: `reg-${r.id}-aaaa1111`,
        displayName: encryptPII('Ospite'),
        registrationId: r.id,
        textVersion: 3,
      },
    });
    expect(await registrazioneDellIscrizione(e, r, 'PUBLIC', 'solo-voce')).toBe(false);

    expect(await dai(r)).toBe('dato');

    const dopo = await prisma.registration.findUniqueOrThrow({ where: { id: r.id } });
    expect(dopo).toMatchObject({
      consentPublication: true,
      consentPublicationWithdrawnAt: null,
    });
    // The consents themselves stay as they were.
    expect(dopo).toMatchObject({
      consentRecordingDestination: 'REGISTRANTS',
      consentRecordingWithdrawnAt: null,
      consentMultitrackWithdrawnAt: null,
    });
    const prova = await prisma.recordingConsent.findFirstOrThrow({
      where: { registrationId: r.id },
    });
    expect(prova.publicationConsentedAt).not.toBeNull();
    expect(prova).toMatchObject({ withdrawnAt: null, destination: 'REGISTRANTS' });
    const tracce = await prisma.multitrackConsent.findFirstOrThrow({
      where: { registrationId: r.id },
    });
    expect(tracce.publicationConsentedAt).not.toBeNull();
    expect(await registrazioneDellIscrizione(e, dopo, 'PUBLIC', 'solo-voce')).toBe(true);
    const [riga] = await prisma.gdprAuditLog.findMany({
      where: { action: 'CONSENT_RECORDED' },
    });
    expect(JSON.parse(riga!.details!)).toEqual({
      source: 'self-service',
      kind: 'publication',
      givenAgain: false,
    });

    // A second click finds it held.
    expect(await dai(r)).toBe('gia');
  });

  it('given again after its withdrawal', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingVersion: 4,
      consentPublication: true,
      consentPublicationWithdrawnAt: ORA,
    });
    expect(await dai(r)).toBe('dato');
    const dopo = await prisma.registration.findUniqueOrThrow({ where: { id: r.id } });
    expect(dopo).toMatchObject({
      consentPublication: true,
      consentPublicationWithdrawnAt: null,
    });
    const [riga] = await prisma.gdprAuditLog.findMany({
      where: { action: 'CONSENT_RECORDED' },
    });
    expect(JSON.parse(riga!.details!)).toMatchObject({
      kind: 'publication',
      givenAgain: true,
    });
    // The withdrawn period stays in the proof, and the new one holds from now.
    expect(dopo.consentPublicationAt).not.toBeNull();
    const pubblicazioni = (await leggiRigheProve(prisma, e.id)).filter(
      (p) => p.kind === 'publication'
    );
    expect(pubblicazioni).toHaveLength(2);
    expect(pubblicazioni[0]).toMatchObject({
      source: 'registration',
      givenAt: dopo.consentTimestamp.toISOString(),
      withdrawnAt: ORA.toISOString(),
    });
    expect(pubblicazioni[1]).toMatchObject({
      source: 'self-service',
      givenAt: dopo.consentPublicationAt!.toISOString(),
      withdrawnAt: null,
    });
  });

  it('an old-style publication ended with its recording consent: given again, it rides on the transcription', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingVersion: 1,
      consentRecordingWithdrawnAt: ORA,
      consentMultitrack: true,
      consentMultitrackVersion: 2,
    });
    expect(await dai(r)).toBe('dato');
    const dopo = await prisma.registration.findUniqueOrThrow({ where: { id: r.id } });
    expect(dopo).toMatchObject({
      consentPublication: true,
      consentPublicationWithdrawnAt: null,
    });
    const pubblicazioni = (await leggiRigheProve(prisma, e.id)).filter(
      (p) => p.kind === 'publication'
    );
    expect(pubblicazioni).toEqual([
      expect.objectContaining({
        source: 'registration',
        givenAt: dopo.consentTimestamp.toISOString(),
        withdrawnAt: ORA.toISOString(),
      }),
      // It rides on the transcription, still in force: it holds.
      expect.objectContaining({
        source: 'self-service',
        givenAt: dopo.consentPublicationAt!.toISOString(),
        withdrawnAt: null,
      }),
    ]);
  });

  it('riding on the transcription, it outlives a recording withdrawal and ends with the transcription', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingVersion: 1,
      consentRecordingWithdrawnAt: ORA,
      consentMultitrack: true,
      consentMultitrackVersion: 2,
    });
    expect(await dai(r)).toBe('dato');
    const ritira = (registrazione: boolean, trascrizione: boolean) =>
      ritiraConsensi(e.id, [], { registrazione, trascrizione }, new Date(), {
        iscrizioni: [r.id],
        origine: 'self-service',
      });

    await ritira(true, false);
    const dopoRegistrazione = await prisma.registration.findUniqueOrThrow({
      where: { id: r.id },
    });
    expect(dopoRegistrazione).toMatchObject({
      consentPublication: true,
      consentPublicationWithdrawnAt: null,
      consentMultitrackWithdrawnAt: null,
    });

    await ritira(false, true);
    const dopoTrascrizione = await prisma.registration.findUniqueOrThrow({
      where: { id: r.id },
    });
    expect(dopoTrascrizione.consentPublicationWithdrawnAt).not.toBeNull();
  });

  it('kept, a registration publication riding on the transcription ends with it, not with the recording', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingVersion: 1,
      consentRecordingWithdrawnAt: ORA,
      consentMultitrack: true,
      consentMultitrackVersion: 2,
    });
    expect(await dai(r)).toBe('dato');
    await prisma.$transaction((tx) =>
      conservaProve(tx, { eventId: e.id, tipi: ['publication'], adesso: new Date() })
    );
    const inVigore = await prisma.retainedConsentProof.findFirstOrThrow({
      where: { eventId: e.id, kind: 'publication', withdrawnAt: null },
    });
    expect(inVigore.carrier).toBe('registration:transcription');

    const ritira = (registrazione: boolean, trascrizione: boolean) =>
      prisma.$transaction((tx) =>
        ritiraProveDelleIscrizioni(
          tx,
          e.id,
          [r.id],
          { registrazione, trascrizione },
          new Date()
        )
      );
    expect((await ritira(true, false)).publication).toBe(0);
    expect((await ritira(false, true)).publication).toBe(1);
  });

  it('from My data, a kept proof withdrawn returns the ids of what ended with it', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingVersion: 1,
      consentRecordingWithdrawnAt: ORA,
      consentMultitrack: true,
      consentMultitrackVersion: 2,
    });
    expect(await dai(r)).toBe('dato');
    await prisma.$transaction((tx) =>
      conservaProve(tx, {
        eventId: e.id,
        tipi: ['recording', 'transcription', 'publication'],
        adesso: new Date(),
      })
    );
    const inForce = await prisma.retainedConsentProof.findMany({
      where: { eventId: e.id, withdrawnAt: null },
      select: { id: true, kind: true },
    });
    const id = (kind: string) => inForce.find((p) => p.kind === kind)!.id;

    // The transcription ends with the publication riding on it.
    const ended = await ritiraProvaConservata(
      r.emailHash,
      id('transcription'),
      'transcription',
      new Date()
    );
    expect(new Set(ended)).toEqual(new Set([id('transcription'), id('publication')]));
    // Again: found, nothing left to end.
    expect(
      await ritiraProvaConservata(r.emailHash, id('transcription'), 'transcription')
    ).toEqual([]);
  });

  it('kept, a publication on the registration and a later one on a room proof are both current', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentRecordingVersion: 4,
      consentPublication: false,
      consentMultitrack: true,
      consentMultitrackVersion: 3,
    });
    expect(await dai(r)).toBe('dato');
    await prisma.multitrackConsent.create({
      data: {
        eventId: e.id,
        jitsiUserId: `reg-${r.id}-aaaa1111`,
        displayName: encryptPII('Iscritta'),
        registrationId: r.id,
        textVersion: 3,
        publicationConsentedAt: new Date(Date.now() + 60_000),
      },
    });
    await prisma.$transaction((tx) =>
      conservaProve(tx, { eventId: e.id, tipi: ['publication'], adesso: new Date() })
    );

    const conservate = await prisma.retainedConsentProof.findMany({
      where: { eventId: e.id },
      orderBy: { givenAt: 'asc' },
    });
    // The registration's rides on its recording, in force when it was given.
    expect(conservate.map((p) => p.carrier)).toEqual([
      'registration:recording',
      'transcription',
    ]);
    const righe = (await proveConsensoEvento(e.id)).filter(
      (p) => p.conservata && p.kind === 'publication'
    );
    expect(righe).toHaveLength(2);
    expect(righe.every((p) => !p.superata)).toBe(true);

    // Withdrawn as the live ones: each with what it rides on.
    const ritira = (registrazione: boolean, trascrizione: boolean) =>
      prisma.$transaction((tx) =>
        ritiraProveDelleIscrizioni(
          tx,
          e.id,
          [r.id],
          { registrazione, trascrizione },
          new Date()
        )
      );
    expect((await ritira(true, false)).publication).toBe(1);
    const restante = await prisma.retainedConsentProof.findFirstOrThrow({
      where: { eventId: e.id, kind: 'publication', withdrawnAt: null },
    });
    expect(restante.carrier).toBe('transcription');
    expect((await ritira(false, true)).publication).toBe(1);
  });

  it('refused at registration and given later: it holds from when it was given', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentRecordingVersion: 4,
      consentPublication: false,
    });
    expect(await dai(r)).toBe('dato');
    const dopo = await prisma.registration.findUniqueOrThrow({ where: { id: r.id } });
    const pubblicazioni = (await leggiRigheProve(prisma, e.id)).filter(
      (p) => p.kind === 'publication'
    );
    expect(pubblicazioni).toEqual([
      expect.objectContaining({
        givenAt: dopo.consentPublicationAt!.toISOString(),
        withdrawnAt: null,
      }),
    ]);
  });

  it('given again on the proofs: their withdrawn periods stay', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: false,
      consentMultitrack: false,
    });
    const prima = new Date('2026-12-11T09:00:00Z');
    await provaDiSala(e.id, `reg-${r.id}-bbbb2222`, {
      registrationId: r.id,
      destination: 'REGISTRANTS',
      textVersion: 4,
      publicationConsentedAt: prima,
      publicationWithdrawnAt: ORA,
    });
    await prisma.multitrackConsent.create({
      data: {
        eventId: e.id,
        jitsiUserId: `reg-${r.id}-bbbb2222`,
        displayName: encryptPII('Ospite'),
        registrationId: r.id,
        textVersion: 3,
        publicationConsentedAt: prima,
        publicationWithdrawnAt: ORA,
      },
    });
    expect(await dai(r)).toBe('dato');
    const ritirate = (await leggiRigheProve(prisma, e.id)).filter(
      (p) => p.kind === 'publication' && p.withdrawnAt !== null
    );
    expect(ritirate).toHaveLength(2);
    for (const riga of ritirate) {
      expect(riga).toMatchObject({
        givenAt: prima.toISOString(),
        withdrawnAt: ORA.toISOString(),
        superata: false,
      });
    }
    const correnti = (await leggiRigheProve(prisma, e.id)).filter(
      (p) => p.kind === 'publication' && p.withdrawnAt === null
    );
    expect(correnti).toHaveLength(2);
    // Given from one's own data, on proofs given in the room.
    expect(correnti.every((p) => p.source === 'self-service')).toBe(true);
    expect(ritirate.every((p) => p.source === 'room')).toBe(true);
  });

  it('the transcription can be given on a recording consent left without it', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentRecordingVersion: 4,
      consentPublication: false,
      consentMultitrack: false,
    });
    expect(
      await daiConsenso(r.emailHash, r.id, 'transcription', {
        letto: { trascrizione: 'multitrackRetained' },
      })
    ).toBe('dato');
  });

  it('where only the transcription was given, it publishes the transcription', async () => {
    const e = await creaEvento(PUBBLICO);
    const r = await iscrizione(e.id, {
      consentRecording: false,
      consentMultitrack: true,
      consentMultitrackVersion: 2,
    });
    expect(await dai(r)).toBe('dato');
    expect(
      (await prisma.registration.findUniqueOrThrow({ where: { id: r.id } }))
        .consentPublication
    ).toBe(true);
  });
});

describe('the publication withdrawn on its own', () => {
  it('stamps the publication and keeps the recording and transcription proofs', async () => {
    const e = await creaEvento({
      recordingEnabled: true,
      recordingDestination: 'PUBLIC',
    });
    const r = await iscrizione(e.id, {
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingVersion: 4,
      consentPublication: true,
      consentMultitrack: true,
      consentMultitrackVersion: 3,
    });
    const posto = `reg-${r.id}-bbbb2222`;
    await provaDiSala(e.id, posto, {
      registrationId: r.id,
      textVersion: 4,
      publicationConsentedAt: ORA,
    });
    await prisma.multitrackConsent.create({
      data: {
        eventId: e.id,
        jitsiUserId: posto,
        displayName: encryptPII('Ospite'),
        registrationId: r.id,
        textVersion: 3,
        publicationConsentedAt: ORA,
      },
    });

    const esito = await ritiraConsensi(
      e.id,
      [],
      { registrazione: false, trascrizione: true, pubblicazione: true },
      new Date(),
      { iscrizioni: [r.id], origine: 'self-service' }
    );
    expect(esito).toEqual({
      registrazione: false,
      trascrizione: false,
      pubblicazione: true,
    });

    const dopo = await prisma.registration.findUniqueOrThrow({ where: { id: r.id } });
    expect(dopo.consentPublicationWithdrawnAt).not.toBeNull();
    expect(dopo).toMatchObject({
      consentRecordingWithdrawnAt: null,
      consentMultitrackWithdrawnAt: null,
    });
    const prova = await prisma.recordingConsent.findFirstOrThrow({
      where: { registrationId: r.id },
    });
    expect(prova.withdrawnAt).toBeNull();
    expect(prova.publicationWithdrawnAt).not.toBeNull();
    const tracce = await prisma.multitrackConsent.findFirstOrThrow({
      where: { registrationId: r.id },
    });
    expect(tracce.withdrawnAt).toBeNull();
    expect(tracce.publicationWithdrawnAt).not.toBeNull();
    // The recording still covers a reserved video, not a public one.
    expect(await registrazioneDellIscrizione(e, dopo, 'PUBLIC', 'solo-voce')).toBe(false);
    expect(await registrazioneDellIscrizione(e, dopo, 'REGISTRANTS', 'solo-voce')).toBe(
      true
    );
    expect([...(await postiConPubblicazione(e.id, [posto]))]).toEqual([]);
    const [riga] = await prisma.gdprAuditLog.findMany({
      where: { action: 'CONSENT_WITHDRAWN' },
    });
    expect(JSON.parse(riga!.details!)).toMatchObject({
      source: 'self-service',
      recording: 0,
      transcription: 0,
      publication: 3,
    });
  });
});
