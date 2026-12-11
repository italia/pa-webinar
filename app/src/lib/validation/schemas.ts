// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { z } from 'zod';

import { CODICE_LINGUA } from '@/lib/ai/target-locales';
import { CLASSI_FORMATO } from '@/lib/events/catalog';
import { FORMA_INDIRIZZO, LUNGHEZZA_INDIRIZZO } from '@/lib/live/consent-email';
import { REMINDER_PRESETS } from '@/lib/events/reminder-presets';

import {
  EVENT_DESCRIPTION_MIN_LENGTH,
  EVENT_DESCRIPTION_REQUIRED_LOCALE,
} from './event-description';
import { MATERIAL_VISIBILITIES, materialUrlSchema } from './materials';
import { parzialeSenzaDefault } from './parziale';
import { MAX_RETENTION_DAYS } from './retention';

// ── Event Schemas ────────────────────────────────────

const localizedStringField = z.record(z.string(), z.string());

/** A chi va un video: a tutti, o a iscritti e staff (RecordingAudience). */
const destinatariVideo = z.enum(['PUBLIC', 'REGISTRANTS']);
// La versione del testo del consenso alla registrazione letto
// (lib/recording/destination, `versioneDellaProva`). Un numero che il server non
// conosce non ferma la richiesta: il consenso non e' mai una condizione per
// entrare, e `versioneCopre` decide se vale. Il tetto tiene il valore dentro la
// colonna intera in cui si salva: oltre, la richiesta e' costruita a mano.
export const versioneTestoRegistrazione = z.number().int().positive().max(1000);

export const eventBaseSchema = z.object({
  title: localizedStringField.refine(
    (obj) => typeof obj.it === 'string' && obj.it.length >= 3,
    { message: 'title.it is required and must be at least 3 characters' },
  ),
  // Lingua e soglia condivise con il wizard (vedi event-description.ts per il
  // motivo per cui la lingua resta fissa e non segue quella del sito).
  description: localizedStringField.refine(
    (obj) => {
      const testo = obj[EVENT_DESCRIPTION_REQUIRED_LOCALE];
      return typeof testo === 'string' && testo.length >= EVENT_DESCRIPTION_MIN_LENGTH;
    },
    {
      message: `description.${EVENT_DESCRIPTION_REQUIRED_LOCALE} is required and must be at least ${EVENT_DESCRIPTION_MIN_LENGTH} characters`,
    },
  ),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  timezone: z.string().refine(
    (tz) => { try { Intl.DateTimeFormat(undefined, { timeZone: tz }); return true; } catch { return false; } },
    { message: 'Invalid IANA timezone' },
  ).default('Europe/Rome'),
  // Now an estimate of expected attendees, not a hard cap. Registrations
  // are not refused when this count is reached — the infra scales. The
  // validation max is a sanity bound only (prevents a fat-finger typo
  // triggering worst-case resource estimates).
  maxParticipants: z.number().int().min(2).max(10000).default(300),
  qaEnabled: z.boolean().default(true),
  chatEnabled: z.boolean().default(false),
  recordingEnabled: z.boolean().default(false),
  autoStartRecording: z.boolean().default(false),
  participantsCanUnmute: z.boolean().default(false),
  participantsCanStartVideo: z.boolean().default(false),
  participantsCanShareScreen: z.boolean().default(false),
  // Chi partecipa: chiunque si iscrive (OPEN) o solo gli invitati
  // (INVITATION); null = come dice il sito (lib/events/registration-access).
  accessMode: z.enum(['OPEN', 'INVITATION']).nullable().optional(),
  requireOrganization: z.boolean().default(false),
  requireOrganizationRole: z.boolean().default(false),
  requireOrganizationType: z.boolean().default(false),
  dataRetentionDays: z.number().int().min(1).max(MAX_RETENTION_DAYS).default(30),
  // Quanto dura la registrazione: non segue la conservazione dei dati. Null =
  // nessuna cancellazione automatica (lib/gdpr/cleanup-selection).
  recordingDeleteAfterDays: z.number().int().min(1).max(365).nullable().optional(),
  privacyPolicyUrl: materialUrlSchema.optional(),
  // Un testo vuoto non e' un'informativa: vale "nessun testo dell'evento", e
  // all'iscrizione si mostra quella del template GDPR scelto.
  privacyPolicyText: z
    .string()
    .max(10000)
    .optional()
    .transform((v) => (v === undefined ? undefined : v.trim() ? v : null)),
  gdprTemplateId: z.guid().nullable().optional(),
  /** Cleartext join password. Server hashes and stores in `join_password_hash`.
   *  Empty string clears the password (sets the column back to NULL). */
  joinPassword: z.string().max(200).optional(),
  youtubeUrl: z
    .string()
    .url()
    .refine(
      (u) => /(?:youtube\.com|youtu\.be)/i.test(u),
      { message: 'URL must point to youtube.com or youtu.be' },
    )
    .nullable()
    .optional(),
  libraryListed: z.boolean().optional(),
  coverImageUrl: z.string().url().nullable().optional(),
  moderatorName: z.string().min(2).max(100).optional(),
  moderatorEmail: z.string().email().optional(),
  // L'organizzatore principale nella pagina pubblica (vedi lib/events/public-people).
  moderatorOrganization: z.string().trim().max(200).nullable().optional(),
  moderatorOrganizationLogoUrl: z.string().url().max(2048).nullable().optional(),
  moderatorPublicListed: z.boolean().optional(),
  // La sua foto (EventPersonPhoto): un id che non si può usare si lascia
  // cadere (lib/events/person-photo-store, usablePersonPhotoId).
  moderatorPhotoId: z.guid().nullable().optional(),
  speakersInfo: localizedStringField.optional(),
  organizerName: z.string().max(200).optional(),
  imageUrl: z.string().url().optional(),
  waitingRoomAudioUrl: z.string().url().optional(),
  // Percent 0-100, null → inherit SiteSetting.defaultSenderRatioPct.
  expectedSenderRatioPct: z.number().int().min(0).max(100).nullable().optional(),
  // Minutes of grace after endsAt. -1 never auto-closes, null inherits.
  gracePeriodMinutes: z.number().int().min(-1).max(240).nullable().optional(),
  postEventPublic: z.boolean().default(true),
  postEventPublicUntil: z.string().datetime().nullable().optional(),
  postEventShowQA: z.boolean().default(true),
  postEventShowMaterials: z.boolean().default(true),
  postEventShowPolls: z.boolean().default(true),
  postEventShowFeedback: z.boolean().default(true),
  postEventShowRecap: z.boolean().default(true),
  postEventShowWordCloud: z.boolean().default(true),
  postEventEmailEnabled: z.boolean().default(false),
  // Avviso agli iscritti quando la registrazione diventa visibile.
  recordingNotifyEnabled: z.boolean().default(true),
  feedbackEnabled: z.boolean().default(true),
  /** La spiegazione sopra la casella del consenso alla registrazione in sala
   *  d'attesa, al posto di quella predefinita. */
  recordingConsentText: z.string().max(5000).optional(),
  // Pubblico anonimo: pseudonimi per chi partecipa (spento: ci si conosce).
  audienceAnonymous: z.boolean().default(false),
  // L'elenco di chi partecipa, per il pubblico: senza una scelta, lo decide il
  // formato dell'evento (lib/live/participant-list).
  participantListVisible: z.boolean().optional(),
  // Chi partecipa puo' usare un nickname (lib/live/nickname): senza una
  // scelta, acceso dove l'elenco e' nascosto (nicknamePredefinito).
  nicknamesEnabled: z.boolean().optional(),
  // Moderatori e relatori sempre nella registrazione, per dichiarazione di chi
  // organizza. Niente default: un aggiornamento parziale non lo azzera.
  hostsAlwaysRecorded: z.boolean().optional(),
  // La destinazione del video, cioe' cio' a cui acconsente chi spunta la casella
  // (lib/recording/destination). Niente default: un aggiornamento parziale non
  // la azzera.
  recordingDestination: destinatariVideo.nullable().optional(),
  // Il modulo d'iscrizione propone la rubrica. Senza una scelta vale il default
  // della colonna.
  offerAddressBook: z.boolean().optional(),

  // Recurrence (RFC 5545 RRULE). Null = one-off.
  recurrenceRule: z.string().max(500).nullable().optional(),
  recurrenceSeriesId: z.guid().nullable().optional(),

  // Per-feature role allowlist. See `lib/utils/permission-matrix.ts`.
  // Accepting `any` here because Zod's record typings don't easily
  // express the role-enum shape; the server coerces via `coerceMatrix`
  // before persisting, which drops unknown keys.
  permissionMatrix: z.record(z.string(), z.array(z.string())).nullable().optional(),

  // Tag slugs (not UUIDs) so the admin can reference stable identifiers
  // between templates and events.
  tagSlugs: z.array(z.string().min(1).max(100)).max(30).optional(),

  // Per-event override for the editorial "title with kicker" convention.
  // Null (or omitted) inherits SiteSetting.parseTitleKicker; true/false
  // force on/off for this event only.
  parseTitleKicker: z.boolean().nullable().optional(),

  // Per-event waiting-room engine override. Null/omitted inherits
  // SiteSetting.waitingRoomEngine. GARDEN = SVG garden, GAME = Phaser
  // videogame lobby, CLASSIC = static accessible card.
  waitingRoomEngine: z.enum(['GARDEN', 'GAME', 'CLASSIC']).nullable().optional(),

  // Per-event video/audio quality override. Null/omitted inherits
  // SiteSetting.videoQuality. See lib/jitsi/config.ts VIDEO_QUALITY_PRESETS.
  videoQuality: z.enum(['SAVE_DATA', 'BALANCED', 'HIGH', 'MAX']).nullable().optional(),

  // ── AI postprod opt-ins (per-event). Master gate is the global
  //    SiteSetting.aiPipelineEnabled; these toggles let an organizer
  //    decide cosa generare per il singolo evento. Vedi schema.prisma
  //    `Event.aiTranscriptEnabled` ecc.
  aiTranscriptEnabled: z.boolean().optional(),
  aiSummaryEnabled: z.boolean().optional(),
  aiTranslationEnabled: z.boolean().optional(),
  aiDubbingEnabled: z.boolean().optional(),
  // ADR-013 Fase 5 — opt-in registrazione per-partecipante (PII sensibile,
  // off di default). Vedi schema.prisma `Event.multitrackRecordingEnabled`.
  multitrackRecordingEnabled: z.boolean().optional(),
  // Conserva le tracce per-partecipante oltre la trascrizione (archivio/riascolto).
  retainParticipantTracks: z.boolean().optional(),
  // Agenda/note live (checklist opt-in).
  agendaEnabled: z.boolean().optional(),
  wordCloudEnabled: z.boolean().optional(),
  whiteboardEnabled: z.boolean().optional(),
  // Sottotitoli live (ADR-018): attivi di default, li cambia anche chi modera dal vivo.
  liveCaptionsEnabled: z.boolean().optional(),
  captionsTranscriptEnabled: z.boolean().optional(),
  // Le lingue dell'evento, codici separati da virgola: schede di titolo e
  // descrizione, traduzione automatica al salvataggio e, con
  // aiTranslationEnabled, sottotitoli e sintesi. Null = quelle del sito
  // (SiteSetting.aiDefaultTargetLocales).
  aiTargetLocales: z.string().max(200).nullable().optional(),
  // Dal wizard: le lingue di titolo e descrizione che chi salva ha toccato.
  // Delle altre resta il testo salvato, con il suo stato (una traduzione
  // arrivata a wizard aperto non si cancella). Senza, il testo inviato vale
  // per tutte le lingue (lib/text-translation/unione-testi).
  textEdits: z
    .object({
      touched: z.array(z.string().regex(CODICE_LINGUA)).max(24),
    })
    .optional(),
  // Numero di parlanti attesi (1-30). Quando valorizzato, la pipeline
  // postprod forza k=N nel clustering della diarization invece di
  // auto-detect via silhouette. Null = lascia decidere al modello.
  expectedSpeakers: z.number().int().min(1).max(30).nullable().optional(),

  // Il catalogo dell'evento, per le statistiche dell'istanza
  // (lib/events/catalog): il modello da cui nasce e la famiglia del formato.
  // Niente default: un aggiornamento parziale non li tocca, e senza l'uno e
  // l'altro l'evento resta non catalogato. Null toglie il valore.
  templateId: z.guid().nullable().optional(),
  formatClass: z.enum(CLASSI_FORMATO).nullable().optional(),
});

export const createEventSchema = eventBaseSchema.refine(
  (data) => new Date(data.endsAt) > new Date(data.startsAt),
  { message: 'endsAt must be after startsAt', path: ['endsAt'] },
);

export const updateEventSchema = parzialeSenzaDefault(eventBaseSchema).extend({
  status: z
    .enum(['DRAFT', 'PUBLISHED', 'LIVE', 'ENDED'])
    .optional(),
  recordingPublished: z.boolean().optional(),
  transcriptPublished: z.boolean().optional(),
  // Chi vede la registrazione pubblicata: tutti o i soli iscritti (lib/recording/audience).
  recordingAudience: destinatariVideo.optional(),
  // In modifica null toglie il documento dell'informativa dell'evento.
  privacyPolicyUrl: materialUrlSchema.nullable().optional(),
  recordingUrl: materialUrlSchema.nullable().optional(),
  tempRecordingUrl: materialUrlSchema.nullable().optional(),
  recordingFileSize: z.number().int().nullable().optional(),
  recordingDuration: z.number().int().nullable().optional(),
}).refine(
  (data) => {
    if (data.startsAt && data.endsAt) {
      return new Date(data.endsAt) > new Date(data.startsAt);
    }
    return true;
  },
  { message: 'endsAt must be after startsAt', path: ['endsAt'] },
);

// ── GDPR Template Schemas ────────────────────────────

const gdprTemplateBodySchema = localizedStringField.refine(
  (obj) => Object.values(obj).some((v) => typeof v === 'string' && v.trim().length >= 20),
  { message: 'At least one locale must contain ≥20 characters' },
);

export const createGdprTemplateSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).nullable().optional(),
  body: gdprTemplateBodySchema,
  isDefault: z.boolean().optional().default(false),
});

export const updateGdprTemplateSchema = parzialeSenzaDefault(createGdprTemplateSchema);

// ── Legacy Event Import Schema ───────────────────────
//
// Legacy events (eventType=LEGACY) cover video archives the PA already
// owns (typically MsTeams recordings re-uploaded onto our Azure Blob
// via the admin UI). They skip Jitsi provisioning and registrations;
// all we persist is enough metadata to render the detail page and the
// library card.
//
// The mandatory field is `recordingUrl`: the blob URL returned by the
// SAS-signed upload endpoint. `youtubeUrl` stays optional as an
// external-reference link to the original YouTube upload (surfaced as
// a "Watch on YouTube" link, never embedded).
export const createLegacyEventSchema = z.object({
  title: localizedStringField.refine(
    (obj) => typeof obj.it === 'string' && obj.it.length >= 3,
    { message: 'title.it is required and must be at least 3 characters' },
  ),
  description: localizedStringField.optional().default({ it: '' }),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  recordingUrl: materialUrlSchema,
  recordingFileSize: z.number().int().positive().optional(),
  recordingDuration: z.number().int().positive().optional(),
  youtubeUrl: z
    .string()
    .url()
    .refine(
      (u) => /(?:youtube\.com|youtu\.be)/i.test(u),
      { message: 'URL must point to youtube.com or youtu.be' },
    )
    .nullable()
    .optional(),
  coverImageUrl: z.string().url().optional(),
  speakersInfo: localizedStringField.optional(),
  organizerName: z.string().max(200).optional(),
  libraryListed: z.boolean().optional().default(true),
}).refine((d) => new Date(d.endsAt) > new Date(d.startsAt), {
  message: 'endsAt must be after startsAt',
  path: ['endsAt'],
});
// ── Instant Call Schema ──────────────────────────────

export const createInstantCallSchema = z.object({
  title: localizedStringField.refine(
    (obj) => typeof obj.it === 'string' && obj.it.length >= 2,
    { message: 'title.it is required and must be at least 2 characters' },
  ),
  moderatorName: z.string().min(2).max(100).optional(),
  joinPassword: z.string().min(4).max(200).optional(),
  // Capacity hint for the JVB auto-scaler. Optional — route applies a
  // conservative default when omitted. Operators sizing a demo for a
  // large audience should set this up-front so the scaler provisions
  // enough replicas on the next tick instead of reactive catch-up.
  maxParticipants: z.number().int().min(2).max(500).optional(),
});

// ── Registration Schemas ─────────────────────────────

export const ORGANIZATION_TYPES = [
  'MINISTRY', 'AGENCY', 'REGION', 'PROVINCE', 'MUNICIPALITY',
  'ASL', 'UNIVERSITY', 'PUBLIC_ENTITY', 'IN_HOUSE', 'OTHER',
] as const;

// Submission: one answer per item. Value shape discriminates on the
// item's type at runtime (not enforced in the schema because we don't
// know item types at parse time; the service layer validates each
// answer against its item).
const questionnaireAnswerInputSchema = z.object({
  itemId: z.guid(),
  valueText: z.string().max(2000).nullable().optional(),
  valueChoices: z.array(z.number().int().min(0).max(50)).max(12).nullable().optional(),
  valueScale: z.number().int().min(0).max(11).nullable().optional(),
});

export const createRegistrationSchema = z.object({
  displayName: z
    .string()
    .min(2, 'registration.errors.nameRequired')
    .max(100),
  email: z
    .string()
    .email('registration.errors.emailInvalid'),
  organization: z.string().max(200).optional(),
  organizationRole: z.string().max(200).optional(),
  organizationType: z.enum(ORGANIZATION_TYPES).optional(),
  consentGiven: z
    .literal(true, { error: 'registration.errors.consentRequired' }),
  consentRecording: z.boolean().optional(),
  // La destinazione del video nel testo letto da chi ha spuntato la casella, null
  // per un testo che non ne dichiara una. Assente solo da una pagina aperta da
  // prima che il campo esistesse (lib/recording/destination, `testoLetto`).
  consentRecordingDestination: destinatariVideo.nullable().optional(),
  // La versione del testo letto (lib/recording/destination, `versioneDellaProva`).
  // Assente solo da una pagina aperta da prima che il campo esistesse.
  consentRecordingVersion: versioneTestoRegistrazione.optional(),
  // The versions of the privacy notice and terms that the required box cited
  // (lib/settings/document-versions). Absent only from a page opened before
  // the field existed: the registration then stores no versions.
  documentVersions: z
    .object({
      privacyPolicyVersion: z.number().int().min(0),
      termsVersion: z.number().int().min(0),
    })
    .strict()
    .optional(),
  // ADR-013 Fase 5 — consenso separato alla registrazione per-partecipante.
  // Facoltativo: chi non lo da' si iscrive, ma la sua voce non si registra
  // ne' si trascrive (lo decide il server, voce per voce).
  consentMultitrack: z.boolean().optional(),
  // The publication box, where the video is public (lib/live/consent-rule).
  // Absent only from a page opened before it existed, whose public text
  // included the publication.
  consentPublication: z.boolean().optional(),
  consentFutureCommunications: z.boolean().default(false),
  // Rubrica (Person address book) opt-in. This is a SEPARATE Art. 6.1.a
  // consent from the event-registration Art. 6.1.b basis — it controls
  // whether the participant's stable profile (email, display name,
  // organization) is indexed in the cross-event address book. Default
  // false means: unchecked is "no", which is the GDPR-required starting
  // state for opt-in consent.
  consentAddressBook: z.boolean().default(false),
  // Lingua della pagina da cui ci si iscrive: la lingua delle email
  // successive. Un valore che non e' una lingua della piattaforma si ignora.
  locale: z.string().max(10).optional(),
  // Le risposte al questionario dell'iscrizione, quando l'evento ne ha uno:
  // si salvano con l'iscrizione, e un questionario obbligatorio senza
  // risposte la ferma.
  questionnaireAnswers: z.array(questionnaireAnswerInputSchema).max(100).optional(),
});

// ── Q&A Schemas ──────────────────────────────────────

export const createQuestionSchema = z.object({
  text: z
    .string()
    .min(3, 'qa.errors.textRequired')
    .max(500, 'qa.errors.tooLong'),
  /** Identificativo stabile del browser di chi chiede senza token (ospite):
   *  e' la chiave del limite di frequenza per persona, al posto dell'IP che
   *  un intero ufficio dietro lo stesso NAT condivide. */
  guestId: z.string().trim().min(1).max(100).optional(),
});

/**
 * Il moderatore cambia lo stato di una domanda, ne scrive la risposta, o tutte
 * e due le cose. Una risposta vuota (o null) toglie quella scritta.
 */
export const QUESTION_ANSWER_MAX = 2000;
export const updateQuestionSchema = z
  .object({
    status: z.enum(['PENDING', 'HIGHLIGHTED', 'ANSWERED', 'DISMISSED']).optional(),
    answer: z.string().trim().max(QUESTION_ANSWER_MAX).nullable().optional(),
  })
  .refine((v) => v.status !== undefined || v.answer !== undefined, {
    message: 'status or answer required',
  });

/**
 * Il pollice in su a una domanda. L'identità è una sola, come nel voto dei
 * sondaggi e nella nuvola di parole: l'`accessToken` di una registrazione di
 * questo evento, oppure l'identificativo stabile del browser per chi una
 * registrazione non ce l'ha (ospiti, relatori, moderatori); in quel caso il
 * token di sala, se c'è, viaggia come `Authorization: Bearer` a prova di
 * presenza. Il corpo può anche mancare: l'iscritto può passare il token come
 * `?token=`.
 */
export const upvoteQuestionSchema = z.object({
  accessToken: z.string().min(1).optional(),
  guestId: z.string().trim().min(1).max(100).optional(),
});

// ── Jitsi Token Schema ───────────────────────────────

export const jitsiTokenRequestSchema = z.object({
  accessToken: z.string().min(1).optional(),
  moderatorToken: z.guid().optional(),
  guestName: z.string().min(2).max(100).optional(),
  displayNameOverride: z.string().min(2).max(100).optional(),
  /** Il nickname per la visita di un ospite, o di chi apre il link di un altro
   *  (lib/live/nickname): il server lo controlla e lo prende. Quello di chi
   *  apre il proprio link sta sull'iscrizione, e qui non conta. */
  nickname: z.string().min(1).max(100).optional(),
  /** I token della sala di questa visita: se uno e' del posto che tiene gia' quel
   *  nickname, l'ospite lo riprende anche da un'altra rete. */
  nicknameProof: z.array(z.string().min(1).max(4096)).max(50).optional(),
  /** Consenso alla registrazione dell'evento dato ora con un clic: in sala
   *  d'attesa o dalla sala. I consensi gia' dati si riportano in `consentReplay`. */
  recordingConsent: z.boolean().optional(),
  /** La destinazione del video nel testo di quel consenso, null per un testo che
   *  non ne dichiara una. Assente solo da una pagina aperta da prima che il campo
   *  esistesse (lib/recording/destination, `testoLetto`). */
  recordingConsentDestination: destinatariVideo.nullable().optional(),
  /** La versione di quel testo (lib/recording/destination, `versioneDellaProva`).
   *  Assente solo da una pagina aperta da prima che il campo esistesse. */
  recordingConsentVersion: versioneTestoRegistrazione.optional(),
  /** Consenso alla trascrizione dei propri interventi dato ora con un clic. */
  multitrackConsent: z.boolean().optional(),
  /** The publication box, given or left empty with the consent above, where the
   *  video is public (lib/live/consent-rule). Absent only from a page opened
   *  before it existed, whose public text included the publication. */
  publicationConsent: z.boolean().optional(),
  /** The address a seat without a registration, grant or account gives with a
   *  consent clicked now (lib/email/consent-receipt): its fingerprint goes on
   *  the proof, the receipt goes there, and with it the person withdraws the
   *  consent from their own data. Without it the click is not a consent. */
  consentEmail: z.string().trim().max(LUNGHEZZA_INDIRIZZO).regex(FORMA_INDIRIZZO).optional(),
  /** I consensi gia' dati che la pagina riporta da sola a un nuovo ingresso. Non
   *  valgono come un clic: il server li accetta solo se ne trova ancora la prova,
   *  sui posti dei token della sala di questa visita o sull'account di chi conduce. */
  consentReplay: z.object({
    recording: z.boolean().optional(),
    multitrack: z.boolean().optional(),
    roomTokens: z.array(z.string().min(1).max(4096)).max(50).optional(),
  }).strict().optional(),
  /** Lingua della pagina in cui il consenso e' stato dato. */
  locale: z.string().min(2).max(8).optional(),
  /** The versions of the privacy notice and of the terms the person accepted
   *  in the waiting room (lib/live/entry-acknowledgement). Required for every
   *  seat without a registration of its own. */
  entryAcknowledgement: z
    .object({
      privacyPolicyVersion: z.number().int().min(0),
      termsVersion: z.number().int().min(0),
    })
    .strict()
    .optional(),
}).refine(
  (data) => data.accessToken ?? data.moderatorToken ?? data.guestName,
  { message: 'Either accessToken, moderatorToken, or guestName is required' },
).refine(
  (data) => {
    const provided = [data.accessToken, data.moderatorToken, data.guestName].filter(Boolean);
    return provided.length === 1;
  },
  { message: 'Exactly one of accessToken, moderatorToken, or guestName must be provided' },
);

export type JitsiTokenRequest = z.infer<typeof jitsiTokenRequestSchema>;

/**
 * Ritiro dalla sala dei consensi dati per l'evento (lib/live/consent-withdrawal).
 * I posti si provano con i token della sala consegnati in questa visita della
 * pagina; `recording` ritira anche il consenso alla registrazione (e con esso
 * quello alla trascrizione), altrimenti solo quello alla trascrizione.
 */
export const consentWithdrawalSchema = z.object({
  roomTokens: z.array(z.string().min(1).max(4096)).min(1).max(50),
  recording: z.boolean(),
  /** Only the publication (lib/live/consent-withdrawal); not with `recording`. */
  publication: z.boolean().optional(),
  /** The address a guest gave with the consent, for the receipt: used only if
   *  it matches the fingerprint on the proof (lib/email/consent-receipt). */
  email: z.string().trim().max(LUNGHEZZA_INDIRIZZO).regex(FORMA_INDIRIZZO).optional(),
}).strict();

/**
 * La lettura dei consensi in vigore dalla sala: i token della sala di questa
 * visita provano i posti, dal piu' vecchio al piu' recente.
 */
export const consentsInForceSchema = z.object({
  roomTokens: z.array(z.string().min(1).max(4096)).min(1).max(50),
}).strict();

// ── Poll Schemas ────────────────────────────────────────

export const createPollSchema = z.object({
  question: z.string().min(3).max(300),
  options: z.array(z.string().min(1).max(200)).min(2).max(6),
});

export const updatePollStatusSchema = z.object({
  status: z.enum(['OPEN', 'CLOSED', 'PUBLISHED']),
});

export const pollVoteSchema = z.object({
  optionIndex: z.number().int().min(0),
  accessToken: z.string().min(1).optional(),
  guestId: z.string().min(1).optional(),
}).refine(
  (data) => data.accessToken || data.guestId,
  { message: 'Either accessToken or guestId is required' },
);

// ── Material Schemas ───────────────────────────────────

export const createMaterialSchema = z.object({
  title: z.string().min(1).max(300),
  url: materialUrlSchema,
  description: z.string().max(500).optional(),
  // Quando il pubblico lo vede (lib/events/material-visibility). Facoltativa:
  // senza, il predefinito ALWAYS («in sala e dopo l'evento»).
  visibility: z.enum(MATERIAL_VISIBILITIES).optional(),
});

// ── Reminder Schemas ───────────────────────────────────

// L'elenco dei momenti sta in lib/events/reminder-presets, che usa anche la
// pagina dell'evento (senza zod).
export { REMINDER_PRESETS };

export const VALID_OFFSETS: number[] = REMINDER_PRESETS.map((p) => p.offsetMinutes);

export const createReminderSchema = z.object({
  offsetMinutes: z.number().int().refine(
    (v) => VALID_OFFSETS.includes(v),
    { message: 'Invalid offset' },
  ),
});

// ── Feedback Schemas ────────────────────────────────────

export const createFeedbackSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(500).optional(),
  accessToken: z.string().min(1).optional(),
  guestId: z.string().min(1).optional(),
  /** Il token della sala ricevuto entrando: prova la presenza di chi non e' iscritto. */
  roomToken: z.string().min(1).max(4096).optional(),
  /** Il link della valutazione dell'email di ringraziamento (lib/feedback/rating-link). */
  ratingToken: z.string().min(1).max(512).optional(),
}).refine(
  (data) => data.accessToken || data.guestId || data.roomToken || data.ratingToken,
  { message: 'Either accessToken, guestId, roomToken or ratingToken is required' },
);

// ── Word Cloud Schemas ──────────────────────────────────

export const createWordCloudRoundSchema = z.object({
  prompt: z.string().min(3).max(200),
  // Secondi; 0 = resta aperta finche' il moderatore non la chiude.
  duration: z.union([z.literal(0), z.number().int().min(30).max(300)]).default(120),
});

export const submitWordCloudSchema = z.object({
  word: z.string().trim().min(1).max(30),
  /** L'accessToken di una registrazione di questo evento… */
  accessToken: z.string().min(1).optional(),
  /** …oppure l'identificativo stabile del browser, per chi una registrazione
   *  non ce l'ha (ospiti, relatori, moderatori): in quel caso il token di
   *  sala, se c'è, viaggia come `Authorization: Bearer` a prova di presenza. */
  guestId: z.string().trim().min(1).max(100).optional(),
}).refine(
  (data) => data.accessToken || data.guestId,
  { message: 'Either accessToken or guestId is required' },
);

// ── Timer Schemas ───────────────────────────────────────

export const timerActionSchema = z.object({
  // 'visibility' toggles only the show-to-all flag WITHOUT restarting the
  // countdown — start/pause/reset rebuild the timer state, so the eye toggle
  // must use this instead (was using 'start' and silently restarting).
  // 'resume' riparte dalla pausa tenendo la durata impostata: con 'start' il
  // tempo rimasto diventava la nuova durata (e sotto i 10 secondi era rifiutato).
  action: z.enum(['start', 'pause', 'resume', 'reset', 'visibility']),
  duration: z.number().int().min(10).max(7200).optional(),
  visible: z.boolean().optional(),
});

// ── Reaction Schemas ────────────────────────────────────

const VALID_EMOJIS = ['👏', '❤️', '😂', '🎉', '👍', '😮'] as const;

export const sendReactionSchema = z.object({
  emoji: z.enum(VALID_EMOJIS),
});

export { VALID_EMOJIS };
// ── Questionnaire Schemas (fase A) ──────────────────────
//
// Shared between admin CRUD on templates/event-questionnaires and the
// public submission endpoint. The item value-shape changes by type,
// so the answer schema uses a discriminated union.

const QUESTION_ITEM_TYPES = [
  'SINGLE_CHOICE', 'MULTI_CHOICE', 'YES_NO', 'LIKERT', 'OPEN_TEXT',
] as const;

export const QUESTIONNAIRE_PLACEMENTS = ['PRE_REGISTRATION', 'POST_EVENT'] as const;

// Multilingual options: array of { it: "...", en: "..." }. At least one
// locale must be non-empty per option.
const optionLabelSchema = localizedStringField.refine(
  (obj) => Object.values(obj).some((v) => typeof v === 'string' && v.trim().length > 0),
  { message: 'option must have at least one non-empty locale' },
);

const questionItemSchema = z.object({
  id: z.guid().optional(), // present on update, absent on create
  prompt: localizedStringField.refine(
    (obj) => typeof obj.it === 'string' && obj.it.length >= 3,
    { message: 'prompt.it is required' },
  ),
  type: z.enum(QUESTION_ITEM_TYPES),
  options: z.array(optionLabelSchema).min(2).max(12).optional(),
  scaleMin: z.number().int().min(1).max(10).optional(),
  scaleMax: z.number().int().min(2).max(11).optional(),
  scaleMinLabel: localizedStringField.optional(),
  scaleMaxLabel: localizedStringField.optional(),
  required: z.boolean().default(false),
  sortOrder: z.number().int().min(0).default(0),
}).refine(
  (it) => {
    if (it.type === 'SINGLE_CHOICE' || it.type === 'MULTI_CHOICE') {
      return Array.isArray(it.options) && it.options.length >= 2;
    }
    return true;
  },
  { message: 'SINGLE_CHOICE / MULTI_CHOICE require ≥2 options', path: ['options'] },
).refine(
  (it) => {
    if (it.type === 'LIKERT') {
      const min = it.scaleMin ?? 1;
      const max = it.scaleMax ?? 5;
      return max > min;
    }
    return true;
  },
  { message: 'LIKERT requires scaleMax > scaleMin', path: ['scaleMax'] },
);

export const createQuestionTemplateSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).nullable().optional(),
  /** Dove il modello si propone: null = prima e dopo l'evento. */
  usage: z.enum(QUESTIONNAIRE_PLACEMENTS).nullable().optional(),
  sortOrder: z.number().int().min(0).default(0),
  items: z.array(questionItemSchema).default([]),
});

export const updateQuestionTemplateSchema = parzialeSenzaDefault(createQuestionTemplateSchema);

export type QuestionItemInput = z.infer<typeof questionItemSchema>;

export const upsertEventQuestionnaireSchema = z.object({
  placement: z.enum(QUESTIONNAIRE_PLACEMENTS),
  title: localizedStringField.optional().default({}),
  description: localizedStringField.optional().default({}),
  required: z.boolean().default(false),
  allowEdit: z.boolean().default(false),
  templateIds: z.array(z.guid()).default([]),
  adhocItems: z.array(questionItemSchema).default([]),
});

export type UpsertEventQuestionnaireInput = z.infer<typeof upsertEventQuestionnaireSchema>;

export const submitQuestionnaireResponseSchema = z.object({
  answers: z.array(questionnaireAnswerInputSchema).max(100),
  accessToken: z.string().min(1).optional(),
  guestId: z.string().min(1).optional(),
  respondentName: z.string().max(120).optional(),
  /** Il token della sala ricevuto entrando: prova la presenza di chi non e' iscritto. */
  roomToken: z.string().min(1).max(4096).optional(),
  /** Il link della valutazione dell'email di ringraziamento (lib/feedback/rating-link). */
  ratingToken: z.string().min(1).max(512).optional(),
}).refine(
  (data) => data.accessToken || data.guestId || data.roomToken || data.ratingToken,
  { message: 'Either accessToken, guestId, roomToken or ratingToken is required' },
);

export type QuestionnaireAnswerInput = z.infer<typeof questionnaireAnswerInputSchema>;

// ── Admin asset upload response ──────────────────────
//
// Shape returned by POST /api/admin/assets/upload-url. Kept as a
// standalone schema so client-side callers (FileOrUrlInput and the
// admin wizard forms) can import the TS type without duplicating the
// response contract.
export const assetUploadResponseSchema = z.object({
  /** Canonical public URL of the uploaded object (no signature). */
  url: z.string().url(),
  /** Object-storage key under `assets/{type}/{yyyy}/{mm}/...`. */
  key: z.string().min(1),
  /** MIME type accepted and stored with the blob. */
  mime: z.string().min(1),
  /** Size in bytes, as observed server-side. */
  size: z.number().int().nonnegative(),
  /** Original filename (sanitized) — surfaced for display in the UI. */
  filename: z.string().min(1),
});

export type AssetUploadResponse = z.infer<typeof assetUploadResponseSchema>;
