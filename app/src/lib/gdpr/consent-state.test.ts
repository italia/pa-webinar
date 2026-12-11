// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it } from 'vitest';

import { consensiDellIscrizione } from './consent-state';

const BASE = {
  consentRecording: null,
  consentRecordingWithdrawnAt: null,
  recordingConsents: [],
  consentMultitrack: null,
  consentMultitrackWithdrawnAt: null,
  multitrackConsents: [],
  consentFutureCommunications: false,
  consentFutureCommunicationsWithdrawnAt: null,
};
const RITIRO = new Date('2026-11-05T10:00:00.000Z');

describe('consensiDellIscrizione', () => {
  it('un consenso mai chiesto non compare', () => {
    expect(consensiDellIscrizione(BASE)).toEqual({
      recording: null,
      transcription: null,
      publication: null,
      futureCommunications: null,
      addressBookPending: false,
    });
  });

  it('la spunta della rubrica in attesa si vede, e non conta come consenso dato', () => {
    const r = consensiDellIscrizione({ ...BASE, addressBookPending: true });
    expect(r.addressBookPending).toBe(true);
    expect(r.futureCommunications).toBeNull();
  });

  it('il ritiro dell’indirizzo compare anche su un’iscrizione senza la spunta', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentFutureCommunications: false,
      consentFutureCommunicationsWithdrawnAt: RITIRO,
    });
    expect(r.futureCommunications).toEqual({
      dato: false,
      ritiratoIl: RITIRO.toISOString(),
    });
  });

  it("un rifiuto all'iscrizione e' un consenso non dato, non ritirato", () => {
    expect(
      consensiDellIscrizione({ ...BASE, consentRecording: false }).recording
    ).toEqual({
      dato: false,
      ritiratoIl: null,
    });
  });

  it("dato all'iscrizione e poi ritirato", () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingWithdrawnAt: RITIRO,
    });
    expect(r.recording).toEqual({ dato: false, ritiratoIl: RITIRO.toISOString() });
  });

  it("dato in sala conta anche se all'iscrizione aveva detto no", () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentMultitrack: false,
      multitrackConsents: [{ withdrawnAt: null }],
    });
    expect(r.transcription).toEqual({ dato: true, ritiratoIl: null });
  });

  it('dato di nuovo dopo un ritiro non mostra il ritiro', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingWithdrawnAt: RITIRO,
      recordingConsents: [{ withdrawnAt: null }],
    });
    expect(r.recording).toEqual({ dato: true, ritiratoIl: null });
  });

  it('comunicazioni future ritirate', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentFutureCommunicationsWithdrawnAt: RITIRO,
    });
    expect(r.futureCommunications).toEqual({
      dato: false,
      ritiratoIl: RITIRO.toISOString(),
    });
  });
});

describe('consensiDellIscrizione: the publication', () => {
  const DATA = new Date('2026-11-05T09:00:00.000Z');

  it('refused at registration, it never reads as withdrawn, not even with the recording', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentRecordingWithdrawnAt: DATA,
      consentPublication: false,
    });
    expect(r.publication).toEqual({ dato: false, ritiratoIl: null });
  });

  it('given on its own box at registration', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentPublication: true,
    });
    expect(r.publication).toEqual({ dato: true, ritiratoIl: null });
  });

  it('a legacy consent on a public text carries it', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentPublication: null,
    });
    expect(r.publication).toEqual({ dato: true, ritiratoIl: null });
  });

  it('a legacy consent on a reserved text was never asked it', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentPublication: null,
    });
    expect(r.publication).toBeNull();
  });

  it('a box left empty is not given and not withdrawn', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingDestination: 'REGISTRANTS',
      consentPublication: false,
    });
    expect(r.publication).toEqual({ dato: false, ritiratoIl: null });
    expect(r.recording).toEqual({ dato: true, ritiratoIl: null });
  });

  it('withdrawn on its own: the recording stays given', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentPublication: true,
      consentPublicationWithdrawnAt: RITIRO,
    });
    expect(r.publication).toEqual({ dato: false, ritiratoIl: RITIRO.toISOString() });
    expect(r.recording).toEqual({ dato: true, ritiratoIl: null });
  });

  it('given again after the recording was withdrawn, it rides on the transcription', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingWithdrawnAt: DATA,
      consentMultitrack: true,
      consentPublication: true,
      consentPublicationAt: new Date(DATA.getTime() + 60_000),
    });
    expect(r.publication).toEqual({ dato: true, ritiratoIl: null });
  });

  it('ends with the recording it rides on', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentRecording: true,
      consentRecordingDestination: 'PUBLIC',
      consentRecordingWithdrawnAt: RITIRO,
      consentPublication: true,
    });
    expect(r.publication).toEqual({ dato: false, ritiratoIl: RITIRO.toISOString() });
  });

  it('where only the transcription is asked, ends with the transcription', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      consentMultitrack: true,
      consentMultitrackWithdrawnAt: RITIRO,
      consentPublication: true,
    });
    expect(r.publication).toEqual({ dato: false, ritiratoIl: RITIRO.toISOString() });
  });

  it('given in the room on a recording proof, also a reserved one', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      recordingConsents: [
        { withdrawnAt: null, destination: 'REGISTRANTS', publicationConsentedAt: DATA },
      ],
    });
    expect(r.publication).toEqual({ dato: true, ritiratoIl: null });
  });

  it('a legacy room proof on a public text carries it', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      recordingConsents: [{ withdrawnAt: null, destination: 'PUBLIC' }],
    });
    expect(r.publication).toEqual({ dato: true, ritiratoIl: null });
  });

  it('a reserved room proof without the box does not carry it', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      recordingConsents: [{ withdrawnAt: null, destination: 'REGISTRANTS' }],
    });
    expect(r.publication).toBeNull();
  });

  it('withdrawn from a room proof, which keeps the recording', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      recordingConsents: [
        {
          withdrawnAt: null,
          destination: 'PUBLIC',
          publicationConsentedAt: DATA,
          publicationWithdrawnAt: RITIRO,
        },
      ],
    });
    expect(r.publication).toEqual({ dato: false, ritiratoIl: RITIRO.toISOString() });
    expect(r.recording).toEqual({ dato: true, ritiratoIl: null });
  });

  it('given on a transcription proof, where no recording consent carries it', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      multitrackConsents: [{ withdrawnAt: null, publicationConsentedAt: DATA }],
    });
    expect(r.publication).toEqual({ dato: true, ritiratoIl: null });
    const ritirata = consensiDellIscrizione({
      ...BASE,
      multitrackConsents: [{ withdrawnAt: RITIRO, publicationConsentedAt: DATA }],
    });
    expect(ritirata.publication).toEqual({
      dato: false,
      ritiratoIl: RITIRO.toISOString(),
    });
  });

  it('a transcription proof without the publication does not carry it', () => {
    const r = consensiDellIscrizione({
      ...BASE,
      multitrackConsents: [{ withdrawnAt: null }],
    });
    expect(r.publication).toBeNull();
  });
});
