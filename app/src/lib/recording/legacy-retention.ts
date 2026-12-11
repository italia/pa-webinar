// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The recording period on events created before recordings were separated
 * from participant data (`Event.legacyRecordingRetention`). Their registrants
 * were told that a video that is not published is deleted with their data:
 * while the video is not published, the recording expires at the latest at
 * the data retention (`dataRetentionDays` from the same end the data counts
 * from, lib/gdpr/cleanup-selection), whatever period the event has. The
 * organizers can shorten it, not remove or lengthen it, and choosing it does
 * not move the start. A published video follows its period like any other,
 * from the publication and never from before `recordingRetentionFrom`;
 * unpublishing it, or attaching a new file, brings the promise back, counted
 * from that moment like the period of every event (`recordingRetentionFrom`),
 * so that choice does not delete the video at the next run.
 *
 * Pure module: used by the cleanup, the event route, the recording panel and
 * the privacy sheet.
 */
export interface EventoDurataPrecedente {
  legacyRecordingRetention?: boolean | null;
  recordingPublished: boolean;
  dataRetentionDays: number;
}

/**
 * Il massimo di giorni della registrazione non pubblicata, o null dove non c'e'
 * una promessa da tenere (eventi nuovi, o video pubblicato).
 */
export function limiteDurataPrecedente(evento: EventoDurataPrecedente): number | null {
  return evento.legacyRecordingRetention && !evento.recordingPublished
    ? evento.dataRetentionDays
    : null;
}

/**
 * La durata che vale davvero, in giorni (null: nessuna scadenza): quella scelta,
 * o la promessa se e' piu' corta o se non ce n'e' una.
 */
export function durataEffettiva(
  evento: EventoDurataPrecedente & { recordingDeleteAfterDays: number | null }
): number | null {
  const scelta = evento.recordingDeleteAfterDays || null;
  const limite = limiteDurataPrecedente(evento);
  if (limite === null) return scelta;
  return scelta === null ? limite : Math.min(scelta, limite);
}

/** Una durata nuova si puo' salvare: dentro la promessa, dove ce n'e' una. */
export function durataAmmessa(
  evento: EventoDurataPrecedente,
  giorni: number | null
): boolean {
  const limite = limiteDurataPrecedente(evento);
  return limite === null || (giorni !== null && giorni <= limite);
}
