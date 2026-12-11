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
});
