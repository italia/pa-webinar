// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';

/**
 * The address a guest gives with a consent (lib/live/consent-email): asked
 * only of whoever has no registration, grant or account, and only to give a
 * consent. Refusing needs no address.
 */
export default function ConsentEmailField({
  id,
  value,
  onChange,
  segnalato,
  invalido = segnalato,
  descrittoDa,
  className = 'mb-2',
}: {
  id: string;
  value: string;
  onChange: (valore: string) => void;
  /** Missing or invalid after an attempt to give a consent: the field says so. */
  segnalato: boolean;
  /** Marked invalid; by default when `segnalato`. */
  invalido?: boolean;
  /** A message the page shows elsewhere about this field. */
  descrittoDa?: string;
  className?: string;
}) {
  const t = useTranslations('live.consentEmail');
  const aiuto = `${id}-help`;
  const errore = `${id}-error`;
  return (
    <div className={className}>
      <label htmlFor={id} className="form-label small fw-semibold mb-1">
        {t('label')}
      </label>
      <input
        id={id}
        type="email"
        inputMode="email"
        autoComplete="email"
        className={`form-control form-control-sm${invalido ? ' is-invalid' : ''}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalido || undefined}
        aria-describedby={[segnalato ? errore : null, descrittoDa ?? null, aiuto]
          .filter(Boolean)
          .join(' ')}
        maxLength={254}
      />
      {segnalato && (
        <p id={errore} className="small text-danger mb-1 mt-1" role="alert">
          {t('missing')}
        </p>
      )}
      <p id={aiuto} className="small text-secondary mb-0 mt-1">
        {t('help')}
      </p>
    </div>
  );
}
