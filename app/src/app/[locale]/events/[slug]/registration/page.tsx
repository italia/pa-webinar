// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, getLocale, getFormatter } from 'next-intl/server';

import { prisma } from '@/lib/db';
import { Link, percorso } from '@/i18n/navigation';
import RegistrationFormClient from '@/components/registration/registration-form-client';
import EventTitle from '@/components/events/event-title';
import { Icon } from '@/components/ui/icon';
import { getLocalized, type LocalizedField } from '@/lib/utils/locale';
import { resolveKickerEnabled } from '@/lib/utils/title-kicker';
import { getSettings } from '@/lib/settings';
import { documentVersionsInForce, hasTerms } from '@/lib/settings/document-versions';
import { captionsTranscriptActive } from '@/lib/captions/availability';
import { isEventOpenForRegistration } from '@/lib/events/visibility';
import { registrationAccessFor } from '@/lib/events/registration-access';
import { informativaEvento } from '@/lib/events/privacy-notice';
import { schedaPrivacyEvento, testoIaDelSito } from '@/lib/events/privacy-sheet';
import { anteprimaEventoPubblico } from '@/lib/events/meta-title';
import { rubricaProposta } from '@/lib/persons/address-book';
import { partecipantiNelVideo, recordingAvailableFor } from '@/lib/recording/availability';
import { traccePerPersonaConservate, trascrizioneDalVideo } from '@/lib/registration/consents';
import { findEventQuestionnaireByPlacement } from '@/lib/questionnaires';
import { invitoDaToken } from '@/lib/email/invitation';

interface RegistrationPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ invito?: string | string[] }>;
}

export async function generateMetadata({
  params,
}: RegistrationPageProps): Promise<Metadata> {
  const { slug } = await params;
  const t = await getTranslations('registration');
  // Il link dell'iscrizione si condivide come quello dell'evento: stessa
  // anteprima, con il titolo della pagina.
  const anteprima = await anteprimaEventoPubblico(
    slug,
    `/events/${slug}/registration`,
    isEventOpenForRegistration,
  );
  return {
    ...(anteprima ?? {}),
    title: anteprima ? `${t('title')}: ${anteprima.title}` : t('title'),
    robots: { index: false },
  };
}

export default async function RegistrationPage({
  params,
  searchParams,
}: RegistrationPageProps) {
  const { slug } = await params;
  const { invito: tokenInvito } = (await searchParams) ?? {};
  const locale = await getLocale();
  const t = await getTranslations('registration');
  const format = await getFormatter();

  const event = await prisma.event.findUnique({
    where: { slug },
    include: {
      _count: { select: { registrations: true } },
      gdprTemplate: { select: { body: true } },
    },
  });

  if (!event || !isEventOpenForRegistration(event)) {
    notFound();
  }

  // Il questionario dell'iscrizione, gia' pronto per il modulo: le sue domande
  // sono parte del modulo, senza una lettura dal browser che puo' arrivare
  // tardi o fallire. Un questionario senza domande non chiede niente.
  const questionario = await findEventQuestionnaireByPlacement(event.id, 'PRE_REGISTRATION');
  const preRegistrationQuestionnaire =
    questionario && questionario.items.length > 0 ? questionario : null;

  const title = getLocalized(event.title as LocalizedField, locale);
  const settings = await getSettings();
  // Con l'iscrizione non aperta (solo su invito, per l'evento o per il sito)
  // la pagina resta raggiungibile — ci arriva anche chi viene rimandato dalla
  // sala — ma spiega chi può iscriversi.
  const registrationAccess = await registrationAccessFor(
    event,
    settings.publicRegistrationEnabled,
  );

  // Arrivati dall'email d'invito: il modulo parte con nome e indirizzo
  // dell'invito (lib/email/invitation). L'indirizzo si puo' cambiare; con
  // l'iscrizione solo su invito deve restare uno degli invitati.
  const invito = await invitoDaToken(
    event.id,
    typeof tokenInvito === 'string' ? tokenInvito : null,
  );

  // La stessa informativa che legge in sala d'attesa chi entra senza
  // iscriversi (lib/events/privacy-notice).
  const { url: privacyUrl, testo: privacyText } = informativaEvento(event, locale);

  const disponibile = recordingAvailableFor(event);
  const partecipanti = partecipantiNelVideo();

  return (
    <div className="container py-5">
      <div className="row justify-content-center">
        <div className="col-lg-7">
          <div className="mb-4">
            <Link
              href={percorso(`/events/${slug}`)}
              className="text-decoration-none d-inline-flex align-items-center gap-1 text-primary"
              style={{ fontSize: '0.9rem' }}
            >
              <Icon icon="it-arrow-left" size="sm" color="primary" />
              {t('backToEvent')}
            </Link>
          </div>
          <h1 className="mb-2">{t('title')}</h1>
          <EventTitle
            title={title}
            kickerEnabled={resolveKickerEnabled(event, settings.parseTitleKicker)}
            as="p"
            className="lead text-muted mb-3"
          />
          {/* Quando, prima di chiedere i dati: chi si iscrive da un link
              inoltrato non e' passato dalla pagina dell'evento. */}
          <p className="registration-when mb-5">
            <Icon icon="it-calendar" size="sm" color="primary" />
            <span>
              {format.dateTime(event.startsAt, {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: event.timezone,
              })}
              {' · '}
              {format.dateTime(event.startsAt, { hour: '2-digit', minute: '2-digit', timeZone: event.timezone })}
              {' – '}
              {format.dateTime(event.endsAt, { hour: '2-digit', minute: '2-digit', timeZone: event.timezone })}
            </span>
          </p>

          <RegistrationFormClient
            eventSlug={slug}
            invito={invito}
            partecipanti={partecipanti}
            privacyPolicyUrl={privacyUrl}
            privacyPolicyText={privacyText}
            withTerms={hasTerms(settings.termsAndConditions)}
            documentVersions={documentVersionsInForce(settings)}
            schedaPrivacy={schedaPrivacyEvento(event, settings)}
            testoIa={testoIaDelSito(settings, locale)}
            // Dove la scheda dice che non si registra niente non si chiede il
            // consenso e non si annuncia la registrazione (come la sala d'attesa).
            recordingEnabled={event.recordingEnabled && disponibile}
            recordingDestination={event.recordingDestination}
            recordingConsentText={event.recordingConsentText}
            multitrackRecordingEnabled={event.multitrackRecordingEnabled && disponibile}
            captionsTranscript={captionsTranscriptActive(event, settings)}
            trascrizioneVideo={trascrizioneDalVideo(event, settings, disponibile, partecipanti)}
            tracceConservate={traccePerPersonaConservate(event, settings)}
            rubricaProposta={rubricaProposta(event, settings)}
            participantsCanUnmute={event.participantsCanUnmute}
            participantsCanStartVideo={event.participantsCanStartVideo}
            participantsCanShareScreen={event.participantsCanShareScreen}
            preRegistrationQuestionnaire={preRegistrationQuestionnaire}
            startsAt={event.startsAt.toISOString()}
            waitingRoomLeadMinutes={settings.waitingRoomLeadMinutes}
            profiling={{
              requireOrganization: event.requireOrganization,
              requireOrganizationRole: event.requireOrganizationRole,
              requireOrganizationType: event.requireOrganizationType,
            }}
            registrationAccess={registrationAccess}
          />
        </div>
      </div>
    </div>
  );
}
