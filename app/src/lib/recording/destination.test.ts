// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it } from 'vitest';

import messages from '@/i18n/messages/it.json';
import { messaggioErroreApi } from '@/lib/api-error-message';
import { AppError } from '@/lib/errors';

import {
  destinazioneConsentita,
  pubblicazioneDellaProva,
  pubblicazioneDellIscrizione,
  assertEsposizioneConsentita,
  chiaveAvvisoConduce,
  chiaveAvvisoRegistrazione,
  chiaveConsenso,
  consensoCopre,
  consensoOra,
  destinazioneDelTesto,
  erroreDestinazioneNonCoperta,
  esitoPubblicazione,
  puoCambiareDestinazione,
  testoInVigore,
  testoLetto,
  VERSIONE_TESTO_REGISTRAZIONE,
  VERSIONE_TESTO_SENZA_VIDEO,
  VERSIONE_TESTO_VISIBILI,
  provaCopre,
  versioneDellaProva,
  versioneLetta,
  type Destinazione,
  type EsposizioneVideo,
  destinazioneDiPartenza,
  pubblicoAllineato,
  recuperoAperto,
  registrazioneRiservata,
  DESTINAZIONE_DI_PARTENZA,
  videoDaDestinare,
  chiaviCasellaConsensi,
  consensoOraCopre,
  destinazioneConsentitaOra,
  iscrizioneCopre,
  pubblicazioneOra,
  registrazioneData,
  testoDellaCasellaUnica,
  versioneCopre,
  VERSIONE_TESTO_UNICO,
  VERSIONE_TESTO_UNICO_SENZA_VIDEO,
  VERSIONE_TESTO_UNICO_VISIBILI,
  type CasellaConsensi,
} from './destination';

const DESTINAZIONI: Destinazione[] = ['PUBLIC', 'REGISTRANTS', null];

const video = (over: Partial<EsposizioneVideo> = {}): EsposizioneVideo => ({
  recordingDestination: 'REGISTRANTS',
  recordingAudience: 'REGISTRANTS',
  recordingPublished: false,
  transcriptPublished: false,
  youtubeUrl: null,
  tempRecordingUrl: null,
  ...over,
});

/** L'errore lanciato dalla guardia, o null se la modifica passa. */
function esito(prima: EsposizioneVideo | null, dopo: EsposizioneVideo): AppError | null {
  try {
    assertEsposizioneConsentita(prima, dopo);
    return null;
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
}

describe('consensoCopre', () => {
  it.each([
    // [consenso, evento, copre]
    ['PUBLIC', 'PUBLIC', true],
    ['REGISTRANTS', 'PUBLIC', false],
    [null, 'PUBLIC', false],
    ['PUBLIC', 'REGISTRANTS', true],
    ['REGISTRANTS', 'REGISTRANTS', true],
    [null, 'REGISTRANTS', false],
    ['PUBLIC', null, true],
    ['REGISTRANTS', null, true],
    [null, null, true],
  ] as const)('consenso %s, evento %s: %s', (consenso, evento, copre) => {
    expect(consensoCopre(consenso, evento)).toBe(copre);
  });

  it('un campo assente vale come non dichiarato', () => {
    expect(consensoCopre(undefined, undefined)).toBe(true);
    expect(consensoCopre(undefined, 'PUBLIC')).toBe(false);
    expect(consensoCopre('REGISTRANTS', undefined)).toBe(true);
  });
});

describe('destinazioneDelTesto', () => {
  it("e' quella dell'evento dove c'e' un video", () => {
    for (const voce of ['solo-voce', 'esclusi', 'visibili'] as const) {
      expect(destinazioneDelTesto('PUBLIC', voce)).toBe('PUBLIC');
      expect(destinazioneDelTesto('REGISTRANTS', voce)).toBe('REGISTRANTS');
      expect(destinazioneDelTesto(null, voce)).toBeNull();
      expect(destinazioneDelTesto(undefined, voce)).toBeNull();
    }
  });

  it("dove non c'e' un video il testo non dichiara niente", () => {
    for (const destinazione of DESTINAZIONI) {
      expect(destinazioneDelTesto(destinazione, 'assente')).toBeNull();
    }
  });

  it("senza video un consenso senza destinazione copre, con il video non piu'", () => {
    expect(consensoCopre(null, destinazioneDelTesto('PUBLIC', 'assente'))).toBe(true);
    expect(consensoCopre(null, destinazioneDelTesto('REGISTRANTS', 'assente'))).toBe(
      true
    );
    expect(consensoCopre(null, destinazioneDelTesto('PUBLIC', 'solo-voce'))).toBe(false);
    expect(consensoCopre(null, destinazioneDelTesto('REGISTRANTS', 'visibili'))).toBe(
      false
    );
  });
});

describe('testoLetto', () => {
  it("e' cio' che la pagina dichiara, anche un testo senza destinazione", () => {
    for (const letta of DESTINAZIONI) {
      for (const inVigore of DESTINAZIONI) {
        expect(testoLetto(letta, inVigore)).toBe(letta);
      }
    }
  });

  it('solo il campo assente vale come testo in vigore', () => {
    for (const inVigore of DESTINAZIONI) {
      expect(testoLetto(undefined, inVigore)).toBe(inVigore);
    }
    expect(testoLetto(undefined, undefined)).toBeNull();
  });
});

describe('testoInVigore', () => {
  it.each([
    // [letta, inVigore, vale]
    ['PUBLIC', 'PUBLIC', true],
    ['REGISTRANTS', 'REGISTRANTS', true],
    [null, null, true],
    ['REGISTRANTS', 'PUBLIC', false],
    ['PUBLIC', 'REGISTRANTS', false],
    [null, 'PUBLIC', false],
    [null, 'REGISTRANTS', false],
    ['PUBLIC', null, false],
    ['REGISTRANTS', null, false],
  ] as const)('testo %s, destinazione %s: %s', (letta, inVigore, vale) => {
    expect(testoInVigore(letta, inVigore)).toBe(vale);
  });

  it('una pagina che non manda il campo non si rifiuta', () => {
    for (const inVigore of DESTINAZIONI) {
      expect(testoInVigore(undefined, inVigore)).toBe(true);
    }
    expect(testoInVigore(undefined, undefined)).toBe(true);
  });
});

describe('consensoOra', () => {
  const acconsente = (recordingConsentDestination?: Destinazione) => ({
    recordingConsent: true,
    recordingConsentDestination,
  });

  it('senza consenso non conta il testo', () => {
    expect(consensoOra({}, 'PUBLIC', 'solo-voce')).toBe(false);
    expect(consensoOra({ recordingConsent: false }, 'PUBLIC', 'solo-voce')).toBe(false);
    expect(
      consensoOra(
        { recordingConsent: false, recordingConsentDestination: 'PUBLIC' },
        'PUBLIC',
        'solo-voce'
      )
    ).toBe(false);
  });

  it('una pagina che non manda il campo vale per il testo in vigore', () => {
    for (const inVigore of DESTINAZIONI) {
      expect(consensoOra({ recordingConsent: true }, inVigore, 'solo-voce')).toBe(true);
    }
    expect(consensoOra({ recordingConsent: true }, undefined, 'solo-voce')).toBe(true);
  });

  it.each([
    // [testo letto, destinazione in vigore, vale]
    ['PUBLIC', 'PUBLIC', true],
    ['REGISTRANTS', 'REGISTRANTS', true],
    [null, null, true],
    // Una restrizione a pagina aperta non chiede niente.
    ['PUBLIC', 'REGISTRANTS', true],
    // Allargare non si copre con il testo di prima.
    ['REGISTRANTS', 'PUBLIC', false],
    // Un testo che non diceva dove va il video non vale per una destinazione.
    [null, 'PUBLIC', false],
    [null, 'REGISTRANTS', false],
    // Su un evento senza destinazione vale ogni consenso.
    ['PUBLIC', null, true],
    ['REGISTRANTS', null, true],
  ] as const)('testo %s, destinazione %s: %s', (letta, inVigore, vale) => {
    expect(consensoOra(acconsente(letta), inVigore, 'solo-voce')).toBe(vale);
  });

  it('giudica come consensoCopre tutti i testi dichiarati', () => {
    for (const letta of DESTINAZIONI) {
      for (const inVigore of DESTINAZIONI) {
        expect(consensoOra(acconsente(letta), inVigore, 'solo-voce')).toBe(
          consensoCopre(letta, inVigore)
        );
      }
    }
  });
});

describe('testo del consenso', () => {
  it('la casella segue la destinazione, senza destinazione resta quella di prima', () => {
    for (const voce of ['solo-voce', 'esclusi'] as const) {
      expect(chiaveConsenso('PUBLIC', voce)).toBe('recordingPublic');
      expect(chiaveConsenso('REGISTRANTS', voce)).toBe('recordingReserved');
      expect(chiaveConsenso(null, voce)).toBe('recording');
      expect(chiaveConsenso(undefined, voce)).toBe('recording');
    }
  });

  it("dove chi partecipa puo' comparire la casella non promette che volto e nome restano fuori", () => {
    expect(chiaveConsenso('PUBLIC', 'visibili')).toBe('recordingVisiblePublic');
    expect(chiaveConsenso('REGISTRANTS', 'visibili')).toBe('recordingVisibleReserved');
    expect(chiaveConsenso(null, 'visibili')).toBe('recordingVisible');
    for (const destinazione of [...DESTINAZIONI, null]) {
      const testo = messages.gdpr.consent[chiaveConsenso(destinazione, 'visibili')];
      expect(testo).not.toMatch(/volto|nome non/i);
    }
    // La prova dice su quale testo e' stata data, con o senza destinazione.
    expect(versioneDellaProva('visibili')).toBe(VERSIONE_TESTO_VISIBILI);
    for (const voce of ['solo-voce', 'esclusi'] as const) {
      expect(versioneDellaProva(voce)).toBe(VERSIONE_TESTO_REGISTRAZIONE);
    }
    expect(versioneDellaProva('assente')).toBe(VERSIONE_TESTO_SENZA_VIDEO);
  });

  it("dove chi partecipa puo' comparire un consenso dato ora vale sul testo che la pagina ha mostrato", () => {
    const dato = {
      recordingConsent: true,
      recordingConsentDestination: 'PUBLIC' as const,
    };
    expect(
      consensoOra({ ...dato, recordingConsentVersion: 1 }, 'PUBLIC', 'visibili')
    ).toBe(true);
    // Una pagina aperta prima che l'installazione cambiasse mostrava la sola voce.
    expect(
      consensoOra({ ...dato, recordingConsentVersion: 2 }, 'PUBLIC', 'visibili')
    ).toBe(false);
    // Altrove il testo 1 copre il 2, che chiede meno.
    expect(
      consensoOra({ ...dato, recordingConsentVersion: 1 }, 'PUBLIC', 'solo-voce')
    ).toBe(true);
    // La versione salvata e' quella letta; da una pagina che non la manda, quella in vigore.
    expect(versioneLetta(1, 'solo-voce')).toBe(1);
    expect(versioneLetta(undefined, 'visibili')).toBe(1);
    expect(versioneLetta(undefined, 'assente')).toBe(VERSIONE_TESTO_SENZA_VIDEO);
  });

  it("dove chi partecipa puo' comparire copre solo il testo che lo diceva", () => {
    // Il testo per la sola voce prometteva che volto e nome restavano fuori.
    expect(
      provaCopre({ destination: 'PUBLIC', textVersion: 2 }, 'PUBLIC', 'visibili')
    ).toBe(false);
    expect(provaCopre({ destination: null, textVersion: 2 }, null, 'visibili')).toBe(
      false
    );
    expect(
      provaCopre({ destination: 'PUBLIC', textVersion: 1 }, 'REGISTRANTS', 'visibili')
    ).toBe(true);
    expect(provaCopre({ destination: null, textVersion: 1 }, null, 'visibili')).toBe(
      true
    );
    // Senza versione: data quando ogni testo diceva audio e video.
    expect(provaCopre({ destination: null, textVersion: null }, null, 'visibili')).toBe(
      true
    );
    // La destinazione conta comunque.
    expect(
      provaCopre({ destination: 'REGISTRANTS', textVersion: 1 }, 'PUBLIC', 'visibili')
    ).toBe(false);
    // Il testo senza video non copre un video, nemmeno senza destinazione.
    for (const voce of ['solo-voce', 'esclusi', 'visibili'] as const) {
      expect(
        provaCopre(
          { destination: null, textVersion: VERSIONE_TESTO_SENZA_VIDEO },
          null,
          voce
        )
      ).toBe(false);
    }
    expect(
      provaCopre(
        { destination: null, textVersion: VERSIONE_TESTO_SENZA_VIDEO },
        null,
        'assente'
      )
    ).toBe(true);
    // Altrove il testo 1 copre il 2, che chiede meno, e decide la destinazione.
    for (const voce of ['solo-voce', 'esclusi', 'assente'] as const) {
      expect(provaCopre({ destination: 'PUBLIC', textVersion: 2 }, 'PUBLIC', voce)).toBe(
        true
      );
      expect(provaCopre({ destination: 'PUBLIC', textVersion: 1 }, 'PUBLIC', voce)).toBe(
        true
      );
      expect(provaCopre({ destination: null, textVersion: null }, null, voce)).toBe(true);
    }
  });

  it("l'informativa dove non si chiede niente dice cio' che l'installazione garantisce", () => {
    expect(chiaveAvvisoRegistrazione('esclusi')).toBe('recordingHostsOnly');
    expect(chiaveAvvisoRegistrazione('visibili')).toBe('recordingNotice');
    expect(chiaveAvvisoRegistrazione('solo-voce')).toBe('recordingNoticeVoice');
    expect(chiaveAvvisoRegistrazione('assente')).toBe('recordingNoticeVoice');
    // Dove chi partecipa puo' comparire non promette che volto e nome restano fuori.
    expect(messages.gdpr.consent[chiaveAvvisoRegistrazione('visibili')]).not.toMatch(
      /volto/i
    );
    expect(messages.gdpr.consent.namesMayAppear).toBeTruthy();
  });

  it("dove non c'e' un video la casella non ne parla, qualunque destinazione abbia l'evento", () => {
    for (const destinazione of [...DESTINAZIONI, undefined]) {
      expect(chiaveConsenso(destinazione, 'assente')).toBe('recordingNoVideo');
    }
  });

  it("l'avviso a chi conduce segue la destinazione", () => {
    expect(chiaveAvvisoConduce('PUBLIC')).toBe('recordingHostAlwaysPublic');
    expect(chiaveAvvisoConduce('REGISTRANTS')).toBe('recordingHostAlwaysReserved');
    expect(chiaveAvvisoConduce(null)).toBe('recordingHostAlways');
    expect(chiaveAvvisoConduce(undefined)).toBe('recordingHostAlways');
  });

  it('ogni testo esiste nel catalogo: una chiave sbagliata si vedrebbe nuda nella casella', () => {
    for (const destinazione of DESTINAZIONI) {
      for (const voce of ['assente', 'solo-voce', 'esclusi', 'visibili'] as const) {
        expect(messages.gdpr.consent[chiaveConsenso(destinazione, voce)]).toBeTruthy();
        expect(messages.gdpr.consent[chiaveAvvisoRegistrazione(voce)]).toBeTruthy();
      }
      expect(messages.gdpr.consent[chiaveAvvisoConduce(destinazione)]).toBeTruthy();
    }
    expect(messages.apiErrors.recordingDestinationNotCovered).toBeTruthy();
  });

  it("la versione del testo e' un numero valido per le colonne delle prove", () => {
    expect(Number.isInteger(VERSIONE_TESTO_REGISTRAZIONE)).toBe(true);
    expect(VERSIONE_TESTO_REGISTRAZIONE).toBeGreaterThan(0);
  });
});

describe('esitoPubblicazione', () => {
  it.each([
    ['REGISTRANTS', 'SCHEDULED', 'riservata'],
    ['REGISTRANTS', 'INSTANT', 'riservata'],
    ['REGISTRANTS', 'LEGACY', 'riservata'],
    ['PUBLIC', 'SCHEDULED', 'libera'],
    ['PUBLIC', 'INSTANT', 'libera'],
    ['PUBLIC', 'LEGACY', 'libera'],
    [null, 'SCHEDULED', 'senzaDestinazione'],
    [null, 'INSTANT', 'senzaDestinazione'],
    [null, 'LEGACY', 'libera'],
  ] as const)(
    'destinazione %s, tipo %s: %s',
    (recordingDestination, eventType, atteso) => {
      expect(esitoPubblicazione({ recordingDestination, eventType })).toBe(atteso);
    }
  );

  it('una destinazione assente vale come non dichiarata', () => {
    expect(
      esitoPubblicazione({ recordingDestination: undefined, eventType: 'SCHEDULED' })
    ).toBe('senzaDestinazione');
  });
});

describe('assertEsposizioneConsentita', () => {
  it('lancia un 409 con il codice che il client traduce', () => {
    const err = esito(video(), video({ recordingAudience: 'PUBLIC' }));
    expect(err).toBeInstanceOf(AppError);
    expect(err?.statusCode).toBe(409);
    expect(err?.code).toBe('RECORDING_DESTINATION_NOT_COVERED');
    expect(err?.code).toBe(erroreDestinazioneNonCoperta().code);
    expect(messaggioErroreApi(409, (k) => `[${k}]`, 'ripiego', {}, err?.code)).toBe(
      '[recordingDestinationNotCovered]'
    );
  });

  describe("evento riservato: cio' che aumenta l'esposizione si ferma", () => {
    it('la registrazione per tutti, anche non ancora pubblicata', () => {
      expect(esito(video(), video({ recordingAudience: 'PUBLIC' }))).not.toBeNull();
      expect(
        esito(
          video({ recordingPublished: true }),
          video({ recordingPublished: true, recordingAudience: 'PUBLIC' })
        )
      ).not.toBeNull();
      expect(
        esito(
          video({ transcriptPublished: true }),
          video({ transcriptPublished: true, recordingAudience: 'PUBLIC' })
        )
      ).not.toBeNull();
    });

    it("pubblicare per tutti, se il pubblico era gia' tutti", () => {
      const perTutti = video({ recordingAudience: 'PUBLIC' });
      expect(esito(perTutti, { ...perTutti, recordingPublished: true })).not.toBeNull();
      expect(esito(perTutti, { ...perTutti, transcriptPublished: true })).not.toBeNull();
      // Il video si aggiunge alla trascrizione gia' pubblicata: e' un'esposizione in piu'.
      const trascrizione = { ...perTutti, transcriptPublished: true };
      expect(
        esito(trascrizione, { ...trascrizione, recordingPublished: true })
      ).not.toBeNull();
    });

    it('un video esterno, nuovo o cambiato', () => {
      expect(
        esito(video(), video({ youtubeUrl: 'https://youtu.be/uno' }))
      ).not.toBeNull();
      expect(
        esito(
          video({ youtubeUrl: 'https://youtu.be/uno' }),
          video({ youtubeUrl: 'https://youtu.be/due' })
        )
      ).not.toBeNull();
    });

    it('un recupero in diretta, nuovo o cambiato', () => {
      expect(
        esito(video(), video({ tempRecordingUrl: 'https://cdn/uno' }))
      ).not.toBeNull();
      expect(
        esito(
          video({ tempRecordingUrl: 'https://cdn/uno' }),
          video({ tempRecordingUrl: 'https://cdn/due' })
        )
      ).not.toBeNull();
    });

    it('alla creazione, che non ha uno stato precedente', () => {
      expect(esito(null, video({ youtubeUrl: 'https://youtu.be/uno' }))).not.toBeNull();
      expect(esito(null, video({ tempRecordingUrl: 'https://cdn/uno' }))).not.toBeNull();
      expect(esito(null, video({ recordingAudience: 'PUBLIC' }))).not.toBeNull();
      expect(esito(null, video())).toBeNull();
    });

    it('un indirizzo nuovo insieme alla restrizione si ferma comunque', () => {
      expect(
        esito(
          video({ recordingDestination: 'PUBLIC', recordingAudience: 'PUBLIC' }),
          video({ youtubeUrl: 'https://youtu.be/uno' })
        )
      ).not.toBeNull();
    });
  });

  describe('evento riservato: il resto passa', () => {
    it('pubblicare per gli iscritti', () => {
      expect(esito(video(), video({ recordingPublished: true }))).toBeNull();
      expect(esito(video(), video({ transcriptPublished: true }))).toBeNull();
    });

    it("togliere un'esposizione", () => {
      expect(
        esito(video({ youtubeUrl: 'https://youtu.be/uno' }), video({ youtubeUrl: null }))
      ).toBeNull();
      expect(
        esito(
          video({ tempRecordingUrl: 'https://cdn/uno' }),
          video({ tempRecordingUrl: '' })
        )
      ).toBeNull();
      expect(
        esito(
          video({ recordingAudience: 'PUBLIC', recordingPublished: true }),
          video({ recordingAudience: 'REGISTRANTS', recordingPublished: true })
        )
      ).toBeNull();
      expect(
        esito(
          video({ recordingAudience: 'PUBLIC', recordingPublished: true }),
          video({ recordingAudience: 'PUBLIC', recordingPublished: false })
        )
      ).toBeNull();
    });

    it("una modifica che lascia tutto com'era", () => {
      const uguale = video({
        recordingAudience: 'PUBLIC',
        recordingPublished: true,
        youtubeUrl: 'https://youtu.be/uno',
        tempRecordingUrl: 'https://cdn/uno',
      });
      expect(esito(uguale, { ...uguale })).toBeNull();
    });
  });

  it('restringere verso riservata non si rifiuta mai', () => {
    const si = [false, true];
    for (const recordingDestination of ['PUBLIC', null] as const) {
      for (const recordingAudience of ['PUBLIC', 'REGISTRANTS'] as const) {
        for (const recordingPublished of si) {
          for (const transcriptPublished of si) {
            for (const youtubeUrl of [null, 'https://youtu.be/uno']) {
              for (const tempRecordingUrl of [null, 'https://cdn/uno']) {
                const prima = video({
                  recordingDestination,
                  recordingAudience,
                  recordingPublished,
                  transcriptPublished,
                  youtubeUrl,
                  tempRecordingUrl,
                });
                const ristretto: EsposizioneVideo = {
                  ...prima,
                  recordingDestination: 'REGISTRANTS',
                };
                expect(esito(prima, ristretto)).toBeNull();
                // Con il pubblico allineato alla destinazione, come fanno le rotte.
                expect(
                  esito(prima, { ...ristretto, recordingAudience: 'REGISTRANTS' })
                ).toBeNull();
              }
            }
          }
        }
      }
    }
  });

  it('senza destinazione riservata non ferma niente', () => {
    const tutto = {
      recordingAudience: 'PUBLIC',
      recordingPublished: true,
      transcriptPublished: true,
      youtubeUrl: 'https://youtu.be/uno',
      tempRecordingUrl: 'https://cdn/uno',
    } as const;
    for (const recordingDestination of ['PUBLIC', null] as const) {
      expect(
        esito(
          video({ recordingDestination, recordingAudience: 'REGISTRANTS' }),
          video({ recordingDestination, ...tutto })
        )
      ).toBeNull();
      expect(esito(null, video({ recordingDestination, ...tutto }))).toBeNull();
    }
  });

  it("allargare la destinazione non passa di qui: la regola e' puoCambiareDestinazione", () => {
    expect(
      esito(
        video(),
        video({ recordingDestination: 'PUBLIC', recordingAudience: 'PUBLIC' })
      )
    ).toBeNull();
  });
});

describe('puoCambiareDestinazione', () => {
  it.each([
    ['PUBLIC', 'PUBLIC', true],
    ['REGISTRANTS', 'REGISTRANTS', true],
    [null, null, true],
    ['PUBLIC', 'REGISTRANTS', true],
    ['REGISTRANTS', 'PUBLIC', true],
    [null, 'REGISTRANTS', true],
    [null, 'PUBLIC', true],
    ['REGISTRANTS', null, false],
    ['PUBLIC', null, false],
  ] as const)('prima della sala, da %s a %s: %s', (prima, dopo, atteso) => {
    expect(puoCambiareDestinazione(prima, dopo, false)).toBe(atteso);
  });

  it.each([
    ['PUBLIC', 'PUBLIC', true],
    ['REGISTRANTS', 'REGISTRANTS', true],
    [null, null, true],
    ['PUBLIC', 'REGISTRANTS', true],
    [null, 'REGISTRANTS', true],
    ['REGISTRANTS', 'PUBLIC', false],
    [null, 'PUBLIC', false],
    ['REGISTRANTS', null, false],
    ['PUBLIC', null, false],
  ] as const)('dopo la sala, da %s a %s: %s', (prima, dopo, atteso) => {
    expect(puoCambiareDestinazione(prima, dopo, true)).toBe(atteso);
  });

  it('togliere la destinazione non aggira il consenso a un video riservato', () => {
    // Passando per null il consenso coprirebbe e la guardia lascerebbe pubblicare.
    expect(consensoCopre('REGISTRANTS', 'PUBLIC')).toBe(false);
    expect(consensoCopre('REGISTRANTS', null)).toBe(true);
    expect(puoCambiareDestinazione('REGISTRANTS', null, false)).toBe(false);
    expect(puoCambiareDestinazione('REGISTRANTS', null, true)).toBe(false);
  });

  it('una destinazione assente vale come non dichiarata', () => {
    for (const salaGiaAperta of [false, true]) {
      expect(puoCambiareDestinazione(undefined, null, salaGiaAperta)).toBe(true);
      expect(puoCambiareDestinazione(undefined, 'REGISTRANTS', salaGiaAperta)).toBe(true);
    }
    expect(puoCambiareDestinazione(undefined, 'PUBLIC', false)).toBe(true);
    expect(puoCambiareDestinazione(undefined, 'PUBLIC', true)).toBe(false);
  });
});

describe('pubblicoAllineato', () => {
  it('una destinazione riservata lo porta a REGISTRANTS, qualunque cosa si chieda', () => {
    expect(pubblicoAllineato(null, 'REGISTRANTS', 'PUBLIC', 'PUBLIC')).toBe(
      'REGISTRANTS'
    );
  });

  it('da riservata a pubblica torna per tutti, se la richiesta non dice altro', () => {
    expect(pubblicoAllineato('REGISTRANTS', 'PUBLIC', undefined, 'REGISTRANTS')).toBe(
      'PUBLIC'
    );
    expect(pubblicoAllineato('REGISTRANTS', 'PUBLIC', 'REGISTRANTS', 'REGISTRANTS')).toBe(
      'REGISTRANTS'
    );
  });

  it('altrimenti resta quello scelto', () => {
    expect(pubblicoAllineato('PUBLIC', 'PUBLIC', undefined, 'REGISTRANTS')).toBe(
      'REGISTRANTS'
    );
  });
});

describe('registrazioneRiservata', () => {
  it.each([
    ['destinazione riservata', 'REGISTRANTS', 'REGISTRANTS', true],
    ['pubblico riservato su destinazione pubblica', 'PUBLIC', 'REGISTRANTS', true],
    ['pubblico riservato senza destinazione', null, 'REGISTRANTS', true],
    ['per tutti', 'PUBLIC', 'PUBLIC', false],
    ['per tutti senza destinazione', null, 'PUBLIC', false],
  ] as const)('%s', (_n, recordingDestination, recordingAudience, atteso) => {
    expect(registrazioneRiservata({ recordingDestination, recordingAudience })).toBe(
      atteso
    );
  });
});

describe('recuperoAperto', () => {
  const evento = {
    status: 'LIVE',
    recordingDestination: 'PUBLIC',
    recordingAudience: 'PUBLIC',
  } as const;

  it('in diretta, su una registrazione per tutti', () => {
    expect(recuperoAperto(evento)).toBe(true);
    expect(recuperoAperto({ ...evento, recordingDestination: null })).toBe(true);
  });

  it('non su una registrazione riservata, dalla destinazione o dal pubblico', () => {
    expect(recuperoAperto({ ...evento, recordingAudience: 'REGISTRANTS' })).toBe(false);
    expect(
      recuperoAperto({
        ...evento,
        recordingDestination: 'REGISTRANTS',
        recordingAudience: 'REGISTRANTS',
      })
    ).toBe(false);
  });

  it('non fuori dalla diretta', () => {
    expect(recuperoAperto({ ...evento, status: 'ENDED' })).toBe(false);
  });
});

describe('destinazioneDiPartenza', () => {
  const spento = { recordingEnabled: false };

  it('una dichiarata resta, in ogni caso', () => {
    for (const recordingEnabled of [false, true]) {
      for (const registra of [false, true]) {
        expect(
          destinazioneDiPartenza(
            { recordingEnabled, recordingDestination: 'PUBLIC' },
            registra
          )
        ).toBe('PUBLIC');
      }
    }
  });

  it('chi comincia a registrare parte riservato', () => {
    expect(destinazioneDiPartenza(spento, true)).toBe(DESTINAZIONE_DI_PARTENZA);
    expect(DESTINAZIONE_DI_PARTENZA).toBe('REGISTRANTS');
  });

  it('senza registrazione non si dichiara niente', () => {
    expect(destinazioneDiPartenza(spento, false)).toBeNull();
  });

  it('un evento che registrava gia senza destinazione resta com era', () => {
    expect(destinazioneDiPartenza({ recordingEnabled: true }, true)).toBeNull();
    expect(
      destinazioneDiPartenza({ recordingEnabled: true, recordingDestination: null }, true)
    ).toBeNull();
  });

  it('una chiamata rapida resta senza', () => {
    expect(destinazioneDiPartenza({ ...spento, eventType: 'INSTANT' }, true)).toBeNull();
    expect(destinazioneDiPartenza({ ...spento, eventType: 'SCHEDULED' }, true)).toBe(
      'REGISTRANTS'
    );
    expect(destinazioneDiPartenza({ ...spento, eventType: 'LEGACY' }, true)).toBeNull();
  });
});

describe('dove il video della sala non c e', () => {
  it('la destinazione non si chiede', () => {
    expect(videoDaDestinare('assente')).toBe(false);
    expect(videoDaDestinare('visibili')).toBe(true);
    expect(videoDaDestinare('solo-voce')).toBe(true);
    // Chi conduce e' nel video anche dove chi partecipa non ci entra mai.
    expect(videoDaDestinare('esclusi')).toBe(true);
    expect(videoDaDestinare(undefined)).toBe(true);
  });

  it('se l installazione aggiunge il video, chi ha letto quel testo va richiesto', () => {
    const evento = destinazioneDiPartenza({ recordingEnabled: false }, true);
    expect(evento).toBe('REGISTRANTS');
    const letto = { recordingConsent: true, recordingConsentDestination: null };
    expect(consensoOra(letto, destinazioneDelTesto(evento, 'assente'), 'assente')).toBe(
      true
    );
    expect(consensoOra(letto, destinazioneDelTesto(evento, 'visibili'), 'visibili')).toBe(
      false
    );
    expect(consensoCopre(null, destinazioneDelTesto(evento, 'visibili'))).toBe(false);
  });
});

describe('the publication consent', () => {
  const ritirata = new Date('2026-12-01T10:00:00Z');

  it('a withdrawn publication narrows the consent to a reserved video, and keeps the recording', () => {
    expect(
      destinazioneConsentita({ destination: 'PUBLIC', publicationWithdrawnAt: ritirata })
    ).toBe('REGISTRANTS');
    expect(destinazioneConsentita({ destination: 'PUBLIC' })).toBe('PUBLIC');
    expect(
      destinazioneConsentita({
        destination: 'REGISTRANTS',
        publicationWithdrawnAt: ritirata,
      })
    ).toBe('REGISTRANTS');
    const prova = {
      destination: 'PUBLIC' as const,
      textVersion: 2,
      publicationWithdrawnAt: ritirata,
    };
    expect(provaCopre(prova, 'PUBLIC', 'solo-voce')).toBe(false);
    expect(provaCopre(prova, 'REGISTRANTS', 'solo-voce')).toBe(true);
  });

  it('a proof holds the publication while its destination is public and nothing is withdrawn', () => {
    const base = {
      withdrawnAt: null,
      destination: 'PUBLIC' as const,
      publicationWithdrawnAt: null,
    };
    expect(pubblicazioneDellaProva(base)).toBe(true);
    expect(pubblicazioneDellaProva({ ...base, destination: 'REGISTRANTS' })).toBe(false);
    expect(pubblicazioneDellaProva({ ...base, withdrawnAt: ritirata })).toBe(false);
    expect(pubblicazioneDellaProva({ ...base, publicationWithdrawnAt: ritirata })).toBe(
      false
    );
  });

  it('at registration: the box when asked, the public text before it existed', () => {
    const iscrizione = {
      consentPublication: null,
      consentPublicationWithdrawnAt: null,
      consentRecording: true,
      consentRecordingWithdrawnAt: null,
      consentRecordingDestination: 'PUBLIC' as const,
    };
    // Before the box: the recording consent on a public video's text included it.
    expect(pubblicazioneDellIscrizione(iscrizione)).toBe(true);
    expect(
      pubblicazioneDellIscrizione({
        ...iscrizione,
        consentRecordingDestination: 'REGISTRANTS',
      })
    ).toBe(false);
    expect(
      pubblicazioneDellIscrizione({
        ...iscrizione,
        consentRecordingWithdrawnAt: ritirata,
      })
    ).toBe(false);
    // The box decides once it was asked.
    expect(
      pubblicazioneDellIscrizione({ ...iscrizione, consentPublication: false })
    ).toBe(false);
    expect(
      pubblicazioneDellIscrizione({
        ...iscrizione,
        consentPublication: true,
        consentRecordingDestination: 'PUBLIC',
      })
    ).toBe(true);
    expect(
      pubblicazioneDellIscrizione({
        ...iscrizione,
        consentPublication: true,
        consentPublicationWithdrawnAt: ritirata,
      })
    ).toBe(false);
  });
});

describe('the publication box', () => {
  const data = new Date('2026-12-01T09:00:00Z');
  const ritirata = new Date('2026-12-01T10:00:00Z');
  const PARTECIPANTI = ['assente', 'solo-voce', 'esclusi', 'visibili'] as const;

  describe('registrazioneData and provaCopre', () => {
    const riservata = {
      destination: 'REGISTRANTS' as const,
      textVersion: VERSIONE_TESTO_UNICO,
    };

    it('a reserved proof is given on a public video, but covers it only with the publication', () => {
      expect(registrazioneData(riservata, 'PUBLIC', 'solo-voce')).toBe(true);
      expect(provaCopre(riservata, 'PUBLIC', 'solo-voce')).toBe(false);
      const conPubblicazione = { ...riservata, publicationConsentedAt: data };
      expect(registrazioneData(conPubblicazione, 'PUBLIC', 'solo-voce')).toBe(true);
      expect(provaCopre(conPubblicazione, 'PUBLIC', 'solo-voce')).toBe(true);
      expect(destinazioneConsentita(conPubblicazione)).toBe('PUBLIC');
      expect(pubblicazioneDellaProva({ ...conPubblicazione, withdrawnAt: null })).toBe(
        true
      );
    });

    it('a withdrawn publication keeps the consent given, and stops covering a public video', () => {
      const ritirataProva = {
        ...riservata,
        publicationConsentedAt: data,
        publicationWithdrawnAt: ritirata,
      };
      expect(registrazioneData(ritirataProva, 'PUBLIC', 'solo-voce')).toBe(true);
      expect(provaCopre(ritirataProva, 'PUBLIC', 'solo-voce')).toBe(false);
      expect(provaCopre(ritirataProva, 'REGISTRANTS', 'solo-voce')).toBe(true);
      expect(destinazioneConsentita(ritirataProva)).toBe('REGISTRANTS');
      // A legacy public proof loses it the same way.
      const pubblica = {
        destination: 'PUBLIC' as const,
        textVersion: VERSIONE_TESTO_REGISTRAZIONE,
        publicationWithdrawnAt: ritirata,
      };
      expect(registrazioneData(pubblica, 'PUBLIC', 'solo-voce')).toBe(true);
      expect(provaCopre(pubblica, 'PUBLIC', 'solo-voce')).toBe(false);
    });

    it('a legacy proof on a public text carries the publication', () => {
      const pubblica = {
        destination: 'PUBLIC' as const,
        textVersion: VERSIONE_TESTO_REGISTRAZIONE,
      };
      expect(provaCopre(pubblica, 'PUBLIC', 'solo-voce')).toBe(true);
      expect(pubblicazioneDellaProva({ ...pubblica, withdrawnAt: null })).toBe(true);
      expect(pubblicazioneDellaProva({ ...pubblica, withdrawnAt: ritirata })).toBe(false);
    });

    it('a text without a destination does not cover a declared one, publication or not', () => {
      const senza = {
        destination: null,
        textVersion: null,
        publicationConsentedAt: data,
      };
      expect(registrazioneData(senza, 'PUBLIC', 'solo-voce')).toBe(false);
      expect(provaCopre(senza, 'PUBLIC', 'solo-voce')).toBe(false);
      expect(destinazioneConsentita(senza)).toBeNull();
      expect(pubblicazioneDellaProva({ ...senza, withdrawnAt: null })).toBe(false);
      // Without a destination in force every consent covers.
      expect(provaCopre(senza, null, 'solo-voce')).toBe(true);
    });

    it('on a reserved video the publication does not matter', () => {
      expect(provaCopre(riservata, 'REGISTRANTS', 'solo-voce')).toBe(true);
      expect(
        provaCopre(
          { ...riservata, publicationWithdrawnAt: ritirata },
          'REGISTRANTS',
          'solo-voce'
        )
      ).toBe(true);
    });

    it('the text version still decides, whatever the publication', () => {
      const vecchio = {
        destination: 'PUBLIC' as const,
        textVersion: VERSIONE_TESTO_REGISTRAZIONE,
        publicationConsentedAt: data,
      };
      expect(registrazioneData(vecchio, 'PUBLIC', 'visibili')).toBe(false);
      expect(provaCopre(vecchio, 'PUBLIC', 'visibili')).toBe(false);
    });
  });

  describe('iscrizioneCopre', () => {
    const iscrizione = {
      consentRecording: true as boolean | null,
      consentRecordingWithdrawnAt: null as Date | null,
      consentRecordingDestination: 'PUBLIC' as Destinazione,
      consentRecordingVersion: VERSIONE_TESTO_UNICO as number | null,
      consentPublication: true as boolean | null,
      consentPublicationWithdrawnAt: null as Date | null,
    };

    it('with the publication it covers a public video', () => {
      expect(iscrizioneCopre(iscrizione, 'PUBLIC', 'solo-voce')).toBe(true);
      expect(iscrizioneCopre(iscrizione, 'REGISTRANTS', 'solo-voce')).toBe(true);
    });

    it('without the publication it covers only a reserved video', () => {
      const senza = {
        ...iscrizione,
        consentRecordingDestination: 'REGISTRANTS' as const,
        consentPublication: false,
      };
      expect(iscrizioneCopre(senza, 'PUBLIC', 'solo-voce')).toBe(false);
      expect(iscrizioneCopre(senza, 'REGISTRANTS', 'solo-voce')).toBe(true);
    });

    it('a publication given later covers a public video', () => {
      const dopo = {
        ...iscrizione,
        consentRecordingDestination: 'REGISTRANTS' as const,
        consentPublication: true,
      };
      expect(iscrizioneCopre(dopo, 'PUBLIC', 'solo-voce')).toBe(true);
    });

    it('a withdrawn publication covers only a reserved video', () => {
      const ritiro = { ...iscrizione, consentPublicationWithdrawnAt: ritirata };
      expect(iscrizioneCopre(ritiro, 'PUBLIC', 'solo-voce')).toBe(false);
      expect(iscrizioneCopre(ritiro, 'REGISTRANTS', 'solo-voce')).toBe(true);
    });

    it('a legacy registration on a public text covers a public video', () => {
      const vecchia = {
        ...iscrizione,
        consentRecordingVersion: VERSIONE_TESTO_REGISTRAZIONE,
        consentPublication: null,
      };
      expect(iscrizioneCopre(vecchia, 'PUBLIC', 'solo-voce')).toBe(true);
      expect(
        iscrizioneCopre(
          { ...vecchia, consentRecordingDestination: 'REGISTRANTS' },
          'PUBLIC',
          'solo-voce'
        )
      ).toBe(false);
    });

    it('without a recording consent standing nothing covers', () => {
      expect(
        iscrizioneCopre(
          { ...iscrizione, consentRecording: false },
          'REGISTRANTS',
          'solo-voce'
        )
      ).toBe(false);
      expect(
        iscrizioneCopre({ ...iscrizione, consentRecording: null }, null, 'solo-voce')
      ).toBe(false);
      expect(
        iscrizioneCopre(
          { ...iscrizione, consentRecordingWithdrawnAt: ritirata },
          'REGISTRANTS',
          'solo-voce'
        )
      ).toBe(false);
    });

    it('follows the text version of the joined box', () => {
      expect(
        iscrizioneCopre(
          { ...iscrizione, consentRecordingVersion: VERSIONE_TESTO_UNICO_VISIBILI },
          'PUBLIC',
          'visibili'
        )
      ).toBe(true);
      expect(iscrizioneCopre(iscrizione, 'PUBLIC', 'visibili')).toBe(false);
      expect(
        iscrizioneCopre(
          { ...iscrizione, consentRecordingVersion: VERSIONE_TESTO_UNICO_SENZA_VIDEO },
          'PUBLIC',
          'solo-voce'
        )
      ).toBe(false);
    });
  });

  it('destinazioneConsentitaOra: a public text is PUBLIC only with the publication', () => {
    expect(destinazioneConsentitaOra('PUBLIC', false)).toBe('REGISTRANTS');
    expect(destinazioneConsentitaOra('PUBLIC', true)).toBe('PUBLIC');
    // A page opened before the box existed: its public text included it.
    expect(destinazioneConsentitaOra('PUBLIC', undefined)).toBe('PUBLIC');
    // Any other text keeps its own.
    expect(destinazioneConsentitaOra('REGISTRANTS', true)).toBe('REGISTRANTS');
    expect(destinazioneConsentitaOra('REGISTRANTS', false)).toBe('REGISTRANTS');
    expect(destinazioneConsentitaOra(null, false)).toBeNull();
  });

  describe('consensoOraCopre', () => {
    const dato = {
      recordingConsent: true,
      recordingConsentDestination: 'PUBLIC' as const,
      recordingConsentVersion: VERSIONE_TESTO_UNICO,
    };

    it('on a public video it needs the publication box', () => {
      expect(
        consensoOraCopre({ ...dato, publicationConsent: true }, 'PUBLIC', 'solo-voce')
      ).toBe(true);
      expect(
        consensoOraCopre({ ...dato, publicationConsent: false }, 'PUBLIC', 'solo-voce')
      ).toBe(false);
      // The consent itself stands: it covers a reserved video.
      expect(consensoOra({ ...dato }, 'PUBLIC', 'solo-voce')).toBe(true);
    });

    it('a page that sends no box covers as before', () => {
      expect(consensoOraCopre(dato, 'PUBLIC', 'solo-voce')).toBe(true);
    });

    it('on a reserved video, or without a destination, the box does not matter', () => {
      expect(
        consensoOraCopre(
          { ...dato, publicationConsent: false },
          'REGISTRANTS',
          'solo-voce'
        )
      ).toBe(true);
      expect(
        consensoOraCopre(
          { ...dato, recordingConsentDestination: null, publicationConsent: false },
          null,
          'solo-voce'
        )
      ).toBe(true);
    });

    it('without the recording consent the publication alone covers nothing', () => {
      expect(
        consensoOraCopre(
          { recordingConsent: false, publicationConsent: true },
          'PUBLIC',
          'solo-voce'
        )
      ).toBe(false);
      expect(
        consensoOraCopre({ publicationConsent: true }, 'REGISTRANTS', 'solo-voce')
      ).toBe(false);
    });
  });

  describe('the joined box texts', () => {
    it('have their own versions, with the promises of 1, 2 and 3', () => {
      expect(versioneDellaProva('solo-voce', true)).toBe(VERSIONE_TESTO_UNICO);
      expect(versioneDellaProva('esclusi', true)).toBe(VERSIONE_TESTO_UNICO);
      expect(versioneDellaProva('visibili', true)).toBe(VERSIONE_TESTO_UNICO_VISIBILI);
      expect(versioneDellaProva('assente', true)).toBe(VERSIONE_TESTO_UNICO_SENZA_VIDEO);
      expect([
        VERSIONE_TESTO_UNICO,
        VERSIONE_TESTO_UNICO_VISIBILI,
        VERSIONE_TESTO_UNICO_SENZA_VIDEO,
      ]).toEqual([4, 5, 6]);
    });

    it.each([
      // [version, participants, covers]
      [VERSIONE_TESTO_UNICO, 'solo-voce', true],
      [VERSIONE_TESTO_UNICO, 'esclusi', true],
      [VERSIONE_TESTO_UNICO, 'visibili', false],
      [VERSIONE_TESTO_UNICO, 'assente', true],
      [VERSIONE_TESTO_UNICO_VISIBILI, 'solo-voce', true],
      [VERSIONE_TESTO_UNICO_VISIBILI, 'esclusi', true],
      [VERSIONE_TESTO_UNICO_VISIBILI, 'visibili', true],
      [VERSIONE_TESTO_UNICO_VISIBILI, 'assente', true],
      [VERSIONE_TESTO_UNICO_SENZA_VIDEO, 'solo-voce', false],
      [VERSIONE_TESTO_UNICO_SENZA_VIDEO, 'esclusi', false],
      [VERSIONE_TESTO_UNICO_SENZA_VIDEO, 'visibili', false],
      [VERSIONE_TESTO_UNICO_SENZA_VIDEO, 'assente', true],
    ] as const)('versioneCopre(%s, %s) is %s', (versione, partecipanti, copre) => {
      expect(versioneCopre(versione, partecipanti)).toBe(copre);
    });

    it('cover like the separate texts with the same promise', () => {
      const pari = [
        [VERSIONE_TESTO_UNICO, VERSIONE_TESTO_REGISTRAZIONE],
        [VERSIONE_TESTO_UNICO_VISIBILI, VERSIONE_TESTO_VISIBILI],
        [VERSIONE_TESTO_UNICO_SENZA_VIDEO, VERSIONE_TESTO_SENZA_VIDEO],
      ];
      for (const [unica, separata] of pari) {
        for (const partecipanti of PARTECIPANTI) {
          expect(versioneCopre(unica, partecipanti)).toBe(
            versioneCopre(separata, partecipanti)
          );
        }
      }
    });

    it('testoDellaCasellaUnica recognises only them', () => {
      for (const v of [4, 5, 6]) expect(testoDellaCasellaUnica(v)).toBe(true);
      for (const v of [1, 2, 3, 7, null, undefined])
        expect(testoDellaCasellaUnica(v)).toBe(false);
    });
  });

  it('pubblicazioneOra: given with a public text, and any earlier withdrawal cleared', () => {
    expect(pubblicazioneOra('PUBLIC', data)).toEqual({
      publicationConsentedAt: data,
      publicationWithdrawnAt: null,
      publicationSource: null,
    });
    expect(pubblicazioneOra('REGISTRANTS', data)).toEqual({
      publicationConsentedAt: null,
      publicationWithdrawnAt: null,
      publicationSource: null,
    });
    expect(pubblicazioneOra(null, data)).toEqual({
      publicationConsentedAt: null,
      publicationWithdrawnAt: null,
      publicationSource: null,
    });
  });

  describe('chiaviCasellaConsensi', () => {
    const casella = (over: Partial<CasellaConsensi> = {}): CasellaConsensi => ({
      registrazione: true,
      tracce: true,
      destinazione: 'PUBLIC',
      partecipanti: 'solo-voce',
      ...over,
    });

    it('where both are asked: one box, with the note on the per-person tracks', () => {
      expect(chiaviCasellaConsensi(casella())).toEqual([
        'recordingAndTranscription',
        'tracksNote',
      ]);
      expect(chiaviCasellaConsensi(casella({ tracceConservate: true }))).toEqual([
        'recordingAndTranscription',
        'tracksNoteRetained',
      ]);
    });

    it('a reserved video says so', () => {
      expect(chiaviCasellaConsensi(casella({ destinazione: 'REGISTRANTS' }))).toEqual([
        'recordingAndTranscription',
        'tracksNote',
        'reservedNote',
      ]);
      // Without a video of the room there is nothing reserved to say.
      expect(
        chiaviCasellaConsensi(
          casella({ destinazione: 'REGISTRANTS', partecipanti: 'assente' })
        )
      ).toEqual(['recordingAndTranscriptionNoVideo', 'tracksNote']);
    });

    it('follows what the video shows', () => {
      expect(
        chiaviCasellaConsensi(casella({ partecipanti: 'assente', destinazione: null }))
      ).toEqual(['recordingAndTranscriptionNoVideo', 'tracksNote']);
      expect(chiaviCasellaConsensi(casella({ partecipanti: 'visibili' }))).toEqual([
        'recordingAndTranscriptionVisible',
        'tracksNote',
      ]);
      expect(
        chiaviCasellaConsensi(
          casella({ partecipanti: 'visibili', destinazione: 'REGISTRANTS' })
        )
      ).toEqual(['recordingAndTranscriptionVisible', 'tracksNote', 'reservedNote']);
    });

    it('the recording alone: its own text, without the publication', () => {
      expect(chiaviCasellaConsensi(casella({ tracce: false }))).toEqual(['recording']);
      expect(
        chiaviCasellaConsensi(casella({ tracce: false, destinazione: 'REGISTRANTS' }))
      ).toEqual(['recordingReserved']);
      expect(
        chiaviCasellaConsensi(casella({ tracce: false, partecipanti: 'visibili' }))
      ).toEqual(['recordingVisible']);
      expect(
        chiaviCasellaConsensi(casella({ tracce: false, partecipanti: 'assente' }))
      ).toEqual(['recordingNoVideo']);
    });

    it('the transcription alone: its own text', () => {
      expect(chiaviCasellaConsensi(casella({ registrazione: false }))).toEqual([
        'multitrack',
      ]);
      expect(
        chiaviCasellaConsensi(casella({ registrazione: false, tracceConservate: true }))
      ).toEqual(['multitrackRetained']);
    });

    it('nothing asked: nothing to show', () => {
      expect(
        chiaviCasellaConsensi(casella({ registrazione: false, tracce: false }))
      ).toEqual([]);
    });

    it('every key exists in the catalogue, and none promises the publication', () => {
      for (const destinazione of DESTINAZIONI) {
        for (const partecipanti of PARTECIPANTI) {
          for (const [registrazione, tracce] of [
            [true, true],
            [true, false],
            [false, true],
          ] as const) {
            for (const tracceConservate of [false, true]) {
              const chiavi = chiaviCasellaConsensi({
                registrazione,
                tracce,
                destinazione,
                partecipanti,
                tracceConservate,
              });
              for (const chiave of chiavi) {
                const testo = (messages.gdpr.consent as Record<string, string>)[chiave];
                expect(testo, chiave).toBeTruthy();
              }
              expect(chiavi).not.toContain('recordingPublic');
              expect(chiavi).not.toContain('recordingVisiblePublic');
            }
          }
        }
      }
    });
  });
});
