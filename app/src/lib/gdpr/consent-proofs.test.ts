// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  registration: { findMany: vi.fn() },
  recordingConsent: { findMany: vi.fn() },
  multitrackConsent: { findMany: vi.fn() },
  retainedConsentProof: { findMany: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/crypto/pii', () => ({ tryDecryptPII: (v: string) => `chiaro:${v}` }));

import {
  conPubblicazioneRitirata,
  improntaTitolare,
  leggiRigheProve,
  origineDelPosto,
  periodiPubblicazione,
  periodiSostituiti,
  periodoSostituito,
  postoDaIMieiDati,
  proveConsensoEvento,
  riepilogoProve,
} from './consent-proofs';

const REG = '11111111-2222-4333-8444-555555555555';
const t = (s: string) => new Date(`2026-11-01T${s}:00Z`);

beforeEach(() => {
  vi.clearAllMocks();
  db.retainedConsentProof.findMany.mockResolvedValue([]);
  db.registration.findMany.mockResolvedValue([
    {
      id: REG,
      displayName: 'iscritta',
      consentTimestamp: t('09:00'),
      consentRecording: true,
      consentRecordingWithdrawnAt: t('10:30'),
      consentMultitrack: true,
      consentMultitrackVersion: 2,
      consentMultitrackWithdrawnAt: null,
    },
  ]);
  db.recordingConsent.findMany.mockResolvedValue([
    {
      displayName: 'ospite',
      jitsiUserId: 'guest-1',
      registrationId: null,
      eventModeratorId: null,
      staffAccountId: null,
      consentedAt: t('10:00'),
      withdrawnAt: null,
    },
    {
      displayName: 'relatrice',
      jitsiUserId: 'mod-e-1',
      registrationId: null,
      eventModeratorId: 'g1',
      staffAccountId: null,
      consentedAt: t('09:30'),
      withdrawnAt: null,
    },
    // La stessa relatrice, rientrata: una persona sola.
    {
      displayName: 'relatrice',
      jitsiUserId: 'mod-e-2',
      registrationId: null,
      eventModeratorId: 'g1',
      staffAccountId: null,
      consentedAt: t('09:45'),
      withdrawnAt: null,
    },
  ]);
  db.multitrackConsent.findMany.mockResolvedValue([
    {
      displayName: 'iscritta',
      jitsiUserId: `reg-${REG}-aa`,
      registrationId: REG,
      consentedAt: t('10:05'),
      withdrawnAt: t('10:20'),
      textVersion: 2,
    },
  ]);
});

describe('proveConsensoEvento', () => {
  it('una riga per prova, in ordine di tempo, con ruolo, origine e ritiro', async () => {
    const righe = await proveConsensoEvento('e1');
    expect(
      righe.map((r) => [r.kind, r.source, r.role, r.name, r.withdrawnAt !== null])
    ).toEqual([
      ['recording', 'registration', 'registrant', 'chiaro:iscritta', true],
      ['transcription', 'registration', 'registrant', 'chiaro:iscritta', false],
      ['recording', 'room', 'host', 'chiaro:relatrice', false],
      ['recording', 'room', 'host', 'chiaro:relatrice', false],
      ['recording', 'room', 'guest', 'chiaro:ospite', false],
      ['transcription', 'room', 'registrant', 'chiaro:iscritta', true],
    ]);
    expect(righe[1]!.textVersion).toBe(2);
    expect(righe[0]!.textVersion).toBeNull();
  });

  it('il riepilogo conta persone, non righe: chi rientra conta una volta', async () => {
    // Iscritta: registrazione ritirata; trascrizione data all'iscrizione (vale)
    // e ritirata in sala in un altro momento: vale ancora la prima.
    expect(riepilogoProve(await proveConsensoEvento('e1'))).toEqual({
      recording: { given: 2, withdrawn: 1 },
      transcription: { given: 1, withdrawn: 0 },
      publication: { given: 0, withdrawn: 0 },
    });
  });

  it('senza nomi non decifra niente', async () => {
    const righe = await proveConsensoEvento('e1', { nomi: false });
    expect(righe.every((r) => r.name === null)).toBe(true);
    expect(db.recordingConsent.findMany.mock.calls[0]![0].select.displayName).toBe(false);
  });

  it('un consenso ridato dopo un ritiro porta anche i periodi di prima', async () => {
    db.registration.findMany.mockResolvedValue([]);
    db.multitrackConsent.findMany.mockResolvedValue([]);
    db.recordingConsent.findMany.mockResolvedValue([
      {
        displayName: 'iscritta',
        jitsiUserId: `reg-${REG}-bb`,
        registrationId: REG,
        eventModeratorId: null,
        staffAccountId: null,
        consentedAt: t('11:00'),
        withdrawnAt: null,
        earlierPeriods: [
          {
            consentedAt: t('10:00').toISOString(),
            withdrawnAt: t('10:30').toISOString(),
          },
        ],
      },
    ]);
    const righe = await proveConsensoEvento('e1');
    expect(righe.map((r) => [r.givenAt, r.withdrawnAt])).toEqual([
      [t('10:00').toISOString(), t('10:30').toISOString()],
      [t('11:00').toISOString(), null],
    ]);
    expect(riepilogoProve(righe).recording).toEqual({ given: 1, withdrawn: 0 });
  });

  describe('un periodo sostituito da uno successivo', () => {
    /** La prova di un'iscritta, con il periodo di prima chiuso da una sostituzione. */
    const sostituita = (altri: Record<string, unknown> = {}) => {
      db.registration.findMany.mockResolvedValue([]);
      db.multitrackConsent.findMany.mockResolvedValue([]);
      db.recordingConsent.findMany.mockResolvedValue([
        {
          displayName: 'iscritta',
          jitsiUserId: `reg-${REG}-bb`,
          registrationId: REG,
          eventModeratorId: null,
          staffAccountId: null,
          consentedAt: t('11:00'),
          withdrawnAt: null,
          destination: 'PUBLIC',
          textVersion: 1,
          earlierPeriods: [
            {
              consentedAt: t('10:00').toISOString(),
              withdrawnAt: null,
              destination: 'REGISTRANTS',
              textVersion: 1,
            },
          ],
          ...altri,
        },
      ]);
    };

    it('resta come prova del suo testo, e il consenso vale una volta', async () => {
      sostituita();
      const righe = await proveConsensoEvento('e1');
      // The public text, written before the publication had a box, carries it.
      expect(
        righe.map((r) => [r.kind, r.destination, r.withdrawnAt, r.superata])
      ).toEqual([
        ['recording', 'REGISTRANTS', null, true],
        ['recording', 'PUBLIC', null, false],
        ['publication', 'PUBLIC', null, false],
      ]);
      expect(riepilogoProve(righe).recording).toEqual({ given: 1, withdrawn: 0 });
      expect(riepilogoProve(righe).publication).toEqual({ given: 1, withdrawn: 0 });
    });

    it('chi ritira dopo la sostituzione ha ritirato', async () => {
      sostituita({ withdrawnAt: t('11:30') });
      expect(riepilogoProve(await proveConsensoEvento('e1')).recording).toEqual({
        given: 0,
        withdrawn: 1,
      });
    });

    it('sostituito, ritirato e ridato: il consenso vale', async () => {
      sostituita({
        consentedAt: t('12:00'),
        earlierPeriods: [
          { consentedAt: t('10:00').toISOString(), withdrawnAt: null },
          {
            consentedAt: t('11:00').toISOString(),
            withdrawnAt: t('11:30').toISOString(),
          },
        ],
      });
      const righe = await proveConsensoEvento('e1');
      // The last one is the publication of the public text given again.
      expect(righe.map((r) => r.superata)).toEqual([true, false, false, false]);
      expect(riepilogoProve(righe).recording).toEqual({ given: 1, withdrawn: 0 });
    });

    it('un periodo ritirato resta un ritiro', async () => {
      sostituita({
        earlierPeriods: [
          {
            consentedAt: t('10:00').toISOString(),
            withdrawnAt: t('10:30').toISOString(),
          },
        ],
      });
      expect((await proveConsensoEvento('e1')).map((r) => r.superata)).toEqual([
        false,
        false,
        false,
      ]);
    });

    it('dopo la copia si riconosce uguale: nessun nuovo consenso valido', async () => {
      db.registration.findMany.mockResolvedValue([]);
      db.multitrackConsent.findMany.mockResolvedValue([]);
      db.recordingConsent.findMany.mockResolvedValue([]);
      const conservata = {
        kind: 'recording',
        source: 'room',
        role: 'registrant',
        holderHash: 'impronta',
        displayName: null,
        nameRemovedAt: null,
        textVersion: 1,
        destination: 'PUBLIC',
      };
      db.retainedConsentProof.findMany.mockResolvedValue([
        { ...conservata, givenAt: t('10:00'), withdrawnAt: null },
        { ...conservata, givenAt: t('11:00'), withdrawnAt: t('11:30') },
      ]);
      const righe = await proveConsensoEvento('e1');
      expect(righe.map((r) => r.superata)).toEqual([true, false]);
      expect(riepilogoProve(righe).recording).toEqual({ given: 0, withdrawn: 1 });
    });
  });

  it('riporta destinazione e versione del testo, anche dei periodi precedenti', async () => {
    db.registration.findMany.mockResolvedValue([
      {
        id: REG,
        displayName: 'iscritta',
        consentTimestamp: t('09:00'),
        consentRecording: true,
        consentRecordingDestination: 'REGISTRANTS',
        consentRecordingVersion: 1,
        consentRecordingWithdrawnAt: null,
        consentMultitrack: false,
      },
    ]);
    db.multitrackConsent.findMany.mockResolvedValue([]);
    db.recordingConsent.findMany.mockResolvedValue([
      {
        displayName: 'ospite',
        jitsiUserId: 'guest-1',
        registrationId: null,
        eventModeratorId: null,
        staffAccountId: null,
        consentedAt: t('11:00'),
        withdrawnAt: null,
        destination: 'PUBLIC',
        textVersion: 1,
        earlierPeriods: [
          // Un periodo scritto prima che il testo dichiarasse la destinazione.
          { consentedAt: t('10:00').toISOString(), withdrawnAt: t('10:10').toISOString() },
          {
            consentedAt: t('10:20').toISOString(),
            withdrawnAt: t('10:30').toISOString(),
            destination: 'REGISTRANTS',
            textVersion: 1,
          },
          'non e’ un periodo',
        ],
      },
    ]);
    const righe = await proveConsensoEvento('e1');
    expect(righe.map((r) => [r.destination, r.textVersion])).toEqual([
      ['REGISTRANTS', 1],
      [null, null],
      ['REGISTRANTS', 1],
      ['PUBLIC', 1],
      // The publication the public text carried: no text version of its own.
      ['PUBLIC', null],
    ]);
  });

  it('legge anche le prove conservate: nome, nome tolto e stessa impronta', async () => {
    const adesso = t('12:00');
    const impronta = improntaTitolare('e1', `reg:${REG}`);
    db.retainedConsentProof.findMany.mockResolvedValue([
      {
        kind: 'recording',
        source: 'registration',
        role: 'registrant',
        holderHash: impronta,
        displayName: 'cifrato',
        nameRemovedAt: null,
        textVersion: 1,
        destination: 'PUBLIC',
        givenAt: t('08:00'),
        withdrawnAt: null,
      },
      {
        kind: 'recording',
        source: 'room',
        role: 'guest',
        holderHash: 'altra',
        displayName: null,
        nameRemovedAt: adesso,
        textVersion: null,
        destination: null,
        givenAt: t('08:30'),
        withdrawnAt: adesso,
      },
    ]);
    const righe = await proveConsensoEvento('e1');
    expect(db.retainedConsentProof.findMany.mock.calls[0]![0].where).toEqual({ eventId: 'e1' });
    expect(righe[0]).toMatchObject({
      name: 'chiaro:cifrato',
      nomeRimosso: false,
      conservata: true,
      givenAt: t('08:00').toISOString(),
    });
    expect(righe[1]).toMatchObject({ name: null, nomeRimosso: true, conservata: true });
    // La stessa persona con la sorgente viva e con la prova conservata conta una
    // volta: quella della riga ritirata resta valida grazie alla conservata.
    expect(riepilogoProve(righe).recording).toEqual({ given: 3, withdrawn: 1 });
  });

  it('il titolare non esce in chiaro', async () => {
    const righe = await proveConsensoEvento('e1');
    expect(righe.every((r) => /^[0-9a-f]{64}$/.test(r.holder))).toBe(true);
  });

  it('senza nomi non legge il nome delle prove conservate', async () => {
    await proveConsensoEvento('e1', { nomi: false });
    expect(db.retainedConsentProof.findMany.mock.calls[0]![0].select.displayName).toBe(false);
  });
});

describe('periodiSostituiti', () => {
  const periodo = (givenAt: string, withdrawnAt: string | null, altri = {}) => ({
    kind: 'recording',
    source: 'room',
    role: 'registrant',
    holderHash: 'impronta',
    givenAt: t(givenAt),
    withdrawnAt: withdrawnAt ? t(withdrawnAt) : null,
    ...altri,
  });

  it('publication periods are replaced as the recording ones, apart from the recording', () => {
    const [primo, secondo] = [
      periodo('10:00', null, { kind: 'publication' }),
      periodo('11:00', null, { kind: 'publication' }),
    ];
    const registrazione = periodo('09:00', null);
    expect([...periodiSostituiti([secondo, registrazione, primo])]).toEqual([primo]);
  });

  it('each record that holds a publication is its own sequence', () => {
    const [iscrizione, registrazione, trascrizione] = [
      periodo('09:00', null, {
        kind: 'publication',
        source: 'self-service',
        carrier: 'registration:transcription',
      }),
      periodo('10:00', null, { kind: 'publication', carrier: 'recording' }),
      periodo('11:00', null, { kind: 'publication', carrier: 'transcription' }),
    ];
    expect(periodiSostituiti([iscrizione, registrazione, trascrizione]).size).toBe(0);
    const dopo = periodo('12:00', null, { kind: 'publication', carrier: 'recording' });
    expect([...periodiSostituiti([iscrizione, registrazione, trascrizione, dopo])]).toEqual([
      registrazione,
    ]);
  });

  it('a publication given at the same moment on another proof replaces nothing', () => {
    const [registrazione, trascrizione] = [
      periodo('10:00', null, { kind: 'publication' }),
      periodo('10:00', null, { kind: 'publication' }),
    ];
    expect(periodiSostituiti([registrazione, trascrizione]).size).toBe(0);
  });

  it('un periodo aperto seguito da un altro e’ sostituito; l’ultimo no', () => {
    const [primo, secondo] = [periodo('10:00', null), periodo('11:00', null)];
    expect([...periodiSostituiti([secondo, primo])]).toEqual([primo]);
  });

  it('un periodo ritirato prima del successivo non e’ sostituito', () => {
    expect(
      periodiSostituiti([periodo('10:00', '10:30'), periodo('11:00', null)]).size
    ).toBe(0);
  });

  it('un ritiro scritto dopo la copia lo lascia sostituito', () => {
    const primo = periodo('10:00', '12:00');
    expect([...periodiSostituiti([primo, periodo('11:00', '12:00')])]).toEqual([primo]);
  });

  it('la prova dell’iscrizione non e’ un periodo di quella di sala', () => {
    expect(
      periodiSostituiti([
        periodo('09:00', null, { source: 'registration' }),
        periodo('10:00', null),
      ]).size
    ).toBe(0);
  });

  it('le prove di sala di chi conduce sono una per posto, e non si sostituiscono', () => {
    expect(
      periodiSostituiti([
        periodo('10:00', null, { role: 'host' }),
        periodo('11:00', '11:30', { role: 'host' }),
      ]).size
    ).toBe(0);
  });

  it('non mescola titolari diversi', () => {
    expect(
      periodiSostituiti([
        periodo('10:00', null),
        periodo('11:00', null, { holderHash: 'altra' }),
      ]).size
    ).toBe(0);
  });

  it('un periodo dato dai propri dati e’ un periodo della stessa prova di sala', () => {
    const primo = periodo('10:00', null, { source: 'self-service' });
    expect([...periodiSostituiti([primo, periodo('11:00', null)])]).toEqual([primo]);
  });
});

describe('periodoSostituito: the publication', () => {
  const base = {
    jitsiUserId: `reg-${REG}-abcd1234`,
    consentedAt: t('09:00'),
    withdrawnAt: null,
    destination: 'PUBLIC' as const,
    textVersion: 2,
  };

  it('keeps the withdrawal of a publication its public text included', () => {
    expect(periodoSostituito({ ...base, publicationWithdrawnAt: t('10:00') })).toMatchObject({
      publicationConsentedAt: null,
      publicationWithdrawnAt: t('10:00').toISOString(),
    });
  });

  it('without any publication time, says nothing about it', () => {
    expect(periodoSostituito(base)).not.toHaveProperty('publicationWithdrawnAt');
  });
});

describe('conPubblicazioneRitirata', () => {
  it('adds the current period only when it was given and withdrawn', () => {
    const ora = { consentedAt: t('09:00'), withdrawnAt: null };
    expect(conPubblicazioneRitirata(null, ora)).toBe(undefined);
    const soloRitiro = { consentedAt: null, withdrawnAt: t('10:00') };
    expect(conPubblicazioneRitirata(null, soloRitiro)).toBe(undefined);
    const prima = [
      { consentedAt: t('08:00').toISOString(), withdrawnAt: t('08:30').toISOString() },
    ];
    const ritirata = { consentedAt: t('09:00'), withdrawnAt: t('10:00') };
    expect(conPubblicazioneRitirata(prima, ritirata)).toEqual([
      ...prima,
      { consentedAt: t('09:00').toISOString(), withdrawnAt: t('10:00').toISOString() },
    ]);
  });

  it('reads only well-formed periods', () => {
    const misti = [{ consentedAt: 'a' }, 3, null, { consentedAt: 'b', withdrawnAt: 'c' }];
    expect(periodiPubblicazione(misti)).toEqual([{ consentedAt: 'b', withdrawnAt: 'c' }]);
    expect(periodiPubblicazione({})).toEqual([]);
  });
});

describe('origineDelPosto', () => {
  it('il posto di «I miei dati» e’ quello dell’iscrizione, non un ingresso', () => {
    expect(postoDaIMieiDati(REG)).toBe(`reg-${REG}-mydata`);
    expect(origineDelPosto(postoDaIMieiDati(REG))).toBe('self-service');
  });

  it('ogni altro posto e’ un ingresso in sala', () => {
    expect(origineDelPosto(`reg-${REG}-abcd1234`)).toBe('room');
    expect(origineDelPosto('guest-1-mydata')).toBe('room');
    expect(origineDelPosto('mod-e-1')).toBe('room');
  });
});

describe('leggiRigheProve', () => {
  it('senza filtri legge tutto l’evento, con il cifrato e gli indirizzi', async () => {
    db.registration.findMany.mockResolvedValue([
      {
        id: REG,
        displayName: 'iscritta',
        emailHash: 'impronta-iscritta',
        locale: 'it',
        consentTimestamp: t('09:00'),
        consentRecording: true,
        consentRecordingWithdrawnAt: null,
        consentMultitrack: false,
      },
    ]);
    db.recordingConsent.findMany.mockResolvedValue([
      {
        displayName: 'relatrice',
        jitsiUserId: 'mod-e-1',
        registrationId: null,
        eventModeratorId: 'g1',
        staffAccountId: null,
        locale: 'en',
        consentedAt: t('09:30'),
        withdrawnAt: null,
        eventModerator: { emailHash: 'impronta-relatrice' },
      },
      {
        displayName: 'staff',
        jitsiUserId: 'mod-e-2',
        registrationId: null,
        eventModeratorId: null,
        staffAccountId: 's1',
        locale: null,
        consentedAt: t('09:40'),
        withdrawnAt: null,
        staffAccount: { emailHash: 'impronta-staff' },
      },
    ]);
    db.multitrackConsent.findMany.mockResolvedValue([
      {
        displayName: 'iscritta',
        jitsiUserId: `reg-${REG}-aa`,
        registrationId: REG,
        locale: 'it',
        consentedAt: t('10:05'),
        withdrawnAt: null,
        textVersion: 2,
        registration: { emailHash: 'impronta-iscritta' },
      },
    ]);
    const righe = await leggiRigheProve(
      db as unknown as Parameters<typeof leggiRigheProve>[0],
      'e1'
    );
    expect(db.registration.findMany.mock.calls[0]![0].where.id).toBeUndefined();
    expect(righe.map((r) => [r.displayName, r.emailHash, r.holder])).toEqual([
      ['iscritta', 'impronta-iscritta', `reg:${REG}`],
      ['relatrice', 'impronta-relatrice', 'concessione:g1'],
      ['staff', 'impronta-staff', 'staff:s1'],
      ['iscritta', 'impronta-iscritta', `reg:${REG}`],
    ]);
  });

  it('un ospite non ha un indirizzo', async () => {
    const righe = await leggiRigheProve(
      db as unknown as Parameters<typeof leggiRigheProve>[0],
      'e1'
    );
    expect(righe.find((r) => r.holder === 'posto:guest-1')?.emailHash).toBeNull();
  });

  it('filtra per iscrizione', async () => {
    await leggiRigheProve(db as unknown as Parameters<typeof leggiRigheProve>[0], 'e1', {
      registrationIds: ['r1'],
    });
    expect(db.registration.findMany.mock.calls[0]![0].where.id).toEqual({ in: ['r1'] });
    expect(db.recordingConsent.findMany.mock.calls[0]![0].where.OR).toEqual([
      { registrationId: { in: ['r1'] } },
      { eventModeratorId: { in: [] } },
      { staffAccountId: { in: [] } },
    ]);
    expect(db.multitrackConsent.findMany.mock.calls[0]![0].where.OR).toEqual([
      { registrationId: { in: ['r1'] } },
      { eventModeratorId: { in: [] } },
      { staffAccountId: { in: [] } },
    ]);
  });

  it('filtra per concessione: restano fuori le prove delle iscrizioni', async () => {
    await leggiRigheProve(db as unknown as Parameters<typeof leggiRigheProve>[0], 'e1', {
      grantIds: ['g1'],
    });
    expect(db.registration.findMany.mock.calls[0]![0].where.id).toEqual({ in: [] });
    expect(db.recordingConsent.findMany.mock.calls[0]![0].where.OR).toEqual([
      { registrationId: { in: [] } },
      { eventModeratorId: { in: ['g1'] } },
      { staffAccountId: { in: [] } },
    ]);
    expect(db.multitrackConsent.findMany.mock.calls[0]![0].where.OR).toEqual([
      { registrationId: { in: [] } },
      { eventModeratorId: { in: ['g1'] } },
      { staffAccountId: { in: [] } },
    ]);
  });

  it('filtra per account dello staff: restano fuori le prove delle iscrizioni', async () => {
    await leggiRigheProve(db as unknown as Parameters<typeof leggiRigheProve>[0], 'e1', {
      staffAccountIds: ['s1'],
    });
    expect(db.registration.findMany.mock.calls[0]![0].where.id).toEqual({ in: [] });
    expect(db.recordingConsent.findMany.mock.calls[0]![0].where.OR).toEqual([
      { registrationId: { in: [] } },
      { eventModeratorId: { in: [] } },
      { staffAccountId: { in: ['s1'] } },
    ]);
  });

  it('filtra per impronta: trova le prove di chi non ha piu\' concessione o account', async () => {
    await leggiRigheProve(db as unknown as Parameters<typeof leggiRigheProve>[0], 'e1', {
      emailHash: 'impronta',
    });
    expect(db.registration.findMany.mock.calls[0]![0].where.id).toEqual({ in: [] });
    for (const tabella of [db.recordingConsent, db.multitrackConsent]) {
      expect(tabella.findMany.mock.calls[0]![0].where.OR).toContainEqual({
        emailHash: 'impronta',
      });
    }
  });

  it('la prova della trascrizione di chi conduce si lega come quella della registrazione', async () => {
    db.registration.findMany.mockResolvedValue([]);
    db.recordingConsent.findMany.mockResolvedValue([]);
    db.multitrackConsent.findMany.mockResolvedValue([
      {
        displayName: 'cifrato',
        jitsiUserId: 'mod-e1-aa',
        registrationId: null,
        eventModeratorId: 'g1',
        staffAccountId: null,
        emailHash: null,
        locale: 'it',
        consentedAt: new Date('2026-10-01T09:00:00Z'),
        withdrawnAt: null,
        textVersion: 2,
        registration: null,
        eventModerator: { emailHash: 'della-concessione' },
        staffAccount: null,
      },
    ]);
    const [riga] = await leggiRigheProve(
      db as unknown as Parameters<typeof leggiRigheProve>[0],
      'e1'
    );
    expect(riga).toMatchObject({
      kind: 'transcription',
      role: 'host',
      emailHash: 'della-concessione',
      holder: 'concessione:g1',
    });
  });

  it('l\'impronta scritta con il consenso resta se concessione e account se ne vanno', async () => {
    db.registration.findMany.mockResolvedValue([]);
    db.multitrackConsent.findMany.mockResolvedValue([]);
    db.recordingConsent.findMany.mockResolvedValue([
      {
        displayName: 'cifrato',
        jitsiUserId: 'mod-e1-aa',
        registrationId: null,
        eventModeratorId: null,
        staffAccountId: null,
        emailHash: 'scritta-sulla-prova',
        locale: 'it',
        consentedAt: new Date('2026-10-01T09:00:00Z'),
        withdrawnAt: null,
        earlierPeriods: null,
        destination: 'PUBLIC',
        textVersion: 1,
        registration: null,
        eventModerator: null,
        staffAccount: null,
      },
    ]);
    const [riga] = await leggiRigheProve(
      db as unknown as Parameters<typeof leggiRigheProve>[0],
      'e1'
    );
    expect(riga).toMatchObject({ role: 'host', emailHash: 'scritta-sulla-prova' });
  });
});

describe('leggiRigheProve: the publication', () => {
  const leggi = () =>
    leggiRigheProve(db as unknown as Parameters<typeof leggiRigheProve>[0], 'e1');
  const iscrizione = (altri: Record<string, unknown>) => ({
    id: REG,
    displayName: 'iscritta',
    emailHash: 'impronta-iscritta',
    locale: 'it',
    consentTimestamp: t('09:00'),
    consentRecording: true,
    consentRecordingDestination: 'PUBLIC',
    consentRecordingVersion: 4,
    consentRecordingWithdrawnAt: null,
    consentMultitrack: false,
    consentMultitrackWithdrawnAt: null,
    consentPublication: null,
    consentPublicationWithdrawnAt: null,
    ...altri,
  });
  const provaDiSala = (altri: Record<string, unknown>) => ({
    displayName: 'ospite',
    jitsiUserId: 'guest-1',
    registrationId: null,
    eventModeratorId: null,
    staffAccountId: null,
    emailHash: null,
    locale: 'it',
    consentedAt: t('10:00'),
    withdrawnAt: null,
    earlierPeriods: null,
    destination: 'REGISTRANTS',
    textVersion: 4,
    publicationConsentedAt: null,
    publicationWithdrawnAt: null,
    registration: null,
    eventModerator: null,
    staffAccount: null,
    ...altri,
  });
  const pubblicazioni = (righe: Awaited<ReturnType<typeof leggi>>) =>
    righe
      .filter((r) => r.kind === 'publication')
      .map((r) => [r.holder, r.givenAt, r.withdrawnAt, r.destination, r.textVersion]);

  beforeEach(() => {
    db.registration.findMany.mockResolvedValue([]);
    db.recordingConsent.findMany.mockResolvedValue([]);
    db.multitrackConsent.findMany.mockResolvedValue([]);
  });

  it('reads the publication columns of every source', async () => {
    await leggi();
    expect(db.registration.findMany.mock.calls[0]![0].select).toMatchObject({
      consentPublication: true,
      consentPublicationWithdrawnAt: true,
    });
    for (const tabella of [db.recordingConsent, db.multitrackConsent]) {
      expect(tabella.findMany.mock.calls[0]![0].select).toMatchObject({
        publicationConsentedAt: true,
        publicationWithdrawnAt: true,
      });
    }
  });

  it('a registration with the publication box gives a row of its own', async () => {
    db.registration.findMany.mockResolvedValue([iscrizione({ consentPublication: true })]);
    const righe = await leggi();
    expect(righe.map((r) => r.kind)).toEqual(['recording', 'publication']);
    expect(pubblicazioni(righe)).toEqual([
      [`reg:${REG}`, t('09:00').toISOString(), null, 'PUBLIC', null],
    ]);
  });

  it('a registration that left the box empty has no publication row', async () => {
    db.registration.findMany.mockResolvedValue([
      iscrizione({ consentPublication: false, consentRecordingDestination: 'REGISTRANTS' }),
    ]);
    expect(pubblicazioni(await leggi())).toEqual([]);
  });

  it('a legacy registration on a public text carries the publication', async () => {
    db.registration.findMany.mockResolvedValue([
      iscrizione({ consentRecordingVersion: 1, consentPublication: null }),
    ]);
    expect(pubblicazioni(await leggi())).toEqual([
      [`reg:${REG}`, t('09:00').toISOString(), null, 'PUBLIC', null],
    ]);
  });

  it('a legacy registration on a reserved text carries none', async () => {
    db.registration.findMany.mockResolvedValue([
      iscrizione({ consentRecordingDestination: 'REGISTRANTS', consentPublication: null }),
    ]);
    expect(pubblicazioni(await leggi())).toEqual([]);
  });

  it('the registration publication ends with its withdrawal, or with the consent', async () => {
    db.registration.findMany.mockResolvedValue([
      iscrizione({ consentPublication: true, consentPublicationWithdrawnAt: t('11:00') }),
    ]);
    const righe = await leggi();
    // The recording stays; only the publication was withdrawn.
    expect(righe.find((r) => r.kind === 'recording')?.withdrawnAt).toBeNull();
    expect(righe.find((r) => r.kind === 'publication')?.withdrawnAt).toBe(
      t('11:00').toISOString()
    );

    db.registration.findMany.mockResolvedValue([
      iscrizione({ consentPublication: true, consentRecordingWithdrawnAt: t('12:00') }),
    ]);
    expect((await leggi()).find((r) => r.kind === 'publication')?.withdrawnAt).toBe(
      t('12:00').toISOString()
    );
  });

  it('where only the transcription was asked, the publication ends with it', async () => {
    db.registration.findMany.mockResolvedValue([
      iscrizione({
        consentRecording: null,
        consentRecordingDestination: null,
        consentMultitrack: true,
        consentMultitrackVersion: 2,
        consentMultitrackWithdrawnAt: t('12:30'),
        consentPublication: true,
      }),
    ]);
    const righe = await leggi();
    expect(righe.map((r) => r.kind)).toEqual(['transcription', 'publication']);
    expect(righe[1]!.withdrawnAt).toBe(t('12:30').toISOString());
  });

  it('a room proof with the new box: the row starts when the box was ticked', async () => {
    db.recordingConsent.findMany.mockResolvedValue([
      provaDiSala({ destination: 'PUBLIC', publicationConsentedAt: t('10:15') }),
    ]);
    const righe = await leggi();
    expect(righe.map((r) => [r.kind, r.source, r.superata])).toEqual([
      ['recording', 'room', false],
      ['publication', 'room', false],
    ]);
    expect(pubblicazioni(righe)).toEqual([
      ['posto:guest-1', t('10:15').toISOString(), null, 'PUBLIC', null],
    ]);
  });

  it('a reserved proof given the publication later carries it', async () => {
    db.recordingConsent.findMany.mockResolvedValue([
      provaDiSala({ destination: 'REGISTRANTS', publicationConsentedAt: t('10:40') }),
    ]);
    expect(pubblicazioni(await leggi())).toEqual([
      ['posto:guest-1', t('10:40').toISOString(), null, 'PUBLIC', null],
    ]);
  });

  it('a legacy room proof on a public text carries it from the consent', async () => {
    db.recordingConsent.findMany.mockResolvedValue([
      provaDiSala({ destination: 'PUBLIC', textVersion: 1 }),
    ]);
    expect(pubblicazioni(await leggi())).toEqual([
      ['posto:guest-1', t('10:00').toISOString(), null, 'PUBLIC', null],
    ]);
  });

  it('a reserved room proof without the box carries none', async () => {
    db.recordingConsent.findMany.mockResolvedValue([provaDiSala({})]);
    expect((await leggi()).map((r) => r.kind)).toEqual(['recording']);
  });

  it('a withdrawn publication keeps the recording given', async () => {
    db.recordingConsent.findMany.mockResolvedValue([
      provaDiSala({
        destination: 'PUBLIC',
        publicationConsentedAt: t('10:00'),
        publicationWithdrawnAt: t('10:50'),
      }),
    ]);
    const righe = await leggi();
    expect(righe.map((r) => [r.kind, r.withdrawnAt])).toEqual([
      ['recording', null],
      ['publication', t('10:50').toISOString()],
    ]);
  });

  it('the publication of a withdrawn recording ends with it', async () => {
    db.recordingConsent.findMany.mockResolvedValue([
      provaDiSala({
        destination: 'PUBLIC',
        publicationConsentedAt: t('10:00'),
        withdrawnAt: t('11:00'),
      }),
    ]);
    expect((await leggi()).map((r) => [r.kind, r.withdrawnAt])).toEqual([
      ['recording', t('11:00').toISOString()],
      ['publication', t('11:00').toISOString()],
    ]);
  });

  it('an earlier period keeps its publication, replaced or withdrawn', async () => {
    db.recordingConsent.findMany.mockResolvedValue([
      provaDiSala({
        consentedAt: t('11:00'),
        destination: 'PUBLIC',
        publicationConsentedAt: t('11:00'),
        earlierPeriods: [
          // Replaced with the publication still standing.
          {
            consentedAt: t('09:00').toISOString(),
            withdrawnAt: null,
            destination: 'PUBLIC',
            textVersion: 4,
            publicationConsentedAt: t('09:05').toISOString(),
            publicationWithdrawnAt: null,
          },
          // Replaced after the publication alone was withdrawn.
          {
            consentedAt: t('10:00').toISOString(),
            withdrawnAt: null,
            destination: 'PUBLIC',
            textVersion: 4,
            publicationConsentedAt: t('10:00').toISOString(),
            publicationWithdrawnAt: t('10:30').toISOString(),
          },
        ],
      }),
    ]);
    const righe = await leggi();
    expect(
      righe
        .filter((r) => r.kind === 'publication')
        .map((r) => [r.givenAt, r.withdrawnAt, r.superata])
    ).toEqual([
      [t('09:05').toISOString(), null, true],
      [t('10:00').toISOString(), t('10:30').toISOString(), false],
      [t('11:00').toISOString(), null, false],
    ]);
  });

  it('a transcription proof with the publication gives a row of its own', async () => {
    db.multitrackConsent.findMany.mockResolvedValue([
      {
        displayName: 'iscritta',
        jitsiUserId: `reg-${REG}-aa`,
        registrationId: REG,
        eventModeratorId: null,
        staffAccountId: null,
        emailHash: null,
        locale: 'it',
        consentedAt: t('10:05'),
        withdrawnAt: null,
        textVersion: 2,
        publicationConsentedAt: t('10:06'),
        publicationWithdrawnAt: null,
        registration: { emailHash: 'impronta-iscritta' },
        eventModerator: null,
        staffAccount: null,
      },
      {
        displayName: 'ospite',
        jitsiUserId: 'guest-2',
        registrationId: null,
        eventModeratorId: null,
        staffAccountId: null,
        emailHash: null,
        locale: 'it',
        consentedAt: t('10:10'),
        withdrawnAt: t('10:40'),
        textVersion: 2,
        publicationConsentedAt: t('10:10'),
        publicationWithdrawnAt: null,
        registration: null,
        eventModerator: null,
        staffAccount: null,
      },
    ]);
    const righe = await leggi();
    expect(righe.map((r) => r.kind)).toEqual([
      'transcription',
      'publication',
      'transcription',
      'publication',
    ]);
    expect(righe[1]).toMatchObject({
      role: 'registrant',
      emailHash: 'impronta-iscritta',
      holder: `reg:${REG}`,
    });
    // It ends with its withdrawal, or with the transcription it rides on.
    expect(pubblicazioni(righe)).toEqual([
      [`reg:${REG}`, t('10:06').toISOString(), null, 'PUBLIC', null],
      ['posto:guest-2', t('10:10').toISOString(), t('10:40').toISOString(), 'PUBLIC', null],
    ]);
  });

  it('a transcription proof without the publication gives none', async () => {
    db.multitrackConsent.findMany.mockResolvedValue([
      {
        displayName: 'ospite',
        jitsiUserId: 'guest-2',
        registrationId: null,
        eventModeratorId: null,
        staffAccountId: null,
        emailHash: null,
        locale: 'it',
        consentedAt: t('10:10'),
        withdrawnAt: null,
        textVersion: 2,
        publicationConsentedAt: null,
        publicationWithdrawnAt: null,
        registration: null,
        eventModerator: null,
        staffAccount: null,
      },
    ]);
    expect((await leggi()).map((r) => r.kind)).toEqual(['transcription']);
  });

  it('the summary counts the publication per person', async () => {
    db.registration.findMany.mockResolvedValue([iscrizione({ consentPublication: true })]);
    db.recordingConsent.findMany.mockResolvedValue([
      // The same registrant, in the room: one person.
      provaDiSala({
        jitsiUserId: `reg-${REG}-bb`,
        registrationId: REG,
        destination: 'PUBLIC',
        publicationConsentedAt: t('10:00'),
      }),
      provaDiSala({
        jitsiUserId: 'guest-3',
        destination: 'PUBLIC',
        publicationConsentedAt: t('10:00'),
        publicationWithdrawnAt: t('10:20'),
      }),
    ]);
    expect(riepilogoProve(await proveConsensoEvento('e1')).publication).toEqual({
      given: 1,
      withdrawn: 1,
    });
  });
});
