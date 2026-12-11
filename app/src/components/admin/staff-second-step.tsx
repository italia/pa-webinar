// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from 'design-react-kit';

import { Link } from '@/i18n/navigation';

/**
 * The second sign-in step of the staff (ADR-024): the code from an
 * authenticator app, its setup, and the recovery codes shown once. Used
 * after the email link and on the account page.
 */

type Esito = 'ok' | 'invalid' | 'tooMany' | 'expired' | 'error';

function esitoDi(res: Response, body: { error?: unknown } | null): Esito {
  if (res.ok) return 'ok';
  if (res.status === 429) return 'tooMany';
  if (res.status === 401 && body?.error === 'mfa_expired') return 'expired';
  if (res.status === 401 || res.status === 422) return 'invalid';
  return 'error';
}

async function invia(
  url: string,
  method: string,
  body?: unknown
): Promise<{ esito: Esito; data: Record<string, unknown> | null }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { esito: esitoDi(res, data), data };
  } catch {
    return { esito: 'error', data: null };
  }
}

function Errore({ esito }: { esito: Esito | null }) {
  const t = useTranslations('admin.mfa');
  const tLogin = useTranslations('admin.staffLogin');
  if (!esito || esito === 'ok') return null;
  return (
    <div className="callout callout-danger my-3" role="alert">
      <p className="mb-0">
        {esito === 'invalid'
          ? t('invalidCode')
          : esito === 'tooMany'
            ? t('tooMany')
            : esito === 'expired'
              ? t('expired')
              : t('actionError')}
      </p>
      {esito === 'expired' && (
        <Link href="/admin/login" className="d-inline-block mt-2">
          {tLogin('newLink')}
        </Link>
      )}
    </div>
  );
}

/** A six-digit code field, with the attributes phones use to offer it. */
function CampoCodice({
  value,
  onChange,
  label,
  recovery = false,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  recovery?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), [recovery]);
  return (
    <div className="form-group mb-3">
      <label htmlFor={id} className="active">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        className="form-control"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={recovery ? 'off' : 'one-time-code'}
        inputMode={recovery ? 'text' : 'numeric'}
        spellCheck={false}
        maxLength={recovery ? 40 : 10}
        required
      />
    </div>
  );
}

/** The code after the email link, or a recovery code. */
export function CodeStep({ onDone }: { onDone: (recoveryCodesLeft?: number) => void }) {
  const t = useTranslations('admin.mfa');
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [esito, setEsito] = useState<Esito | null>(null);

  async function verifica(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await invia(
      '/api/staff/mfa/verify',
      'POST',
      recovery ? { recoveryCode: code } : { code: code.replace(/\s/g, '') }
    );
    setBusy(false);
    setEsito(r.esito);
    if (r.esito === 'ok') {
      const left = r.data?.recoveryCodesLeft;
      onDone(typeof left === 'number' ? left : undefined);
    }
  }

  return (
    <form onSubmit={verifica} noValidate={false}>
      <h2 className="h4 mb-2">{t('codeTitle')}</h2>
      <p className="mb-4">{recovery ? t('recoveryIntro') : t('codeIntro')}</p>
      <CampoCodice
        value={code}
        onChange={setCode}
        label={recovery ? t('recoveryLabel') : t('codeLabel')}
        recovery={recovery}
      />
      <Errore esito={esito} />
      <Button
        color="primary"
        className="w-100 mb-3"
        type="submit"
        disabled={busy || !code.trim()}
      >
        {busy ? t('verifying') : t('verify')}
      </Button>
      <button
        type="button"
        className="btn btn-link p-0"
        onClick={() => {
          setRecovery((v) => !v);
          setCode('');
          setEsito(null);
        }}
      >
        {recovery ? t('useApp') : t('useRecovery')}
      </button>
    </form>
  );
}

/** The recovery codes, shown once. */
export function RecoveryCodes({
  codes,
  onContinue,
}: {
  codes: string[];
  onContinue: () => void;
}) {
  const t = useTranslations('admin.mfa');
  const [copiati, setCopiati] = useState(false);
  return (
    <div>
      <h2 className="h4 mb-2">{t('codesTitle')}</h2>
      <p className="mb-3">{t('codesIntro')}</p>
      <ul
        className="list-unstyled font-monospace border rounded p-3 mb-3"
        style={{ columns: 2 }}
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="d-flex flex-wrap gap-2">
        <Button
          color="primary"
          outline
          type="button"
          onClick={() =>
            void navigator.clipboard.writeText(codes.join('\n')).then(
              () => setCopiati(true),
              () => setCopiati(false)
            )
          }
        >
          {t('copy')}
        </Button>
        <Button color="primary" type="button" onClick={onContinue}>
          {t('codesSaved')}
        </Button>
      </div>
      <p className="small text-secondary mt-2" aria-live="polite">
        {copiati ? t('copied') : ''}
      </p>
    </div>
  );
}

/** The setup: the key for the app, a first code to confirm, then the
 *  recovery codes. `via` says whose: the account signing in with a link, or
 *  the signed-in one (Account security). */
export function SetupStep({
  onDone,
  intro,
  via,
}: {
  onDone: (recoveryCodes: string[]) => void;
  intro?: string;
  via: 'sign-in' | 'account';
}) {
  const t = useTranslations('admin.mfa');
  const [dati, setDati] = useState<{ secret: string; uri: string } | null>(null);
  const [avvio, setAvvio] = useState<Esito | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [esito, setEsito] = useState<Esito | null>(null);
  const avviato = useRef(false);

  useEffect(() => {
    // Once per mount: every start makes a new key, and the app would hold
    // the one replaced.
    if (avviato.current) return;
    avviato.current = true;
    void invia('/api/staff/mfa/setup', 'POST', { via }).then((r) => {
      setAvvio(r.esito);
      if (
        r.esito === 'ok' &&
        typeof r.data?.secret === 'string' &&
        typeof r.data.uri === 'string'
      ) {
        setDati({ secret: r.data.secret, uri: r.data.uri });
      }
    });
  }, [via]);

  async function conferma(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await invia('/api/staff/mfa/setup', 'PUT', {
      code: code.replace(/\s/g, ''),
      via,
    });
    setBusy(false);
    setEsito(r.esito);
    const codes = r.data?.recoveryCodes;
    if (r.esito === 'ok' && Array.isArray(codes))
      onDone(codes.filter((c) => typeof c === 'string'));
  }

  if (avvio && avvio !== 'ok') {
    return avvio === 'expired' ? (
      <Errore esito={avvio} />
    ) : (
      <div className="callout callout-danger" role="alert">
        <p className="mb-0">{t('setupFailed')}</p>
      </div>
    );
  }
  if (!dati) return <p className="text-secondary">{t('verifying')}</p>;

  return (
    <form onSubmit={conferma}>
      <h2 className="h4 mb-2">{t('setupTitle')}</h2>
      <p className="mb-3">{intro ?? t('setupIntro')}</p>
      <ol className="ps-3 mb-3">
        <li className="mb-3">
          <p className="mb-2">{t('setupStep1')}</p>
          <a className="btn btn-outline-primary btn-sm mb-2" href={dati.uri}>
            {t('openInApp')}
          </a>
          <p className="small mb-1">{t('secretLabel')}</p>
          <code className="d-block user-select-all fs-6 text-break">
            {dati.secret.match(/.{1,4}/g)!.join(' ')}
          </code>
        </li>
        <li>
          <p className="mb-2">{t('setupStep2')}</p>
          <CampoCodice value={code} onChange={setCode} label={t('codeLabel')} />
        </li>
      </ol>
      <Errore esito={esito} />
      <Button
        color="primary"
        className="w-100"
        type="submit"
        disabled={busy || !code.trim()}
      >
        {busy ? t('verifying') : t('confirm')}
      </Button>
    </form>
  );
}
