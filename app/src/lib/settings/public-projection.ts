// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * What `GET /api/admin/settings` may return to a caller who is NOT an admin.
 *
 * That route is served to anonymous clients (the public site reads its branding
 * from it) AND cached with `Cache-Control: public, s-maxage=300`, so anything
 * left in the payload is world-readable and scrapeable. The projection used to
 * be a one-field blacklist — `const { customHomeHtml, ...rest } = settings` —
 * which means every column added afterwards became public by default. That is
 * how `emailReplyTo`, a staffed mailbox an operator types in precisely because
 * the From address is a no-reply, would have been published.
 *
 * The lists below are exhaustive over the model and enforced by a test against
 * Prisma's own schema: a new column that nobody classifies fails the suite
 * instead of silently going public.
 *
 * Lo stesso vale per le pagine: la riga che arriva a un Client Component finisce
 * nell'HTML di ogni pagina pubblica, quindi il layout passa `publicSettings()`, e
 * `ImpostazioniPubbliche` rifiuta la riga intera in compilazione.
 */
import type { SiteSetting } from '@prisma/client';

/** Columns withheld from non-admin callers, each with the reason. */
export const NON_PUBLIC_SETTING_FIELDS = {
  customHomeHtml:
    'operator-authored HTML for the home page; not needed by any public consumer',
  emailReplyTo:
    'a real, usually staffed mailbox — publishing it hands it to scrapers, and it is only ever needed server-side when sending',
  addressBookEnabled:
    'decide lato server se il modulo d’iscrizione propone la rubrica: nessuna pagina pubblica ha bisogno di leggerlo',
} as const satisfies Record<string, string>;

type CampoNonPubblico = keyof typeof NON_PUBLIC_SETTING_FIELDS;

/**
 * Una riga senza i campi non pubblici. Con `never`, e non con il solo `Omit`, la
 * riga intera non si assegna a questo tipo: il compilatore ferma chi la passa a
 * un Client Component.
 */
export type SenzaCampiNonPubblici<T> = Omit<T, CampoNonPubblico> & {
  [K in CampoNonPubblico]?: never;
};

/** Le impostazioni che un Client Component puo' ricevere. */
export type ImpostazioniPubbliche = SenzaCampiNonPubblici<SiteSetting>;

/**
 * Columns reviewed as safe to serve publicly. Most are branding, copy or
 * client-side behaviour the public pages genuinely need; the scaling and AI
 * numbers are operational parameters that reveal nothing about a person and are
 * already visible on the public status page.
 */
export const PUBLIC_SETTING_FIELDS = [
  'id', 'siteName', 'siteDescription',
  'organizationName', 'organizationNameShort', 'organizationUrl',
  'parentOrganization', 'parentOrganizationUrl', 'siteTagline',
  'logoUrl', 'organizationLogoUrl', 'faviconUrl', 'primaryColor', 'defaultTimezone',
  'seoTitle', 'seoDescription', 'seoImage',
  // Anteprima dei link condivisi: dicono soltanto CHE COSA la scheda mostra, e
  // quello che mostra e' gia' pubblico per definizione — sta nell'immagine che
  // chiunque riceve incollando il link.
  'ogCardEnabled', 'ogShowPoster', 'ogShowDate', 'ogShowSpeakers',
  'ogShowOrganization',
  'homePageMode', 'homeShowProject', 'footerLinks', 'privacyPolicy', 'accessibility',
  // Published on /terms; the versions say which text a person accepts on entry.
  'termsAndConditions', 'termsVersion', 'privacyPolicyVersion',
  'statusPageEnabled', 'guestAccessEnabled', 'publicRegistrationEnabled',
  'calendarPublic', 'parseTitleKicker', 'waitingRoomEngine',
  'jitsiWatermarkUrl', 'jitsiWatermarkEnabled', 'jitsiWatermarkOpacity',
  'jitsiWatermarkPosition', 'videoQuality',
  // Contact points the site publishes on purpose.
  'githubUrl', 'supportEmail',
  // The sender NAME appears in every message we send: it is public by nature.
  'emailFromName',
  // Sapere SE l'istanza usa Gravatar non rivela nulla di nessuno.
  'gravatarEnabled',
  // Che la sala mostri i sottotitoli live lo vede chiunque entri: lo dice
  // anche l'avviso della sala d'attesa.
  'liveCaptionsEnabled',
  // Whether the recording forms offer "no deletion": a rule of the instance,
  // about no one.
  'recordingKeepForeverAllowed',
  'defaultLocale', 'availableLocales', 'localeNames', 'translationOverrides',
  'jvbInactiveGraceMinutes', 'jvbPreScaleMinutes', 'waitingRoomLeadMinutes',
  'jvbEmptyCloseMinutes', 'reactionsMode',
  'jvbStressWarnPercent', 'jvbStressCriticalPercent',
  'jvbProvisioningTimeoutMinutes', 'statusPollIntervalSeconds',
  'orphanRecordingGraceDays',
  'jvbCpuCoresPerPod', 'jvbReceiversPerCore', 'jvbSendersPerCore',
  'jvbMaxReplicas', 'jibriCpuCoresPerPod', 'defaultSenderRatioPct',
  'eventGracePeriodMinutes', 'eventOvertimeEmptyMinutes',
  'aiPipelineEnabled', 'aiDefaultTargetLocales', 'aiLlmProvider',
  'aiAsrProvider', 'aiTtsEngine', 'aiMaxConcurrentJobs', 'aiJobMaxAttempts',
  'aiArtifactRetentionDays', 'aiConsentDisclosure', 'aiOutputsRequireApproval',
  'updatedAt',
] as const;

/** Strip the non-public columns from a settings row. */
export function publicSettings<T extends Record<string, unknown>>(
  settings: T,
): SenzaCampiNonPubblici<T> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (key in NON_PUBLIC_SETTING_FIELDS) continue;
    out[key] = value;
  }
  return out as SenzaCampiNonPubblici<T>;
}
