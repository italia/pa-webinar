// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as RicevutaModulo from '@/lib/email/consent-receipt';

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  ritiraConsensi: vi.fn(async () => ({ registrazione: true, trascrizione: true })),
  ritiraComunicazioni: vi.fn(async () => true),
  ritiraProvaConservata: vi.fn(async (): Promise<string[] | null> => ['p1']),
  applicaSpuntaInAttesa: vi.fn(async () => true),
  verifyGdprToken: vi.fn(),
  daiConsenso: vi.fn(async (): Promise<string> => 'dato'),
  registrationFindUnique: vi.fn(),
  eventFindUnique: vi.fn(),
  provaDiSala: vi.fn(),
  titolare: vi.fn(),
  ricevuta: vi.fn(async () => true),
}));

vi.mock('@/lib/db', () => ({
  prisma: {
    registration: { findFirst: mocks.findFirst, findUnique: mocks.registrationFindUnique },
    event: { findUnique: mocks.eventFindUnique },
  },
}));
vi.mock('@/lib/gdpr/consent-proofs', () => ({ provaDiSalaDellaPersona: mocks.provaDiSala }));
vi.mock('@/lib/email/consent-receipt', async (orig) => ({
  ...(await orig<typeof RicevutaModulo>()),
  titolareDeiPosti: mocks.titolare,
  ricevutaAlTitolare: mocks.ricevuta,
}));
vi.mock('@/lib/persons/spunta-in-attesa', () => ({
  applicaSpuntaInAttesa: mocks.applicaSpuntaInAttesa,
}));
vi.mock('@/lib/gdpr/request-token', () => ({ verifyGdprToken: mocks.verifyGdprToken }));
vi.mock('@/lib/gdpr/consent-giving', () => ({ daiConsenso: mocks.daiConsenso }));
vi.mock('@/lib/gdpr/retained-consent-proofs', () => ({
  ritiraProvaConservata: mocks.ritiraProvaConservata,
}));
vi.mock('@/lib/live/consent-withdrawal', () => ({
  ritiraConsensi: mocks.ritiraConsensi,
  ritiraComunicazioni: mocks.ritiraComunicazioni,
}));

import { POST } from './route';

const ISCRIZIONE = '11111111-1111-4111-8111-111111111111';
const PROVA = '22222222-2222-4222-8222-222222222222';
let ip = 0;

function richiesta(
  corpo: Record<string, unknown>,
  token: string | null = 'token-valido'
) {
  ip += 1;
  return POST(
    new Request('http://localhost/api/gdpr/consents', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `198.51.100.${ip}`,
      },
      body: JSON.stringify({ ...corpo, ...(token ? { token } : {}) }),
    }) as unknown as NextRequest,
    { params: Promise.resolve({}) } as never
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyGdprToken.mockReturnValue({ emailHash: 'impronta' });
  mocks.findFirst.mockResolvedValue({ id: ISCRIZIONE, eventId: 'evento-1' });
  mocks.ritiraProvaConservata.mockResolvedValue(['p1']);
  mocks.applicaSpuntaInAttesa.mockResolvedValue(true);
  mocks.daiConsenso.mockResolvedValue('dato');
  mocks.registrationFindUnique.mockResolvedValue({
    locale: 'de',
    event: { id: 'evento-1', title: { it: 'Evento' }, timezone: 'Europe/Rome' },
  });
  mocks.eventFindUnique.mockResolvedValue({
    id: 'evento-1',
    title: { it: 'Evento' },
    timezone: 'Europe/Rome',
  });
  mocks.provaDiSala.mockResolvedValue(null);
  mocks.titolare.mockResolvedValue(null);
  mocks.ricevuta.mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /api/gdpr/consents', () => {
  it('senza link firmato non si tocca niente', async () => {
    expect(
      (await richiesta({ registrationId: ISCRIZIONE, consent: 'recording' }, null)).status
    ).toBe(422);
    mocks.verifyGdprToken.mockReturnValue(null);
    expect(
      (await richiesta({ registrationId: ISCRIZIONE, consent: 'recording' })).status
    ).toBe(401);
    expect(mocks.ritiraConsensi).not.toHaveBeenCalled();
  });

  it("i link dell'email non valgono qui: serve il token della pagina", async () => {
    await richiesta({ registrationId: ISCRIZIONE, consent: 'recording' });
    expect(mocks.verifyGdprToken).toHaveBeenCalledWith('token-valido', 'consents');
  });

  it("si tocca solo un'iscrizione dello stesso indirizzo", async () => {
    mocks.findFirst.mockResolvedValue(null);
    const res = await richiesta({ registrationId: ISCRIZIONE, consent: 'recording' });
    expect(res.status).toBe(404);
    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ISCRIZIONE, emailHash: 'impronta' } })
    );
    expect(mocks.ritiraConsensi).not.toHaveBeenCalled();
  });

  it('ritira la registrazione, con la trascrizione che ne dipende', async () => {
    const res = await richiesta({ registrationId: ISCRIZIONE, consent: 'recording' });
    expect(res.status).toBe(200);
    expect(mocks.ritiraConsensi).toHaveBeenCalledWith(
      'evento-1',
      [],
      { registrazione: true, trascrizione: true, pubblicazione: false },
      expect.any(Date),
      { iscrizioni: [ISCRIZIONE], origine: 'self-service' }
    );
  });

  it('dove chi partecipa non entra nel video la registrazione si ritira da sola', async () => {
    vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
    vi.stubEnv('RECORDING_PARTICIPANT_VOICE', '');
    await richiesta({ registrationId: ISCRIZIONE, consent: 'recording' });
    expect(mocks.ritiraConsensi).toHaveBeenCalledWith(
      'evento-1',
      [],
      { registrazione: true, trascrizione: false, pubblicazione: false },
      expect.any(Date),
      { iscrizioni: [ISCRIZIONE], origine: 'self-service' }
    );
    mocks.ritiraProvaConservata.mockResolvedValue(['p1', 'p2']);
    const res = await richiesta({ proofId: PROVA, consent: 'recording' });
    expect(mocks.ritiraProvaConservata).toHaveBeenCalledWith(
      'impronta',
      PROVA,
      'recording',
      expect.any(Date),
      { trascrizione: false }
    );
    // The page marks the kept proofs the rule ended.
    expect(await res.json()).toEqual({ withdrawn: 'recording', withdrawnProofIds: ['p1', 'p2'] });
  });

  it('ritira la sola trascrizione', async () => {
    await richiesta({ registrationId: ISCRIZIONE, consent: 'transcription' });
    expect(mocks.ritiraConsensi).toHaveBeenCalledWith(
      'evento-1',
      [],
      { registrazione: false, trascrizione: true, pubblicazione: false },
      expect.any(Date),
      { iscrizioni: [ISCRIZIONE], origine: 'self-service' }
    );
  });

  it('withdraws only the publication', async () => {
    const res = await richiesta({ registrationId: ISCRIZIONE, consent: 'publication' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ withdrawn: 'publication' });
    expect(mocks.ritiraConsensi).toHaveBeenCalledWith(
      'evento-1',
      [],
      { registrazione: false, trascrizione: true, pubblicazione: true },
      expect.any(Date),
      { iscrizioni: [ISCRIZIONE], origine: 'self-service' }
    );
    expect(mocks.ritiraComunicazioni).not.toHaveBeenCalled();
  });

  it('withdraws the publication of a retained proof', async () => {
    const res = await richiesta({ proofId: PROVA, consent: 'publication' });
    expect(res.status).toBe(200);
    expect(mocks.ritiraProvaConservata).toHaveBeenCalledWith(
      'impronta',
      PROVA,
      'publication',
      expect.any(Date),
      { trascrizione: true }
    );
    expect(mocks.ritiraConsensi).not.toHaveBeenCalled();
  });

  it('ritira le comunicazioni future', async () => {
    await richiesta({ registrationId: ISCRIZIONE, consent: 'futureCommunications' });
    expect(mocks.ritiraComunicazioni).toHaveBeenCalledWith('impronta');
    expect(mocks.ritiraConsensi).not.toHaveBeenCalled();
  });

  it('conferma la spunta della rubrica in attesa', async () => {
    const res = await richiesta({ registrationId: ISCRIZIONE, confirmAddressBook: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ confirmed: 'addressBook' });
    expect(mocks.applicaSpuntaInAttesa).toHaveBeenCalledWith(ISCRIZIONE, 'self-service');
    expect(mocks.ritiraComunicazioni).not.toHaveBeenCalled();
  });

  it('non conferma la spunta di un altro indirizzo, né senza link firmato', async () => {
    mocks.findFirst.mockResolvedValue(null);
    expect(
      (await richiesta({ registrationId: ISCRIZIONE, confirmAddressBook: true })).status
    ).toBe(404);
    mocks.verifyGdprToken.mockReturnValue(null);
    expect(
      (await richiesta({ registrationId: ISCRIZIONE, confirmAddressBook: true })).status
    ).toBe(401);
    expect(mocks.applicaSpuntaInAttesa).not.toHaveBeenCalled();
  });

  it('una spunta che non aspetta piu’ non risulta confermata', async () => {
    mocks.applicaSpuntaInAttesa.mockResolvedValue(false);
    const res = await richiesta({ registrationId: ISCRIZIONE, confirmAddressBook: true });
    expect(res.status).toBe(404);
  });

  it('`confirmAddressBook` vale solo vero, e mai insieme a un ritiro', async () => {
    expect(
      (await richiesta({ registrationId: ISCRIZIONE, confirmAddressBook: false })).status
    ).toBe(422);
    expect(
      (
        await richiesta({
          registrationId: ISCRIZIONE,
          consent: 'recording',
          confirmAddressBook: true,
        })
      ).status
    ).toBe(422);
  });

  it("un consenso che non esiste e' un errore", async () => {
    const res = await richiesta({ registrationId: ISCRIZIONE, consent: 'tutto' });
    expect(res.status).toBe(422);
  });

  it('una prova conservata si ritira con il suo id, per lo stesso indirizzo', async () => {
    const res = await richiesta({ proofId: PROVA, consent: 'recording' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ withdrawn: 'recording', withdrawnProofIds: ['p1'] });
    expect(mocks.ritiraProvaConservata).toHaveBeenCalledWith(
      'impronta',
      PROVA,
      'recording',
      expect.any(Date),
      { trascrizione: true }
    );
    expect(mocks.findFirst).not.toHaveBeenCalled();
    expect(mocks.ritiraConsensi).not.toHaveBeenCalled();
  });

  it('una prova di un altro indirizzo risponde 404', async () => {
    mocks.ritiraProvaConservata.mockResolvedValue(null);
    const res = await richiesta({ proofId: PROVA, consent: 'transcription' });
    expect(res.status).toBe(404);
  });

  it('il link scaduto non ritira neanche una prova', async () => {
    mocks.verifyGdprToken.mockReturnValue(null);
    const res = await richiesta({ proofId: PROVA, consent: 'recording' });
    expect(res.status).toBe(401);
    expect(mocks.ritiraProvaConservata).not.toHaveBeenCalled();
  });

  it('accetta esattamente uno tra iscrizione e prova', async () => {
    expect(
      (await richiesta({ registrationId: ISCRIZIONE, proofId: PROVA, consent: 'recording' }))
        .status
    ).toBe(422);
    expect((await richiesta({ consent: 'recording' })).status).toBe(422);
    expect(mocks.ritiraProvaConservata).not.toHaveBeenCalled();
    expect(mocks.ritiraConsensi).not.toHaveBeenCalled();
  });

  it('le comunicazioni future non si ritirano da una prova', async () => {
    const res = await richiesta({ proofId: PROVA, consent: 'futureCommunications' });
    expect(res.status).toBe(422);
    expect(mocks.ritiraComunicazioni).not.toHaveBeenCalled();
  });

  describe('un consenso dato di nuovo', () => {
    it('con il token della pagina, per la registrazione con il testo letto', async () => {
      const res = await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'recording',
        give: true,
        recordingDestination: 'PUBLIC',
        recordingVersion: 2,
        locale: 'de',
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ given: 'recording' });
      expect(mocks.verifyGdprToken).toHaveBeenCalledWith('token-valido', 'consents');
      expect(mocks.daiConsenso).toHaveBeenCalledWith('impronta', ISCRIZIONE, 'recording', {
        letto: { destinazione: 'PUBLIC', versione: 2, trascrizione: undefined },
        locale: 'de',
      });
      expect(mocks.ritiraConsensi).not.toHaveBeenCalled();
    });

    it('senza il testo letto non vale; una lingua sconosciuta si ignora', async () => {
      expect(
        (await richiesta({ registrationId: ISCRIZIONE, consent: 'recording', give: true })).status
      ).toBe(422);
      // Senza la versione del testo decide la libreria: «testo cambiato».
      await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'recording',
        give: true,
        recordingDestination: null,
      });
      expect(mocks.daiConsenso).toHaveBeenLastCalledWith('impronta', ISCRIZIONE, 'recording', {
        letto: { destinazione: null, versione: undefined, trascrizione: undefined },
        locale: null,
      });
      // Senza la casella letta decide la libreria: «testo cambiato», si ricarica.
      await richiesta({ registrationId: ISCRIZIONE, consent: 'transcription', give: true });
      expect(mocks.daiConsenso).toHaveBeenLastCalledWith('impronta', ISCRIZIONE, 'transcription', {
        letto: { destinazione: null, versione: undefined, trascrizione: undefined },
        locale: null,
      });
      await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'transcription',
        give: true,
        transcriptionText: 'multitrackRetained',
        locale: 'xx',
      });
      expect(mocks.daiConsenso).toHaveBeenCalledWith('impronta', ISCRIZIONE, 'transcription', {
        letto: { destinazione: null, versione: undefined, trascrizione: 'multitrackRetained' },
        locale: null,
      });
    });

    it('senza link valido, o per un altro indirizzo, non si da niente', async () => {
      mocks.verifyGdprToken.mockReturnValue(null);
      const corpo = {
        registrationId: ISCRIZIONE,
        consent: 'transcription',
        give: true,
        transcriptionText: 'multitrack',
      };
      expect((await richiesta(corpo)).status).toBe(401);
      expect(mocks.daiConsenso).not.toHaveBeenCalled();
      mocks.verifyGdprToken.mockReturnValue({ emailHash: 'impronta' });
      mocks.daiConsenso.mockResolvedValue('nonTrovata');
      expect((await richiesta(corpo)).status).toBe(404);
    });

    it.each([
      ['nonOfferto', 'CONSENT_NOT_OFFERED'],
      ['serveRegistrazione', 'RECORDING_CONSENT_REQUIRED'],
      ['testoCambiato', 'CONSENT_TEXT_CHANGED'],
    ])('%s risponde 409 con il suo codice', async (esito, codice) => {
      mocks.daiConsenso.mockResolvedValue(esito);
      const res = await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'transcription',
        give: true,
        transcriptionText: 'multitrack',
      });
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe(codice);
    });

    it('un consenso che vale gia risponde come uno dato', async () => {
      mocks.daiConsenso.mockResolvedValue('gia');
      const res = await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'futureCommunications',
        give: true,
      });
      expect(res.status).toBe(200);
    });

    it('passes the publication box read with the recording consent', async () => {
      await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'recording',
        give: true,
        recordingDestination: 'PUBLIC',
        recordingVersion: 4,
        publication: false,
      });
      expect(mocks.daiConsenso).toHaveBeenLastCalledWith('impronta', ISCRIZIONE, 'recording', {
        letto: {
          destinazione: 'PUBLIC',
          versione: 4,
          trascrizione: undefined,
          pubblicazione: false,
        },
        locale: null,
      });
    });

    it('gives the publication on its own', async () => {
      const res = await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'publication',
        give: true,
        publication: true,
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ given: 'publication' });
      expect(mocks.daiConsenso).toHaveBeenLastCalledWith('impronta', ISCRIZIONE, 'publication', {
        letto: {
          destinazione: null,
          versione: undefined,
          trascrizione: undefined,
          pubblicazione: true,
        },
        locale: null,
      });
    });

    it('the publication box is a boolean', async () => {
      const res = await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'recording',
        give: true,
        recordingDestination: 'PUBLIC',
        publication: 'yes',
      });
      expect(res.status).toBe(422);
      expect(mocks.daiConsenso).not.toHaveBeenCalled();
    });

    it('non si da da una prova conservata', async () => {
      const res = await richiesta({ proofId: PROVA, consent: 'recording', give: true });
      expect(res.status).toBe(422);
      expect(mocks.daiConsenso).not.toHaveBeenCalled();
    });
  });

  describe('the receipt', () => {
    it('a consent given from one\'s own data sends it to the registration, in its language', async () => {
      const res = await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'transcription',
        give: true,
        transcriptionText: 'multitrack',
      });
      expect(res.status).toBe(200);
      expect(mocks.ricevuta).toHaveBeenCalledWith(
        { registrationId: ISCRIZIONE },
        expect.objectContaining({
          locale: 'de',
          changes: [{ consent: 'transcription', given: true }],
        })
      );
    });

    it('the recording given with the publication of a public video lists both', async () => {
      await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'recording',
        give: true,
        recordingDestination: 'PUBLIC',
        recordingVersion: 2,
        publication: true,
      });
      expect(mocks.ricevuta).toHaveBeenCalledWith(
        { registrationId: ISCRIZIONE },
        expect.objectContaining({
          changes: [
            { consent: 'recording', given: true },
            { consent: 'publication', given: true },
          ],
        })
      );
    });

    it('a receipt that cannot be prepared leaves the answer to the change', async () => {
      mocks.registrationFindUnique.mockRejectedValueOnce(new Error('db down'));
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'transcription',
        give: true,
        transcriptionText: 'multitrack',
      });
      expect(res.status).toBe(200);
      expect(mocks.ricevuta).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('a consent not given sends nothing', async () => {
      mocks.daiConsenso.mockResolvedValue('nonOfferto');
      await richiesta({
        registrationId: ISCRIZIONE,
        consent: 'transcription',
        give: true,
        transcriptionText: 'multitrack',
      });
      expect(mocks.ricevuta).not.toHaveBeenCalled();
    });

    it('a withdrawal lists what it ended', async () => {
      await richiesta({ registrationId: ISCRIZIONE, consent: 'recording' });
      expect(mocks.ricevuta).toHaveBeenCalledWith(
        { registrationId: ISCRIZIONE },
        expect.objectContaining({
          changes: [
            { consent: 'recording', given: false },
            { consent: 'transcription', given: false },
          ],
        })
      );
    });

    it('future communications: only when something was withdrawn', async () => {
      await richiesta({ registrationId: ISCRIZIONE, consent: 'futureCommunications' });
      expect(mocks.ricevuta).toHaveBeenCalledWith(
        { registrationId: ISCRIZIONE },
        expect.objectContaining({ changes: [{ consent: 'futureCommunications', given: false }] })
      );
      mocks.ricevuta.mockClear();
      mocks.ritiraComunicazioni.mockResolvedValue(false);
      await richiesta({ registrationId: ISCRIZIONE, consent: 'futureCommunications' });
      expect(mocks.ricevuta).not.toHaveBeenCalled();
    });
  });

  describe('a room proof given without a registration', () => {
    const ID = 'recording:33333333-3333-4333-8333-333333333333';

    it('is withdrawn from the person\'s seats, as from the room, if it carries their fingerprint', async () => {
      mocks.provaDiSala.mockResolvedValue({ eventId: 'evento-1', posti: ['guest-a', 'guest-b'] });
      mocks.titolare.mockResolvedValue({ eventModeratorId: 'g1', locale: 'it' });
      const res = await richiesta({ roomProofId: ID, consent: 'recording' });
      expect(res.status).toBe(200);
      expect(mocks.provaDiSala).toHaveBeenCalledWith('impronta', ID);
      expect(mocks.titolare).toHaveBeenCalledWith('evento-1', ['guest-a', 'guest-b']);
      expect(mocks.ritiraConsensi).toHaveBeenCalledWith(
        'evento-1',
        ['guest-a', 'guest-b'],
        expect.objectContaining({ registrazione: true, pubblicazione: false }),
        expect.any(Date),
        { origine: 'self-service' }
      );
      // A grant's address is known: the receipt goes there.
      expect(mocks.ricevuta).toHaveBeenCalledWith(
        { eventModeratorId: 'g1', locale: 'it' },
        expect.objectContaining({ locale: 'it' })
      );
    });

    it('someone else\'s proof is not found', async () => {
      const res = await richiesta({ roomProofId: ID, consent: 'recording' });
      expect(res.status).toBe(404);
      expect(mocks.ritiraConsensi).not.toHaveBeenCalled();
    });

    it('an id that is not a room proof\'s is refused before any lookup', async () => {
      const res = await richiesta({ roomProofId: 'recording:nope', consent: 'recording' });
      expect(res.status).toBe(422);
      expect(mocks.provaDiSala).not.toHaveBeenCalled();
    });
  });
});
