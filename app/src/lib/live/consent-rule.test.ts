// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  conduceNelVideo,
  effettoDeiConsensi,
  pubblicazioneRichiesta,
  testoConsensoEvento,
  voceDi,
} from './consent-rule';

describe('testoConsensoEvento', () => {
  it.each(['solo-voce', 'visibili'] as const)(
    'con la casella (%s) resta',
    (partecipanti) => {
      expect(testoConsensoEvento("Testo dell'ente.", partecipanti)).toBe(
        "Testo dell'ente."
      );
    }
  );

  it('senza un video non si mostra', () => {
    expect(testoConsensoEvento("Testo dell'ente.", 'assente')).toBeNull();
  });

  it("dove chi partecipa non entra mai nel video non c'e' la casella che lo copre", () => {
    expect(testoConsensoEvento("Testo dell'ente.", 'esclusi')).toBeNull();
  });

  it.each([null, undefined, '', '   '])(
    'un testo vuoto vale come assente: %j',
    (testo) => {
      expect(testoConsensoEvento(testo, 'visibili')).toBeNull();
    }
  );
});

describe('conduceNelVideo', () => {
  it("chi conduce e' nel video dove c'e' un video, qualunque cosa dica l'evento", () => {
    for (const partecipanti of ['solo-voce', 'esclusi', 'visibili'] as const) {
      expect(conduceNelVideo(partecipanti)).toBe(true);
    }
  });

  it('senza un video completo restano le tracce, che seguono il consenso alla trascrizione', () => {
    expect(conduceNelVideo('assente')).toBe(false);
  });
});

describe('voceDi', () => {
  it("la voce di chi non acconsente si ricava dalla capacita' dell'installazione", () => {
    expect(voceDi('solo-voce')).toBe('rimovibile');
    expect(voceDi('esclusi')).toBe('rimovibile');
    expect(voceDi('visibili')).toBe('fissa');
    expect(voceDi('assente')).toBe('assente');
  });
});

describe('effettoDeiConsensi: the truth table of the three consents', () => {
  const tutte = [false, true];
  const destinazioni = ['PUBLIC', 'REGISTRANTS', null] as const;
  for (const destinazione of destinazioni) {
    for (const registrazione of tutte) {
      for (const trascrizione of tutte) {
        for (const pubblicazione of tutte) {
          const pubblicabile = destinazione !== 'PUBLIC' || pubblicazione;
          it(`destination ${destinazione}, recording ${registrazione}, transcription ${trascrizione}, publication ${pubblicazione}`, () => {
            expect(
              effettoDeiConsensi(
                { registrazione, trascrizione, pubblicazione },
                destinazione
              )
            ).toEqual({
              video: registrazione && pubblicabile,
              tracce: trascrizione,
              testiPubblicati: trascrizione && pubblicabile,
            });
          });
        }
      }
    }
  }

  it('the publication is asked only where the video is public', () => {
    expect(pubblicazioneRichiesta('PUBLIC')).toBe(true);
    expect(pubblicazioneRichiesta('REGISTRANTS')).toBe(false);
    expect(pubblicazioneRichiesta(null)).toBe(false);
    expect(pubblicazioneRichiesta(undefined)).toBe(false);
  });

  it('without the publication, nothing of the person reaches a public video or its texts', () => {
    expect(
      effettoDeiConsensi(
        { registrazione: true, trascrizione: true, pubblicazione: false },
        'PUBLIC'
      )
    ).toEqual({ video: false, tracce: true, testiPubblicati: false });
  });
});
