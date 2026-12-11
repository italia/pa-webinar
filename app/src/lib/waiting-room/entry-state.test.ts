// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, it, expect } from 'vitest';

import {
  annuncioApertura,
  statoIngresso,
  type StatoIngressoInput,
} from './entry-state';

const base: StatoIngressoInput = {
  canEnterLive: true,
  ingressoConsentito: true,
  nameValid: true,
  ingressoTentato: false,
  nomeNoto: true,
};
const stato = (o: Partial<StatoIngressoInput>) => statoIngresso({ ...base, ...o });

describe('statoIngresso — modulo completo', () => {
  it('sala aperta e modulo a posto: si entra, niente da chiedere', () => {
    expect(stato({})).toEqual({
      canEnter: true,
      ingressoAperto: true,
      bloccoModulo: null,
      nomeDaChiedere: false,
      nomeSegnalato: false,
      accettazioneSegnalata: false,
      indirizzoSegnalato: false,
      bloccoSpiegato: null,
    });
  });
});

describe('statoIngresso — the address of a consent', () => {
  it('a consent ticked without its address holds the entry, after the name', () => {
    const s = stato({ indirizzoMancante: true });
    expect(s.canEnter).toBe(false);
    expect(s.bloccoModulo).toBe('consentEmail');
    expect(s.bloccoSpiegato).toBe('consentEmail');
    expect(s.indirizzoSegnalato).toBe(false);
    expect(stato({ indirizzoMancante: true, nameValid: false }).bloccoModulo).toBe('name');
  });

  it('an attempt turns it into an error, and the opening says it', () => {
    expect(stato({ indirizzoMancante: true, ingressoTentato: true }).indirizzoSegnalato).toBe(true);
    expect(
      annuncioApertura({ appenaAperta: true, canEnter: false, bloccoModulo: 'consentEmail' })
    ).toBe('roomOpenConsentEmailMissing');
  });

  it('comes before the entry box', () => {
    expect(stato({ indirizzoMancante: true, accettazioneMancante: true }).bloccoModulo).toBe(
      'consentEmail'
    );
  });
});

describe('statoIngresso — nome mancante', () => {
  it('a sala aperta il nome si chiede subito, come indicazione e non come errore', () => {
    const s = stato({ nameValid: false });
    expect(s.canEnter).toBe(false);
    expect(s.ingressoAperto).toBe(true);
    expect(s.bloccoModulo).toBe('name');
    expect(s.nomeDaChiedere).toBe(true);
    expect(s.nomeSegnalato).toBe(false);
    expect(s.bloccoSpiegato).toBe('name');
  });

  it('prima di aver letto il nome salvato nel browser non lo chiede, e non si entra', () => {
    const s = stato({ nameValid: false, nomeNoto: false });
    expect(s.nomeDaChiedere).toBe(false);
    expect(s.bloccoSpiegato).toBeNull();
    expect(s.canEnter).toBe(false);
    expect(s.bloccoModulo).toBe('name');
  });

  it('dopo un tentativo diventa un errore', () => {
    const s = stato({ nameValid: false, ingressoTentato: true });
    expect(s.nomeDaChiedere).toBe(true);
    expect(s.nomeSegnalato).toBe(true);
  });

});

describe('statoIngresso — la sala che aspetta resta distinta dal nome', () => {
  it('evento non avviato (conto alla rovescia): il nome non si chiede', () => {
    const s = stato({ canEnterLive: false, nameValid: false });
    expect(s.ingressoAperto).toBe(false);
    expect(s.nomeDaChiedere).toBe(false);
    expect(s.bloccoSpiegato).toBeNull();
    expect(s.canEnter).toBe(false);
  });

  it('sala in preparazione: il nome non si chiede', () => {
    const s = stato({ ingressoConsentito: false, nameValid: false });
    expect(s.ingressoAperto).toBe(false);
    expect(s.nomeDaChiedere).toBe(false);
  });

  it('sala in preparazione con modulo completo: non si entra, e non c\'e\' un campo da indicare', () => {
    const s = stato({ ingressoConsentito: false });
    expect(s.canEnter).toBe(false);
    expect(s.bloccoModulo).toBeNull();
  });

  it('un tentativo a sala chiusa (ritorno dalla registrazione) chiede comunque il nome', () => {
    const s = stato({ canEnterLive: false, nameValid: false, ingressoTentato: true });
    expect(s.nomeDaChiedere).toBe(true);
    expect(s.nomeSegnalato).toBe(true);
  });
});

describe('statoIngresso — the entry box', () => {
  it('a room open with the name written and the box not ticked: no entry, the box is asked, not an error', () => {
    const s = stato({ accettazioneMancante: true });
    expect(s.canEnter).toBe(false);
    expect(s.bloccoModulo).toBe('acknowledgement');
    expect(s.bloccoSpiegato).toBe('acknowledgement');
    expect(s.accettazioneSegnalata).toBe(false);
  });

  it('after an attempt it becomes an error', () => {
    expect(stato({ accettazioneMancante: true, ingressoTentato: true }).accettazioneSegnalata).toBe(true);
  });

  it('the name comes first: with both missing the block is the name', () => {
    const s = stato({ accettazioneMancante: true, nameValid: false });
    expect(s.bloccoModulo).toBe('name');
    expect(s.bloccoSpiegato).toBe('name');
  });

  it('a room that is not open yet does not ask for it before an attempt', () => {
    const s = stato({ accettazioneMancante: true, canEnterLive: false });
    expect(s.bloccoModulo).toBe('acknowledgement');
    expect(s.bloccoSpiegato).toBeNull();
  });

  it('ticked, or not asked (a registrant on their own link): the form is complete', () => {
    expect(stato({ accettazioneMancante: false }).canEnter).toBe(true);
    expect(stato({}).canEnter).toBe(true);
  });

  it('a room just opened with the box missing says so instead of inviting to enter', () => {
    expect(
      annuncioApertura({ appenaAperta: true, canEnter: false, bloccoModulo: 'acknowledgement' }),
    ).toBe('roomOpenAcknowledgementMissing');
  });
});

describe('annuncioApertura', () => {
  it('fuori dall\'istante di apertura non annuncia nulla', () => {
    expect(
      annuncioApertura({ appenaAperta: false, canEnter: true, bloccoModulo: null }),
    ).toBeNull();
  });

  it('sala appena aperta e si entra: «la sala e\' pronta — entra»', () => {
    expect(
      annuncioApertura({ appenaAperta: true, canEnter: true, bloccoModulo: null }),
    ).toBe('roomJustOpened');
  });

  it('sala appena aperta ma senza nome: lo dice, invece di invitare a entrare', () => {
    expect(
      annuncioApertura({ appenaAperta: true, canEnter: false, bloccoModulo: 'name' }),
    ).toBe('roomOpenNameMissing');
  });

});
