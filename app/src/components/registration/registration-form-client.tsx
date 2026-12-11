// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useState, useCallback, useEffect, useRef, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  Button,
  Alert,
  Input,
  FormGroup,
  Label,
  Spinner,
} from 'design-react-kit';

import { Icon } from '@/components/ui/icon';
import { Link, useRouter, percorso } from '@/i18n/navigation';
import { PrivacySheet } from '@/components/events/privacy-sheet';
import QuestionnaireForm, {
  type QuestionnaireState,
  type RenderedQuestionnaire,
} from '@/components/questionnaires/questionnaire-form';
import { createRegistrationSchema, ORGANIZATION_TYPES } from '@/lib/validation/schemas';
import type { RegistrationAccess } from '@/lib/events/registration-access';
import type { SchedaPrivacy } from '@/lib/events/privacy-sheet';
import { MESI_RUBRICA_PREDEFINITI } from '@/lib/persons/retention';
import {
  chiaveAvvisoRegistrazione,
  chiaviCasellaConsensi,
  destinazioneDelTesto,
  versioneDellaProva,
  type Destinazione,
} from '@/lib/recording/destination';
import { consensiRichiesti } from '@/lib/registration/consents';
import {
  pubblicazioneRichiesta,
  testoConsensoEvento,
  type PartecipantiNelVideo,
} from '@/lib/live/consent-rule';
import type { DocumentVersions } from '@/lib/settings/document-versions';

interface ProfilingConfig {
  requireOrganization: boolean;
  requireOrganizationRole: boolean;
  requireOrganizationType: boolean;
}

interface RegistrationFormClientProps {
  eventSlug: string;
  privacyPolicyUrl: string;
  /** The installation publishes terms and conditions: the required box cites
   *  them, with a link (lib/settings/document-versions). */
  withTerms?: boolean;
  /** The versions of the privacy notice and terms the required box cites,
   *  sent with the registration. */
  documentVersions?: DocumentVersions;
  privacyPolicyText?: string;
  /** La scheda privacy dell'evento (lib/events/privacy-sheet), calcolata sul
   *  server con la riga delle impostazioni. */
  schedaPrivacy?: SchedaPrivacy | null;
  /** Il testo dell'amministrazione sull'elaborazione della registrazione. */
  testoIa?: string | null;
  recordingEnabled?: boolean;
  /** Dove va il video: decide il testo della casella della registrazione
   *  (lib/recording/destination). */
  recordingDestination?: Destinazione;
  /** Il testo dell'ente sulla registrazione: il consenso qui vale anche per quello. */
  recordingConsentText?: string | null;
  multitrackRecordingEnabled?: boolean;
  /** La trascrizione dai sottotitoli e' attiva (lib/captions/availability). */
  captionsTranscript?: boolean;
  /** La pipeline AI trascrive il video (lib/registration/consents): lo calcola
   *  il server, che conosce l'installazione. */
  trascrizioneVideo?: boolean;
  /** Le tracce per persona si conservano: il testo della trascrizione non ne
   *  promette la cancellazione. */
  tracceConservate?: boolean;
  /** La casella della rubrica si mostra (lib/persons/address-book). */
  rubricaProposta?: boolean;
  /** Cosa l'evento concede ai partecipanti: decide quali consensi chiedere
   *  (lib/registration/consents). */
  participantsCanUnmute?: boolean;
  participantsCanStartVideo?: boolean;
  participantsCanShareScreen?: boolean;
  /** Il questionario dell'iscrizione, letto dal server: le sue domande sono
   *  parte del modulo. Assente se l'evento non ne ha uno. */
  preRegistrationQuestionnaire?: RenderedQuestionnaire | null;
  /** Event start (ISO). Routing: registering within waitingRoomLeadMinutes
   *  of start → straight to the waiting room; registering earlier → thank-you. */
  startsAt: string;
  /** Minutes before startsAt inside which we route into the waiting room
   *  (SiteSetting.waitingRoomLeadMinutes). */
  waitingRoomLeadMinutes: number;
  profiling?: ProfilingConfig;
  /** Chi può iscriversi (lib/events/registration-access): con l'iscrizione
   *  pubblica spenta il modulo spiega che serve l'invito e che il link arriva
   *  per email; senza invitati resta solo il rinvio del link a chi è iscritto. */
  registrationAccess?: RegistrationAccess;
  /** Come compaiono nel video i partecipanti (lib/recording/availability):
   *  decide la casella e i testi, che non promettono piu' di cosi'. */
  partecipanti?: PartecipantiNelVideo;
  /** Arrivati dall'email d'invito: nome e indirizzo dell'invito. */
  invito?: { name: string | null; email: string } | null;
}

type FieldErrors = Partial<Record<string, string>>;

/** Lo stesso controllo della rotta di rinvio del link. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Gli errori del questionario che il modulo sa mostrare; un 422 con un altro
// messaggio viene da risposte che il server non riconosce.
const ERRORI_QUESTIONARIO = new Set([
  'registration.errors.questionnaireRequired',
  'registration.errors.questionnaireIncomplete',
  'registration.errors.questionnaireChanged',
]);

export default function RegistrationFormClient({
  eventSlug,
  privacyPolicyUrl,
  withTerms = false,
  documentVersions,
  privacyPolicyText,
  schedaPrivacy = null,
  testoIa = null,
  recordingEnabled = false,
  recordingDestination = null,
  recordingConsentText = null,
  multitrackRecordingEnabled = false,
  captionsTranscript = false,
  trascrizioneVideo = false,
  tracceConservate = false,
  rubricaProposta = true,
  participantsCanUnmute = false,
  participantsCanStartVideo = false,
  participantsCanShareScreen = false,
  preRegistrationQuestionnaire,
  startsAt,
  waitingRoomLeadMinutes,
  profiling,
  registrationAccess = 'open',
  invito = null,
  partecipanti = 'visibili',
}: RegistrationFormClientProps) {
  const t = useTranslations('registration');
  const tg = useTranslations('gdpr');
  const tc = useTranslations('common');
  const tlive = useTranslations('live');
  const tw = useTranslations('waiting');
  const router = useRouter();

  const [displayName, setDisplayName] = useState(invito?.name ?? '');
  const [email, setEmail] = useState(invito?.email ?? '');
  const [organization, setOrganization] = useState('');
  const [organizationRole, setOrganizationRole] = useState('');
  const [organizationType, setOrganizationType] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [consentRecording, setConsentRecording] = useState(false);
  const [consentMultitrack, setConsentMultitrack] = useState(false);
  const [consentPublication, setConsentPublication] = useState(false);
  // Restare in contatto: informazioni sui prossimi eventi e rubrica, una sola
  // casella per due scopi affini e dichiarati entrambi nel testo (art. 6.1.a,
  // facoltativo, mai spuntata in partenza). Si salvano entrambi i consensi.
  const [consentStayInTouch, setConsentStayInTouch] = useState(false);
  const testoEvento = testoConsensoEvento(recordingConsentText, partecipanti);
  const richiesti = consensiRichiesti(
    {
      recordingEnabled,
      multitrackRecordingEnabled,
      captionsTranscript,
      trascrizioneVideo,
      participantsCanUnmute,
      participantsCanStartVideo,
      participantsCanShareScreen,
    },
    partecipanti,
  );
  // La destinazione dichiarata dal testo della casella: parte con il modulo, e il
  // server rifiuta un consenso dato su un testo che non e' piu' in vigore.
  const destinazioneMostrata = destinazioneDelTesto(recordingDestination, partecipanti);
  // Dove la voce di chi non acconsente alla registrazione resta fuori, senza
  // quel consenso la trascrizione non vale.
  const voceSoloConConsenso = partecipanti === 'solo-voce';
  // The transcription box, where the event asks it on its own.
  const trascrizioneMostrata =
    richiesti.tracce && !(voceSoloConConsenso && richiesti.avvisoRegistrazione);
  // One box for recording and transcription where the event asks both
  // (lib/recording/destination `chiaviCasellaConsensi`), with its own text version.
  const casellaUnica = richiesti.registrazione && trascrizioneMostrata;
  const testoCasella = chiaviCasellaConsensi({
    registrazione: richiesti.registrazione,
    tracce: trascrizioneMostrata,
    destinazione: destinazioneMostrata,
    partecipanti,
    tracceConservate,
  });
  const testoTrascrizione = chiaviCasellaConsensi({
    registrazione: false,
    tracce: true,
    destinazione: destinazioneMostrata,
    partecipanti,
    tracceConservate,
  });
  // The publication, where the video is public: a box of its own, given only
  // with what it publishes (lib/live/consent-rule).
  const pubblicazioneChiesta =
    pubblicazioneRichiesta(destinazioneMostrata) && (richiesti.registrazione || trascrizioneMostrata);
  const pubblicazioneAperta = richiesti.registrazione
    ? consentRecording
    : trascrizioneMostrata && consentMultitrack;
  // Dove chi partecipa puo' comparire nel video, il modulo lo dice: anche senza
  // intervenire il suo nome puo' finirci.
  const nomiVisibili = partecipanti === 'visibili';
  const [privacyExpanded, setPrivacyExpanded] = useState(false);

  const [orgSuggestions, setOrgSuggestions] = useState<string[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // La lingua della pagina: decide la lingua delle email che seguiranno.
  const locale = useLocale();
  const formRef = useRef<HTMLFormElement>(null);
  // Un campo corretto dopo un invio fallito smette subito di risultare
  // sbagliato, invece di restare rosso fino all'invio successivo.
  const pulisciErrore = useCallback((campo: string) => {
    setErrors((prev) => (prev[campo] ? { ...prev, [campo]: undefined } : prev));
  }, []);

  const [errors, setErrors] = useState<FieldErrors>({});
  // Le risposte al questionario dell'iscrizione, quando l'evento ne ha uno:
  // partono con il modulo.
  const [questionario, setQuestionario] = useState<QuestionnaireState | null>(null);
  const aggiornaQuestionario = useCallback((stato: QuestionnaireState) => {
    setQuestionario(stato);
    setErrors((prev) =>
      prev.questionnaireAnswers ? { ...prev, questionnaireAnswers: undefined } : prev,
    );
  }, []);
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  // Solo su invito il server risponde allo stesso modo a chiunque e il link
  // lo manda per email: qui non si sa se l'indirizzo era fra gli invitati.
  const [linkByEmail, setLinkByEmail] = useState(false);
  const [registrationAccessToken, setRegistrationAccessToken] = useState<string | null>(null);
  // Duplicate sign-up: offer to re-send the original access link instead
  // of leaving the user stuck on a generic error.
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [resendFailed, setResendFailed] = useState(false);

  const showOrg = profiling?.requireOrganization ?? false;
  const showRole = profiling?.requireOrganizationRole ?? false;
  const showType = profiling?.requireOrganizationType ?? false;

  // Autocomplete organization name
  useEffect(() => {
    if (!showOrg || organization.length < 2) {
      setOrgSuggestions([]);
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/organizations/suggestions?q=${encodeURIComponent(organization)}`);
        if (res.ok) {
          const data = await res.json();
          setOrgSuggestions(data.suggestions ?? []);
        }
      } catch { /* ignore */ }
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [organization, showOrg]);

  const validate = useCallback(() => {
    const payload: Record<string, unknown> = {
      displayName,
      email,
      consentGiven,
      consentFutureCommunications: consentStayInTouch,
      consentAddressBook: consentStayInTouch,
    };
    if (richiesti.registrazione) payload.consentRecording = consentRecording;
    if (richiesti.tracce) payload.consentMultitrack = consentMultitrack;
    if (showOrg) payload.organization = organization || undefined;
    if (showRole) payload.organizationRole = organizationRole || undefined;
    if (showType && organizationType) payload.organizationType = organizationType;

    const result = createRegistrationSchema.safeParse(payload);

    const fieldErrors: FieldErrors = {};

    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = String(issue.path[0]);
        if (!fieldErrors[field]) {
          fieldErrors[field] = issue.message;
        }
      }
    }

    // Extra validation: if profiling fields are required by event, ensure they're filled
    if (showOrg && !organization.trim()) {
      fieldErrors.organization = 'registration.errors.organizationRequired';
    }
    // Il questionario: obbligatorio vuol dire almeno una risposta; chi
    // risponde, risponde anche alle domande obbligatorie. Le stesse regole
    // della rotta.
    if (questionario) {
      if (questionario.required && questionario.answers.length === 0) {
        fieldErrors.questionnaireAnswers = 'registration.errors.questionnaireRequired';
      } else if (questionario.answers.length > 0 && questionario.missing > 0) {
        fieldErrors.questionnaireAnswers = 'registration.errors.questionnaireIncomplete';
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      return false;
    }
    setErrors({});
    return true;
  }, [displayName, email, consentGiven, consentRecording, consentMultitrack, consentStayInTouch, organization, organizationRole, organizationType, showOrg, showRole, showType, richiesti.registrazione, richiesti.tracce, questionario]);

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setServerError('');
      setAlreadyRegistered(false);
      setResent(false);

      if (!validate()) {
        // Dopo il rendering degli errori il focus va sul primo campo da
        // correggere: restando sul pulsante, chi usa un lettore di schermo non
        // saprebbe cosa non va.
        requestAnimationFrame(() => {
          formRef.current
            ?.querySelector<HTMLElement>(
              '[aria-invalid="true"], .is-invalid, .registration-questionnaire--error',
            )
            ?.focus();
        });
        return;
      }

      setSubmitting(true);
      try {
        const body: Record<string, unknown> = {
          displayName, email, consentGiven,
          consentFutureCommunications: consentStayInTouch,
          consentAddressBook: consentStayInTouch,
          consentRecordingDestination: destinazioneMostrata,
          // La versione del testo mostrato: il server non accetta un consenso dato
          // su un testo che non copre piu' cio' che il video riprende.
          consentRecordingVersion: versioneDellaProva(partecipanti, casellaUnica),
          locale,
        };
        if (documentVersions) body.documentVersions = documentVersions;
        if (richiesti.registrazione) body.consentRecording = consentRecording;
        if (richiesti.tracce) body.consentMultitrack = casellaUnica ? consentRecording : consentMultitrack;
        if (pubblicazioneChiesta) body.consentPublication = pubblicazioneAperta && consentPublication;
        if (showOrg && organization) body.organization = organization;
        if (showRole && organizationRole) body.organizationRole = organizationRole;
        if (showType && organizationType) body.organizationType = organizationType;
        if (questionario && questionario.answers.length > 0) {
          body.questionnaireAnswers = questionario.answers;
        }

        const res = await fetch(`/api/events/${eventSlug}/registrations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });

        if (res.status === 409) {
          const data = await res.json().catch(() => ({}));
          // The API now tags a duplicate sign-up with the dedicated
          // ALREADY_REGISTERED code (errors.ts). Any other 409 here
          // (e.g. the event flipped out of PUBLISHED/LIVE between page
          // load and submit) stays generic.
          if (data.code === 'ALREADY_REGISTERED') {
            setServerError(t('alreadyRegistered'));
            setAlreadyRegistered(true);
          } else {
            setServerError(t('errors.generic'));
          }
          return;
        }

        if (!res.ok) {
          // Il questionario rifiutato dal server: l'errore va sul questionario,
          // dove si corregge, non in cima al modulo.
          const data = (await res.json().catch(() => ({}))) as {
            details?: Array<{ path?: unknown[]; message?: string }>;
          };
          const sulQuestionario = data.details?.find((d) => d.path?.[0] === 'questionnaireAnswers');
          if (res.status === 422 && sulQuestionario) {
            // Un messaggio sconosciuto: il questionario va ricaricato.
            setErrors({
              questionnaireAnswers: ERRORI_QUESTIONARIO.has(sulQuestionario.message ?? '')
                ? sulQuestionario.message
                : 'registration.errors.questionnaireChanged',
            });
            requestAnimationFrame(() => {
              formRef.current
                ?.querySelector<HTMLElement>('.registration-questionnaire--error')
                ?.focus();
            });
            return;
          }
          // The privacy notice or the terms changed while the form was open:
          // the error goes on the required box, and the person reloads.
          if (
            res.status === 422 &&
            data.details?.some((d) => d.message === 'registration.errors.documentsChanged')
          ) {
            setErrors({ consentGiven: 'registration.errors.documentsChanged' });
            requestAnimationFrame(() => {
              formRef.current?.querySelector<HTMLElement>('#consentGiven')?.focus();
            });
            return;
          }
          // Il testo della casella non e' piu' quello in vigore: l'errore va
          // sulla casella, e chi ha acconsentito rilegge dopo aver ricaricato.
          if (res.status === 422 && data.details?.some((d) => d.path?.[0] === 'consentRecording')) {
            setErrors({ consentRecording: 'registration.errors.recordingDestinationChanged' });
            requestAnimationFrame(() => {
              formRef.current?.querySelector<HTMLElement>('#consentRecording')?.focus();
            });
            return;
          }
          setServerError(t('errors.generic'));
          return;
        }

        // 202: iscrizione solo su invito. Niente token: il link arriva
        // nella casella dell'indirizzo, se è fra gli invitati.
        if (res.status === 202) {
          setLinkByEmail(true);
          setSuccess(true);
          return;
        }

        const regData = await res.json().catch(() => ({}));
        if (regData?.accessToken) {
          setRegistrationAccessToken(regData.accessToken);
        }
        setSuccess(true);
      } catch {
        setServerError(t('errors.generic'));
      } finally {
        setSubmitting(false);
      }
    },
    [displayName, email, consentGiven, consentRecording, consentMultitrack, consentPublication, consentStayInTouch, organization, organizationRole, organizationType, eventSlug, validate, t, showOrg, showRole, showType, richiesti.registrazione, richiesti.tracce, casellaUnica, pubblicazioneChiesta, pubblicazioneAperta, destinazioneMostrata, partecipanti, locale, questionario],
  );

  // Duplicate sign-up recovery: re-send the original confirmation email
  // (with the personal join link). The endpoint always answers 200 with a
  // neutral body, so this never reveals whether the address is registered.
  // Un rifiuto (limite di richieste, errore del server) non e' un «inviato»:
  // altrimenti si aspetta un'email che non partira' mai.
  const handleResend = useCallback(async () => {
    setResent(false);
    setResendFailed(false);
    setResending(true);
    try {
      const res = await fetch(`/api/events/${eventSlug}/registrations/resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, locale }),
      });
      if (res.ok) setResent(true);
      else setResendFailed(true);
    } catch {
      // Il pulsante resta attivo: si puo' riprovare.
      setResendFailed(true);
    } finally {
      setResending(false);
    }
  }, [eventSlug, email, locale]);

  // Registration routing by time: "near start" = the event begins within
  // waitingRoomLeadMinutes. Computed at call time so it stays correct while the
  // confirmation screen sits open across the threshold.
  const isNearStart = useCallback(
    () => new Date(startsAt).getTime() - Date.now() <= waitingRoomLeadMinutes * 60_000,
    [startsAt, waitingRoomLeadMinutes],
  );

  // `isNearStart()` is time-dependent, so on the confirmation screen we tick a
  // counter every 30s. This re-renders (re-evaluating nearStart in the render →
  // the enter-room button + iCal appear once the lead window is reached) AND
  // re-runs the auto-redirect effect below (nowTick is in its deps), so an early
  // registrant who keeps the tab open is pulled into the waiting room when the
  // event nears — instead of being stranded on the thank-you screen forever.
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    if (!success) return;
    const id = setInterval(() => setNowTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, [success]);

  // One-step access: the registration API already handed us the personal
  // accessToken (the questionnaire, if any, went with the registration), so
  // when the event is near start we send the user straight into the waiting room
  // instead of making them click "Enter room". Registering hours early instead
  // lands on the thank-you screen (with an iCal link) — see below. A short delay
  // lets the "Registration complete" confirmation register; the manual button
  // below stays as a no-JS / slow-redirect fallback.
  useEffect(() => {
    if (!success || !registrationAccessToken) return;
    if (!isNearStart()) return;
    const target = `/events/${eventSlug}/live?token=${registrationAccessToken}`;
    const id = setTimeout(() => router.push(percorso(target)), 1200);
    return () => clearTimeout(id);
  }, [success, registrationAccessToken, eventSlug, router, isNearStart, nowTick]);

  if (success && linkByEmail) {
    return (
      <div className="py-4 text-center">
        <h2 className="h3 mb-3">{t('checkEmailTitle')}</h2>
        <p className="mb-4">{t('checkEmail')}</p>
        <Link href={percorso(`/events/${eventSlug}`)}>
          <Button color="primary" outline tag="span">
            {t('backToEvent')}
          </Button>
        </Link>
      </div>
    );
  }

  if (success) {
    // Auto-redirect straight into the waiting room: nothing is left to do on
    // this screen.
    const nearStart = isNearStart();
    const autoRedirecting = !!registrationAccessToken && nearStart;
    return (
      <div className="py-4">
        <div className="text-center">
          {/* Inline SVG (not design-react-kit <Icon>) — this node mounts
              right after a state change, where the icon-font <Icon> is a
              known hydration-mismatch source. */}
          <svg
            className="text-success mb-3"
            width="64"
            height="64"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <path d="M8 12.5l2.5 2.5L16 9" />
          </svg>
          <h2 className="h3 mb-3">{t('success')}</h2>
          <p className="mb-4">
            {autoRedirecting
              ? t('enteringRoom')
              : nearStart
                ? t('successMessage')
                : t('successScheduledMessage')}
          </p>
        </div>
        {/* Immediate entry: the registration API already returned the
            personal accessToken, so we send the user straight into the
            waiting room instead of forcing them to wait for the
            confirmation email. The /live token path renders the waiting
            room for any joinable status and auto-enables entry once the
            event is LIVE — this is what was missing on a real run
            (people registered but had no on-screen way in). When we
            auto-redirect, this button is the manual fallback. */}
        <div className="d-flex flex-wrap justify-content-center align-items-center gap-3">
          {autoRedirecting && (
            <div className="w-100 text-center text-muted mb-1 d-inline-flex align-items-center justify-content-center" style={{ fontSize: '0.9rem' }}>
              <Spinner active small className="me-2" />
              {t('enteringRoomHint')}
            </div>
          )}
          {registrationAccessToken && nearStart && (
            <Link
              href={percorso(`/events/${eventSlug}/live?token=${registrationAccessToken}`)}
            >
              <Button color="primary" size="lg" tag="span">
                {tlive('enterRoom')}
              </Button>
            </Link>
          )}
          {!nearStart && (
            <a
              href={`/api/events/${eventSlug}/calendar.ics`}
              download
              className="btn btn-primary d-inline-flex align-items-center gap-2"
            >
              <Icon icon="it-calendar" size="sm" color="white" />
              {t('addToCalendar')}
            </a>
          )}
          <Link href={percorso(`/events/${eventSlug}`)}>
            <Button color="primary" outline tag="span">
              {t('backToEvent')}
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  // Iscrizione pubblica spenta e nessun invitato per l'evento: nessun nuovo
  // indirizzo verrebbe accettato, un modulo da compilare sarebbe un inganno.
  // Resta la via per chi si era iscritto prima: farsi rimandare il link, che
  // da questa pagina — dove la sala rimanda chi arriva senza — è l'unica.
  if (registrationAccess === 'closed') {
    return (
      <>
        <Alert color="info" className="mb-4">
          {t('closed')}
        </Alert>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!EMAIL_RE.test(email.trim())) {
              setErrors({ email: 'registration.errors.emailInvalid' });
              return;
            }
            setErrors({});
            void handleResend();
          }}
          noValidate
        >
          <h2 className="h5 fw-semibold mb-2">{t('lostLink')}</h2>
          <p className="text-muted mb-3" style={{ fontSize: '0.9rem' }}>
            {t('lostLinkHelp')}
          </p>
          <FormGroup className="mb-3">
            <Input
              type="email"
              id="email"
              wrapperClassName="mb-1"
              label={t('email')}
              autoComplete="email"
              required
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? 'emailError' : undefined}
              value={email}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                setEmail(e.target.value);
                setResent(false);
                pulisciErrore('email');
              }}
              valid={errors.email ? false : undefined}
            />
            {errors.email && (
              <div id="emailError" className="invalid-feedback d-block">
                {t('errors.emailInvalid')}
              </div>
            )}
          </FormGroup>
          {resendFailed && !resent && (
            <Alert color="danger" className="mb-3" role="alert">
              {t('resendFailed')}
            </Alert>
          )}
          {resent ? (
            <Alert color="success" className="mb-3">
              {t('resendSent')}
            </Alert>
          ) : (
            <Button color="primary" type="submit" disabled={resending} className="me-3">
              {resending ? (
                <>
                  <Spinner active small className="me-2" />
                  {t('resending')}
                </>
              ) : (
                t('resendLink')
              )}
            </Button>
          )}
          <Link href={percorso(`/events/${eventSlug}`)}>
            <Button color="secondary" outline tag="span">
              {t('backToEvent')}
            </Button>
          </Link>
        </form>
      </>
    );
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="registration-form">
      {registrationAccess === 'invitation' && (
        <Alert color="info" className="mb-4">
          {t('invitationOnly')}
        </Alert>
      )}

      {serverError && (
        <Alert color="danger" className="mb-4">
          {serverError}
        </Alert>
      )}

      {alreadyRegistered && (
        <div className="mb-4">
          {resendFailed && !resent && (
            <Alert color="danger" className="mb-3" role="alert">
              {t('resendFailed')}
            </Alert>
          )}
          {resent ? (
            <Alert color="success" className="mb-0">
              {t('resendSent')}
            </Alert>
          ) : (
            <Button
              color="primary"
              outline
              type="button"
              onClick={handleResend}
              disabled={resending}
            >
              {resending ? (
                <>
                  <Spinner active small className="me-2" />
                  {t('resending')}
                </>
              ) : (
                t('resendLink')
              )}
            </Button>
          )}
        </div>
      )}

      <FormGroup className="mb-5">
        <Input
          type="text"
          id="displayName"
          // Aiuto ed errore stanno subito sotto il campo, fuori dal contenitore
          // del kit: il suo margine li staccherebbe dal campo.
          wrapperClassName="mb-1"
          label={t('name')}
          autoComplete="name"
          required
          aria-invalid={errors.displayName ? true : undefined}
          aria-describedby={errors.displayName ? 'displayNameHelp displayNameError' : 'displayNameHelp'}
          value={displayName}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setDisplayName(e.target.value);
            pulisciErrore('displayName');
          }}
          // Rosso solo dopo un invio fallito: un campo ancora vuoto non e'
          // sbagliato, e la spunta verde su un'email malformata mentirebbe.
          valid={errors.displayName ? false : undefined}
        />
        <small id="displayNameHelp" className="form-text">
          {/* Lo stesso testo della sala d'attesa: dove il pubblico e' anonimo la
              sala non mostra il nome. */}
          {schedaPrivacy?.pseudonimi ? tw('anonymousNameHelp') : t('namePlaceholder')}
        </small>
        {errors.displayName && (
          <div id="displayNameError" className="invalid-feedback d-block">
            {t('errors.nameRequired')}
          </div>
        )}
      </FormGroup>

      <FormGroup className="mb-5">
        <Input
          type="email"
          id="email"
          // Aiuto ed errore stanno subito sotto il campo, fuori dal contenitore
          // del kit: il suo margine li staccherebbe dal campo.
          wrapperClassName="mb-1"
          label={t('email')}
          autoComplete="email"
          required
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? 'emailHelp emailError' : 'emailHelp'}
          value={email}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setEmail(e.target.value);
            pulisciErrore('email');
          }}
          // Rosso solo dopo un invio fallito: un campo ancora vuoto non e'
          // sbagliato, e la spunta verde su un'email malformata mentirebbe.
          valid={errors.email ? false : undefined}
        />
        <small id="emailHelp" className="form-text">
          {t('emailPlaceholder')}
        </small>
        {errors.email && (
          <div id="emailError" className="invalid-feedback d-block">
            {t('errors.emailInvalid')}
          </div>
        )}
      </FormGroup>

      {showOrg && (
        <FormGroup className="mb-5">
          <Label htmlFor="organization">{t('organization')}</Label>
          <input
            type="text"
            id="organization"
            className={`form-control${errors.organization ? ' is-invalid' : ''}`}
            placeholder={t('organizationPlaceholder')}
            required
            aria-invalid={errors.organization ? true : undefined}
            aria-describedby={errors.organization ? 'organizationError' : undefined}
            value={organization}
            onChange={(e) => {
              setOrganization(e.target.value);
              pulisciErrore('organization');
            }}
            list="org-suggestions"
            autoComplete="organization"
          />
          {orgSuggestions.length > 0 && (
            <datalist id="org-suggestions">
              {orgSuggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
          {errors.organization && (
            <div id="organizationError" className="invalid-feedback d-block">
              {t('errors.organizationRequired')}
            </div>
          )}
        </FormGroup>
      )}

      {showRole && (
        <FormGroup className="mb-5">
          <Input
            type="text"
            id="organizationRole"
            label={t('organizationRole')}
            placeholder={t('organizationRolePlaceholder')}
            value={organizationRole}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setOrganizationRole(e.target.value)
            }
          />
        </FormGroup>
      )}

      {showType && (
        <FormGroup className="mb-5">
          <Label htmlFor="organizationType">{t('organizationType')}</Label>
          <select
            id="organizationType"
            className="form-select"
            value={organizationType}
            onChange={(e) => setOrganizationType(e.target.value)}
          >
            <option value="">{t('organizationTypePlaceholder')}</option>
            {ORGANIZATION_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`organizationTypes.${type}`)}
              </option>
            ))}
          </select>
        </FormGroup>
      )}

      {/* La scheda dell'evento, poi l'informativa a cui rimanda. */}
      {schedaPrivacy && (
        <div className="mb-3">
          <PrivacySheet scheda={schedaPrivacy} testoIa={testoIa} />
        </div>
      )}

      {/* ── Privacy policy (inline text or link) ── */}
      {privacyPolicyText ? (
        <div className="mb-4">
          <button
            type="button"
            className="btn btn-link p-0 text-decoration-none fw-semibold"
            onClick={() => setPrivacyExpanded(!privacyExpanded)}
            aria-expanded={privacyExpanded}
            style={{ fontSize: '0.9rem' }}
          >
            <Icon icon={privacyExpanded ? 'it-collapse' : 'it-expand'} size="sm" className="me-1" />
            {t('gdprLink')}
          </button>
          {privacyExpanded && (
            <div
              className="border rounded p-3 mt-2 bg-white"
              style={{ fontSize: '0.85rem', maxHeight: 300, overflowY: 'auto', whiteSpace: 'pre-wrap' }}
            >
              {privacyPolicyText}
            </div>
          )}
        </div>
      ) : (
        <div className="mb-3">
          <a
            href={privacyPolicyUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ fontSize: '0.9rem' }}
          >
            {t('gdprLink')}
          </a>
        </div>
      )}

      {/* Il questionario dell'iscrizione, prima dei consensi: le risposte
          partono con il modulo. */}
      {preRegistrationQuestionnaire && (
        <>
          <QuestionnaireForm
            eventSlug={eventSlug}
            placement="PRE_REGISTRATION"
            questionnaire={preRegistrationQuestionnaire}
            embedded={{
              onChange: aggiornaQuestionario,
              errorId: errors.questionnaireAnswers ? 'questionnaireAnswersError' : undefined,
              invalid: !!errors.questionnaireAnswers,
              requiredMark: (
                <span className="consent-mark consent-mark--required">{t('requiredMark')}</span>
              ),
            }}
          />
          {errors.questionnaireAnswers && (
            <div id="questionnaireAnswersError" className="text-danger small mt-n2 mb-4">
              {errors.questionnaireAnswers === 'registration.errors.questionnaireRequired'
                ? t('errors.questionnaireRequired')
                : errors.questionnaireAnswers === 'registration.errors.questionnaireChanged'
                  ? t('errors.questionnaireChanged')
                  : t('errors.questionnaireIncomplete')}
            </div>
          )}
        </>
      )}

      {/* I consensi in un gruppo, ognuno con il suo stato scritto accanto:
          obbligatorio o facoltativo si legge senza provare a inviare. */}
      <fieldset className="registration-consents mb-4">
        <legend className="registration-consents__legend">{t('consentsLegend')}</legend>

        {/* ── Presa visione dell'informativa (obbligatoria) ── */}
        <FormGroup check className="mb-3">
          <Input
            type="checkbox"
            id="consentGiven"
            aria-invalid={errors.consentGiven ? true : undefined}
            aria-required="true"
            aria-describedby={errors.consentGiven ? 'consentGivenError' : undefined}
            checked={consentGiven}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setConsentGiven(e.target.checked);
              pulisciErrore('consentGiven');
            }}
          />
          <Label for="consentGiven" check>
            {withTerms
              ? t.rich('gdprConsentWithTerms', {
                  terms: (chunks) => (
                    <Link href={percorso('/terms')} target="_blank" rel="noopener">
                      {chunks}
                    </Link>
                  ),
                })
              : t('gdprConsent')}
            {(showOrg || showRole || showType) && (' ' + t('gdprConsentProfiling'))}{' '}
            <span className="consent-mark consent-mark--required">{t('requiredMark')}</span>
          </Label>
          {errors.consentGiven && (
            <div id="consentGivenError" className="text-danger small mt-1">
              {errors.consentGiven === 'registration.errors.documentsChanged'
                ? t('errors.documentsChanged')
                : t('errors.consentRequired')}
            </div>
          )}
        </FormGroup>

        {/* ── Registrazione (facoltativa, si chiede se i partecipanti hanno voce
            o immagine; altrimenti un'informativa) ── */}
        {richiesti.registrazione && (
          <FormGroup check className="mb-3">
            <Input
              type="checkbox"
              id="consentRecording"
              aria-invalid={errors.consentRecording ? true : undefined}
              aria-describedby={
                [
                  testoEvento ? 'consentRecordingEvento' : null,
                  partecipanti === 'assente' ? null : 'consentRecordingOptional',
                  errors.consentRecording ? 'consentRecordingError' : null,
                ]
                  .filter(Boolean)
                  .join(' ') || undefined
              }
              checked={consentRecording}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                setConsentRecording(e.target.checked);
                // The publication goes with what it publishes.
                if (!e.target.checked) setConsentPublication(false);
                pulisciErrore('consentRecording');
              }}
            />
            <Label for="consentRecording" check>
              {testoCasella.map((k) => tg(`consent.${k}`)).join(' ')}{' '}
              <span className="consent-mark">{t('optionalMark')}</span>
            </Label>
            {/* Vale per lo stesso consenso, come in sala d'attesa e in sala. */}
            {testoEvento && (
              <div id="consentRecordingEvento" className="form-text">
                {testoEvento}
              </div>
            )}
            {/* Facoltativo davvero: si dice cosa succede senza. */}
            {partecipanti !== 'assente' && (
              <div id="consentRecordingOptional" className="form-text">
                {tg(
                  partecipanti === 'visibili'
                    ? 'consent.recordingOptionalListenOnly'
                    : 'consent.recordingOptionalVoice'
                )}
                {nomiVisibili && <> {tg('consent.namesMayAppear')}</>}
              </div>
            )}
            {errors.consentRecording && (
              <div id="consentRecordingError" className="text-danger small mt-1">
                {t('errors.recordingDestinationChanged')}
              </div>
            )}
          </FormGroup>
        )}
        {richiesti.avvisoRegistrazione && (
          <p className="registration-consents__notice mb-3">
            {tg(`consent.${chiaveAvvisoRegistrazione(partecipanti)}`)}
            {nomiVisibili && <> {tg('consent.namesMayAppear')}</>}
          </p>
        )}

        {/* ── Trascrizione dei propri interventi (traccia audio per persona,
            sottotitoli salvati o video): facoltativa, chi non la da' partecipa
            lo stesso, ma la sua voce non si registra ne' si trascrive ── */}
        {trascrizioneMostrata && !casellaUnica && (
          <FormGroup check className="mb-3">
            <Input
              type="checkbox"
              id="consentMultitrack"
              aria-describedby="consentMultitrackNota"
              checked={consentMultitrack}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                setConsentMultitrack(e.target.checked);
                if (!e.target.checked && !richiesti.registrazione) setConsentPublication(false);
              }}
            />
            <Label for="consentMultitrack" check>
              {testoTrascrizione.map((k) => tg(`consent.${k}`)).join(' ')}{' '}
              <span className="consent-mark">{t('optionalMark')}</span>
            </Label>
            {/* La voce resta nel video a prescindere solo dove non si puo' togliere:
                altrove chi nega la registrazione ne resta fuori, e il video puo'
                non esserci. */}
            <div id="consentMultitrackNota" className="text-secondary small mt-1">
              {tg(
                partecipanti === 'visibili'
                  ? 'consent.multitrackOptional'
                  : 'consent.multitrackOptionalShort'
              )}
            </div>
          </FormGroup>
        )}

        {/* ── Publication, where the video is public: optional, and only with
            what it publishes ── */}
        {pubblicazioneChiesta && (
          <FormGroup check className="mb-3">
            <Input
              type="checkbox"
              id="consentPublication"
              aria-describedby="consentPublicationNota"
              checked={consentPublication && pubblicazioneAperta}
              disabled={!pubblicazioneAperta}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setConsentPublication(e.target.checked)}
            />
            <Label for="consentPublication" check>
              {tg('consent.publication')}{' '}
              <span className="consent-mark">{t('optionalMark')}</span>
            </Label>
            <div id="consentPublicationNota" className="text-secondary small mt-1">
              {tg(
                partecipanti === 'visibili'
                  ? 'consent.publicationOptionalListenOnly'
                  : 'consent.publicationOptional'
              )}
              {!pubblicazioneAperta && <> {tg('consent.publicationNeedsConsent')}</>}
            </div>
          </FormGroup>
        )}

        {/* ── Restare in contatto (facoltativo, dove la rubrica si propone) ── */}
        {rubricaProposta && (
          <FormGroup check className="mb-0">
            <Input
              type="checkbox"
              id="consentStayInTouch"
              aria-describedby="consentStayInTouchHelp"
              checked={consentStayInTouch}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setConsentStayInTouch(e.target.checked)}
            />
            <Label for="consentStayInTouch" check>
              {tg('consent.stayInTouch')}{' '}
              <span className="consent-mark">{t('optionalMark')}</span>
            </Label>
            <div id="consentStayInTouchHelp" className="form-text text-muted small ms-1">
              {tg('consent.stayInTouchHelp')}{' '}
              {tg('consent.stayInTouchRetention', { months: MESI_RUBRICA_PREDEFINITI })}
            </div>
          </FormGroup>
        )}
      </fieldset>

      <Button
        color="primary"
        type="submit"
        disabled={submitting}
        className="me-3"
      >
        {submitting ? t('submitting') : t('submit')}
      </Button>

      <Link href={percorso(`/events/${eventSlug}`)}>
        <Button color="secondary" outline tag="span">
          {tc('cancel')}
        </Button>
      </Link>
    </form>
  );
}
