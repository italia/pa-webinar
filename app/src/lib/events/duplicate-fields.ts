// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Which Event columns a duplicate inherits, and which it deliberately does not.
 *
 * WHY A LIST AND NOT AN INLINE OBJECT: the duplicate route used to enumerate the
 * copied fields by hand, and every feature added afterwards was simply forgotten
 * — `multitrackRecordingEnabled`, `retainParticipantTracks`, the four AI flags,
 * `aiTargetLocales`, `expectedSpeakers`, `agendaEnabled`, `wordCloudEnabled`,
 * `autoStartRecording`, `videoQuality`, `recurrenceRule`. On the recurring calls
 * this endpoint exists for, that silent loss surfaces only after the event is
 * over: no isolated audio tracks, no transcript, no summary.
 *
 * Splitting the model into these two exhaustive lists lets a test assert, against
 * Prisma's own schema, that EVERY scalar column is classified. Add a column and
 * forget it here and the suite fails, instead of the next duplicated event
 * quietly losing it. See docs/architecture/event-journey.md, "What a copy
 * inherits".
 */

import { coerceMatrix } from '@/lib/utils/permission-matrix';

/** Columns copied verbatim from the source event. */
export const DUPLICATED_EVENT_FIELDS = [
  // content & schedule (dates may be overridden by the caller)
  'description',
  // Chi ha scritto ogni lingua di titolo e descrizione (il motore o una
  // persona): la copia ha gli stessi testi, quindi lo stesso avviso e la
  // stessa revisione. Il titolo «(copia)» li rende da aggiornare fino al
  // prossimo salvataggio.
  'textLocaleState',
  'timezone',
  'eventType',
  // Il catalogo (lib/events/catalog): la copia e' lo stesso tipo di evento,
  // dallo stesso modello, con il nome che il modello aveva per l'originale.
  'templateId',
  'templateName',
  'formatClass',

  // capacity & sizing
  'maxParticipants',
  'expectedSenderRatioPct',
  'expectedSpeakers',
  'gracePeriodMinutes',
  'videoQuality',

  // live features
  'qaEnabled',
  'chatEnabled',
  'whiteboardEnabled',
  'wordCloudEnabled',
  'liveCaptionsEnabled',
  'captionsTranscriptEnabled',
  'agendaEnabled',
  'feedbackEnabled',
  'waitingRoomEngine',
  'waitingRoomAudioUrl',

  // permissions
  'participantsCanUnmute',
  'participantsCanStartVideo',
  'participantsCanShareScreen',
  'permissionMatrix',

  // registration rules
  'accessMode',
  'requireOrganization',
  'requireOrganizationRole',
  'requireOrganizationType',
  'offerAddressBook',

  // people & branding
  'moderatorName',
  'moderatorEmail',
  'moderatorOrganization',
  'moderatorOrganizationLogoUrl',
  // La foto segue la persona, come il logo: la copia usa la stessa riga, che
  // si cancella solo quando nessun evento la usa più (person-photo-store).
  'moderatorPhotoId',
  'organizerName',
  'speakersInfo',
  'imageUrl',
  'coverImageUrl',
  'parseTitleKicker',

  // privacy & retention
  'dataRetentionDays',
  'privacyPolicyUrl',
  'privacyPolicyText',
  'gdprTemplateId',
  'recordingConsentText',
  'audienceAnonymous',
  'participantListVisible',
  'nicknamesEnabled',

  // recording & AI post-production
  'recordingEnabled',
  'recordingDestination',
  'autoStartRecording',
  'multitrackRecordingEnabled',
  'retainParticipantTracks',
  'recordingDeleteAfterDays',
  'aiTranscriptEnabled',
  'aiSummaryEnabled',
  'aiTranslationEnabled',
  'aiDubbingEnabled',
  'aiTargetLocales',

  // post-event page
  'postEventPublic',
  'postEventShowQA',
  'postEventShowMaterials',
  'postEventShowPolls',
  'postEventShowFeedback',
  'postEventShowRecap',
  'postEventShowWordCloud',
  'postEventEmailEnabled',
  'recordingNotifyEnabled',
  'recordingAudience',
  'libraryListed',

  // series
  'recurrenceRule',
] as const;

/** Columns a duplicate must NOT inherit, each with the reason it is excluded. */
export const NOT_DUPLICATED_EVENT_FIELDS: Record<string, string> = {
  unrecordedSpeech: 'un fatto di QUELLA occorrenza, non configurazione',
  hostsAlwaysRecorded: 'dichiara che chi conduce QUELLA occorrenza ha accettato: si rifa\' ogni volta',
  id: 'new row',
  createdAt: 'new row',
  updatedAt: 'new row',
  slug: 'derived from the "(copia)" title, must stay unique',
  title: 'suffixed with "(copia)" so the copy is distinguishable',
  startsAt: 'set by the caller (explicit date or projected occurrence)',
  endsAt: 'set by the caller (explicit date or projected occurrence)',
  status: 'a copy always starts as DRAFT',
  moderatorToken: 'a fresh secret — reusing it would grant the old link control of the new room',
  createdById:
    'set by the duplicate route: the copy belongs to whoever creates it, so they can manage it ' +
    '(ADR-014), except that a co-organizer duplicating keeps the original creator as owner ' +
    '(the co-organizer manages the copy through the copied organizer grant)',
  jitsiRoomName: 'a fresh room — reusing it would drop the copy into the old conference',
  joinPasswordHash: 'a secret the operator cannot read back, so it cannot be knowingly inherited',
  recurrenceSeriesId: 'series membership is assigned deliberately, not inherited (v0.9)',
  lastActiveAt: 'runtime state of the occurrence that ran',
  provisioningStartedAt: 'runtime state of the occurrence that ran',
  peakParticipants: 'analytics of the occurrence that ran',
  capacityEstimateJson: 'recomputed from the new schedule',
  recordingUrl: 'artefact of the occurrence that ran',
  youtubeUrl:
    'the published video of the occurrence that ran — inheriting it would show ' +
    'last month\'s recording under this month\'s event, in the library too',
  postEventPublicUntil:
    'an absolute deadline set for the previous occurrence, normally already past ' +
    '— inheriting it would make the copy\'s post-event page 404 the moment it ends',
  recordingPublished: 'artefact of the occurrence that ran',
  transcriptPublished: 'artefact of the occurrence that ran: the copy has its own transcript to review',
  recordingPublishedAt: 'artefact of the occurrence that ran',
  recordingRetentionFrom: "da quando conta la durata della registrazione di QUELLA occorrenza: la copia parte dalla sua fine",
  legacyRecordingRetention:
    'the promise made to the registrants of the occurrence that ran: the copy collects consents ' +
    'with the current texts',
  recordingNotifiedAt: 'artefact of the occurrence that ran: the copy has its own recording to announce',
  recordingDeletionNoticeAt: 'artefact of the occurrence that ran: the copy has its own recording and deadline',
  recordingDeletionNoticeFor: 'artefact of the occurrence that ran: the copy has its own recording and deadline',
  recordingDuration: 'artefact of the occurrence that ran',
  recordingFileSize: 'artefact of the occurrence that ran',
  tempRecordingUrl: 'artefact of the occurrence that ran',
  tempRecordingStartedAt: 'artefact of the occurrence that ran',
  postEventRecap: 'generated from the occurrence that ran',
  postEventRecapAt: 'generated from the occurrence that ran',
  postEventReport: 'generated from the occurrence that ran',
  postEventReportAt: 'generated from the occurrence that ran',
  postEventReportPublished: 'a decision about the occurrence that ran',
  textTranslations:
    'the last machine translation delivered for the source event\'s texts: what it applied ' +
    'is already in the title and description the copy inherits',
  postEventEmailSentAt: 'send state of the occurrence that ran',
  moderatorPublicListed:
    'publishing the lead organizer on the public page is a choice made for each event: ' +
    'the copy starts unpublished, like every person on it',
};

/**
 * Json columns among the inherited fields. Prisma refuses a literal `null` for a
 * nullable Json input (`NullableJsonNullValueInput | InputJsonValue`), so a
 * source row with no permission matrix — every event created before that feature
 * and every instant call — would make `create` throw. Omitting the key instead
 * lets the column default to NULL, which is the same end state.
 */
const JSON_FIELDS = new Set<string>([
  'description',
  'speakersInfo',
  'permissionMatrix',
  'textLocaleState',
]);

/** Build the inherited slice of the create payload. */
export function duplicatedConfig<T extends Record<string, unknown>>(
  source: T,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of DUPLICATED_EVENT_FIELDS) {
    const value = source[field];
    if (value === undefined) continue;
    if (value === null && JSON_FIELDS.has(field)) continue;
    out[field] = value;
  }
  // La registrazione non parte mai da sola: la copia di un evento salvato con
  // l'avvio automatico non lo eredita (la avvia chi conduce, con REC).
  if (out.autoStartRecording !== undefined) out.autoStartRecording = false;
  // La matrice si salva normalizzata, come in ogni altra scrittura: una
  // sorgente salvata prima della regola avrebbe la colonna dei relatori
  // diversa da quella che il wizard mostra.
  if (out.permissionMatrix !== undefined) {
    const matrice = coerceMatrix(out.permissionMatrix);
    if (matrice) out.permissionMatrix = matrice;
    else delete out.permissionMatrix;
  }
  return out;
}
