// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Lo stato dei consensi di un'iscrizione, per chi la guarda dai propri dati.
 * Un consenso si puo' dare all'iscrizione o in sala (le prove
 * RecordingConsent, MultitrackConsent): vale finche' almeno uno dei due non e'
 * ritirato. `null`: quel consenso a questa persona non e' stato chiesto.
 *
 * Il ritiro delle comunicazioni future vale per l'indirizzo: compare su ogni sua
 * iscrizione, anche su quelle senza la spunta. `addressBookPending` e' la spunta
 * della rubrica che aspetta una conferma (lib/persons/spunta-in-attesa).
 */
import { finePubblicazioneIscrizione } from '@/lib/recording/destination';

export interface StatoConsenso {
  dato: boolean;
  /** L'ultimo ritiro, se non e' stato dato di nuovo. */
  ritiratoIl: string | null;
}

interface Prova {
  withdrawnAt: Date | null;
}

function stato(
  allIscrizione: boolean | null,
  ritiroIscrizione: Date | null,
  prove: readonly Prova[]
): StatoConsenso | null {
  if (allIscrizione === null && prove.length === 0) return null;
  const dato =
    (allIscrizione === true && !ritiroIscrizione) ||
    prove.some((p) => p.withdrawnAt === null);
  const ritiri = [ritiroIscrizione, ...prove.map((p) => p.withdrawnAt)].filter(
    (d): d is Date => d !== null
  );
  const ultimo = ritiri.length > 0 ? Math.max(...ritiri.map((d) => d.getTime())) : null;
  return {
    dato,
    ritiratoIl: !dato && ultimo !== null ? new Date(ultimo).toISOString() : null,
  };
}

/** A proof's publication columns, where it carries them (lib/live/consent-rule). */
interface ProvaConPubblicazione extends Prova {
  destination?: 'PUBLIC' | 'REGISTRANTS' | null;
  publicationConsentedAt?: Date | null;
  publicationWithdrawnAt?: Date | null;
}

/**
 * The publication as one consent: given on its own box (registration, room,
 * own data) or, before that box existed, with a public video's text. It ends
 * with its withdrawal or with the consent it rides on.
 */
function statoPubblicazione(r: {
  consentRecording: boolean | null;
  consentRecordingWithdrawnAt: Date | null;
  consentRecordingDestination?: 'PUBLIC' | 'REGISTRANTS' | null;
  consentMultitrackWithdrawnAt: Date | null;
  consentPublication?: boolean | null;
  consentPublicationWithdrawnAt?: Date | null;
  consentPublicationAt?: Date | null;
  recordingConsents?: readonly ProvaConPubblicazione[];
  multitrackConsents?: readonly ProvaConPubblicazione[];
}): StatoConsenso | null {
  const allIscrizione =
    r.consentPublication ??
    (r.consentRecording === true && r.consentRecordingDestination === 'PUBLIC'
      ? true
      : null);
  // A publication refused, or never asked, has no end of its own.
  const fineIscrizione = allIscrizione === true ? finePubblicazioneIscrizione(r) : null;
  const prove = [
    ...(r.recordingConsents ?? []).filter(
      (p) => p.publicationConsentedAt || p.destination === 'PUBLIC'
    ),
    ...(r.multitrackConsents ?? []).filter((p) => p.publicationConsentedAt),
  ].map((p) => ({ withdrawnAt: p.publicationWithdrawnAt ?? p.withdrawnAt }));
  return stato(allIscrizione, fineIscrizione ?? null, prove);
}

export function consensiDellIscrizione(r: {
  consentRecording: boolean | null;
  consentRecordingWithdrawnAt: Date | null;
  consentRecordingDestination?: 'PUBLIC' | 'REGISTRANTS' | null;
  recordingConsents?: readonly ProvaConPubblicazione[];
  consentMultitrack: boolean | null;
  consentMultitrackWithdrawnAt: Date | null;
  multitrackConsents?: readonly ProvaConPubblicazione[];
  consentPublication?: boolean | null;
  consentPublicationWithdrawnAt?: Date | null;
  consentPublicationAt?: Date | null;
  consentFutureCommunications: boolean;
  consentFutureCommunicationsWithdrawnAt: Date | null;
  addressBookPending?: boolean;
}) {
  const ritiroComunicazioni = r.consentFutureCommunicationsWithdrawnAt;
  return {
    recording: stato(
      r.consentRecording,
      r.consentRecordingWithdrawnAt,
      r.recordingConsents ?? []
    ),
    transcription: stato(
      r.consentMultitrack,
      r.consentMultitrackWithdrawnAt,
      r.multitrackConsents ?? []
    ),
    publication: statoPubblicazione(r),
    futureCommunications:
      r.consentFutureCommunications || ritiroComunicazioni
        ? {
            dato: r.consentFutureCommunications,
            ritiratoIl: ritiroComunicazioni?.toISOString() ?? null,
          }
        : null,
    addressBookPending: r.addressBookPending === true,
  };
}
