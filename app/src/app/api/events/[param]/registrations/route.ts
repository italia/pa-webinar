// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { Prisma } from '@prisma/client';
import { nanoid } from 'nanoid';

import { defaultLocale } from '@/i18n/config';
import { linguaDaIntestazione, linguaPagina } from '@/lib/email/lingua';
import { withErrorHandling, parseJsonBody } from '@/lib/api-handler';
import {
  NotFoundError,
  ConflictError,
  AlreadyRegisteredError,
  RateLimitError,
  ValidationError,
} from '@/lib/errors';
import { prisma } from '@/lib/db';
import {
  createRegistrationSchema,
  type QuestionnaireAnswerInput,
} from '@/lib/validation/schemas';
import {
  findEventQuestionnaireByPlacement,
  validateAnswers,
  writeResponse,
  type RenderedQuestionnaire,
} from '@/lib/questionnaires';
import { pubblicazioneRichiesta, regolaConsenso } from '@/lib/live/consent-rule';
import { rispostaVuota } from '@/lib/questionnaires/answers';
import { rateLimit, getClientIp } from '@/lib/rate-limit';
import { encryptPII, hashEmail } from '@/lib/crypto/pii';
import { sendConfirmationEmail } from '@/lib/email/confirmation';
import { ricevutaAlTitolare, type CambioDiConsenso } from '@/lib/email/consent-receipt';
import { getPublicEnv } from '@/lib/env';
import { upsertPersonOnRegistration } from '@/lib/persons';
import { indirizzoFermato } from '@/lib/persons/inviti-fermati';
import { rubricaProposta } from '@/lib/persons/address-book';
import { isEventOpenForRegistration } from '@/lib/events/visibility';
import { isInvited, publicRegistrationFor } from '@/lib/events/registration-access';
import { registrationJoinUrl } from '@/lib/events/registration-link';
import {
  consensiRichiesti,
  trascrizioneDalVideo,
  VERSIONE_TESTO_TRASCRIZIONE,
  VERSIONE_TESTO_TRASCRIZIONE_UNICA,
} from '@/lib/registration/consents';
import { getSettings } from '@/lib/settings';
import { checkDocumentVersions } from '@/lib/live/entry-acknowledgement';
import type { DocumentVersions } from '@/lib/settings/document-versions';
import { captionsTranscriptActive } from '@/lib/captions/availability';
import { localizedUrl } from '@/lib/utils/localized-url';
import { partecipantiNelVideo, recordingAvailableFor } from '@/lib/recording/availability';
import {
  destinazioneConsentitaOra,
  destinazioneDelTesto,
  testoDellaCasellaUnica,
  testoInVigore,
  testoLetto,
  versioneCopre,
  versioneLetta,
} from '@/lib/recording/destination';
import {
  buildEventAccessSetCookie,
  eventAccessTtlSeconds,
  signEventAccess,
} from '@/lib/event-session';

export const dynamic = 'force-dynamic';

interface IscrizioneTrovata {
  id: string;
  accessToken: string;
  locale: string | null;
}

/** Cosa ha fatto la transazione con l'indirizzo ricevuto. */
type EsitoIscrizione =
  | {
      tipo: 'nuova';
      registrazione: IscrizioneTrovata;
      /** The consents it was given with, for the receipt. */
      consensi: CambioDiConsenso[];
      consentTimestamp: Date;
    }
  | { tipo: 'esistente'; registrazione: IscrizioneTrovata }
  | { tipo: 'nonInvitato' };

// ── POST /api/events/[slug]/registrations ────────────────────

export const POST = withErrorHandling(async (request, context) => {
  const { param: slug } = await context.params;

  const ip = getClientIp(request);
  const rl = rateLimit(`register:${ip}`, { limit: 10, windowMs: 60_000 });
  if (!rl.allowed) {
    throw new RateLimitError((rl.resetAt - Date.now()) / 1000);
  }

  const event = await prisma.event.findUnique({
    where: { slug },
    include: { _count: { select: { registrations: true } } },
  });

  if (!event) throw new NotFoundError('Event');

  // Include PROVISIONING/IDLE degli eventi schedulati non finiti
  // (pre-warm/pausa): registrarsi 10 minuti prima dell'inizio deve
  // funzionare. Le instant call restano fuori dagli stati di warm-up
  // (link-only; per LIVE il comportamento è quello storico).
  if (!isEventOpenForRegistration(event)) {
    throw new ConflictError('Event is not open for registration');
  }

  // maxParticipants is an expected-attendance estimate (used for
  // capacity planning), not a hard cap. Registrations beyond it are
  // accepted — the platform scales horizontally, refusing sign-ups
  // would only damage participation.

  const body = await parseJsonBody(request);
  const parsed = createRegistrationSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError('Validation failed', parsed.error.issues.map((i) => ({ path: i.path, message: i.message })));
  }

  const {
    displayName, email, consentGiven, organization, organizationRole, organizationType,
    consentRecording, consentRecordingDestination, consentRecordingVersion, consentMultitrack,
    consentPublication, consentFutureCommunications, consentAddressBook,
  } = parsed.data;

  // La lingua della pagina da cui ci si iscrive; l'intestazione del browser
  // solo se la richiesta non la dice. Vale per questa email e per quelle che
  // seguiranno (promemoria, avvisi, post-evento).
  const pageLocale =
    linguaPagina(parsed.data.locale) ??
    linguaDaIntestazione(request.headers.get('Accept-Language')) ??
    defaultLocale;

  // I consensi da chiedere dipendono dal formato dell'evento: la stessa regola
  // del modulo (lib/registration/consents).
  const settings = await getSettings();
  const disponibile = recordingAvailableFor(event);
  const partecipanti = partecipantiNelVideo();
  const richiesti = consensiRichiesti(
    {
      ...event,
      // Come la sala d'attesa: dove la scheda dice che non si registra niente, il
      // consenso alla registrazione non si chiede.
      recordingEnabled: event.recordingEnabled && disponibile,
      multitrackRecordingEnabled: event.multitrackRecordingEnabled && disponibile,
      captionsTranscript: captionsTranscriptActive(event, settings),
      trascrizioneVideo: trascrizioneDalVideo(event, settings, disponibile, partecipanti),
    },
    partecipanti,
  );

  // Il consenso alla registrazione vale per il testo letto. Se la destinazione
  // e' cambiata a pagina aperta, chi ha spuntato la casella rilegge prima di
  // iscriversi; chi non l'ha spuntata non ha acconsentito a niente, e il consenso
  // non e' mai una condizione per iscriversi. La risposta dipende solo dal modulo
  // e dall'evento: su invito non dice niente dell'indirizzo.
  const registrazioneData = richiesti.registrazione && consentRecording === true;
  const destinazioneInVigore = destinazioneDelTesto(event.recordingDestination, partecipanti);
  // The publication (lib/live/consent-rule): asked where the video is public,
  // and given only together with the recording or the transcription it
  // publishes. Null where not asked, or from a page opened before its box.
  const pubblicazioneChiesta =
    pubblicazioneRichiesta(destinazioneInVigore) && (richiesti.registrazione || richiesti.tracce);
  const pubblicazioneData = (): boolean =>
    pubblicazioneChiesta &&
    consentPublication === true &&
    (registrazioneData || (richiesti.tracce && consentMultitrack === true));
  const colonnaPubblicazione =
    pubblicazioneChiesta && consentPublication !== undefined ? pubblicazioneData() : null;
  // Anche il testo: dove chi partecipa puo' comparire nel video vale solo quello
  // che lo dice, e una pagina aperta prima che l'installazione cambiasse ne
  // mostrava un altro (`versioneCopre`).
  const versioneValida = versioneCopre(consentRecordingVersion, partecipanti);
  if (
    registrazioneData &&
    (!testoInVigore(consentRecordingDestination, destinazioneInVigore) || !versioneValida)
  ) {
    throw new ValidationError('Validation failed', [
      { path: ['consentRecording'], message: 'registration.errors.recordingDestinationChanged' },
    ]);
  }
  // The required box counts for the texts it cited: if the privacy notice or
  // the terms changed while the form was open, the person reloads and reads
  // them again (the settings are cached per process: a mismatch is checked
  // again on the row). A page that sent no versions stores none.
  let versioniAccettate: DocumentVersions | null = null;
  if (parsed.data.documentVersions) {
    const { accepted, inForce } = await checkDocumentVersions(parsed.data.documentVersions);
    if (!accepted) {
      throw new ValidationError('Validation failed', [
        { path: ['consentGiven'], message: 'registration.errors.documentsChanged' },
      ]);
    }
    versioniAccettate = inForce;
  }
  // La versione del testo mostrato si salva con o senza destinazione
  // (`versioneLetta`). The destination stored is the widest audience consented:
  // on a public video, PUBLIC only with the publication box
  // (`destinazioneConsentitaOra`).
  const destinazioneLetta = registrazioneData
    ? destinazioneConsentitaOra(
        testoLetto(consentRecordingDestination, destinazioneInVigore),
        consentPublication === undefined ? undefined : pubblicazioneData(),
      )
    : null;
  const versioneDelTesto = registrazioneData
    ? versioneLetta(consentRecordingVersion, partecipanti)
    : null;

  // La rubrica non proposta non ha casella: un valore che arriva lo stesso, da
  // una pagina aperta prima del cambio o da chi chiama la rotta, non conta.
  const proposta = rubricaProposta(event, settings);
  const inRubrica = proposta && consentAddressBook === true;
  const comunicazioniFuture = proposta && consentFutureCommunications === true;

  // La trascrizione dei propri interventi (traccia audio per persona, sottotitoli
  // salvati o video) e' facoltativa: senza, ci si iscrive lo stesso e la voce non
  // si registra ne' si trascrive (lib/captions/room). Dove la voce di chi non
  // acconsente alla registrazione resta fuori, senza quel consenso non vale
  // neanche questo; dove chi partecipa non entra mai nel video ('esclusi') il
  // consenso alla registrazione non si chiede, e questo vale da solo.
  const regola = regolaConsenso(event, disponibile, partecipanti);
  const senzaVoce =
    regola.registra &&
    !regola.soloAscolto &&
    !regola.voceDallaTrascrizione &&
    consentRecording !== true;
  const trascrizioneData = !senzaVoce && consentMultitrack === true;
  // The joined recording and transcription box stores the transcription text
  // of its own (lib/registration/consents).
  const versioneTrascrizione = testoDellaCasellaUnica(versioneDelTesto)
    ? VERSIONE_TESTO_TRASCRIZIONE_UNICA
    : VERSIONE_TESTO_TRASCRIZIONE;

  // L'ente, quando l'evento lo chiede: la regola del modulo vale anche per chi
  // chiama la rotta direttamente. Ruolo e tipo di ente restano facoltativi.
  if (event.requireOrganization && !organization?.trim()) {
    throw new ValidationError('Validation failed', [{ path: ['organization'], message: 'registration.errors.organizationRequired' }]);
  }

  // Il questionario dell'iscrizione: le risposte arrivano con il modulo e si
  // salvano con l'iscrizione. Se e' obbligatorio, senza risposte l'iscrizione
  // non si completa; altrimenti chi non risponde si iscrive lo stesso.
  const questionario = await valutaQuestionario(event.id, parsed.data.questionnaireAnswers);

  const emailHash = hashEmail(email);
  const encryptedEmail = encryptPII(email);
  const accessToken = nanoid(24);
  // Iscrizione non aperta (l'evento e' solo su invito, o lo dice il sito): si
  // iscrive solo chi e' fra gli invitati dell'evento
  // (lib/events/registration-access), e il link personale lo consegna solo
  // l'email (lib/events/registration-link).
  const soloInvitati = !publicRegistrationFor(event, settings.publicRegistrationEnabled);
  // Solo su invito l'errore sul questionario arriva a tutti allo stesso punto:
  // dopo il controllo degli inviti direbbe chi e' invitato. Con l'iscrizione
  // aperta arriva dopo il controllo del doppione, che ha la precedenza: chi e'
  // gia' iscritto riceve «gia' iscritto» e il link di nuovo.
  if (soloInvitati && questionario.errore) throw questionario.errore;

  const esito: EsitoIscrizione = await iscriviNellaTransazione(questionario.risposte !== null, () => prisma.$transaction(async (tx) => {
    // Check for duplicates inside transaction
    const existing = await tx.registration.findUnique({
      where: { eventId_emailHash: { eventId: event.id, emailHash } },
      select: { id: true, accessToken: true, locale: true },
    });
    if (existing) {
      // Solo su invito si risponde come a tutti gli altri e il link torna
      // nella casella dell'iscritto: «gia' iscritto» direbbe a chiunque che
      // quell'indirizzo e' fra gli invitati.
      if (soloInvitati) return { tipo: 'esistente', registrazione: existing };
      throw new AlreadyRegisteredError();
    }

    if (soloInvitati && !(await isInvited(tx, event.id, email))) {
      return { tipo: 'nonInvitato' };
    }
    if (questionario.errore) throw questionario.errore;

    // Dove la rubrica non si propone, l'iscrizione non la scrive: nessuna voce
    // nuova e nessun aggiornamento di una voce che esiste gia'. Chi ha gia' una
    // voce resta legato a quella: le email dell'evento portano il link per
    // uscire dalla rubrica (lib/persons/opt-out-link).
    //
    // Il modulo non prova di chi sia l'indirizzo: dopo un ritiro o con inviti
    // fermati la spunta non vale, e aspetta una conferma
    // (lib/persons/spunta-in-attesa).
    const spuntaSospesa =
      (inRubrica || comunicazioniFuture) && (await indirizzoFermato(tx, emailHash));
    const personId = proposta
      ? await upsertPersonOnRegistration(tx, {
          emailHash,
          email: encryptedEmail,
          displayName,
          organization: organization || null,
          organizationRole: organizationRole || null,
          organizationType: organizationType || null,
          optedIn: inRubrica && !spuntaSospesa,
        })
      : ((await tx.person.findUnique({ where: { emailHash }, select: { id: true } }))?.id ?? null);

    const reg = await tx.registration.create({
      data: {
        eventId: event.id,
        displayName: encryptPII(displayName),
        email: encryptedEmail,
        emailHash,
        organization: organization || null,
        organizationRole: organizationRole || null,
        organizationType: organizationType || null,
        consentGiven,
        consentTimestamp: new Date(),
        // The documents the box cited when it was ticked (lib/settings/document-versions).
        privacyPolicyVersion: versioniAccettate?.privacyPolicyVersion ?? null,
        termsVersion: versioniAccettate?.termsVersion ?? null,
        consentRecording: richiesti.registrazione ? (consentRecording ?? false) : null,
        consentRecordingDestination: destinazioneLetta,
        consentRecordingVersion: versioneDelTesto,
        consentMultitrack: richiesti.tracce ? trascrizioneData : null,
        consentMultitrackVersion: richiesti.tracce && trascrizioneData ? versioneTrascrizione : null,
        consentPublication: colonnaPubblicazione,
        consentFutureCommunications: comunicazioniFuture && !spuntaSospesa,
        addressBookPending: inRubrica && spuntaSospesa,
        locale: pageLocale,
        accessToken,
        personId,
      },
    });

    if (questionario.risposte) {
      await writeResponse(tx, {
        questionnaire: questionario.risposte.questionario,
        registrationId: reg.id,
        guestId: null,
        // La risposta e' legata all'iscrizione, che ha nome e indirizzo
        // cifrati: qui non si ripetono in chiaro.
        respondentName: null,
        respondentEmailHash: emailHash,
        answers: questionario.risposte.valide,
      });
    }

    // GDPR audit: record consent
    await tx.gdprAuditLog.create({
      data: {
        eventId: event.id,
        action: 'CONSENT_RECORDED',
        recordCount: 1,
        details: JSON.stringify({
          consentGiven: true,
          consentRecording: richiesti.registrazione ? (consentRecording ?? false) : null,
          consentRecordingDestination: destinazioneLetta,
          consentRecordingVersion: versioneDelTesto,
          // Il fatto lato server: la regola dell'evento chiedeva o no il
          // consenso alla registrazione (altrimenti l'iscrizione informa).
          recordingConsentRequired: richiesti.registrazione,
          // Il consenso e' libero: non e' mai una condizione per iscriversi.
          recordingConsentOptional: richiesti.registrazione,
          consentMultitrack: richiesti.tracce ? trascrizioneData : null,
          consentMultitrackVersion: richiesti.tracce && trascrizioneData ? versioneTrascrizione : null,
          consentPublication: colonnaPubblicazione,
          consentFutureCommunications: comunicazioniFuture && !spuntaSospesa,
          consentAddressBook: inRubrica && !spuntaSospesa,
          addressBookPending: inRubrica && spuntaSospesa,
        }),
      },
    });

    const consensi: CambioDiConsenso[] = [
      ...(reg.consentRecording === true ? [{ consent: 'recording' as const, given: true }] : []),
      ...(reg.consentMultitrack === true ? [{ consent: 'transcription' as const, given: true }] : []),
      ...(reg.consentPublication === true ? [{ consent: 'publication' as const, given: true }] : []),
      ...(reg.consentFutureCommunications
        ? [{ consent: 'futureCommunications' as const, given: true }]
        : []),
    ];
    return { tipo: 'nuova', registrazione: reg, consensi, consentTimestamp: reg.consentTimestamp };
  }));

  const baseUrl = getPublicEnv('NEXT_PUBLIC_APP_URL');

  // The receipt of the consents given with a new registration, to the address
  // it holds (lib/email/consent-receipt). A box left empty changes nothing.
  if (esito.tipo === 'nuova') {
    await ricevutaAlTitolare(
      { registrationId: esito.registrazione.id, email },
      {
        locale: pageLocale,
        event: { id: event.id, title: event.title, timezone: event.timezone },
        at: esito.consentTimestamp,
        changes: esito.consensi,
      },
    );
  }

  if (soloInvitati) {
    // Stessa risposta che l'indirizzo sia invitato, gia' iscritto o nessuno
    // dei due, come per il rinvio del link (registrations/resend): niente
    // token, niente link, niente cookie. Chi ha compilato il modulo non ha
    // provato di possedere l'indirizzo; chi apre l'email si'.
    if (esito.tipo !== 'nonInvitato') {
      const { registrazione } = esito;
      // Chi era gia' iscritto riceve il link nella lingua dell'iscrizione,
      // come dal rinvio: chi conosce un indirizzo non ne cambia la lingua.
      const locale =
        esito.tipo === 'esistente'
          ? (linguaPagina(registrazione.locale) ?? pageLocale)
          : pageLocale;
      const link = {
        baseUrl,
        slug,
        eventId: event.id,
        accessToken: registrazione.accessToken,
        locale,
      };
      await sendConfirmationEmail({
        registrationId: registrazione.id,
        locale,
        joinUrl: registrationJoinUrl({ ...link, viaEmailEntry: true, bindsIdentity: true }),
        calendarJoinUrl: registrationJoinUrl({ ...link, viaEmailEntry: false }),
        eventPageUrl: localizedUrl(baseUrl, `/events/${slug}`, locale),
      });
    }
    return Response.json(
      { eventSlug: slug, delivery: 'email' },
      { status: 202, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Iscrizione aperta: la transazione ha creato l'iscrizione, oppure ha gia'
  // risposto «gia' iscritto».
  if (esito.tipo !== 'nuova') throw new AlreadyRegisteredError();
  const registration = esito.registrazione;

  const joinUrl = localizedUrl(baseUrl, `/events/${slug}/live?token=${accessToken}`, pageLocale);
  const eventPageUrl = localizedUrl(baseUrl, `/events/${slug}`, pageLocale);
  const link = { baseUrl, slug, eventId: event.id, accessToken, locale: pageLocale };

  // Nell'email il link firmato: aperto da questo browser, prova anche che
  // l'indirizzo e' suo (lib/events/registration-link). La risposta qui sotto
  // resta senza firma: il modulo non prova niente sull'indirizzo.
  await sendConfirmationEmail({
    registrationId: registration.id,
    locale: pageLocale,
    joinUrl: registrationJoinUrl({ ...link, viaEmailEntry: true }),
    calendarJoinUrl: registrationJoinUrl({ ...link, viaEmailEntry: false }),
    eventPageUrl,
  });

  // Per-event access cookie: lets the browser return to /live after losing
  // the `?token=` (refresh, bookmark, back via the event page) without being
  // bounced into the /registration → 409 loop.
  const ttl = eventAccessTtlSeconds(event.endsAt);
  const eventCookie = buildEventAccessSetCookie(
    event.id,
    await signEventAccess(event.id, accessToken, ttl),
    ttl,
  );

  return Response.json(
    {
      id: registration.id,
      // displayName is encrypted at rest; return the plaintext we received
      // so the caller (registration confirmation UI) sees a readable name.
      displayName,
      eventSlug: slug,
      accessToken,
      joinUrl,
    },
    { status: 201, headers: { 'Cache-Control': 'no-store', 'Set-Cookie': eventCookie } },
  );
});

/** Il questionario cambiato a modulo aperto: le risposte non valgono piu'. */
function questionarioCambiato(): ValidationError {
  return new ValidationError('Validation failed', [
    { path: ['questionnaireAnswers'], message: 'registration.errors.questionnaireChanged' },
  ]);
}

/**
 * Le risposte da salvare con l'iscrizione, gia' controllate, oppure l'errore
 * che ferma l'iscrizione: un questionario obbligatorio senza risposte, una
 * domanda obbligatoria senza risposta, o risposte a domande che non ci sono
 * piu' (il questionario e' cambiato mentre il modulo era aperto). Un
 * questionario senza domande non chiede niente.
 */
async function valutaQuestionario(
  eventId: string,
  inviate: QuestionnaireAnswerInput[] | undefined,
): Promise<{
  risposte: { questionario: RenderedQuestionnaire; valide: ReturnType<typeof validateAnswers> } | null;
  errore: ValidationError | null;
}> {
  const nessuno = { risposte: null, errore: null };
  const q = await findEventQuestionnaireByPlacement(eventId, 'PRE_REGISTRATION');
  if (!q || q.items.length === 0) return nessuno;
  const date = (inviate ?? []).filter((r) => !rispostaVuota(r));
  if (date.length === 0) {
    if (!q.required) return nessuno;
    return {
      risposte: null,
      errore: new ValidationError('Validation failed', [
        { path: ['questionnaireAnswers'], message: 'registration.errors.questionnaireRequired' },
      ]),
    };
  }
  try {
    return { risposte: { questionario: q, valide: validateAnswers(q, date) }, errore: null };
  } catch (e) {
    if (!(e instanceof ValidationError)) throw e;
    const problemi = Array.isArray(e.details) ? (e.details as Array<{ message?: string }>) : [];
    const soloMancanti =
      problemi.length > 0 &&
      problemi.every((p) => p.message === 'required answer missing' || p.message === 'required');
    return {
      risposte: null,
      errore: soloMancanti
        ? new ValidationError('Validation failed', [
            {
              path: ['questionnaireAnswers'],
              message: 'registration.errors.questionnaireIncomplete',
            },
          ])
        : questionarioCambiato(),
    };
  }
}

/**
 * L'iscrizione con le risposte: se il questionario cambia fra il controllo e
 * la scrittura (domande sostituite o tolte), il vincolo sulle domande ferma la
 * transazione, e chi si iscrive deve ricaricare la pagina, non vedere un
 * errore generico.
 */
async function iscriviNellaTransazione<T>(conRisposte: boolean, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (conRisposte && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
      throw questionarioCambiato();
    }
    throw e;
  }
}
