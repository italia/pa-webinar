// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Button } from 'design-react-kit';

import { useConfirm } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { IPA_CODE_MAX } from '@/lib/validation/ipa-code';

/**
 * Le utenze dello staff (ADR-014): organizzatori, che gestiscono i propri
 * eventi, e amministratori, che gestiscono l'istanza con un nome proprio
 * invece della chiave condivisa.
 */
type Ruolo = 'ORGANIZER' | 'ADMIN';

interface Riga {
  id: string;
  name: string;
  email: string;
  role: Ruolo;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  /** The second sign-in step is on (ADR-024). */
  mfaEnabled: boolean;
  /** The code of the account's administration (IPA), or null. */
  ipaCode: string | null;
  eventCount: number;
}

const IPA_PATTERN = '[A-Za-z0-9_]*';

export default function OrganizersManagement() {
  const t = useTranslations('admin.organizers');
  const locale = useLocale();
  const fmt = useFormatter();
  const toast = useToast();
  const confirm = useConfirm();

  const [righe, setRighe] = useState<Riga[] | null>(null);
  const [io, setIo] = useState<string | null>(null);
  const [nome, setNome] = useState('');
  const [ruolo, setRuolo] = useState<Ruolo>('ORGANIZER');
  const [email, setEmail] = useState('');
  const [invita, setInvita] = useState(true);
  const [ipa, setIpa] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carica = useCallback(async () => {
    const res = await fetch('/api/admin/organizers', { cache: 'no-store' });
    if (!res.ok) {
      toast.error(t('loadError'));
      setRighe([]);
      return;
    }
    const data = (await res.json()) as { rows: Riga[]; selfId: string | null };
    setRighe(data.rows);
    setIo(data.selfId);
  }, [t, toast]);

  useEffect(() => {
    void carica();
  }, [carica]);

  /** Saves the IPA code when the field is left with a different value. */
  async function cambiaIpa(r: Riga, campo: HTMLInputElement) {
    const valore = campo.value.trim();
    if (valore === (r.ipaCode ?? '')) return;
    if (!new RegExp(`^${IPA_PATTERN}$`).test(valore)) {
      toast.error(t('ipaCodeInvalid'));
      campo.value = r.ipaCode ?? '';
      return;
    }
    const res = await fetch(`/api/admin/organizers/${r.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ipaCode: valore }),
    });
    if (!res.ok) {
      toast.error(t('actionError'));
      campo.value = r.ipaCode ?? '';
      return;
    }
    toast.success(t('updated'));
    await carica();
  }

  async function crea(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    try {
      const res = await fetch('/api/admin/organizers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: nome,
          email,
          role: ruolo,
          invite: invita,
          locale,
          ipaCode: ipa,
        }),
      });
      if (res.status === 409) {
        toast.error(t('exists'));
        return;
      }
      if (!res.ok) {
        toast.error(t('actionError'));
        return;
      }
      const esito = (await res.json()) as { invited?: boolean };
      if (invita && !esito.invited) toast.error(t('inviteFailed'));
      else toast.success(invita ? t('createdInvited') : t('created'));
      setNome('');
      setEmail('');
      setIpa('');
      setRuolo('ORGANIZER');
      await carica();
    } finally {
      setSalvando(false);
    }
  }

  async function cambiaRuolo(r: Riga, nuovo: Ruolo) {
    if (nuovo === r.role) return;
    const ok = await confirm(
      nuovo === 'ADMIN'
        ? {
            title: t('promoteTitle'),
            message: t('promoteMessage', { name: r.name }),
            confirmLabel: t('promote'),
            danger: true,
          }
        : {
            title: t('demoteTitle'),
            message: t('demoteMessage', { name: r.name }),
            confirmLabel: t('demote'),
          }
    );
    if (!ok) return;
    const res = await fetch(`/api/admin/organizers/${r.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: nuovo }),
    });
    if (!res.ok) {
      toast.error(t('actionError'));
      return;
    }
    toast.success(t('updated'));
    await carica();
  }

  async function azzeraSecondoPasso(r: Riga) {
    const ok = await confirm({
      title: t('mfaResetTitle'),
      message: t('mfaResetMessage', { name: r.name }),
      confirmLabel: t('mfaReset'),
      danger: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/admin/organizers/${r.id}/mfa-reset`, { method: 'POST' });
    if (!res.ok) {
      toast.error(t('actionError'));
      return;
    }
    toast.success(t('mfaResetDone'));
    await carica();
  }

  async function azione(r: Riga, tipo: 'invite' | 'toggle' | 'delete') {
    if (tipo === 'delete') {
      const ok = await confirm({
        title: t('deleteTitle'),
        message: t('deleteMessage', { name: r.name, count: r.eventCount }),
        confirmLabel: t('delete'),
        danger: true,
      });
      if (!ok) return;
    }
    if (tipo === 'toggle' && r.active) {
      const ok = await confirm({
        title: t('deactivateTitle'),
        message: t('deactivateMessage', { name: r.name }),
        confirmLabel: t('deactivate'),
      });
      if (!ok) return;
    }
    const url =
      tipo === 'invite'
        ? `/api/admin/organizers/${r.id}/invite`
        : `/api/admin/organizers/${r.id}`;
    const res = await fetch(url, {
      method: tipo === 'invite' ? 'POST' : tipo === 'toggle' ? 'PATCH' : 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body:
        tipo === 'invite'
          ? JSON.stringify({ locale })
          : tipo === 'toggle'
            ? JSON.stringify({ active: !r.active })
            : undefined,
    });
    if (!res.ok) {
      toast.error(t('actionError'));
      return;
    }
    toast.success(
      tipo === 'invite' ? t('invited') : tipo === 'delete' ? t('deleted') : t('updated')
    );
    await carica();
  }

  return (
    <>
      <section className="mb-5" aria-labelledby="org-nuovo">
        <h2 id="org-nuovo" className="h5 mb-3">
          {t('newTitle')}
        </h2>
        {/* Tre campi dello stesso tipo sulla stessa riga, e sotto l'aiuto sul
            ruolo, l'invio del link e il pulsante: con i campi del kit e un
            menu semplice affiancati, etichette e altezze non combaciavano. */}
        <form onSubmit={crea} style={{ maxWidth: 860 }}>
          <div className="row g-3">
            <div className="col-md-4">
              <label htmlFor="org-nome" className="form-label">
                {t('name')}
              </label>
              <input
                id="org-nome"
                className="form-control"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                required
                minLength={2}
                autoComplete="name"
              />
            </div>
            <div className="col-md-4">
              <label htmlFor="org-email" className="form-label">
                {t('email')}
              </label>
              <input
                id="org-email"
                type="email"
                className="form-control"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <div className="col-md-4">
              <label htmlFor="org-ruolo" className="form-label">
                {t('role')}
              </label>
              <select
                id="org-ruolo"
                className="form-select"
                value={ruolo}
                onChange={(e) => setRuolo(e.target.value as Ruolo)}
                aria-describedby="org-ruolo-aiuto"
              >
                <option value="ORGANIZER">{t('roleOrganizer')}</option>
                <option value="ADMIN">{t('roleAdmin')}</option>
              </select>
            </div>
          </div>
          <p id="org-ruolo-aiuto" className="form-text mt-2 mb-3">
            {t('roleHelp')}
          </p>
          <div className="row g-3 mb-3">
            <div className="col-md-4">
              <label htmlFor="org-ipa" className="form-label">
                {t('ipaCode')}
              </label>
              <input
                id="org-ipa"
                className="form-control"
                value={ipa}
                onChange={(e) => setIpa(e.target.value)}
                maxLength={IPA_CODE_MAX}
                pattern={IPA_PATTERN}
                title={t('ipaCodeInvalid')}
                aria-describedby="org-ipa-aiuto"
                autoComplete="off"
              />
            </div>
          </div>
          <p id="org-ipa-aiuto" className="form-text mt-n2 mb-3">
            {t('ipaCodeHelp')}
          </p>
          {/* L'opzione prima del pulsante: cambia cosa fa l'invio, e chi
              usa la tastiera deve incontrarla prima di inviare. */}
          <div className="form-check mt-0 mb-3">
            <input
              id="org-invita"
              type="checkbox"
              checked={invita}
              onChange={(e) => setInvita(e.target.checked)}
            />
            <label htmlFor="org-invita">{t('sendNow')}</label>
          </div>
          <Button type="submit" color="primary" disabled={salvando}>
            {t('add')}
          </Button>
        </form>
      </section>

      <section aria-labelledby="org-elenco">
        <h2 id="org-elenco" className="h5 mb-3">
          {t('listTitle')}
        </h2>
        {righe === null ? (
          <p className="text-secondary">{t('loading')}</p>
        ) : righe.length === 0 ? (
          <p className="text-secondary">{t('empty')}</p>
        ) : (
          <div className="table-responsive">
            <table className="table align-middle">
              <caption className="visually-hidden">{t('listTitle')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('name')}</th>
                  <th scope="col">{t('email')}</th>
                  <th scope="col">{t('role')}</th>
                  <th scope="col">{t('ipaCode')}</th>
                  <th scope="col">{t('events')}</th>
                  <th scope="col">{t('lastLogin')}</th>
                  <th scope="col">{t('colMfa')}</th>
                  <th scope="col">{t('status')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {righe.map((r) => {
                  const sonoIo = r.id === io;
                  return (
                    <tr key={r.id}>
                      <td className="fw-semibold">
                        {r.name}
                        {sonoIo && (
                          <span className="text-secondary fw-normal"> ({t('you')})</span>
                        )}
                      </td>
                      <td>{r.email}</td>
                      <td>
                        {sonoIo ? (
                          t(r.role === 'ADMIN' ? 'roleAdmin' : 'roleOrganizer')
                        ) : (
                          <select
                            className="form-select form-select-sm"
                            value={r.role}
                            onChange={(e) => void cambiaRuolo(r, e.target.value as Ruolo)}
                            aria-label={t('roleFor', { name: r.name })}
                          >
                            <option value="ORGANIZER">{t('roleOrganizer')}</option>
                            <option value="ADMIN">{t('roleAdmin')}</option>
                          </select>
                        )}
                      </td>
                      <td>
                        <input
                          // A new key when the saved value changes: the field
                          // starts again from it.
                          key={r.ipaCode ?? ''}
                          className="form-control form-control-sm"
                          style={{ minWidth: '8rem' }}
                          defaultValue={r.ipaCode ?? ''}
                          maxLength={IPA_CODE_MAX}
                          aria-label={t('ipaCodeFor', { name: r.name })}
                          autoComplete="off"
                          onBlur={(e) => void cambiaIpa(r, e.currentTarget)}
                        />
                      </td>
                      <td>{r.eventCount}</td>
                      <td>
                        {r.lastLoginAt
                          ? fmt.dateTime(new Date(r.lastLoginAt), {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })
                          : t('never')}
                      </td>
                      <td>{r.mfaEnabled ? t('mfaOn') : t('mfaOff')}</td>
                      <td>
                        <span
                          className={`badge ${r.active ? 'bg-success' : 'bg-secondary'}`}
                        >
                          {r.active ? t('active') : t('inactive')}
                        </span>
                      </td>
                      <td className="text-end text-nowrap">
                        {/* Le proprie azioni no: togliersi l'accesso per errore
                          lascerebbe l'istanza senza chi la amministra. */}
                        {sonoIo ? (
                          <span className="small text-secondary">{t('selfLocked')}</span>
                        ) : (
                          <>
                            {r.mfaEnabled && (
                              <Button
                                size="xs"
                                color="secondary"
                                outline
                                className="me-2"
                                onClick={() => azzeraSecondoPasso(r)}
                                aria-label={t('mfaResetFor', { name: r.name })}
                              >
                                {t('mfaReset')}
                              </Button>
                            )}
                            {r.active && (
                              <Button
                                size="xs"
                                color="primary"
                                outline
                                className="me-2"
                                onClick={() => azione(r, 'invite')}
                                aria-label={t('inviteFor', { name: r.name })}
                              >
                                {t('invite')}
                              </Button>
                            )}
                            <Button
                              size="xs"
                              color="secondary"
                              outline
                              className="me-2"
                              onClick={() => azione(r, 'toggle')}
                              aria-label={
                                r.active
                                  ? t('deactivateFor', { name: r.name })
                                  : t('activateFor', { name: r.name })
                              }
                            >
                              {r.active ? t('deactivate') : t('activate')}
                            </Button>
                            <Button
                              size="xs"
                              color="danger"
                              outline
                              onClick={() => azione(r, 'delete')}
                              aria-label={t('deleteFor', { name: r.name })}
                            >
                              {t('delete')}
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
