// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';

import ChiudiFascia from '@/components/live/chiudi-fascia';
import ConsentEmailField from '@/components/live/consent-email-field';
import TestoEnteFascia from '@/components/live/testo-ente-fascia';
import { Icon } from '@/components/ui/icon';
import { indirizzoValido } from '@/lib/live/consent-email';
import { testoConsensoEvento, type PartecipantiNelVideo } from '@/lib/live/consent-rule';
import { chiaviCasellaConsensi, type Destinazione } from '@/lib/recording/destination';

/**
 * The strip that lets someone who is in the room without consent to the
 * recording give it: the organization's text, the text of the checkbox the
 * click consents to, and the button. The two variants differ only in title,
 * body and button label, and in the line about names, which applies to
 * listen-only.
 *
 * The prop names are the ones the live room already passes to both notices.
 */
export interface ConsentNoticeProps {
  /** The organization's text about the recording: the consent given here is for it. */
  testoConsenso?: string | null;
  /** The destination in force: the text being consented to. */
  destinazione: Destinazione;
  /** How participants appear in the video (lib/recording/availability). */
  partecipanti: PartecipantiNelVideo;
  /** With `chiediIndirizzo`, the address typed in the strip. */
  onAcconsenti: (email?: string) => void;
  /** The consent needs an address (lib/live/consent-email): the strip asks it. */
  chiediIndirizzo?: boolean;
  inCorso: boolean;
  errore: boolean;
  /** The consent arrived on a text no longer in force: it must be read again. */
  testoCambiato?: boolean;
  /** Closes the strip: consents and texts stay under "Your consents". */
  onChiudi: () => void;
  /** The recording is given and only the publication is missing (public
   *  video): the strip says so and its button gives the publication. */
  pubblicazione?: boolean;
}

export default function ConsentNotice({
  variant,
  testoConsenso,
  destinazione,
  partecipanti,
  onAcconsenti,
  chiediIndirizzo = false,
  inCorso,
  errore,
  testoCambiato = false,
  onChiudi,
  pubblicazione = false,
}: ConsentNoticeProps & { variant: 'listenOnly' | 'voiceExcluded' }) {
  const tl = useTranslations('live.listenOnly');
  const tv = useTranslations('live.voiceExcluded');
  const tc = useTranslations('live.consents');
  const tGdpr = useTranslations('gdpr.consent');
  const textId = useId();
  const idIndirizzo = useId();
  const [indirizzo, setIndirizzo] = useState('');
  const [indirizzoSegnalato, setIndirizzoSegnalato] = useState(false);
  const acconsenti = () => {
    if (!chiediIndirizzo) return onAcconsenti();
    if (!indirizzoValido(indirizzo)) {
      setIndirizzoSegnalato(true);
      document.getElementById(idIndirizzo)?.focus();
      return;
    }
    onAcconsenti(indirizzo.trim());
  };
  const eventText = testoConsensoEvento(testoConsenso, partecipanti);
  const listenOnly = variant === 'listenOnly';
  const title = listenOnly ? tl('title') : tv('title');
  return (
    <div className="live-listen-only" role="region" aria-label={title}>
      <Icon
        icon="it-hearing"
        size="sm"
        className="flex-shrink-0 live-listen-only__icona"
      />
      <p className="mb-0 flex-grow-1">
        <strong>{title}</strong>{' '}
        {pubblicazione
          ? listenOnly
            ? tl('bodyPublication')
            : tv('bodyPublication')
          : listenOnly
            ? tl('body')
            : tv('body')}
        {eventText && <TestoEnteFascia testo={eventText} />}
        <span id={textId} className="d-block small mt-1">
          {/* The publication has its own row in the consents window. */}
          {pubblicazione
            ? tGdpr('publication')
            : chiaviCasellaConsensi({
                registrazione: true,
                tracce: false,
                destinazione,
                partecipanti,
              })
                .map((k) => tGdpr(k))
                .join(' ')}
        </span>
        {/* Listen-only exists where participants may appear in the video: the
            name of someone who only follows may end up there too. */}
        {listenOnly && partecipanti === 'visibili' && (
          <span className="d-block small mt-1">{tGdpr('namesMayAppear')}</span>
        )}
      </p>
      {chiediIndirizzo && (
        <ConsentEmailField
          id={idIndirizzo}
          value={indirizzo}
          onChange={(v) => {
            setIndirizzo(v);
            if (indirizzoSegnalato && indirizzoValido(v)) setIndirizzoSegnalato(false);
          }}
          segnalato={indirizzoSegnalato}
          className="live-listen-only__indirizzo"
        />
      )}
      <button
        type="button"
        className="btn btn-primary btn-sm flex-shrink-0"
        onClick={acconsenti}
        disabled={inCorso}
        aria-describedby={textId}
      >
        {inCorso
          ? tl('joining')
          : pubblicazione
            ? tc('publication.give')
            : listenOnly
              ? tl('consent')
              : tv('consent')}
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
