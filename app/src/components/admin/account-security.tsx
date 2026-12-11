// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from 'design-react-kit';

import { useToast } from '@/components/ui/toast';

import { RecoveryCodes, SetupStep } from './staff-second-step';

/**
 * The second sign-in step of the signed-in account (ADR-024): on or off,
 * the recovery codes left, and the actions. Required for administrators,
 * optional for organizers.
 */

interface Stato {
  enabled: boolean;
  required: boolean;
  recoveryCodesLeft: number;
}

type Modo = 'view' | 'setup' | 'disable' | 'newCodes' | 'codes';

export default function AccountSecurity() {
  const t = useTranslations('admin.mfa');
  const toast = useToast();
  const id = useId();
  const [stato, setStato] = useState<Stato | 'noAccount' | 'error' | null>(null);
  const [modo, setModo] = useState<Modo>('view');
  const [codici, setCodici] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);

  const carica = useCallback(async () => {
    try {
      const res = await fetch('/api/staff/mfa', { cache: 'no-store' });
      if (res.status === 400) return setStato('noAccount');
      if (!res.ok) return setStato('error');
      setStato((await res.json()) as Stato);
    } catch {
      setStato('error');
    }
  }, []);

  useEffect(() => {
    void carica();
  }, [carica]);

  function torna() {
    setModo('view');
    setCode('');
    setErrore(null);
    void carica();
  }

  async function conCodice(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrore(null);
    try {
      const res = await fetch(
        modo === 'disable' ? '/api/staff/mfa' : '/api/staff/mfa/recovery-codes',
        {
          method: modo === 'disable' ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: code.replace(/\s/g, '') }),
        }
      );
      if (res.status === 429) return setErrore(t('tooMany'));
      if (res.status === 401 || res.status === 422) return setErrore(t('invalidCode'));
      if (!res.ok) return setErrore(t('actionError'));
      if (modo === 'disable') {
        toast.success(t('turnedOff'));
        torna();
        return;
      }
      const data = (await res.json()) as { recoveryCodes?: string[] };
      setCodici(data.recoveryCodes ?? []);
      setModo('codes');
      setCode('');
    } catch {
      setErrore(t('actionError'));
    } finally {
      setBusy(false);
    }
  }

  if (stato === null) return <p className="text-secondary">{t('verifying')}</p>;
  if (stato === 'noAccount') {
    return (
      <div className="callout" role="note">
        <p className="mb-0">{t('instanceKey')}</p>
      </div>
    );
  }
  if (stato === 'error') {
    return (
      <div className="callout callout-danger" role="alert">
        <p className="mb-0">{t('loadError')}</p>
      </div>
    );
  }

  if (modo === 'setup') {
    return (
      <div style={{ maxWidth: 480 }}>
        <SetupStep
          via="account"
          intro={t('accountIntro')}
          onDone={(c) => {
            setCodici(c);
            setModo('codes');
          }}
        />
        <button type="button" className="btn btn-link p-0 mt-3" onClick={torna}>
          {t('cancel')}
        </button>
      </div>
    );
  }
  if (modo === 'codes') {
    return (
      <div style={{ maxWidth: 480 }}>
        <RecoveryCodes codes={codici} onContinue={torna} />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 560 }}>
      <p className="mb-3">{t('accountIntro')}</p>
      <p className="mb-1">
        <span className={`badge ${stato.enabled ? 'bg-success' : 'bg-secondary'}`}>
          {stato.enabled ? t('statusOn') : t('statusOff')}
        </span>
      </p>
      <p className="small text-secondary mb-3">
        {stato.required ? t('requiredForAdmins') : t('optionalForOrganizers')}
      </p>
      {stato.enabled && (
        <p className="mb-4">{t('recoveryLeft', { n: stato.recoveryCodesLeft })}</p>
      )}

      {modo === 'view' ? (
        <div className="d-flex flex-wrap gap-2">
          {!stato.enabled && (
            <Button color="primary" onClick={() => setModo('setup')}>
              {t('turnOn')}
            </Button>
          )}
          {stato.enabled && (
            <Button color="primary" outline onClick={() => setModo('newCodes')}>
              {t('newCodes')}
            </Button>
          )}
          {stato.enabled && !stato.required && (
            <Button color="danger" outline onClick={() => setModo('disable')}>
              {t('turnOff')}
            </Button>
          )}
        </div>
      ) : (
        <form onSubmit={conCodice} className="border rounded p-3">
          <p className="mb-3">
            {modo === 'disable' ? t('turnOffIntro') : t('newCodesIntro')}
          </p>
          <div className="form-group mb-3">
            <label htmlFor={id} className="active">
              {t('codeLabel')}
            </label>
            <input
              id={id}
              className="form-control"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={10}
              required
            />
          </div>
          {errore && (
            <div className="callout callout-danger mb-3" role="alert">
              <p className="mb-0">{errore}</p>
            </div>
          )}
          <div className="d-flex flex-wrap gap-2">
            <Button
              color={modo === 'disable' ? 'danger' : 'primary'}
              type="submit"
              disabled={busy || !code.trim()}
            >
              {modo === 'disable' ? t('turnOff') : t('newCodes')}
            </Button>
            <Button color="secondary" outline type="button" onClick={torna}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
