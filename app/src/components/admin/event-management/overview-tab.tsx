// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';

import { Link, percorso } from '@/i18n/navigation';
import { MarkdownRenderer } from '@/components/ui/markdown';
import type { WizardAdvancedSection, WizardStep } from '@/lib/events/wizard-steps';

import CapacityPanel from '../capacity-panel';
import EventTextTranslationStatus from '../event-text-translation-status';
import CollapsibleSection from '../collapsible-section';
import EventLinksSection from '../event-links-section';

import {
  C_PRIMARY,
  C_SUCCESS,
  C_INK,
  C_DANGER,
  Svg,
  type EventData,
  H,
  KV,
} from './shared';

export default function OverviewTab({
  event,
  description,
  editUrlAt,
  publicUrl,
  guestLiveUrl,
  moderatorUrl,
  instant,
  textTranslation,
}: {
  event: EventData;
  description: string;
  editUrlAt: (step: WizardStep, section?: WizardAdvancedSection) => string;
  publicUrl: string | null;
  guestLiveUrl: string | null;
  /** Null per chi governa soltanto l'evento: non ha il link di conduzione. */
  moderatorUrl: string | null;
  instant: boolean;
  /** Lo stato della traduzione automatica di titolo e descrizione. */
  textTranslation: boolean;
}) {
  const td = useTranslations('admin.eventDetail');
  const te = useTranslations('events');
  const tl = useTranslations('admin.links');
  const t = useTranslations('admin');

  // Una voce puo' portare dove si cambia, se non e' fra le funzioni della sala.
  const toggles: { label: string; value: boolean; href?: string }[] = [
    { label: te('manage.toggleChat'), value: event.chatEnabled },
    { label: te('manage.toggleQa'), value: event.qaEnabled },
    { label: te('manage.toggleRecording'), value: event.recordingEnabled },
    { label: td('toggles.unmute'), value: event.participantsCanUnmute },
    { label: td('toggles.video'), value: event.participantsCanStartVideo },
    { label: td('toggles.screenShare'), value: event.participantsCanShareScreen },
    // Una chiamata rapida non ha iscrizione: il link e' l'invito.
    // Si cambia nel passo «Persone», non con le funzioni della sala.
    ...(instant
      ? []
      : [
          {
            label: td('toggles.openRegistration'),
            value: event.registrationOpen,
            href: editUrlAt('invites'),
          },
        ]),
  ];

  return (
    <>
      {textTranslation && (
        <EventTextTranslationStatus eventId={event.id} editHref={editUrlAt('base')} />
      )}
      {description && (
        <div className="mb-4">
          <H>{te('detail.description')}</H>
          <MarkdownRenderer content={description} />
        </div>
      )}

      <div>
        <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
          <H>{td('featureSummary')}</H>
          <Link
            href={percorso(editUrlAt('permissions'))}
            className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-2"
          >
            <Svg name="pencil" size={12} /> {td('editFeatures')}
          </Link>
        </div>
        {/* Due colonne finché ci stanno (mai tre); al telefono una sola. */}
        <div
          className="d-grid gap-2"
          style={{
            gridTemplateColumns:
              'repeat(auto-fit, minmax(min(100%, max(14rem, calc(50% - 0.5rem))), 1fr))',
          }}
        >
          {toggles.map((toggle) => (
            <div
              key={toggle.label}
              className="d-flex align-items-center gap-2 px-3 py-2"
              style={{
                background: '#f8f9fa',
                borderRadius: 6,
                fontSize: '0.88rem',
                color: C_INK,
              }}
            >
              <span style={{ color: toggle.value ? C_SUCCESS : C_DANGER, flexShrink: 0 }}>
                <Svg name={toggle.value ? 'check' : 'x'} size={14} />
              </span>
              {toggle.href ? (
                <Link href={percorso(toggle.href)} className="d-inline-block py-1">
                  {toggle.label}
                </Link>
              ) : (
                <span>{toggle.label}</span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* In fondo: i link servono spesso ma non sono la prima cosa da leggere
          quando si apre un evento, e qui c'e' lo spazio per dire a chi va dato
          quale — cosa che tre pulsanti «copia» in cima non potevano fare. */}
      <div className="mt-4">
        <H>{tl('title')}</H>
        <EventLinksSection
          slug={event.slug}
          inBozza={event.status === 'DRAFT'}
          // Senza accesso degli ospiti l'invito diretto non fa entrare
          // nessuno: porta all'iscrizione, come la pagina pubblica. Per una
          // chiamata rapida lo stesso indirizzo e' IL link dei partecipanti,
          // e si presenta cosi'.
          righe={[
            ...(publicUrl ? [{ chiave: 'publicPage' as const, url: publicUrl }] : []),
            ...(guestLiveUrl
              ? [
                  {
                    chiave: instant ? ('callInvite' as const) : ('guestJoin' as const),
                    url: guestLiveUrl,
                  },
                ]
              : []),
            ...(moderatorUrl
              ? [{ chiave: 'moderatorLink' as const, url: moderatorUrl, riservato: true }]
              : []),
          ]}
        />
      </div>

      {/* Privacy e conservazione dei dati: si guardano quando si prepara
          l'evento o quando qualcuno chiede conto, non ogni volta che si apre
          la pagina. Per questo sono richiuse. */}
      <div className="mt-4">
        <CollapsibleSection id="privacy-gdpr" title={td('privacyGdpr')} icon="it-lock">
          <div className="d-flex justify-content-end mb-3">
            <Link
              href={percorso(editUrlAt('advanced', 'data'))}
              className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-2"
            >
              <Svg name="pencil" size={12} /> {td('editPrivacy')}
            </Link>
          </div>
          <dl className="mb-0">
            <KV
              label={td('fields.dataRetention')}
              value={td('fields.dataRetentionValue', { days: event.dataRetentionDays })}
            />
            {event.privacyPolicyUrl && (
              <KV
                label={td('fields.privacyUrl')}
                value={
                  <a
                    href={event.privacyPolicyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: C_PRIMARY }}
                  >
                    {event.privacyPolicyUrl}
                  </a>
                }
              />
            )}
            {event.moderatorName && (
              <KV
                label={t('form.moderatorName')}
                value={
                  event.moderatorEmail
                    ? `${event.moderatorName} (${event.moderatorEmail})`
                    : event.moderatorName
                }
              />
            )}
            {event.recordingConsentText && (
              <KV
                label={td('fields.recordingConsent')}
                value={
                  <span style={{ whiteSpace: 'pre-wrap', color: C_INK }}>
                    {event.recordingConsentText}
                  </span>
                }
              />
            )}
          </dl>
        </CollapsibleSection>
      </div>

      {/* Capacita' e infrastruttura in fondo e richiuse: «JVB», «Video Bridge»
          e i megabit sono la risposta a una domanda che chi organizza un
          evento non si sta facendo. Chi la fa, la trova aprendo. */}
      <div className="mt-4">
        <CollapsibleSection
          id="capacita-infrastruttura"
          title={td('capacitySection')}
          subtitle={td('capacitySubtitle', { max: event.maxParticipants })}
          icon="it-settings"
        >
          <CapacityPanel
            solaLettura
            titolo="h6"
            istanza={event.capacita.istanza}
            evento={event.capacita.evento}
            participantsCanShareScreen={event.participantsCanShareScreen}
            iscritti={event.registrationCount}
            modifica={
              <Link href={percorso(editUrlAt('advanced', 'technical'))}>
                {t('form.jvbPreview.readOnlyChange')}
              </Link>
            }
          />
        </CollapsibleSection>
      </div>
    </>
  );
}
