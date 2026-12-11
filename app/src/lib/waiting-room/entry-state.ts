// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Stato dell'ingresso dalla sala d'attesa: se si entra, e — quando no — perche'.
 *
 * Due ragioni diverse per non entrare, che la sala tiene distinte:
 *   - la SALA non e' pronta (evento non avviato, ponte video che si accende):
 *     non dipende dalla persona, e il pulsante resta spento con il suo stato
 *     (conto alla rovescia, «la sala si sta preparando»);
 *   - il MODULO e' incompleto (il nome, la casella dell'informativa e dei
 *     termini): dipende dalla persona, e va detto cosa manca e dove. I
 *     consensi non trattengono mai dall'entrare: la casella non e' un
 *     consenso, e' la condizione per entrare senza un'iscrizione propria.
 *     A consent ticked by whoever has no registration, grant or account
 *     needs the address it goes with (lib/live/consent-email): without it,
 *     the form asks the address or the box unticked. Refusing needs nothing.
 *
 * Pura, cosi' la regola si verifica senza montare il componente.
 */

/** Cio' che, a sala aperta, trattiene ancora dall'entrare: un campo del modulo. */
export type BloccoModulo = 'name' | 'consentEmail' | 'acknowledgement';

export interface StatoIngressoInput {
  /** L'evento e' avviato (LIVE). */
  canEnterLive: boolean;
  /** La sala ammette l'ingresso: ponte pronto, o attesa lunga scaduta. */
  ingressoConsentito: boolean;
  nameValid: boolean;
  /** C'e' stato un tentativo d'ingresso (pulsante, cancello della piazza). */
  ingressoTentato: boolean;
  /** Il nome e' quello definitivo: il browser ha gia' restituito quello
   *  salvato l'ultima volta. Prima, un campo vuoto non vuol dire «manca». */
  nomeNoto: boolean;
  /** The entry box (privacy notice and terms) is asked and not ticked yet.
   *  False for a registrant who opens their own link: they ticked it on the
   *  registration form. */
  accettazioneMancante?: boolean;
  /** A consent is ticked and the address it needs is missing or invalid. */
  indirizzoMancante?: boolean;
}

export interface StatoIngresso {
  /** Si entra davvero con un clic. */
  canEnter: boolean;
  /** Si entrerebbe adesso, se il modulo fosse completo. */
  ingressoAperto: boolean;
  /** Il primo campo da completare, nell'ordine della pagina; null se completo. */
  bloccoModulo: BloccoModulo | null;
  /** Il nome va chiesto: a sala aperta, o dopo un tentativo. */
  nomeDaChiedere: boolean;
  /** Il nome manca dopo un tentativo: la richiesta diventa un errore. */
  nomeSegnalato: boolean;
  /** The box is not ticked after an attempt: its request becomes an error. */
  accettazioneSegnalata: boolean;
  /** The consent's address is missing after an attempt. */
  indirizzoSegnalato: boolean;
  /** Il blocco il cui messaggio e' sullo schermo, da usare come descrizione
   *  del pulsante: il nome solo quando lo si sta chiedendo. */
  bloccoSpiegato: BloccoModulo | null;
}

export function statoIngresso(i: StatoIngressoInput): StatoIngresso {
  // In the order of the page: the name, the consents, then the box.
  const bloccoModulo: BloccoModulo | null = !i.nameValid
    ? 'name'
    : i.indirizzoMancante
      ? 'consentEmail'
      : i.accettazioneMancante
        ? 'acknowledgement'
        : null;
  const ingressoAperto = i.canEnterLive && i.ingressoConsentito;
  // Prima che la sala apra — conto alla rovescia, sala in preparazione —
  // chiedere il nome sarebbe un errore segnalato a chi non ha ancora niente
  // da fare. E prima di aver letto il nome salvato, la richiesta
  // lampeggerebbe a chi il nome lo ha gia' dato l'ultima volta.
  const nomeDaChiedere =
    i.nomeNoto && !i.nameValid && (ingressoAperto || i.ingressoTentato);
  return {
    canEnter: bloccoModulo === null && i.ingressoConsentito,
    ingressoAperto,
    bloccoModulo,
    nomeDaChiedere,
    nomeSegnalato: !i.nameValid && i.ingressoTentato,
    accettazioneSegnalata: bloccoModulo === 'acknowledgement' && i.ingressoTentato,
    indirizzoSegnalato: bloccoModulo === 'consentEmail' && i.ingressoTentato,
    // Like the name: asked once the room is open or after an attempt, and an
    // error only after an attempt.
    bloccoSpiegato:
      bloccoModulo === 'name'
        ? nomeDaChiedere
          ? 'name'
          : null
        : bloccoModulo !== null && (ingressoAperto || i.ingressoTentato)
          ? bloccoModulo
          : null,
  };
}

/**
 * Cosa annunciare al lettore di schermo nell'istante in cui la sala apre.
 * Restituisce la chiave i18n (spazio `waiting`) o null.
 */
export function annuncioApertura(opts: {
  appenaAperta: boolean;
  canEnter: boolean;
  bloccoModulo: BloccoModulo | null;
}):
  | 'roomJustOpened'
  | 'roomOpenNameMissing'
  | 'roomOpenConsentEmailMissing'
  | 'roomOpenAcknowledgementMissing'
  | null {
  if (!opts.appenaAperta) return null;
  if (opts.canEnter) return 'roomJustOpened';
  if (opts.bloccoModulo === 'name') return 'roomOpenNameMissing';
  if (opts.bloccoModulo === 'consentEmail') return 'roomOpenConsentEmailMissing';
  if (opts.bloccoModulo === 'acknowledgement') return 'roomOpenAcknowledgementMissing';
  return null;
}
