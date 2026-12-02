// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useFormatter, useTranslations } from 'next-intl';

import { Link, percorso } from '@/i18n/navigation';
import { materialAuthorName } from '@/lib/events/material-author';

import EventQuestionsPreview from '../event-questions-preview';

import { C_PRIMARY, C_MUTED, CAPTION, Svg, type EventData, H } from './shared';

/** `staffTools`: le pagine di gestione di materiali e questionari sono dello
 *  staff; con il solo link del moderatore qui si vedono e basta. */
export default function ContentTab({
  event,
  staffTools,
}: {
  event: EventData;
  staffTools: boolean;
}) {
  const tm = useTranslations('materials');
  // Senza un nome (aggiunto dallo staff, da un co-moderatore, o una parola
  // fissa salvata in passato) la dicitura tradotta: lib/events/material-author.
  const autore = (addedBy: string): string => {
    const nome = materialAuthorName(addedBy);
    return nome ? tm('addedBy', { name: nome }) : tm('addedByStaff');
  };
  const td = useTranslations('admin.eventDetail');
  const format = useFormatter();

  return (
    <>
      <div className="mb-4">
        <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
          <H>
            {tm('title')}
            <span
              className="ms-2"
              style={{ color: C_MUTED, fontWeight: 400, fontSize: '0.88rem' }}
            >
              ({event.materials.length})
            </span>
          </H>
          {staffTools && (
            <Link
              href={percorso(`/admin/events/${event.id}/materials`)}
              className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-2"
            >
              <Svg name="pencil" size={12} /> {td('manageMaterials')}
            </Link>
          )}
        </div>
        {event.materials.length === 0 ? (
          <div
            className="text-center py-3"
            style={{ color: C_MUTED, fontSize: '0.9rem' }}
          >
            {tm('noMaterials')}
          </div>
        ) : (
          <div className="d-flex flex-column gap-2">
            {event.materials.map((m) => (
              <div
                key={m.id}
                className="d-flex justify-content-between align-items-start p-3"
                style={{ border: '1px solid #e8e8e8', borderRadius: 6 }}
              >
                <div style={{ minWidth: 0 }}>
                  <a
                    href={m.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="fw-semibold text-decoration-none d-inline-flex align-items-center gap-1"
                    style={{ color: C_PRIMARY }}
                  >
                    <Svg name="external" size={12} /> {m.title}
                  </a>
                  {m.description && <div style={CAPTION}>{m.description}</div>}
                  <div style={{ ...CAPTION, fontSize: '0.78rem' }}>
                    {autore(m.addedBy)} ·{' '}
                    {format.dateTime(new Date(m.createdAt), {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
          <H>{td('questionnaires')}</H>
          {staffTools && (
            <Link
              href={percorso(`/admin/events/${event.id}/questionnaires`)}
              className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-2"
            >
              <Svg name="pencil" size={12} /> {td('manageQuestionnaires')}
            </Link>
          )}
        </div>
        <div style={{ fontSize: '0.88rem', color: C_MUTED }}>
          {td('questionnaireCount', { count: event.questionnaireCount })}
        </div>
        {/* Le domande si vedono anche senza aprire la gestione. */}
        {staffTools && event.questionnaireCount > 0 && (
          <EventQuestionsPreview eventId={event.id} />
        )}
      </div>
    </>
  );
}
