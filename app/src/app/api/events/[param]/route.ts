// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { EventFormatClass, Prisma } from '@prisma/client';
import { cookies } from 'next/headers';

import { withErrorHandling, parseJsonBody } from '@/lib/api-handler';
import {
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
  ValidationError,
  AppError,
} from '@/lib/errors';
import { prisma } from '@/lib/db';
import { publishEventStatus, publishFlagsIfChanged } from '@/lib/live-state/publish';
import { LIVE_FLAG_FIELDS } from '@/lib/live-state/pubsub';
import { recordLiveAction, recordLiveActions } from '@/lib/live/actions';
import { reviveStatus } from '@/lib/events/lifecycle';
import { CAMPI_VIDEO_VUOTI, sessioniSenzaFile } from '@/lib/events/recording-fields';
import { domandePubbliche } from '@/lib/events/post-event-sections';
import { isEventPageVisible } from '@/lib/events/visibility';
import { closeOpenSessions } from '@/lib/events/call-sessions';
import { chiudiSondaggiAperti } from '@/lib/events/close-polls';
import { eventTagIds, replaceEventTags, resolveTags, sameTagIds } from '@/lib/events/event-tags';
import { removeFilesOfEventsBeingDeleted } from '@/lib/events/material-files';
import { usablePersonPhotoId } from '@/lib/events/person-photo-store';
import { updateEventSchema } from '@/lib/validation/schemas';
import { resolveLocale, localiseEvent } from '@/lib/utils/locale';
import {
  extractModeratorToken,
  verifyModeratorToken,
  isEventModerator,
  constantTimeEqual,
  resolveGrantForEvent,
} from '@/lib/auth/moderator';
import { sendStaffCalendarUpdates } from '@/lib/email/calendar-invite';
import { sendDateChangeNotifications } from '@/lib/email/notification';
import {
  adminRequestLocale,
  sendGrantModeratorLinks,
  sendPrimaryModeratorLink,
} from '@/lib/email/moderator-link';
import { getSettings } from '@/lib/settings';
import { encryptPIIOrNull, tryDecryptPII } from '@/lib/crypto/pii';
import { calculateEstimates } from '@/lib/estimates';
import { hashJoinPassword } from '@/lib/auth/password';
import { getStaffSession, isEventManager, requireEventManager } from '@/lib/auth/staff-session';
import { changedFields, logAdminAction, moderatorSeatActor } from '@/lib/audit/admin-audit';
import { coerceMatrix, togglesFromMatrix } from '@/lib/utils/permission-matrix';
import { riconciliaTraduzioni } from '@/lib/text-translation/auto';
import { improntaSorgente, testoSorgente } from '@/lib/text-translation/source';
import {
  letturaStatoTesti,
  linguaPrincipale,
  lingueDellEvento,
} from '@/lib/text-translation/stato-lingue';
import { unisciTesti } from '@/lib/text-translation/unione-testi';
import { salaForseAperta, salaGiaAperta } from '@/lib/live/room-open';
import {
  assertEsposizioneConsentita,
  destinazioneDiPartenza,
  erroreDestinazioneNonCoperta,
  pubblicoAllineato,
  puoCambiareDestinazione,
  recuperoAperto,
  type Destinazione,
} from '@/lib/recording/destination';
import { videoDellApp, videoPerTutti } from '@/lib/recording/audience';
import { assertKeepForeverAllowed } from '@/lib/recording/keep-forever';
import { organizzaEvento } from '@/lib/recording/content-access';
import { durataAmmessa } from '@/lib/recording/legacy-retention';
import { assertVideoDellEvento, assertVideoNelloStorage } from '@/lib/storage/recordings';
import { annullaEmailInCoda } from '@/lib/email/outbox';
import { isUuid } from '@/lib/events/event-param';
import { assertGdprTemplateExists } from '@/lib/events/gdpr-template-ref';

export const dynamic = 'force-dynamic';

// ── GET /api/events/[slug|id] — Event detail ────────────────

export const GET = withErrorHandling(async (request, context) => {
  const { param } = await context.params;
  const locale = resolveLocale(request);
  const token = extractModeratorToken(request);
  const byId = isUuid(param);

  const event = await prisma.event.findUnique({
    where: byId ? { id: param } : { slug: param },
    include: {
      _count: { select: { registrations: true } },
      registrations: token
        ? {
            select: {
              id: true,
              displayName: true,
              joinedAt: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
          }
        : false,
    },
  });

  if (!event) throw new NotFoundError('Event');

  const { title, description } = localiseEvent(event, locale);

  // Moderator mode: verify token and return full data. Accetta anche i
  // co-moderatori (EventModerator role=MODERATOR): PUT/DELETE già li ammettono
  // via verifyModeratorToken, quindi negargli la vista sarebbe incoerente.
  // I campi del SOLO primario (magic link irrevocabile + email owner) però
  // non escono mai verso un co-moderatore: un co-mod col token primario
  // scalerebbe a owner in modo che la revoca non può più recuperare.
  const isPrimaryModerator =
    !!token && constantTimeEqual(event.moderatorToken, token);
  if (token && (isPrimaryModerator || (await isEventModerator(event, token)))) {
    return Response.json({
      id: event.id,
      slug: event.slug,
      title,
      titleAll: event.title,
      description,
      descriptionAll: event.description,
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt.toISOString(),
      timezone: event.timezone,
      maxParticipants: event.maxParticipants,
      registrationCount: event._count.registrations,
      qaEnabled: event.qaEnabled,
      chatEnabled: event.chatEnabled,
      recordingEnabled: event.recordingEnabled,
      autoStartRecording: event.autoStartRecording,
      participantsCanUnmute: event.participantsCanUnmute,
      participantsCanStartVideo: event.participantsCanStartVideo,
      participantsCanShareScreen: event.participantsCanShareScreen,
      status: event.status,
      // La rotta dell'app, che firma il file per chi lo puo' vedere, mai
      // l'indirizzo dello storage (lib/recording/audience).
      recordingUrl: event.recordingUrl ? videoDellApp(event.slug) : null,
      tempRecordingUrl: event.tempRecordingUrl,
      tempRecordingStartedAt: event.tempRecordingStartedAt?.toISOString() ?? null,
      recordingPublished: event.recordingPublished,
      recordingPublishedAt: event.recordingPublishedAt?.toISOString() ?? null,
      recordingFileSize: event.recordingFileSize ? Number(event.recordingFileSize) : null,
      recordingDuration: event.recordingDuration,
      recordingDeleteAfterDays: event.recordingDeleteAfterDays,
      legacyRecordingRetention: event.legacyRecordingRetention,
      postEventPublic: event.postEventPublic,
      postEventPublicUntil: event.postEventPublicUntil?.toISOString() ?? null,
      postEventShowQA: event.postEventShowQA,
      postEventShowMaterials: event.postEventShowMaterials,
      postEventShowPolls: event.postEventShowPolls,
      postEventShowFeedback: event.postEventShowFeedback,
      postEventShowRecap: event.postEventShowRecap,
    postEventShowWordCloud: event.postEventShowWordCloud,
      postEventEmailEnabled: event.postEventEmailEnabled,
      feedbackEnabled: event.feedbackEnabled,
      recordingConsentText: event.recordingConsentText,
      audienceAnonymous: event.audienceAnonymous,
      participantListVisible: event.participantListVisible,
      nicknamesEnabled: event.nicknamesEnabled,
      hostsAlwaysRecorded: event.hostsAlwaysRecorded,
      recordingDestination: event.recordingDestination,
      offerAddressBook: event.offerAddressBook,
      // Al co-moderatore torna il SUO token (valido su tutte le route che
      // già lo ammettono), mai quello del primario.
      moderatorToken: isPrimaryModerator ? event.moderatorToken : token,
      moderatorName: event.moderatorName,
      moderatorEmail: isPrimaryModerator
        ? tryDecryptPII(event.moderatorEmail)
        : null,
      jitsiRoomName: event.jitsiRoomName,
      dataRetentionDays: event.dataRetentionDays,
      privacyPolicyUrl: event.privacyPolicyUrl,
      speakersInfo: event.speakersInfo,
      organizerName: event.organizerName,
      imageUrl: event.imageUrl,
      waitingRoomAudioUrl: event.waitingRoomAudioUrl,
      createdAt: event.createdAt.toISOString(),
      registrations: event.registrations
        ? event.registrations.map((r) => ({
            id: r.id,
            displayName: tryDecryptPII(r.displayName) ?? r.displayName,
            joinedAt: r.joinedAt,
            createdAt: r.createdAt,
          }))
        : event.registrations,
    });
  }

  // La lettura pubblica segue la pagina: un evento senza pagina (bozza, archivio,
  // concluso con la pagina privata o la finestra scaduta) qui non esiste.
  if (!isEventPageVisible(event)) throw new NotFoundError('Event');

  // Come la pagina della sala: una registrazione riservata non si offre a chi
  // legge questa risposta pubblica.
  const recuperoInDiretta = recuperoAperto(event);

  return Response.json({
    id: event.id,
    slug: event.slug,
    title,
    description,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    timezone: event.timezone,
    maxParticipants: event.maxParticipants,
    registrationCount: event._count.registrations,
    qaEnabled: event.qaEnabled,
    chatEnabled: event.chatEnabled,
    recordingEnabled: event.recordingEnabled,
    autoStartRecording: event.autoStartRecording,
    participantsCanUnmute: event.participantsCanUnmute,
    participantsCanStartVideo: event.participantsCanStartVideo,
    participantsCanShareScreen: event.participantsCanShareScreen,
    status: event.status,
    // Risposta in cache condivisa: il video solo se pubblicato per tutti e dentro
    // la finestra post-evento; una registrazione riservata agli iscritti passa
    // dalla pagina e dal player, che riconoscono l'iscritto (lib/recording/audience).
    recordingUrl: videoPerTutti(event),
    tempRecordingUrl: recuperoInDiretta ? event.tempRecordingUrl : null,
    tempRecordingStartedAt: recuperoInDiretta ? event.tempRecordingStartedAt?.toISOString() ?? null : null,
    postEventPublic: event.postEventPublic,
    // Il valore efficace, non l'interruttore: con la registrazione riservata le
    // domande non si pubblicano, qualunque sia la scelta salvata.
    postEventShowQA: domandePubbliche(event),
    postEventShowMaterials: event.postEventShowMaterials,
    postEventShowPolls: event.postEventShowPolls,
    postEventShowFeedback: event.postEventShowFeedback,
    postEventShowRecap: event.postEventShowRecap,
    postEventShowWordCloud: event.postEventShowWordCloud,
    postEventEmailEnabled: event.postEventEmailEnabled,
  }, {
    headers: {
      'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
    },
  });
});

// ── PUT /api/events/[id] — Update event (moderator only) ────

export const PUT = withErrorHandling(async (request, context) => {
  const { param: eventId } = await context.params;

  if (!isUuid(eventId)) {
    throw new AppError('Event ID must be a UUID', 400, 'BAD_REQUEST');
  }

  const token = extractModeratorToken(request);
  if (!token) throw new UnauthorizedError('Moderator token required');

  const event = await verifyModeratorToken(eventId, token);
  if (!event) throw new ForbiddenError('Invalid moderator token or event not found');

  const body = await parseJsonBody(request);
  const parsed = updateEventSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError('Validation failed', parsed.error.issues.map((i) => ({ path: i.path, message: i.message })));
  }

  const data = parsed.data;

  // L'indirizzo del moderatore principale lo cambia solo il principale: a quel
  // cambio parte l'email con il suo link, che non scade e non si revoca. Un
  // co-moderatore potrebbe altrimenti farselo spedire a un indirizzo suo e
  // restare gestore dopo la revoca. Il wizard di un co-moderatore rimanda il
  // campo vuoto (la GET non glielo mostra): si ignora, non si rifiuta.
  const isPrimaryModerator = constantTimeEqual(event.moderatorToken, token);
  if (!isPrimaryModerator) {
    delete (data as Record<string, unknown>).moderatorEmail;
  }

  // Chi partecipa lo decide lo staff dell'evento, come l'elenco degli invitati
  // a cui si lega: un link di conduzione (condiviso, inoltrato, o di un
  // co-moderatore) non apre ne' chiude l'iscrizione.
  if (data.accessMode !== undefined && data.accessMode !== event.accessMode) {
    await soloStaffDellEvento(eventId, 'Only the event staff can change who can take part');
  }

  // Tenere chi conduce nella registrazione e' una dichiarazione di chi organizza
  // e toglie agli altri la scelta: un link di conduzione non la cambia.
  if (
    data.hostsAlwaysRecorded !== undefined &&
    data.hostsAlwaysRecorded !== event.hostsAlwaysRecorded
  ) {
    await soloStaffDellEvento(eventId, 'Only the event staff can change who is always recorded');
  }

  // Se il modulo propone la rubrica decide quali dati si raccolgono: come chi
  // partecipa, non lo cambia un link di conduzione.
  if (data.offerAddressBook !== undefined && data.offerAddressBook !== event.offerAddressBook) {
    await soloStaffDellEvento(eventId, 'Only the event staff can change what the registration form offers');
  }

  // Dove va il video e' cio' a cui acconsente chi spunta la casella: lo dichiara
  // chi organizza, e un cambio che lib/recording/destination non ammette si
  // rifiuta (togliere una destinazione dichiarata, allargarla dopo la sala).
  // Il wizard aperto con un link di conduzione non manda il campo.
  const destinazioneChiesta = data.recordingDestination;
  if (destinazioneChiesta !== undefined && destinazioneChiesta !== event.recordingDestination) {
    await soloStaffDellEvento(eventId, 'Only the event staff can change where the recording goes');
    if (
      !puoCambiareDestinazione(
        event.recordingDestination,
        destinazioneChiesta,
        await salaGiaAperta(event),
      )
    ) {
      throw erroreDestinazioneNonCoperta();
    }
  }

  // Quale video mostra l'evento lo decide lo staff, come la destinazione: si carica
  // dalla gestione della registrazione. Un link di conduzione puo' solo rimandare
  // l'indirizzo che c'e' gia'.
  if (data.recordingUrl && data.recordingUrl !== event.recordingUrl) {
    await soloStaffDellEvento(eventId, 'Only the event staff can attach a recording');
  }

  // Quanto dura la registrazione lo decide chi organizza l'evento, come la sua
  // cancellazione: il link principale di conduzione, o una sessione dello staff
  // che organizza l'evento. Un co-moderatore, o l'admin che non lo organizza,
  // no (lib/recording/content-access). Il wizard la manda solo se cambiata.
  if (
    data.recordingDeleteAfterDays !== undefined &&
    data.recordingDeleteAfterDays !== event.recordingDeleteAfterDays &&
    !isPrimaryModerator
  ) {
    const staff = await getStaffSession(await cookies());
    if (!staff || !(await organizzaEvento(staff, eventId))) {
      throw new ForbiddenError('Only the event organizers can change how long the recording is kept');
    }
  }
  // Negli eventi nati prima che la registrazione si separasse dai dati si era
  // detto che il video non pubblicato se ne va con i dati: finche' non e'
  // pubblicato la durata si accorcia, non si toglie ne' si allunga
  // (lib/recording/legacy-retention). La pulizia tiene comunque la promessa.
  if (
    data.recordingDeleteAfterDays !== undefined &&
    data.recordingDeleteAfterDays !== event.recordingDeleteAfterDays &&
    !durataAmmessa(
      {
        legacyRecordingRetention: event.legacyRecordingRetention,
        recordingPublished:
          data.recordingUrl === null ? false : (data.recordingPublished ?? event.recordingPublished),
        dataRetentionDays: data.dataRetentionDays ?? event.dataRetentionDays,
      },
      data.recordingDeleteAfterDays
    )
  ) {
    throw new AppError(
      'An unpublished recording of this event goes with the participants\' data: its period can only be shortened',
      422,
      'RECORDING_RETENTION_LEGACY'
    );
  }
  // "No deletion" only where the instance allows it, and only when it is a
  // change: an event that already has it saves its other fields.
  await assertKeepForeverAllowed(data.recordingDeleteAfterDays, event.recordingDeleteAfterDays);

  // Le etichette le manda il wizard a ogni salvataggio, l'elenco intero: si
  // scrivono solo se sono cambiate, e le cambia lo staff che gestisce
  // l'evento, come chi partecipa (un link di conduzione no). Una modifica
  // parziale (la sala, un flag) non le manda e non le tocca.
  let nuoveEtichette: Array<{ id: string; slug: string }> | null = null;
  if (data.tagSlugs !== undefined) {
    const nuove = await resolveTags(prisma, data.tagSlugs);
    const ids = nuove.map((tag) => tag.id);
    if (!sameTagIds(ids, await eventTagIds(prisma, eventId))) {
      await soloStaffDellEvento(eventId, 'Only the event staff can change the tags');
      nuoveEtichette = nuove;
    }
  }
  const tagIds = nuoveEtichette?.map((tag) => tag.id) ?? null;

  // An unknown GDPR template is a field error.
  await assertGdprTemplateExists(data.gdprTemplateId);

  // Il catalogo (lib/events/catalog) lo corregge lo staff dell'evento, come le
  // etichette, anche a evento concluso: le statistiche sono degli eventi
  // passati. Il wizard lo manda solo se cambiato. Un modello nuovo si verifica e
  // se ne fotografa il nome; togliere il modello toglie anche il nome, anche
  // quello di un modello cancellato (il riferimento e' gia' vuoto).
  const catalogo: CatalogoDaScrivere = {};
  const togliNome =
    data.templateId === null && event.templateId === null && event.templateName !== null;
  if (data.templateId !== undefined && (data.templateId !== event.templateId || togliNome)) {
    await soloStaffDellEvento(eventId, 'Only the event staff can change the event catalog');
    const modello = data.templateId
      ? await prisma.eventTemplate.findUnique({
          where: { id: data.templateId },
          select: { id: true, name: true },
        })
      : null;
    if (data.templateId && !modello) {
      throw new ValidationError('Validation failed', [
        { path: ['templateId'], message: 'Unknown event template' },
      ]);
    }
    catalogo.templateId = modello?.id ?? null;
    catalogo.templateName = modello?.name ?? null;
  }
  if (data.formatClass !== undefined && data.formatClass !== event.formatClass) {
    await soloStaffDellEvento(eventId, 'Only the event staff can change the event catalog');
    catalogo.formatClass = data.formatClass;
  }

  // Guard against the illusion of post-event configurability. These flags govern
  // LIVE capture — once an event is ENDED/ARCHIVED nothing can be captured
  // retroactively, so writing them does nothing but mislead. Strip them from a
  // pure post-event edit (one that isn't reviving the event via a lifecycle
  // change) and report them back so the UI can warn. NOTE: AI flags
  // (aiTranscript/Summary/Translation/Dubbing), recordingPublished and the
  // postEvent* display toggles are deliberately NOT here — those ARE legitimate
  // post-event controls (jobs run on the already-stored recording).
  // NB: retainParticipantTracks is intentionally NOT here. Despite being a
  // capture-adjacent flag, it's read LIVE by cron/multitrack-purge to decide
  // whether per-participant audio is purged right after transcription (false)
  // or held until retention (true) — so an admin must stay able to flip it to
  // false on an ENDED event to force a GDPR minimization. Stripping it would
  // make already-captured PII *harder* to delete.
  const CREATION_ONLY_FIELDS = [
    'recordingEnabled',
    'autoStartRecording',
    'whiteboardEnabled',
    'multitrackRecordingEnabled',
    'waitingRoomEngine',
    'videoQuality',
  ] as const;
  const isTerminalStatus = event.status === 'ENDED' || event.status === 'ARCHIVED';
  // Reviving an ENDED event: if the moderator pushes endsAt into the
  // future we flip the status back to PUBLISHED or LIVE instead of
  // leaving the row stuck in ENDED. Without this the call happens to
  // be terminated permanently from a single timing mistake — which
  // is what happened on a dry-run before a real event.
  const revivedStatus = reviveStatus({
    currentStatus: event.status,
    currentStartsAt: event.startsAt,
    newEndsAt: data.endsAt !== undefined ? new Date(data.endsAt) : undefined,
    newStartsAt: data.startsAt !== undefined ? new Date(data.startsAt) : undefined,
    statusExplicitlySet: data.status !== undefined,
    now: new Date(),
  });
  // Uno stato nuovo o una riapertura rimettono in gioco la cattura: i suoi campi
  // restano. Conta cio' che la richiesta fa davvero all'evento: il wizard manda
  // sempre le date, una data corretta che resta nel passato non riapre niente, e
  // un evento chiuso prima della fine riapre anche a date uguali.
  const isLifecycleEdit =
    (data.status !== undefined && data.status !== event.status) || revivedStatus !== null;
  const ignoredCreationOnlyFields: string[] = [];
  // La registrazione decide il consenso chiesto a chi entra e
  // il blocco dei mezzi che la sala accende al primo ingresso
  // (mod_pa_media_lock): a sala aperta non si cambiano. Chi e' gia' dentro
  // non ha dato il consenso a una registrazione accesa dopo, e chi entra dopo
  // avrebbe un token che il bridge non fa rispettare.
  // Anche il pubblico anonimo: cambiarlo a sala aperta accosterebbe gli
  // pseudonimi ai nomi (stesso posto, stesso colore in chat).
  // L'elenco dei partecipanti vale da quando la sala si monta: a sala aperta
  // cambierebbe solo per chi entra dopo.
  // Anche i nickname: spegnerli a sala aperta toglierebbe la scelta a chi
  // entra dopo, e accenderli la darebbe a meta' della sala.
  // Anche chi conduce sempre nella registrazione: a sala aperta chi ha gia' detto
  // no ci entrerebbe al primo rientro, e chi ha letto l'avviso ne uscirebbe.
  // Anche la destinazione, che la sala mostra nel testo della casella: il suo
  // allargamento si e' gia' fermato qui sopra, resta la restrizione.
  const CAMPI_DELLA_SALA = [
    'recordingDestination',
    'recordingEnabled',
    'audienceAnonymous',
    'participantListVisible',
    'nicknamesEnabled',
    'hostsAlwaysRecorded',
  ] as const;
  const cambiaRegime = CAMPI_DELLA_SALA.some(
    (campo) => data[campo] !== undefined && data[campo] !== event[campo],
  );
  if (cambiaRegime && (await salaForseAperta(event))) {
    for (const campo of CAMPI_DELLA_SALA) {
      if (data[campo] !== undefined && data[campo] !== event[campo]) {
        ignoredCreationOnlyFields.push(campo);
        delete (data as Record<string, unknown>)[campo];
      }
    }
  }
  if (isTerminalStatus && !isLifecycleEdit) {
    for (const field of CREATION_ONLY_FIELDS) {
      if (data[field] !== undefined) {
        ignoredCreationOnlyFields.push(field);
        delete (data as Record<string, unknown>)[field];
      }
    }
  }

  // Lo stato che la richiesta scrive, dopo i campi tolti qui sopra. La guardia
  // confronta prima e dopo, quindi una modifica che non espone di piu' passa: la
  // chiusura dell'evento, un salvataggio dal wizard.
  const destinazionePrima = event.recordingDestination ?? null;
  const fileNuovo =
    !!data.recordingUrl &&
    data.recordingUrl !== event.recordingUrl &&
    !(await salaGiaAperta(event));
  // Da quando, al piu' presto, conta la durata della registrazione non
  // pubblicata (Event.recordingRetentionFrom): da adesso se la si sceglie, se
  // si toglie la pubblicazione (anche togliendo il video pubblicato) o se si
  // aggancia un file nuovo. Nessuna di queste
  // scelte, su un evento finito da tempo, cancella la registrazione al giro
  // dopo della pulizia.
  // On events created before the rule, choosing the period of a video that is
  // not published does not move the start: the promise counts from the end of
  // the event, and a period chosen now would lengthen it
  // (lib/recording/legacy-retention). A published video counts like any other,
  // so a period chosen for one published long ago starts now. An unpublication
  // or a new file moves it, as on every event.
  const pubblicatoDopo =
    data.recordingUrl === null ? false : (data.recordingPublished ?? event.recordingPublished);
  const durataDaAdesso =
    (data.recordingDeleteAfterDays !== undefined &&
      data.recordingDeleteAfterDays !== event.recordingDeleteAfterDays &&
      !(event.legacyRecordingRetention && !pubblicatoDopo)) ||
    ((data.recordingPublished === false || data.recordingUrl === null) && event.recordingPublished) ||
    (!!data.recordingUrl && data.recordingUrl !== event.recordingUrl);
  const destinazioneDopo: Destinazione =
    data.recordingDestination ??
    destinazioneDiPartenza(event, data.recordingEnabled === true || fileNuovo);
  const pubblicoDopo = pubblicoAllineato(
    destinazionePrima,
    destinazioneDopo,
    data.recordingAudience,
    event.recordingAudience,
  );
  assertVideoNelloStorage(destinazioneDopo, event.recordingUrl, data.recordingUrl);
  // Un file del nostro storage si aggancia solo se e' di questo evento: l'app
  // firma l'indirizzo per chi vede il video (lib/storage/recordings).
  if (data.recordingUrl && data.recordingUrl !== event.recordingUrl) {
    await assertVideoDellEvento(eventId, data.recordingUrl);
  }
  assertEsposizioneConsentita(event, {
    recordingDestination: destinazioneDopo,
    recordingAudience: pubblicoDopo,
    recordingPublished:
      data.recordingUrl === null
        ? false
        : (data.recordingPublished ?? event.recordingPublished),
    transcriptPublished: data.transcriptPublished ?? event.transcriptPublished,
    youtubeUrl: data.youtubeUrl !== undefined ? data.youtubeUrl : event.youtubeUrl,
    tempRecordingUrl:
      data.tempRecordingUrl !== undefined ? data.tempRecordingUrl : event.tempRecordingUrl,
  });

  // La foto dell'organizzatore principale: una che non c'e' piu' (o di un
  // altro evento) si lascia cadere, senza rifiutare il resto della modifica.
  // Una foto nuova, che nessuno usa ancora, la aggancia solo lo staff
  // dell'evento (lo carica solo lo staff): con il solo link di conduzione si
  // tiene la foto che l'evento ha gia'.
  const fotoPrincipale = await usablePersonPhotoId(
    data.moderatorPhotoId,
    eventId,
    data.moderatorPhotoId && (await isEventManager(await cookies(), eventId)) ? 'staff' : 'link'
  );

  const dateChanged =
    (data.startsAt !== undefined && new Date(data.startsAt).getTime() !== event.startsAt.getTime()) ||
    (data.endsAt !== undefined && new Date(data.endsAt).getTime() !== event.endsAt.getTime());

  // Recompute the capacity estimate snapshot when any input that feeds
  // into it changed. Skipped if none of these fields were touched — we
  // don't want an idempotent update (e.g. toggling only `status`) to
  // rewrite the pre-event estimate that autoscalers already read.
  const capacityInputsTouched =
    data.maxParticipants !== undefined ||
    data.startsAt !== undefined ||
    data.endsAt !== undefined ||
    data.recordingEnabled !== undefined ||
    data.participantsCanUnmute !== undefined ||
    data.participantsCanStartVideo !== undefined ||
    data.participantsCanShareScreen !== undefined ||
    data.expectedSenderRatioPct !== undefined;

  const nextCapacityEstimate = capacityInputsTouched
    ? {
        ...calculateEstimates({
          maxParticipants: data.maxParticipants ?? event.maxParticipants,
          startsAt:
            data.startsAt ?? event.startsAt.toISOString(),
          endsAt: data.endsAt ?? event.endsAt.toISOString(),
          recordingEnabled:
            data.recordingEnabled ?? event.recordingEnabled,
          participantsCanUnmute:
            data.participantsCanUnmute ?? event.participantsCanUnmute,
          participantsCanStartVideo:
            data.participantsCanStartVideo ?? event.participantsCanStartVideo,
          participantsCanShareScreen:
            data.participantsCanShareScreen ?? event.participantsCanShareScreen,
          // La quota di chi parla dell'evento, come alla creazione: senza, i
          // ponti si stimerebbero sulla quota predefinita.
          expectedSenderRatioPct:
            data.expectedSenderRatioPct !== undefined
              ? data.expectedSenderRatioPct
              : event.expectedSenderRatioPct,
        }),
        computedAt: new Date().toISOString(),
      }
    : undefined;

  // Permission matrix (mirrors the POST/create path): when the client sends a
  // matrix, it is the source of truth — persist it AND re-derive the legacy
  // boolean toggles from it so the two representations never drift. When no
  // matrix is sent, fall back to whatever individual booleans the caller
  // supplied (partial updates from non-wizard callers keep working).
  const matrixUpdate = data.permissionMatrix ? coerceMatrix(data.permissionMatrix) : null;
  const avToggles = matrixUpdate
    ? togglesFromMatrix(matrixUpdate)
    : {
        qaEnabled: data.qaEnabled,
        chatEnabled: data.chatEnabled,
        participantsCanUnmute: data.participantsCanUnmute,
        participantsCanStartVideo: data.participantsCanStartVideo,
        participantsCanShareScreen: data.participantsCanShareScreen,
      };

  // Titolo e descrizione, con lo stato di ogni lingua (lib/text-translation/
  // unione-testi). Con `textEdits` (il wizard) delle lingue non toccate resta
  // il testo salvato: lo si rilegge a riga bloccata, nella transazione della
  // scrittura, perche' una traduzione consegnata intanto non si perda. Senza,
  // il testo inviato vale per tutte le lingue, come sempre.
  const conTesti = data.title !== undefined || data.description !== undefined;
  const impostazioniTesti = conTesti ? await getSettings() : null;
  const principale = linguaPrincipale(impostazioniTesti);
  const testiDaScrivere = (salvato: {
    title: unknown;
    description: unknown;
    textLocaleState: unknown;
    aiTargetLocales: string | null;
  }) => {
    const toccate = data.textEdits?.touched ?? null;
    // Le lingue tolte dalle lingue dell'evento con questo salvataggio (un
    // evento che non ne aveva scelte aveva quelle predefinite del sito):
    // perdono il testo solo quelle che il modulo dice toccate (unisciTesti).
    const predefinite = impostazioniTesti?.aiDefaultTargetLocales;
    const prima = lingueDellEvento(salvato.aiTargetLocales, predefinite);
    const dopo =
      data.aiTargetLocales === undefined
        ? prima
        : lingueDellEvento(data.aiTargetLocales, predefinite);
    const titoloPrincipale =
      data.title !== undefined ? (data.title as Record<string, string>) : salvato.title;
    const descrizionePrincipale =
      data.description !== undefined
        ? (data.description as Record<string, string>)
        : salvato.description;
    const testi = unisciTesti({
      principale,
      salvati: {
        title: salvato.title,
        description: salvato.description,
        stato: letturaStatoTesti(salvato.textLocaleState),
      },
      inviati: { title: data.title, description: data.description },
      toccate,
      lingueTolte: prima.filter((l) => !dopo.includes(l)),
      impronta: improntaSorgente(
        testoSorgente(
          principale,
          titoloPrincipale as Record<string, string> | null,
          descrizionePrincipale as Record<string, string> | null,
        ),
      ),
      improntaPrecedente: improntaSorgente(
        testoSorgente(
          principale,
          salvato.title as Record<string, string> | null,
          salvato.description as Record<string, string> | null,
        ),
      ),
      ora: new Date(),
    });
    return {
      title: testi.title,
      description: testi.description,
      textLocaleState: testi.stato as unknown as Prisma.InputJsonValue,
    };
  };
  const conUnione = conTesti && data.textEdits !== undefined;

  const updateArgs = {
    where: { id: eventId },
    data: {
      ...(conTesti && !conUnione && testiDaScrivere(event)),
      ...(revivedStatus && { status: revivedStatus }),
      ...(matrixUpdate && { permissionMatrix: matrixUpdate }),
      ...(data.startsAt !== undefined && {
        startsAt: new Date(data.startsAt),
      }),
      ...(data.endsAt !== undefined && { endsAt: new Date(data.endsAt) }),
      ...(data.expectedSenderRatioPct !== undefined && {
        expectedSenderRatioPct: data.expectedSenderRatioPct,
      }),
      ...(data.gracePeriodMinutes !== undefined && {
        gracePeriodMinutes: data.gracePeriodMinutes,
      }),
      ...(data.timezone !== undefined && { timezone: data.timezone }),
      ...(data.maxParticipants !== undefined && {
        maxParticipants: data.maxParticipants,
      }),
      ...(avToggles.qaEnabled !== undefined && { qaEnabled: avToggles.qaEnabled }),
      ...(avToggles.chatEnabled !== undefined && {
        chatEnabled: avToggles.chatEnabled,
      }),
      ...(data.recordingEnabled !== undefined && {
        recordingEnabled: data.recordingEnabled,
      }),
      // L'avvio automatico si puo' solo spegnere: la registrazione la avvia
      // chi conduce con REC (un evento salvato prima lo tiene finche' non lo
      // si spegne).
      ...(data.autoStartRecording === false && {
        autoStartRecording: false,
      }),
      ...(avToggles.participantsCanUnmute !== undefined && {
        participantsCanUnmute: avToggles.participantsCanUnmute,
      }),
      ...(avToggles.participantsCanStartVideo !== undefined && {
        participantsCanStartVideo: avToggles.participantsCanStartVideo,
      }),
      ...(avToggles.participantsCanShareScreen !== undefined && {
        participantsCanShareScreen: avToggles.participantsCanShareScreen,
      }),
      ...(data.dataRetentionDays !== undefined && {
        dataRetentionDays: data.dataRetentionDays,
      }),
      ...(data.privacyPolicyUrl !== undefined && {
        privacyPolicyUrl: data.privacyPolicyUrl,
      }),
      // Accettati dallo schema e inviati dai moduli, ma finora mai scritti in
      // modifica. Lo spread condizionato è obbligatorio: le modifiche parziali
      // — un cambio di stato dalla sala, un flag di fine evento — non devono
      // toccare campi che non hanno inviato.
      ...(data.privacyPolicyText !== undefined && {
        privacyPolicyText: data.privacyPolicyText,
      }),
      ...(data.gdprTemplateId !== undefined && {
        gdprTemplateId: data.gdprTemplateId,
      }),
      ...(data.accessMode !== undefined && { accessMode: data.accessMode }),
      ...(data.requireOrganization !== undefined && {
        requireOrganization: data.requireOrganization,
      }),
      ...(data.requireOrganizationRole !== undefined && {
        requireOrganizationRole: data.requireOrganizationRole,
      }),
      ...(data.requireOrganizationType !== undefined && {
        requireOrganizationType: data.requireOrganizationType,
      }),
      ...(data.moderatorName !== undefined && {
        moderatorName: data.moderatorName,
      }),
      ...(data.moderatorEmail !== undefined && {
        moderatorEmail: encryptPIIOrNull(data.moderatorEmail),
      }),
      ...(data.moderatorOrganization !== undefined && {
        moderatorOrganization: data.moderatorOrganization || null,
      }),
      ...(data.moderatorOrganizationLogoUrl !== undefined && {
        moderatorOrganizationLogoUrl: data.moderatorOrganizationLogoUrl || null,
      }),
      ...(data.moderatorPublicListed !== undefined && {
        moderatorPublicListed: data.moderatorPublicListed,
      }),
      ...(fotoPrincipale !== undefined && { moderatorPhotoId: fotoPrincipale }),
      ...(data.speakersInfo !== undefined && { speakersInfo: data.speakersInfo }),
      ...(data.organizerName !== undefined && { organizerName: data.organizerName }),
      ...(data.imageUrl !== undefined && { imageUrl: data.imageUrl }),
      ...(data.waitingRoomAudioUrl !== undefined && { waitingRoomAudioUrl: data.waitingRoomAudioUrl }),
      ...(data.postEventPublic !== undefined && { postEventPublic: data.postEventPublic }),
      ...(data.postEventPublicUntil !== undefined && { postEventPublicUntil: data.postEventPublicUntil ? new Date(data.postEventPublicUntil) : null }),
      ...(data.postEventShowQA !== undefined && { postEventShowQA: data.postEventShowQA }),
      ...(data.postEventShowMaterials !== undefined && { postEventShowMaterials: data.postEventShowMaterials }),
      ...(data.postEventShowPolls !== undefined && { postEventShowPolls: data.postEventShowPolls }),
      ...(data.postEventShowFeedback !== undefined && { postEventShowFeedback: data.postEventShowFeedback }),
      ...(data.postEventShowRecap !== undefined && { postEventShowRecap: data.postEventShowRecap }),
      ...(data.postEventShowWordCloud !== undefined && { postEventShowWordCloud: data.postEventShowWordCloud }),
      ...(data.postEventEmailEnabled !== undefined && { postEventEmailEnabled: data.postEventEmailEnabled }),
      ...(data.recordingNotifyEnabled !== undefined && { recordingNotifyEnabled: data.recordingNotifyEnabled }),
      ...(data.feedbackEnabled !== undefined && { feedbackEnabled: data.feedbackEnabled }),
      ...(data.recordingConsentText !== undefined && { recordingConsentText: data.recordingConsentText }),
      ...(data.audienceAnonymous !== undefined && { audienceAnonymous: data.audienceAnonymous }),
      ...(data.participantListVisible !== undefined && { participantListVisible: data.participantListVisible }),
      ...(data.nicknamesEnabled !== undefined && { nicknamesEnabled: data.nicknamesEnabled }),
      ...(data.hostsAlwaysRecorded !== undefined && { hostsAlwaysRecorded: data.hostsAlwaysRecorded }),
      ...(data.offerAddressBook !== undefined && { offerAddressBook: data.offerAddressBook }),
      ...catalogo,
      ...(destinazioneDopo !== destinazionePrima && { recordingDestination: destinazioneDopo }),
      ...(data.recordingPublished !== undefined && {
        recordingPublished: data.recordingPublished,
        ...(data.recordingPublished ? { recordingPublishedAt: new Date() } : { recordingPublishedAt: null }),
      }),
      ...(data.transcriptPublished !== undefined && { transcriptPublished: data.transcriptPublished }),
      ...(pubblicoDopo !== event.recordingAudience && { recordingAudience: pubblicoDopo }),
      ...(data.recordingDeleteAfterDays !== undefined && { recordingDeleteAfterDays: data.recordingDeleteAfterDays }),
      ...(durataDaAdesso && { recordingRetentionFrom: new Date() }),
      ...(data.recordingUrl !== undefined && { recordingUrl: data.recordingUrl }),
      ...(data.tempRecordingUrl !== undefined && { tempRecordingUrl: data.tempRecordingUrl }),
      ...(data.recordingFileSize !== undefined && { recordingFileSize: data.recordingFileSize }),
      ...(data.recordingDuration !== undefined && { recordingDuration: data.recordingDuration }),
      // Dopo i campi qui sopra, per vincere su di loro: togliere il video toglie
      // anche pubblicazione, peso e durata.
      ...(data.recordingUrl === null && CAMPI_VIDEO_VUOTI),
      ...(data.status !== undefined && { status: data.status }),
      ...(nextCapacityEstimate !== undefined && {
        capacityEstimateJson: nextCapacityEstimate,
      }),
      ...(data.joinPassword !== undefined && {
        joinPasswordHash:
          data.joinPassword.length > 0 ? hashJoinPassword(data.joinPassword) : null,
      }),
      ...(data.youtubeUrl !== undefined && { youtubeUrl: data.youtubeUrl }),
      // The wizard sends the cadence back on every save: without this line the
      // schema accepts it and the update drops it, so editing an event silently
      // wipes its recurrence (docs/architecture/event-journey.md, "Recurrence").
      ...(data.recurrenceRule !== undefined && { recurrenceRule: data.recurrenceRule }),
      ...(data.libraryListed !== undefined && { libraryListed: data.libraryListed }),
      ...(data.coverImageUrl !== undefined && { coverImageUrl: data.coverImageUrl }),
      ...(data.parseTitleKicker !== undefined && {
        parseTitleKicker: data.parseTitleKicker,
      }),
      ...(data.waitingRoomEngine !== undefined && {
        waitingRoomEngine: data.waitingRoomEngine,
      }),
      ...(data.videoQuality !== undefined && {
        videoQuality: data.videoQuality,
      }),
      ...(data.aiTranscriptEnabled !== undefined && {
        aiTranscriptEnabled: data.aiTranscriptEnabled,
      }),
      ...(data.aiSummaryEnabled !== undefined && {
        aiSummaryEnabled: data.aiSummaryEnabled,
      }),
      ...(data.aiTranslationEnabled !== undefined && {
        aiTranslationEnabled: data.aiTranslationEnabled,
      }),
      ...(data.aiDubbingEnabled !== undefined && {
        aiDubbingEnabled: data.aiDubbingEnabled,
      }),
      ...(data.multitrackRecordingEnabled !== undefined && {
        multitrackRecordingEnabled: data.multitrackRecordingEnabled,
      }),
      ...(data.retainParticipantTracks !== undefined && {
        retainParticipantTracks: data.retainParticipantTracks,
      }),
      ...(data.agendaEnabled !== undefined && {
        agendaEnabled: data.agendaEnabled,
      }),
      ...(data.wordCloudEnabled !== undefined && {
        wordCloudEnabled: data.wordCloudEnabled,
      }),
      ...(data.captionsTranscriptEnabled !== undefined && {
        captionsTranscriptEnabled: data.captionsTranscriptEnabled,
      }),
      ...(data.liveCaptionsEnabled !== undefined && {
        liveCaptionsEnabled: data.liveCaptionsEnabled,
      }),
      ...(data.whiteboardEnabled !== undefined && {
        whiteboardEnabled: data.whiteboardEnabled,
      }),
      ...(data.aiTargetLocales !== undefined && {
        aiTargetLocales: data.aiTargetLocales,
      }),
      ...(data.expectedSpeakers !== undefined && {
        expectedSpeakers: data.expectedSpeakers,
      }),
    },
  } satisfies Prisma.EventUpdateArgs;

  // Un evento che lascia LIVE, o che passa da in servizio a concluso o
  // archiviato, chiude le sessioni di chiamata ancora aperte nella stessa
  // transazione del cambio di stato: è così che finisce di solito un evento
  // («Termina per tutti»), e senza questo la sessione resterebbe aperta per
  // sempre e le statistiche riporterebbero la finestra programmata al posto
  // della durata vera. Da ENDED ad ARCHIVED non si chiude «adesso»: le
  // sessioni rimaste aperte su un evento già concluso le ripara il giro del
  // ciclo di vita, con un orario stimato sulla chiusura (lib/events/call-sessions).
  const nextStatus = data.status ?? revivedStatus ?? event.status;
  const closesSessions =
    nextStatus !== event.status &&
    (event.status === 'LIVE' ||
      (!isTerminalStatus && (nextStatus === 'ENDED' || nextStatus === 'ARCHIVED')));
  // Concluso o archiviato da uno stato non terminale: i sondaggi rimasti
  // aperti si chiudono nella stessa transazione (lib/events/close-polls).
  const closesPolls =
    nextStatus !== event.status && !isTerminalStatus && (nextStatus === 'ENDED' || nextStatus === 'ARCHIVED');
  // Il file tolto dall'evento non resta nemmeno sulle sessioni.
  const fileTolto = data.recordingUrl === null ? event.recordingUrl : null;
  const updated =
    closesSessions || closesPolls || tagIds !== null || conUnione || fileTolto
      ? await prisma.$transaction(async (tx) => {
          let argomenti: Prisma.EventUpdateArgs = updateArgs;
          if (conUnione) {
            await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR NO KEY UPDATE`;
            const salvato = await tx.event.findUnique({
              where: { id: eventId },
              select: { title: true, description: true, textLocaleState: true, aiTargetLocales: true },
            });
            if (!salvato) throw new NotFoundError('Event');
            argomenti = { ...updateArgs, data: { ...updateArgs.data, ...testiDaScrivere(salvato) } };
          }
          const aggiornato = await tx.event.update(argomenti);
          if (closesSessions) await closeOpenSessions(tx, [eventId], new Date());
          if (closesPolls) await chiudiSondaggiAperti(tx, [eventId], new Date());
          if (tagIds !== null) await replaceEventTags(tx, eventId, tagIds);
          if (fileTolto) await tx.callSession.updateMany(sessioniSenzaFile(eventId, fileTolto));
          return aggiornato;
        })
      : await prisma.event.update(updateArgs);

  // Dopo un salvataggio del testo o delle lingue, il server chiede la
  // traduzione delle lingue della pagina che ne hanno bisogno
  // (lib/text-translation/auto). Un salvataggio automatico di una bozza non
  // deve arrivare qui.
  const traduzione =
    conTesti || data.aiTargetLocales !== undefined
      ? await riconciliaTraduzioni(eventId, { request })
      : undefined;

  // I link personali: alla pubblicazione (o all'uscita dalla bozza) partono
  // quello del moderatore principale e quelli delle concessioni create in
  // bozza; un indirizzo del principale cambiato riceve il suo. Una volta sola
  // per indirizzo e per concessione (vedi moderator-link): ripubblicare o
  // risalvare dal wizard non rispedisce, e una bozza non spedisce niente.
  const moderatorEmailChanged =
    data.moderatorEmail !== undefined &&
    (data.moderatorEmail || null) !== (tryDecryptPII(event.moderatorEmail) || null);

  if (dateChanged && event.status === 'PUBLISHED') {
    // Ogni iscritto riceve l'avviso nella lingua in cui si e' iscritto.
    sendDateChangeNotifications({ eventId });
    // Chi conduce ha l'invito di calendario dai link: riceve quello con la
    // nuova ora, nella lingua di chi ha fatto la modifica. Come l'avviso, non
    // trattiene la risposta e non la fa fallire: l'evento e' gia' salvato. Un
    // principale appena cambiato riceve il suo link (qui sotto), che porta
    // gia' l'invito con la nuova ora.
    void (async () => {
      try {
        const { defaultLocale: predefinita } = await getSettings();
        await sendStaffCalendarUpdates(eventId, {
          staffLocale: adminRequestLocale(request, predefinita),
          skipPrimary: moderatorEmailChanged,
        });
      } catch (err) {
        console.error('[events] staff calendar updates not queued', {
          eventId,
          error: err instanceof Error ? err.name : 'unknown',
        });
      }
    })();
  }
  const pubblicato =
    (updated.status === 'PUBLISHED' && event.status !== 'PUBLISHED') ||
    (event.status === 'DRAFT' && updated.status !== 'DRAFT');
  // Un salvataggio completo dal wizard (porta il titolo) di un evento non in
  // bozza ritenta i link delle concessioni che non erano andati in coda: e'
  // una lettura della coda, e non rispedisce quelli partiti.
  const salvataggioCompleto = data.title !== undefined && updated.status !== 'DRAFT';
  if (pubblicato || moderatorEmailChanged || salvataggioCompleto) {
    const { defaultLocale: predefinita } = await getSettings();
    const locale = adminRequestLocale(request, predefinita);
    if (pubblicato || moderatorEmailChanged) await sendPrimaryModeratorLink(eventId, { locale });
    if (pubblicato || salvataggioCompleto) await sendGrantModeratorLinks(eventId, { locale });
  }

  // Chi è in sala vede subito una funzione accesa o spenta, senza aspettare il
  // prossimo giro di interrogazione. Solo a flag realmente cambiati: questa
  // rotta riceve anche i salvataggi del wizard, che rispedisce tutti i campi.
  publishFlagsIfChanged(eventId, event, updated);
  if (updated.status !== event.status) {
    publishEventStatus(eventId, updated.status);
  }

  // Cronologia della sala: le funzioni accese o spente (solo quelle cambiate
  // davvero, per la stessa ragione dell'avviso qui sopra) e la fine
  // dell'evento decisa da chi conduce.
  await recordLiveActions(
    LIVE_FLAG_FIELDS.filter((campo) => event[campo] !== updated[campo]).map((campo) => ({
      eventId,
      kind: 'feature.toggled' as const,
      actor: 'moderator' as const,
      data: { feature: campo, enabled: updated[campo] },
    })),
  );
  if (updated.status === 'ENDED' && event.status !== 'ENDED') {
    await recordLiveAction({ eventId, kind: 'event.ended', actor: 'moderator' });
  }

  // The change comes through a moderator link: the register names the seat
  // (shared primary link or per-person grant), never the token. A staff
  // session, when there is one, stays the actor.
  const seat = await resolveGrantForEvent(event, token);
  const changes = changedFields(
    { ...event, hasRecording: !!event.recordingUrl },
    { ...updated, hasRecording: !!updated.recordingUrl },
    ['recordingPublished', 'transcriptPublished', 'postEventPublic', 'recordingAudience', 'hasRecording', 'status'],
  );
  await logAdminAction({
    request,
    action: 'EVENT_UPDATE',
    target: eventId,
    ...(seat && { seat: moderatorSeatActor(seat) }),
    details: {
      fields: Object.keys(data),
      dateChanged,
      ...(nuoveEtichette !== null && { tags: nuoveEtichette.map((tag) => tag.slug) }),
      ...(Object.keys(changes).length > 0 && { changes }),
    },
  });

  // Come nella GET: i campi del solo primario non escono verso un co-moderatore,
  // che col token primario scalerebbe a owner in modo che la revoca non puo' piu'
  // recuperare. L'hash della password dell'evento non esce verso nessuno.
  const { joinPasswordHash: _joinPasswordHash, ...rigaSenzaHash } = updated;

  return Response.json({
    ...rigaSenzaHash,
    moderatorToken: isPrimaryModerator ? updated.moderatorToken : token,
    moderatorEmail: isPrimaryModerator ? tryDecryptPII(updated.moderatorEmail) : null,
    // BigInt: JSON.stringify non lo sa scrivere, e un evento registrato con
    // Jibri ne ha uno. Esce come numero, come nella GET dello stesso evento.
    recordingFileSize:
      updated.recordingFileSize === null ? null : Number(updated.recordingFileSize),
    dateChanged,
    ...(ignoredCreationOnlyFields.length > 0 && { ignoredCreationOnlyFields }),
    ...(traduzione && { traduzione }),
  });
});

/** Le colonne del catalogo che un salvataggio cambia (lib/events/catalog). */
interface CatalogoDaScrivere {
  templateId?: string | null;
  templateName?: string | null;
  formatClass?: EventFormatClass | null;
}

/**
 * Un campo che decide lo staff che gestisce l'evento, non chi ha un link di
 * conduzione (condiviso, inoltrato o di un co-moderatore): senza quella
 * sessione 403. Altri errori (la banca dati) restano quello che sono.
 */
async function soloStaffDellEvento(eventId: string, messaggio: string): Promise<void> {
  try {
    await requireEventManager(await cookies(), eventId);
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      throw new ForbiddenError(messaggio);
    }
    throw err;
  }
}

// ── DELETE /api/events/[id] — Delete event (moderator only) ──

/** Quanto puo' durare un'eliminazione: i file nello storage si cancellano uno a
 *  uno, a riga bloccata. */
const DELETE_TIMEOUT_MS = 60_000;

export const DELETE = withErrorHandling(async (request, context) => {
  const { param: eventId } = await context.params;

  if (!isUuid(eventId)) {
    throw new AppError('Event ID must be a UUID', 400, 'BAD_REQUEST');
  }

  const token = extractModeratorToken(request);
  if (!token) throw new UnauthorizedError('Moderator token required');

  const event = await verifyModeratorToken(eventId, token);
  if (!event) throw new ForbiddenError('Invalid moderator token or event not found');
  // The seat for the audit log, read now: a grant goes away with the event.
  const seat = await resolveGrantForEvent(event, token);
  // Un evento in diretta ha persone in sala: prima si termina, poi si elimina.
  // La riga resta bloccata finche' file e riga se ne vanno: un cambio di stato
  // nel frattempo (la sala che parte) aspetta, e la decisione presa qui vale
  // per tutta l'operazione. FOR NO KEY UPDATE blocca gli UPDATE dell'evento
  // ma non le scritture sulle righe figlie.
  await prisma.$transaction(
    async (tx) => {
      const [riga] = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status::text AS status FROM events WHERE id = ${eventId}::uuid FOR NO KEY UPDATE`;
      // Gia' eliminato da un'altra richiesta (un doppio clic).
      if (!riga) throw new NotFoundError('Event');
      if (riga.status === 'LIVE') {
        throw new AppError('A live event cannot be deleted: end it first', 409, 'EVENT_LIVE');
      }
      // I file dell'evento (materiali caricati, allegati di chat) se ne vanno
      // prima: la cascata porta via le righe, e dopo nessuno saprebbe più
      // quali blob cancellare. Se lo storage non risponde l'evento resta (503).
      await removeFilesOfEventsBeingDeleted({ id: eventId });
      // Le email dell'evento ancora da inviare non partono piu'.
      await annullaEmailInCoda(tx, { eventIds: [eventId] });
      await tx.event.delete({ where: { id: eventId } });
    },
    { timeout: DELETE_TIMEOUT_MS },
  );

  await logAdminAction({
    request,
    action: 'EVENT_DELETE',
    target: eventId,
    ...(seat && { seat: moderatorSeatActor(seat) }),
    details: { slug: event.slug },
  });

  return Response.json({ deleted: true, id: eventId });
});
