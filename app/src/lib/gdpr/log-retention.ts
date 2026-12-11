// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Conservazione delle righe che non appartengono a un evento: la coda delle
 * email e il registro delle azioni privilegiate. La pulizia per evento non le
 * raggiunge, quindi senza queste regole restavano per sempre.
 *
 * I valori predefiniti si possono cambiare con una variabile d'ambiente: la
 * durata giusta la decide il titolare del trattamento di ogni installazione.
 */

/** Giorni dopo i quali un'email inviata o fallita esce dalla coda. */
const EMAIL_OUTBOX_RETENTION_DAYS_DEFAULT = 30;

/** Giorni dopo i quali il registro audit perde IP, user agent e nomi. */
const AUDIT_LOG_PERSONAL_DATA_RETENTION_DAYS_DEFAULT = 90;

function days(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

export function emailOutboxRetentionDays(): number {
  return days('EMAIL_OUTBOX_RETENTION_DAYS', EMAIL_OUTBOX_RETENTION_DAYS_DEFAULT);
}

/** Days after which an audit row is deleted altogether. */
const AUDIT_LOG_RETENTION_DAYS_DEFAULT = 365;

/**
 * How long the audit register keeps its rows, or `null` to keep them for
 * good (`AUDIT_LOG_RETENTION_DAYS=0`, for an installation whose policy asks
 * for a longer or open-ended register). Never shorter than the period in
 * which a row keeps IP and user agent: those are removed first, the row
 * after.
 */
export function auditLogRetentionDays(): number | null {
  if (process.env.AUDIT_LOG_RETENTION_DAYS?.trim() === '0') return null;
  return Math.max(
    days('AUDIT_LOG_RETENTION_DAYS', AUDIT_LOG_RETENTION_DAYS_DEFAULT),
    auditLogPersonalDataRetentionDays()
  );
}

export function auditLogPersonalDataRetentionDays(): number {
  return days(
    'AUDIT_LOG_PERSONAL_DATA_RETENTION_DAYS',
    AUDIT_LOG_PERSONAL_DATA_RETENTION_DAYS_DEFAULT
  );
}

/** Giorni senza accesso dopo i quali un account dello staff viene disattivato. */
const STAFF_INACTIVE_DEACTIVATE_DAYS_DEFAULT = 365;

/**
 * 0 spegne la disattivazione automatica: un'installazione che gestisce gli
 * account con le proprie procedure puo' non volerla.
 */
export function staffInactiveDeactivateDays(): number {
  const raw = process.env.STAFF_INACTIVE_DEACTIVATE_DAYS;
  if (raw !== undefined && raw.trim() === '0') return 0;
  return days('STAFF_INACTIVE_DEACTIVATE_DAYS', STAFF_INACTIVE_DEACTIVATE_DAYS_DEFAULT);
}

/** Days before the deactivation in which the account is told about it. */
const STAFF_INACTIVE_NOTICE_DAYS_DEFAULT = 45;

/**
 * How many days before deactivating an inactive staff account the GDPR
 * cleanup emails its owner; the account is deactivated only once that notice
 * is this old. `0` turns the notice off and deactivates at the threshold, as
 * without it. A notice not shorter than the deactivation period itself would
 * reach whoever skips a day: it is lowered to half of it.
 */
export function staffInactiveNoticeDays(deactivateDays: number): number {
  const raw = process.env.STAFF_INACTIVE_NOTICE_DAYS;
  if (raw !== undefined && raw.trim() === '0') return 0;
  const notice = days('STAFF_INACTIVE_NOTICE_DAYS', STAFF_INACTIVE_NOTICE_DAYS_DEFAULT);
  return notice < deactivateDays ? notice : Math.floor(deactivateDays / 2);
}

/** Le azioni del registro audit il cui dettaglio contiene nomi di persone. */
export const AUDIT_ACTIONS_WITH_NAMES = ['POSTPROD_SPEAKER_MAP'] as const;
