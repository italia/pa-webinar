// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Button, Card, CardBody } from 'design-react-kit';

import { getLocalized, type LocalizedField } from '@/lib/utils/locale';

export interface ProvaConservataVista {
  /** The kept proof's id; for a room proof, its `roomProofId`, shared by its
   *  publication row, and null where it cannot be withdrawn any more. */
  id: string | null;
  eventId: string;
  kind: 'recording' | 'transcription' | 'publication';
  role: 'registrant' | 'guest' | 'host';
  /** Il nome conservato: null dopo una cancellazione, o se non si legge piu'. */
  name: string | null;
  /** Sostituita da un consenso successivo: si ritira quello. */
  superseded: boolean;
  givenAt: string;
  withdrawnAt: string | null;
  event: { title: unknown; startsAt: string };
}

/**
 * Le prove dei consensi restate dopo la cancellazione dell'iscrizione, nella
 * pagina dei propri dati: un consenso si ritira anche quando l'iscrizione non
 * esiste piu', con la conferma che dice cosa cambia. A proof's withdrawal holds
 * for the same consent across the event and for what rides on it (the
 * transcription with the recording, where the installation ties them, and the
 * publication): the page marks the proofs the server says it ended.
 *
 * La conferma sostituisce il bottone premuto, e il ritiro la toglie: il fuoco non
 * si perde, passa al gruppo della conferma e torna al titolo della riga. L'esito
 * dice evento e consensi ritirati, e si annuncia in una zona sempre presente nella
 * pagina: il titolo della riga non dice che il ritiro e' avvenuto.
 */
export default function RetainedConsentProofs({
  token,
  prove,
  variante = 'conservate',
  onRitirata,
}: {
  token: string;
  prove: readonly ProvaConservataVista[];
  /** The kept proofs of deleted registrations, or the room proofs in force
   *  given without a registration (lib/gdpr/consent-proofs `idProvaDiSala`). */
  variante?: 'conservate' | 'sala';
  /** After a withdrawal: the page reads the data again. */
  onRitirata?: () => void;
}) {
  const t = useTranslations('gdpr.export');
  const tl = useTranslations('live.consents');
  const tc = useTranslations('common');
  const format = useFormatter();
  const locale = useLocale();
  const [righe, setRighe] = useState(prove);
  // The page read the data again: the rows are those.
  useEffect(() => setRighe(prove), [prove]);
  // Room rows share their proof's id with its publication row: a row is its
  // kind, id and place.
  const chiave = (p: ProvaConservataVista, i: number) => `${p.kind}:${p.id ?? ''}:${i}`;
  const [conferma, setConferma] = useState<string | null>(null);
  const [inCorso, setInCorso] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);
  const [esito, setEsito] = useState('');
  const gruppoConferma = useRef<HTMLDivElement>(null);
  const titoli = useRef(new Map<string, HTMLElement>());
  // La riga a cui riportare il fuoco quando la conferma si chiude.
  const rigaDaRiprendere = useRef<string | null>(null);

  useEffect(() => {
    if (conferma) {
      gruppoConferma.current?.focus();
    } else if (rigaDaRiprendere.current) {
      titoli.current.get(rigaDaRiprendere.current)?.focus();
      rigaDaRiprendere.current = null;
    }
  }, [conferma]);

  const chiudiConferma = (id: string) => {
    rigaDaRiprendere.current = id;
    setConferma(null);
  };

  const data = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'long' });
  const titolo = (prova: ProvaConservataVista) =>
    getLocalized(prova.event.title as LocalizedField, locale);

  const ritira = async (prova: ProvaConservataVista, chiaveAperta: string) => {
    setInCorso(true);
    setErrore(null);
    // Vuota, cosi' anche un esito uguale al precedente cambia il testo e si
    // annuncia: gli eventi di una serie hanno lo stesso titolo.
    setEsito('');
    try {
      const res = await fetch('/api/gdpr/consents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          variante === 'sala'
            ? { token, roomProofId: prova.id, consent: prova.kind }
            : { token, proofId: prova.id, consent: prova.kind }
        ),
      });
      // Il token dura un'ora: riprovare non serve, ci vuole un link nuovo.
      if (res.status === 401) return setErrore(t('linkInvalid'));
      if (res.status === 429) return setErrore(t('rateLimited'));
      if (!res.ok) return setErrore(tl('error'));
      // The server says which kept proofs ended: the same consent across the
      // event and what rides on it, as the installation decides.
      const json = (await res.json().catch(() => ({}))) as {
        withdrawnProofIds?: unknown;
      };
      // The proof pressed is withdrawn either way: an empty list means another
      // page had already withdrawn it.
      const ritirate = new Set([
        prova.id,
        ...(Array.isArray(json.withdrawnProofIds)
          ? json.withdrawnProofIds.filter((id): id is string => typeof id === 'string')
          : []),
      ]);
      // A room proof's publication row ends with it; the publication alone
      // leaves the consent it rides on. The page reads the rest again.
      const finita = (r: ProvaConservataVista) =>
        r.id !== null &&
        ritirate.has(r.id) &&
        (variante !== 'sala' || prova.kind !== 'publication' || r.kind === 'publication');
      const adesso = new Date().toISOString();
      const tipi = (['recording', 'transcription', 'publication'] as const).filter((k) =>
        righe.some((r) => finita(r) && r.kind === k)
      );
      const consensi = (tipi.length > 0 ? tipi : [prova.kind])
        .map((k) => tl(`${k}.title`))
        .join(', ');
      setEsito(
        `${titolo(prova)} · ${consensi}: ${t('consentWithdrawnOn', { date: data(adesso) })}`
      );
      setRighe((prima) =>
        prima.map((r) => (finita(r) ? { ...r, withdrawnAt: adesso } : r))
      );
      chiudiConferma(chiaveAperta);
      onRitirata?.();
    } catch {
      setErrore(tl('error'));
    } finally {
      setInCorso(false);
      // Il bottone premuto era disabilitato: dopo un errore la conferma resta.
      gruppoConferma.current?.focus();
    }
  };

  return (
    <Card
      className="shadow-sm border-0 mb-4"
      style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}
    >
      <CardBody className="p-4">
        <h2 className="h5 mb-1">
          {t(variante === 'sala' ? 'roomProofsTitle' : 'proofsTitle')}
        </h2>
        <p className="text-muted mb-3" style={{ fontSize: '0.9rem' }}>
          {t(variante === 'sala' ? 'roomProofsIntro' : 'proofsIntro')}
        </p>
        <ul className="list-unstyled mb-0" style={{ fontSize: '0.9rem' }}>
          {righe.map((p, i) => (
            <li key={chiave(p, i)} className="mb-3">
              <div
                className="fw-semibold"
                tabIndex={-1}
                ref={(elemento) => {
                  if (elemento) titoli.current.set(chiave(p, i), elemento);
                  else titoli.current.delete(chiave(p, i));
                }}
              >
                {titolo(p)}
              </div>
              <div>{tl(`${p.kind}.title`)}</div>
              {p.name && (
                <div>
                  {t('fieldName')}: {p.name}
                </div>
              )}
              <div className="text-muted">
                {t('proofGivenOn', { date: data(p.givenAt) })}
                {p.withdrawnAt && (
                  <> · {t('consentWithdrawnOn', { date: data(p.withdrawnAt) })}</>
                )}
                {p.superseded && <> · {t('proofSuperseded')}</>}
              </div>
              {p.id !== null &&
                !p.withdrawnAt &&
                !p.superseded &&
                (conferma === chiave(p, i) ? (
                  <div
                    className="d-flex flex-wrap align-items-center gap-2 mt-1"
                    role="group"
                    aria-label={tl('confirmTitle')}
                    tabIndex={-1}
                    ref={gruppoConferma}
                  >
                    <span className="fw-semibold w-100">{tl('confirmTitle')}</span>
                    <span className="w-100">
                      {t(`proofWithdrawEffect.${p.kind}`)}
                      {p.kind !== 'publication' &&
                        righe.some(
                          (r) =>
                            r.eventId === p.eventId &&
                            r.kind === 'publication' &&
                            !r.withdrawnAt &&
                            !r.superseded
                        ) && <> {t('proofWithdrawEndsPublication')}</>}
                    </span>
                    {p.role === 'host' && (
                      <span className="w-100">{t('proofWithdrawHost')}</span>
                    )}
                    <Button
                      color="danger"
                      size="sm"
                      disabled={inCorso}
                      onClick={() => void ritira(p, chiave(p, i))}
                    >
                      {tl('confirm')}
                    </Button>
                    <Button
                      color="secondary"
                      outline
                      size="sm"
                      disabled={inCorso}
                      onClick={() => chiudiConferma(chiave(p, i))}
                    >
                      {tc('cancel')}
                    </Button>
                  </div>
                ) : (
                  <Button
                    className="mt-1"
                    color="primary"
                    outline
                    size="sm"
                    onClick={() => setConferma(chiave(p, i))}
                  >
                    {tl('withdraw')}
                  </Button>
                ))}
            </li>
          ))}
        </ul>
        <p className="visually-hidden" role="status">
          {esito}
        </p>
        {errore && (
          <p className="text-danger small mt-2 mb-0" role="alert">
            {errore}
          </p>
        )}
      </CardBody>
    </Card>
  );
}
