// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Quali consensi chiedere a chi si iscrive, dal formato dell'evento.
 *
 * Il consenso alla registrazione composita riguarda la voce, l'immagine e lo
 * schermo di chi partecipa: se l'evento non concede ai partecipanti né il
 * microfono, né la videocamera, né la condivisione dello schermo (e il bridge
 * lo fa rispettare, mod_pa_media_lock), la registrazione non li contiene e
 * l'iscrizione li informa invece di chiedere. Se chi conduce dà loro la
 * parola, sono loro ad accendere il microfono: lo dice l'informativa.
 *
 * La trascrizione dei propri interventi, con il proprio nome, e' un consenso
 * a parte e facoltativo: si chiede quando l'evento registra una traccia audio
 * per persona (ADR-013), tiene la trascrizione dai sottotitoli live o trascrive
 * il video con la pipeline AI (`trascrizioneDalVideo`). Chi non lo da'
 * partecipa lo stesso: il registratore non registra la sua voce e la
 * trascrizione dai sottotitoli non tiene le sue frasi (lo decide il server,
 * voce per voce, lib/captions/room). Il video completo non si divide per voce:
 * non si trascrive da solo, lo fa chi conferma che tutte le voci hanno
 * acconsentito (lib/ai/voice-consent).
 *
 * Il consenso alla registrazione e' libero (art. 7.4 GDPR): non e' mai una
 * condizione per iscriversi o per entrare. Chi non lo da' partecipa come tutti e
 * resta fuori dalla registrazione; dove la voce non si puo' togliere dal video,
 * il pubblico senza consenso resta in solo ascolto (lib/live/listen-only). Dove
 * chi partecipa non e' mai nel video, nemmeno con la voce ('esclusi',
 * lib/live/consent-rule), non c'e' niente a cui acconsentire: un'informativa.
 *
 * Vale per il modulo di iscrizione, per la rotta che la salva e per l'avviso
 * all'ingresso in sala: una sola regola, perché un consenso chiesto in un
 * punto e non in un altro rifiuterebbe iscrizioni valide o ne lascerebbe
 * passare di monche.
 */
import type { PartecipantiNelVideo } from '@/lib/live/consent-rule';

/**
 * La versione del testo del consenso alla trascrizione dei propri interventi
 * con cui una persona lo da'. Si salva con il consenso
 * (Registration.consentMultitrackVersion, MultitrackConsent.textVersion):
 *   1. la traccia audio per persona, per attribuire la trascrizione;
 *   2. la trascrizione dei propri interventi con il proprio nome, dalla
 *      traccia audio, dai sottotitoli live o dal video, per il resoconto
 *      dell'evento.
 * Dove si trascrive, dai sottotitoli, dal video o dalle tracce con la pipeline
 * AI, valgono solo i consensi dati con il testo 2: chi aveva acconsentito alla
 * sola traccia audio non ha acconsentito a questo. Il testo 1 basta a registrare
 * la traccia senza trascriverla, e per mostrare i nomi nelle registrazioni nate
 * prima della regola sul video (`regimeConsensoVoce`, lib/ai/voice-consent).
 * Si cambia insieme al testo (gdpr.consent.multitrack) quando il suo scopo
 * cambia. Le due varianti di `chiaveConsensoTrascrizione` hanno lo stesso scopo e
 * la stessa versione: cambia solo quanto resta la traccia, e una versione nuova
 * toglierebbe valore ai consensi gia' dati con il testo 2.
 */
export const VERSIONE_TESTO_TRASCRIZIONE = 2;

/**
 * The transcription text of the recording and transcription box (one box where
 * the event asks both, lib/recording/destination `chiaviCasellaConsensi`): the
 * same purpose as text 2, said together with the recording. It is at least
 * VERSIONE_TESTO_TRASCRIZIONE, so every reader that asks for text 2 takes it.
 */
export const VERSIONE_TESTO_TRASCRIZIONE_UNICA = 3;

export interface FormatoEvento {
  recordingEnabled: boolean;
  multitrackRecordingEnabled: boolean;
  /** La trascrizione dai sottotitoli e' attiva (lib/captions/availability). */
  captionsTranscript?: boolean;
  /** La pipeline AI trascrive il video (`trascrizioneDalVideo`). Si calcola: la
   *  rotta passa le colonne dell'evento, e il solo flag dell'evento non basta. */
  trascrizioneVideo?: boolean;
  participantsCanUnmute: boolean;
  participantsCanStartVideo: boolean;
  participantsCanShareScreen: boolean;
}

export interface ConsensiRichiesti {
  /** Consenso alla registrazione audio e video: si chiede, facoltativo. */
  registrazione: boolean;
  /** Si registra, ma non c'e' niente da chiedere: i partecipanti non hanno né
   *  microfono, né videocamera, né schermo, oppure nel video non entrano mai
   *  ('esclusi'). Un'informativa, nessuna casella. */
  avvisoRegistrazione: boolean;
  /** Consenso alla trascrizione dei propri interventi: si chiede, facoltativo. */
  tracce: boolean;
}

/**
 * La pipeline AI trascrive il video completo dell'evento: c'e' un video da
 * trascrivere (l'evento registra, l'installazione puo' farlo, e non solo con le
 * tracce per persona), l'evento vuole la trascrizione e la pipeline e' accesa.
 * Nelle chiamate rapide la sala non mostra la registrazione e non si chiede
 * niente. Sicura nel client: i fatti sull'installazione li riceve.
 */
export function trascrizioneDalVideo(
  evento: {
    eventType?: string | null;
    recordingEnabled?: boolean;
    aiTranscriptEnabled?: boolean;
  },
  sito: { aiPipelineEnabled?: boolean | null },
  registrazioneDisponibile: boolean,
  partecipanti: PartecipantiNelVideo
): boolean {
  return (
    evento.eventType !== 'INSTANT' &&
    !!evento.recordingEnabled &&
    registrazioneDisponibile &&
    partecipanti !== 'assente' &&
    !!evento.aiTranscriptEnabled &&
    !!sito.aiPipelineEnabled
  );
}

/**
 * Le tracce per persona restano con i dati dell'evento: le conserva l'evento,
 * oppure con la pipeline AI spenta non arriva la trascrizione che le cancella
 * (api/cron/multitrack-purge). La regola unica di scheda e casella.
 */
export function traccePerPersonaConservate(
  evento: { retainParticipantTracks?: boolean | null },
  sito: { aiPipelineEnabled?: boolean | null }
): boolean {
  return !!evento.retainParticipantTracks || !sito.aiPipelineEnabled;
}

/**
 * Il testo della casella della trascrizione, come chiave sotto `gdpr.consent`:
 * lo stesso nel modulo e in sala d'attesa. Dove le tracce per persona si
 * conservano (`traccePerPersonaConservate`) il testo non ne promette la
 * cancellazione.
 */
export function chiaveConsensoTrascrizione(tracceConservate: boolean | undefined) {
  return tracceConservate ? 'multitrackRetained' : 'multitrack';
}

/** Da quali fatti dipende il consenso alla trascrizione dei propri interventi. */
export type FormatoTrascrizione = Partial<
  Pick<
    FormatoEvento,
    'multitrackRecordingEnabled' | 'captionsTranscript' | 'trascrizioneVideo'
  >
>;

/**
 * L'evento chiede il consenso alla trascrizione dei propri interventi: la
 * regola unica di modulo, rotta, sala d'attesa e token.
 */
export function trascrizioneRichiesta(evento: FormatoTrascrizione): boolean {
  return (
    !!evento.multitrackRecordingEnabled ||
    !!evento.captionsTranscript ||
    !!evento.trascrizioneVideo
  );
}

/**
 * `partecipanti` e' la capacita' dell'installazione (lib/recording/availability):
 * dove chi partecipa non entra mai nel video ('esclusi') il consenso alla
 * registrazione non copre niente, e resta l'informativa.
 */
export function consensiRichiesti(
  evento: FormatoEvento,
  partecipanti: PartecipantiNelVideo
): ConsensiRichiesti {
  const presenza =
    evento.participantsCanUnmute ||
    evento.participantsCanStartVideo ||
    evento.participantsCanShareScreen;
  const daChiedere = presenza && partecipanti !== 'esclusi';
  return {
    registrazione: evento.recordingEnabled && daChiedere,
    avvisoRegistrazione: evento.recordingEnabled && !daChiedere,
    tracce: trascrizioneRichiesta(evento),
  };
}
