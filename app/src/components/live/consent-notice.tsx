// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';

import ChiudiFascia from '@/components/live/chiudi-fascia';
import TestoEnteFascia from '@/components/live/testo-ente-fascia';
import { Icon } from '@/components/ui/icon';
import { testoConsensoEvento, type PartecipantiNelVideo } from '@/lib/live/consent-rule';
import { chiaveConsenso, type Destinazione } from '@/lib/recording/destination';

/**
 * La fascia con cui chi e' in sala senza consenso alla registrazione puo'
 * acconsentire: il testo dell'ente, il testo della casella a cui il clic
 * acconsente, il pulsante. Le due varianti cambiano solo titolo, corpo ed
 * etichetta del pulsante, e la riga sui nomi che vale per il solo ascolto.
 */
export interface ConsentNoticeProps {
  /** Il testo dell'ente sulla registrazione: il consenso qui vale per quello. */
  testoConsenso?: string | null;
  /** La destinazione in vigore: il testo a cui si acconsente. */
  destinazione: Destinazione;
  /** Come compaiono nel video i partecipanti (lib/recording/availability). */
  partecipanti: PartecipantiNelVideo;
  onAcconsenti: () => void;
  inCorso: boolean;
  errore: boolean;
  /** Il consenso e' arrivato su un testo non piu' in vigore: va riletto. */
  testoCambiato?: boolean;
  /** Chiude la fascia: consensi e testi restano in «I tuoi consensi». */
  onChiudi: () => void;
}

export default function ConsentNotice({
  variante,
  testoConsenso,
  destinazione,
  partecipanti,
  onAcconsenti,
  inCorso,
  errore,
  testoCambiato = false,
  onChiudi,
}: ConsentNoticeProps & { variante: 'listenOnly' | 'voiceExcluded' }) {
  const tl = useTranslations('live.listenOnly');
  const tv = useTranslations('live.voiceExcluded');
  const tc = useTranslations('live.consents');
  const tGdpr = useTranslations('gdpr.consent');
  const idTesto = useId();
  const testoEvento = testoConsensoEvento(testoConsenso, partecipanti);
  const soloAscolto = variante === 'listenOnly';
  const titolo = soloAscolto ? tl('title') : tv('title');
  return (
    <div className="live-listen-only" role="region" aria-label={titolo}>
      <Icon
        icon="it-hearing"
        size="sm"
        className="flex-shrink-0 live-listen-only__icona"
      />
      <p className="mb-0 flex-grow-1">
        <strong>{titolo}</strong> {soloAscolto ? tl('body') : tv('body')}
        {testoEvento && <TestoEnteFascia testo={testoEvento} />}
        <span id={idTesto} className="d-block small mt-1">
          {tGdpr(chiaveConsenso(destinazione, partecipanti))}
        </span>
        {/* Il solo ascolto c'e' dove chi partecipa puo' comparire nel video: il
            nome di chi segue puo' finirci anche cosi'. */}
        {soloAscolto && partecipanti === 'visibili' && (
          <span className="d-block small mt-1">{tGdpr('namesMayAppear')}</span>
        )}
      </p>
      <button
        type="button"
        className="btn btn-primary btn-sm flex-shrink-0"
        onClick={onAcconsenti}
        disabled={inCorso}
        aria-describedby={idTesto}
      >
        {inCorso ? tl('joining') : soloAscolto ? tl('consent') : tv('consent')}
      </button>
      <ChiudiFascia onChiudi={onChiudi} />
      {errore && (
        <p className="mb-0 w-100 small text-danger" role="alert">
          {tl('error')}
        </p>
      )}
      {testoCambiato && (
        <p className="mb-0 w-100 small text-danger" role="alert">
          {tc('textChanged')}
        </p>
      )}
    </div>
  );
}
