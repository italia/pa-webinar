// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useFormatter, useTranslations } from 'next-intl';

import { Link, useRouter, percorso } from '@/i18n/navigation';
import { getLocalized, type LocalizedField } from '@/lib/utils/locale';
import { logoPubblico, sitoPubblico } from '@/lib/events/public-people';

import EventInvitationsPanel from '../event-invitations-panel';
import EventModeratorsPanel from '../event-moderators-panel';
import RegistrationRowActions from '../registration-row-actions';

import {
  C_SUCCESS,
  C_INK,
  C_MUTED,
  CARD,
  PILL_MUTED,
  type EventData,
  useOrgTypeLabel,
  H,
} from './shared';

export default function PeopleTab({
  event,
  baseUrl,
  locale,
  onExportCsv,
  canEditRegistrations,
  isDraft,
  linksMailable,
  editPeopleHref,
  governo = false,
}: {
  event: EventData;
  baseUrl: string;
  locale: string;
  onExportCsv: () => void;
  /** Chi governa soltanto: i link delle persone in sala sono di chi conduce. */
  governo?: boolean;
  /** In bozza i link di co-moderatori e relatori partono alla pubblicazione. */
  isDraft: boolean;
  /** Il portale manda i link per email (non in bozza, non a evento finito). */
  linksMailable: boolean;
  /** La modifica sul passo «Persone» del wizard: enti e invitati. */
  editPeopleHref: string;
  /** Correzione e cancellazione delle iscrizioni: solo con una sessione dello
   *  staff, non con il solo link del moderatore. */
  canEditRegistrations: boolean;
}) {
  const t = useTranslations('admin');
  const te = useTranslations('events');
  const format = useFormatter();
  const orgTypeLabel = useOrgTypeLabel();
  // Dopo un'aggiunta o una revoca la testata della pagina (le persone sotto
  // gli enti) si rilegge dal server.
  const router = useRouter();

  // Aggregated org-type histogram for the intro chip row.
  const orgTypeCounts = event.registrations.reduce<Record<string, number>>((acc, r) => {
    if (r.organizationType) acc[r.organizationType] = (acc[r.organizationType] || 0) + 1;
    return acc;
  }, {});
  const orgTypeEntries = Object.entries(orgTypeCounts).sort((a, b) => b[1] - a[1]);

  return (
    <>
      {/* Gli enti che organizzano, come li vede la pagina pubblica. */}
      <section className="mb-4" aria-labelledby="enti-titolo">
        <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
          <h2
            id="enti-titolo"
            className="fw-semibold mb-0"
            style={{ color: C_INK, fontSize: '1rem' }}
          >
            {t('invitationsPanel.organizersTitle')}
          </h2>
          <Link
            href={percorso(editPeopleHref)}
            className="btn btn-outline-primary btn-sm"
          >
            {t('invitationsPanel.organizersEdit')}
          </Link>
        </div>
        {event.organizers.length === 0 ? (
          <p className="mb-0" style={{ color: C_MUTED, fontSize: '0.9rem' }}>
            {t('invitationsPanel.organizersEmpty')}
          </p>
        ) : (
          <ul className="list-unstyled d-flex flex-wrap gap-3 mb-0">
            {/* Con gli stessi filtri della pagina pubblica: solo loghi serviti
                dall'app (niente richieste a siti terzi), solo siti http(s). */}
            {event.organizers.map((o) => {
              const logo = logoPubblico(o.logoUrl);
              const sito = sitoPubblico(o.websiteUrl);
              return (
                <li
                  key={o.id}
                  className="d-flex align-items-center gap-2 px-3 py-2"
                  style={CARD}
                >
                  {logo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={logo}
                      alt=""
                      style={{
                        height: 28,
                        width: 'auto',
                        maxWidth: 80,
                        objectFit: 'contain',
                      }}
                    />
                  )}
                  {sito ? (
                    <a href={sito} target="_blank" rel="noopener noreferrer">
                      {o.name}
                    </a>
                  ) : (
                    <span>{o.name}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {!governo && (
        <div className="mb-4">
          <H>{t('coModerators.title')}</H>
          <EventModeratorsPanel
            eventId={event.id}
            eventSlug={event.slug}
            eventTitle={getLocalized(event.title as LocalizedField, locale)}
            moderatorToken={event.moderatorToken}
            baseUrl={baseUrl}
            locale={locale}
            isDraft={isDraft}
            canResend={linksMailable}
            onChange={() => router.refresh()}
          />
        </div>
      )}

      {/* Gli invitati: la rotta e' dello staff, non del link del moderatore. */}
      {canEditRegistrations && (
        <div className="mb-4">
          <EventInvitationsPanel
            eventId={event.id}
            invitationOnly={!event.registrationOpen}
            editHref={editPeopleHref}
            inviabile={linksMailable}
          />
        </div>
      )}

      <div>
        <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
          <H>
            {t('registrationsSection')}
            <span
              className="ms-2"
              style={{ color: C_MUTED, fontWeight: 400, fontSize: '0.88rem' }}
            >
              ({event.registrationCount})
            </span>
          </H>
          {event.registrations.length > 0 && (
            <button
              type="button"
              className="btn btn-outline-primary btn-sm"
              onClick={onExportCsv}
            >
              {t('exportCsv')}
            </button>
          )}
        </div>

        {orgTypeEntries.length > 0 && (
          <div className="mb-3 d-flex flex-wrap gap-2">
            {orgTypeEntries.map(([type, count]) => {
              const pct = Math.round((count / event.registrations.length) * 100);
              const label = orgTypeLabel(type);
              return (
                <span key={type} className="px-2 py-1 rounded-pill" style={PILL_MUTED}>
                  {label}: {pct}% ({count})
                </span>
              );
            })}
          </div>
        )}

        {event.registrations.length === 0 ? (
          <div
            className="text-center py-4"
            style={{ color: C_MUTED, fontSize: '0.9rem' }}
          >
            {t('noRegistrations')}
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover align-middle">
              <thead>
                <tr>
                  <th scope="col" style={{ width: 40 }}>
                    #
                  </th>
                  <th scope="col">{te('detail.participants')}</th>
                  {event.requireOrganization && <th scope="col">{t('organization')}</th>}
                  {event.requireOrganizationType && (
                    <th scope="col">{t('organizationType')}</th>
                  )}
                  <th scope="col">{t('registrationDate')}</th>
                  <th scope="col">{t('joined')}</th>
                  {canEditRegistrations && (
                    <th scope="col">
                      <span className="visually-hidden">
                        {t('registrationActions.actions')}
                      </span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {event.registrations.map((reg, i) => {
                  const joined = !!reg.joinedAt;
                  const typeLabel = reg.organizationType
                    ? orgTypeLabel(reg.organizationType)
                    : '—';
                  return (
                    <tr key={reg.id}>
                      <td style={{ color: C_MUTED }}>{i + 1}</td>
                      <td className="fw-semibold">
                        {reg.displayName}
                        {/* Il nickname con cui la persona compare agli altri. */}
                        {reg.nickname && (
                          <div
                            className="fw-normal"
                            style={{ color: C_MUTED, fontSize: '0.8rem' }}
                          >
                            {t('registrations.nicknameShown', { nickname: reg.nickname })}
                          </div>
                        )}
                      </td>
                      {event.requireOrganization && (
                        <td style={{ color: C_MUTED }}>{reg.organization ?? '—'}</td>
                      )}
                      {event.requireOrganizationType && (
                        <td style={{ color: C_MUTED }}>{typeLabel}</td>
                      )}
                      <td style={{ color: C_MUTED }}>
                        {format.dateTime(new Date(reg.createdAt), {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td>
                        <span
                          className="px-2 py-1 rounded-pill"
                          style={{
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            background: joined ? `${C_SUCCESS}22` : '#E9ECEF',
                            color: joined ? C_SUCCESS : C_MUTED,
                          }}
                        >
                          {joined ? t('joined') : t('notJoined')}
                        </span>
                      </td>
                      {canEditRegistrations && (
                        <td>
                          <RegistrationRowActions eventId={event.id} registration={reg} />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

/** `staffTools`: le pagine di gestione di materiali e questionari sono dello
 *  staff; con il solo link del moderatore qui si vedono e basta. */
