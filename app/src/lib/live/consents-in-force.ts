// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import {
  versioneConsensoTrascrizione,
  type EventoConsensoVoce,
} from '@/lib/ai/voice-consent';
import {
  consensoTrascrizione,
  iscrizioneDelPosto,
  postiConPubblicazione,
} from '@/lib/captions/room';
import { prisma } from '@/lib/db';
import type { PartecipantiNelVideo } from '@/lib/live/consent-rule';
import {
  iscrizioneCopre,
  provaCopre,
  registrazioneData,
  type Destinazione,
} from '@/lib/recording/destination';
import { getSettings } from '@/lib/settings';

/**
 * I consensi che valgono adesso per chi e' in sala, con le stesse regole del
 * token della conferenza e del registratore: la risposta del token li porta a ogni
 * ingresso, e `POST /api/events/[param]/consents/in-force` li rilegge a sala aperta,
 * perche' cambiano senza un token nuovo. Un ritiro dalla pagina dei propri dati
 * toglie la prova; i sottotitoli accesi dal vivo alzano la versione del testo
 * richiesta (`versioneConsensoTrascrizione`).
 */
export interface ConsensiInVigore {
  /** The recording consent covers the video in force (`provaCopre`): on a
   *  public video, with the publication. It decides the voice. */
  recording: boolean;
  transcription: boolean;
  /** The recording consent stands, the publication aside
   *  (`registrazioneData`): the room shows it given, and asks the publication
   *  alone. Absent from an answer that did not read it. */
  recordingGiven?: boolean;
  /** The seat holds the publication (lib/captions/room `postiConPubblicazione`). */
  publication?: boolean;
}

export type EventoConsensiInVigore = EventoConsensoVoce & {
  id: string;
  recordingEnabled: boolean;
};

export async function trascrizioneInVigore(
  event: EventoConsensoVoce & { id: string },
  posto: string
): Promise<boolean> {
  const versione = versioneConsensoTrascrizione(event, await getSettings());
  const { dato } = await consensoTrascrizione(event.id, posto, versione);
  return dato;
}

/**
 * Il consenso alla registrazione di un'iscrizione: dato nel modulo, o in sala con
 * la prova legata all'iscrizione. Uno ritirato non vale, e nemmeno uno dato su un
 * testo che non copre quello in vigore (`provaCopre`: la destinazione e, dove chi
 * partecipa puo' comparire nel video, la versione del testo).
 */
export async function registrazioneDellIscrizione(
  event: { id: string; recordingEnabled: boolean },
  iscrizione: {
    id: string;
    consentRecording: boolean | null;
    consentRecordingWithdrawnAt: Date | null;
    consentRecordingDestination: Destinazione;
    consentRecordingVersion: number | null;
    consentPublication: boolean | null;
    consentPublicationWithdrawnAt: Date | null;
  },
  destinazione: Destinazione,
  partecipanti: PartecipantiNelVideo
): Promise<boolean> {
  if (iscrizioneCopre(iscrizione, destinazione, partecipanti)) return true;
  if (!event.recordingEnabled) return false;
  const prova = await prisma.recordingConsent.findFirst({
    where: { eventId: event.id, registrationId: iscrizione.id, withdrawnAt: null },
    select: {
      destination: true,
      textVersion: true,
      publicationConsentedAt: true,
      publicationWithdrawnAt: true,
    },
  });
  return prova !== null && provaCopre(prova, destinazione, partecipanti);
}

/**
 * Lo stato a sala aperta, dai posti provati dai token della visita, dal piu'
 * vecchio al piu' recente. L'ultimo e' il posto della conferenza in corso: la
 * trascrizione si legge su quello, come fa il token. Chi non e' iscritto ha un
 * posto nuovo a ogni ingresso, quindi la registrazione vale se resta una prova
 * non ritirata su uno dei posti.
 */
export async function consensiInVigoreDeiPosti(
  event: EventoConsensiInVigore,
  posti: readonly string[],
  destinazione: Destinazione,
  partecipanti: PartecipantiNelVideo
): Promise<ConsensiInVigore> {
  const posto = posti.at(-1);
  if (!posto) return { recording: false, transcription: false };
  const [recording, transcription, pubblicazione] = await Promise.all([
    registrazioneInVigore(event, posto, posti, destinazione, partecipanti),
    trascrizioneInVigore(event, posto),
    pubblicazioneDeiPosti(event, posti, destinazione, partecipanti),
  ]);
  return { recording, transcription, ...pubblicazione };
}

/**
 * Where the video is public: whether the recording consent of the seats stands
 * without the publication, and whether they hold it. Elsewhere the publication
 * is not asked, and the recording consent in force is the one given.
 */
export async function pubblicazioneDeiPosti(
  event: { id: string; recordingEnabled: boolean },
  posti: readonly string[],
  destinazione: Destinazione,
  partecipanti: PartecipantiNelVideo
): Promise<{ recordingGiven: boolean; publication: boolean } | Record<string, never>> {
  if (destinazione !== 'PUBLIC' || posti.length === 0) return {};
  const iscrizioneId = posti.map(iscrizioneDelPosto).find((r) => r !== null) ?? null;
  const [conPubblicazione, iscrizione, prove] = await Promise.all([
    postiConPubblicazione(event.id, posti),
    iscrizioneId
      ? prisma.registration.findFirst({
          where: { id: iscrizioneId, eventId: event.id },
          select: {
            consentRecording: true,
            consentRecordingWithdrawnAt: true,
            consentRecordingDestination: true,
            consentRecordingVersion: true,
          },
        })
      : null,
    event.recordingEnabled
      ? prisma.recordingConsent.findMany({
          where: {
            eventId: event.id,
            withdrawnAt: null,
            OR: [
              { jitsiUserId: { in: [...posti] } },
              ...(iscrizioneId ? [{ registrationId: iscrizioneId }] : []),
            ],
          },
          select: { destination: true, textVersion: true },
        })
      : [],
  ]);
  const recordingGiven =
    (!!iscrizione &&
      iscrizione.consentRecording === true &&
      !iscrizione.consentRecordingWithdrawnAt &&
      registrazioneData(
        {
          destination: iscrizione.consentRecordingDestination,
          textVersion: iscrizione.consentRecordingVersion,
        },
        destinazione,
        partecipanti
      )) ||
    prove.some((p) => registrazioneData(p, destinazione, partecipanti));
  return { recordingGiven, publication: posti.some((p) => conPubblicazione.has(p)) };
}

async function registrazioneInVigore(
  event: EventoConsensiInVigore,
  posto: string,
  posti: readonly string[],
  destinazione: Destinazione,
  partecipanti: PartecipantiNelVideo
): Promise<boolean> {
  const iscrizioneId = iscrizioneDelPosto(posto);
  if (iscrizioneId) {
    const iscrizione = await prisma.registration.findFirst({
      where: { id: iscrizioneId, eventId: event.id },
      select: {
        id: true,
        consentRecording: true,
        consentRecordingWithdrawnAt: true,
        consentRecordingDestination: true,
        consentRecordingVersion: true,
        consentPublication: true,
        consentPublicationWithdrawnAt: true,
      },
    });
    return (
      !!iscrizione &&
      registrazioneDellIscrizione(event, iscrizione, destinazione, partecipanti)
    );
  }
  if (!event.recordingEnabled) return false;
  const prove = await prisma.recordingConsent.findMany({
    where: { eventId: event.id, jitsiUserId: { in: [...posti] }, withdrawnAt: null },
    select: {
      destination: true,
      textVersion: true,
      publicationConsentedAt: true,
      publicationWithdrawnAt: true,
    },
  });
  return prove.some((p) => provaCopre(p, destinazione, partecipanti));
}
