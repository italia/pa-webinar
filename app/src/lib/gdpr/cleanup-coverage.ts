// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Cosa la pulizia periodica deve fare di OGNI tabella legata a un evento.
 *
 * PERCHÉ ESISTE. La transazione di `/api/cron/cleanup` è un elenco scritto a
 * mano. Aggiungere un modello con `eventId` e dimenticarlo lì non rompe niente:
 * la chiave esterna è `onDelete: Cascade`, ma l'evento non viene cancellato
 * dalla pulizia — resta, con i suoi contenuti anonimi, finché qualcuno non lo
 * elimina — quindi la cascata non scatta e i dati sopravvivono alla
 * conservazione dichiarata. È già successo due volte, con la chat e con le
 * concessioni nominali.
 *
 * Qui ogni tabella è classificata una volta sola, e un test verifica contro lo
 * schema di Prisma che non ne manchi nessuna: se ne aggiungi una e non decidi
 * cosa farne, fallisce la suite invece della prossima scadenza.
 *
 * Classificare NON basta a cancellare: il test verifica anche che ciò che è
 * dichiarato purgato compaia davvero nella transazione.
 */

/** Tabelle che la transazione svuota (o ripulisce) alla scadenza. */
export const PURGED_BY_CLEANUP: Record<string, string> = {
  Registration: 'iscritti: email cifrata, nome, nickname e sua impronta, hash, token di accesso; le prove dei consensi dati all’iscrizione si copiano prima, se il video o la trascrizione esistono (RetainedConsentProof)',
  Question: 'anonimizzate, non cancellate: restano testo, risposta e voti contati; si tolgono nome dell’autore e iscrizione (prima di cancellare le iscrizioni, che le porterebbero via in cascata)',
  ChatMessage: 'nomi dei mittenti e testi, allegati compresi',
  Reaction: 'reazioni di quell’occorrenza',
  EventMaterial: 'anonimizzati, non cancellati: il materiale e il suo file restano con l’evento, si toglie il nome di chi l’ha aggiunto; il file se ne va quando si cancella l’evento',
  EventReminder: 'promemoria programmati e loro invii',
  EventInvitation: 'nome, email cifrata, HMAC e token del link di registrazione precompilata',
  EventModerator: 'concessioni nominali: nome ed email cifrati piu’ un link di accesso durevole',
  MultitrackConsent: 'prova del consenso alla registrazione per partecipante: nome cifrato e posto nella conferenza; si copia prima, se il video o la trascrizione esistono (RetainedConsentProof)',
  RecordingConsent: 'prova del consenso alla registrazione dato in sala d’attesa: nome cifrato e posto nella conferenza; si copia prima, se il video o la trascrizione esistono (RetainedConsentProof)',
  RetainedConsentProof: 'prova del consenso che resta finché il video o la trascrizione esistono: non segue la scadenza dei dati dell’evento; la transazione cancella quelle non più coperte (lib/gdpr/cleanup-selection), un giro a parte fa lo stesso sugli eventi ancora in conservazione, e le altre se ne vanno con l’evento (cascade)',
  CallSession: 'ripulita, non cancellata: si azzerano le colonne con PII e restano i numeri aggregati',
  RoomOccupant: 'chi era in sala: endpoint del bridge e posto della conferenza, che rimanda a un’iscrizione',
  CaptionSegment: 'frasi dei sottotitoli salvate per la trascrizione: nome e testo cifrati di chi ha acconsentito; la trascrizione costruita resta sulla registrazione, fino alla scadenza della registrazione',
  RecordingRedactionRequest: 'richiesta di rimozione da una registrazione: nome cifrato, impronta dell’indirizzo e posti della conferenza; se ne vanno le richieste chiuse o respinte e quelle di una registrazione che non c’è più, mentre una richiesta aperta resta finché qualcuno non la evade (il giro successivo la cancella); la storia resta nel registro GDPR, senza dati personali',
  EntryAcknowledgement: 'proof of the entry box (privacy notice and terms) of whoever entered without a registration: conference seat and, for people who lead the event, grant, staff account and address fingerprint; not a consent, so no copy is kept',
};

/**
 * Tabelle la cui RIGA non viene toccata, con il motivo. Attenzione a due casi:
 * di questionari e registrazioni la transazione cancella i figli con i dati
 * personali (risposte e tracce audio), non la riga che li possiede.
 */
export const NOT_PURGED_BY_CLEANUP: Record<string, string> = {
  Poll: 'contenuto dell’evento: domanda, opzioni e voti restano; i voti perdono iscrizione e identificativo del browser (UPDATE di poll_votes nella transazione)',
  EventFeedback: 'valutazioni a stelle e commenti restano senza identità: iscrizione e identificativo del browser si tolgono (UPDATE di event_feedback nella transazione)',
  WordCloudRound: 'contenuto dell’evento: le parole restano, senza iscrizione né identificativo del browser (UPDATE di word_cloud_submissions nella transazione)',
  EventAgendaItem: 'l’agenda è contenuto dell’evento, senza dati personali (chi interviene è un riferimento alla concessione, che torna vuoto quando la concessione si cancella); le reazioni delle persone agli argomenti si cancellano',
  LiveAction: 'cronologia della sala senza nomi (titoli, risultati, ore delle azioni): contenuto dell’evento, serve anche alla post-produzione',
  EventPresentation: 'quale materiale la sala sta guardando e a che pagina, con il ruolo di chi presenta: nessun nome copiato; il legame con la concessione nominale si azzera da sé quando la transazione cancella le concessioni (SET NULL)',
  EventOrganizer: 'enti organizzatori: dati istituzionali pubblici, non personali, e restano leggibili sull’evento anche dopo la conservazione dei dati',
  EventTagLink: 'legame con una parola chiave: nessun dato personale',
  GlossaryTerm: 'glossario della post-produzione (sigle, termini, pronunce): configurazione dell’evento scritta da chi lo organizza, non dati delle persone che partecipano',
  GdprAuditLog: 'è il registro delle cancellazioni: cancellarlo distruggerebbe la prova di averle fatte',
  EventQuestionnaire: 'resta la configurazione, che non è un dato personale; le risposte di fine evento restano senza nome, hash dell’email e identità, quelle chieste all’iscrizione si cancellano passando dal questionario',
  Recording: 'la registrazione non segue la scadenza dei dati: resta finché chi organizza non la cancella o non scade la durata scelta (fase 2 della pulizia, poi postprod-retention); di suo la transazione cancella le tracce per-partecipante già purgate, che portano il nome cifrato',
  PostprodJob: 'legati all’evento ci sono solo i lavori del resoconto (REPORT): il payload tiene i numeri del resoconto, aggregati, con i testi senza autore delle domande più votate che il riepilogo conserva comunque; si tolgono nello stesso UPDATE che chiude il lavoro (alla consegna o al fallimento definitivo) e a ogni nuova richiesta. I lavori delle registrazioni seguono la retention della registrazione',
  PostprodOriginalBody: 'il testo come l’ha prodotto la macchina, conservato accanto alla versione rivista: segue l’artefatto da cui è copiato e la retention della registrazione, che lo cancella insieme al resto (cron di post-produzione + cascade). Cancellarlo qui, alla scadenza dell’evento, separerebbe le due versioni di un verbale che deve restare confrontabile',
};
