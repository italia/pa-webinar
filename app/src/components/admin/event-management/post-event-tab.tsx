// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useCallback, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';

import { Link, percorso } from '@/i18n/navigation';
import { useAvvioPipeline } from '@/hooks/use-avvio-pipeline';
import { messaggioErroreApi } from '@/lib/api-error-message';
import { durataEffettiva } from '@/lib/recording/legacy-retention';

import CallSessionsPanel from '../call-sessions-panel';
import EventConsentProofsPanel from '../event-consent-proofs-panel';
import EventFeedbackPanel from '../event-feedback-panel';
import GlossaryManager from '../glossary-manager';
import PostEventConfig, { type PostEventVisibility } from '../post-event-config';
import RecordingManagement from '../recording-management';
import CaptionsTranscriptPanel from '../captions-transcript-panel';
import EventReportPanel from '../event-report-panel';
import EventClosingChecklist, { ANCORE_CHIUSURA } from '../event-closing-checklist';
import EventRoomReview from '../event-room-review';

import { C_PRIMARY, C_MUTED, CAPTION, Svg, type EventData, H, KV } from './shared';

export default function PostEventTab({
  event,
  status,
  paginaPostEvento,
  onPaginaPostEvento,
  viaToken,
  onMateriali,
  governo = false,
}: {
  event: EventData;
  status: string;
  viaToken: string | null;
  /** Chi governa soltanto: della registrazione vede i metadati, non il
   *  contenuto ne' le scelte che lo espongono (lib/recording/content-access). */
  governo?: boolean;
  onMateriali: () => void;
  paginaPostEvento: PostEventVisibility;
  onPaginaPostEvento: (patch: Partial<PostEventVisibility>) => void;
}) {
  const td = useTranslations('admin.eventDetail');
  const t = useTranslations('admin');
  const tfb = useTranslations('admin.feedbackPanel');
  const tg = useTranslations('admin.glossary');
  const tct = useTranslations('admin.captionsTranscript');
  const trp = useTranslations('admin.eventReport');
  const trr = useTranslations('admin.roomReview');
  const tcp = useTranslations('admin.consentProofs');
  const tApi = useTranslations('apiErrors');
  const locale = useLocale();
  const format = useFormatter();
  const isEnded = status === 'ENDED' || status === 'ARCHIVED';
  // La durata che vale davvero, con il limite degli eventi nati prima della regola.
  const durataGoverno = durataEffettiva(event);

  // Colore della pastiglia dell'azione nel registro GDPR.
  const actionColor = (action: string) => {
    if (action === 'DATA_DELETED') return { bg: '#FFF3CD', fg: '#856404' };
    if (action === 'DATA_EXPORTED') return { bg: '#D1ECF1', fg: '#0C5460' };
    if (action === 'CONSENT_WITHDRAWN') return { bg: '#F3E5F5', fg: '#5B2C6F' };
    return { bg: '#D4EDDA', fg: '#155724' };
  };
  // A Recording ROW exists (live capture happened) → the AI pipeline can run on
  // it. Gated on the row, NOT on recordingUrl: an externally/manually-set
  // recordingUrl has no Recording row, so generate-ai would 404 — the button
  // must not offer an action that can never succeed.
  const hasRecording = event.hasRecordingRow;
  const avviaPipeline = useAvvioPipeline();
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiGenMsg, setAiGenMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // One-click "generate AI": flips aiTranscriptEnabled AND enqueues in one shot,
  // closing the trap where enabling the flag alone never triggers the pipeline.
  const generateAi = useCallback(async () => {
    setGeneratingAi(true);
    setAiGenMsg(null);
    try {
      const res = await avviaPipeline(`/api/admin/events/${event.id}/generate-ai`, {
        summary: true,
      });
      if (!res) return;
      const data = (await res.json().catch(() => ({}))) as {
        enqueued?: number;
        tracksPending?: boolean;
        code?: string;
      };
      if (!res.ok) {
        setAiGenMsg({
          ok: false,
          text: messaggioErroreApi(
            res.status,
            tApi,
            td('aiGenerateError'),
            { 404: td('aiGenerateNoRecording') },
            data.code
          ),
        });
      } else {
        const accodati =
          (data.enqueued ?? 0) > 0 ? td('aiGenerateQueued') : td('aiGenerateAlready');
        setAiGenMsg({
          ok: true,
          text: data.tracksPending ? tApi('tracksPending') : accodati,
        });
      }
    } catch {
      setAiGenMsg({ ok: false, text: td('aiGenerateError') });
    } finally {
      setGeneratingAi(false);
    }
  }, [event.id, td, tApi, avviaPipeline]);

  // Il file video: riprodurlo, scaricarlo, pubblicarlo, cancellarlo. A
  // evento concluso e' la prima cosa da fare, e sta in cima.
  const registrazioneInCima = status === 'ENDED' || status === 'ARCHIVED';
  // Chi governa soltanto vede che la registrazione c'e' e com'e', non il file:
  // riprodurla, pubblicarla o cancellarla e' di chi organizza l'evento.
  const bloccoRegistrazione = governo ? (
    <div className="mb-4" id={ANCORE_CHIUSURA.registrazione} tabIndex={-1}>
      <H>{td('recordingSection')}</H>
      <div className="alert alert-info mb-3" role="note" style={{ fontSize: '0.88rem' }}>
        {td('governance.recording')}
      </div>
      <dl className="mb-0">
        <KV
          label={td('governance.recordingFile')}
          value={event.recordingUrl ? td('governance.present') : td('governance.absent')}
        />
        {event.recordingUrl && (
          <>
            <KV
              label={td('governance.recordingPublished')}
              value={
                event.recordingPublished ? td('governance.yes') : td('governance.no')
              }
            />
            {event.recordingDuration != null && (
              <KV
                label={td('governance.recordingDuration')}
                value={format.number(Math.round(event.recordingDuration / 60), {
                  style: 'unit',
                  unit: 'minute',
                })}
              />
            )}
            {event.recordingFileSize != null && (
              <KV
                label={td('governance.recordingSize')}
                value={format.number(event.recordingFileSize / 1024 / 1024, {
                  maximumFractionDigits: 0,
                  style: 'unit',
                  unit: 'megabyte',
                })}
              />
            )}
          </>
        )}
        {/* Quanto dura la registrazione: un metadato, che sceglie chi organizza. */}
        <KV
          label={td('governance.recordingRetention')}
          value={
            durataGoverno
              ? td('governance.recordingRetentionDays', { days: durataGoverno })
              : td('governance.recordingRetentionNone')
          }
        />
      </dl>
    </div>
  ) : (
    <div className="mb-4" id={ANCORE_CHIUSURA.registrazione} tabIndex={-1}>
      <H>{td('recordingSection')}</H>
      <RecordingManagement
        event={{
          id: event.id,
          slug: event.slug,
          status,
          eventType: event.eventType,
          recordingEnabled: event.recordingEnabled,
          recordingDestination: event.recordingDestination,
          recordingUrl: event.recordingUrl,
          tempRecordingUrl: event.tempRecordingUrl,
          tempRecordingStartedAt: event.tempRecordingStartedAt,
          recordingPublished: event.recordingPublished,
          recordingPublishedAt: event.recordingPublishedAt,
          recordingAudience: event.recordingAudience,
          recordingFileSize: event.recordingFileSize,
          recordingDuration: event.recordingDuration,
          recordingDeleteAfterDays: event.recordingDeleteAfterDays,
          legacyRecordingRetention: event.legacyRecordingRetention,
          dataRetentionDays: event.dataRetentionDays,
          moderatorToken: event.moderatorToken,
        }}
        riproducibile={event.recordingPlayable ?? true}
        slidesRecordingId={event.slidesRecordingId ?? null}
      />
    </div>
  );

  return (
    <>
      {/* In cima, a evento finito: cosa resta da fare, voce per voce, con il
          pulsante che porta alla parte qui sotto dove la si fa. */}
      {isEnded && (
        <EventClosingChecklist
          eventId={event.id}
          token={viaToken}
          conTrascrizioneDaiSottotitoli={event.captionsTranscriptEnabled}
          onMateriali={onMateriali}
        />
      )}
      {registrazioneInCima && bloccoRegistrazione}
      {/* Cosa succede dopo l'evento: prima le regole — pagina pubblica,
          libreria, feedback — e poi cio' che ne e' uscito. Decisione e
          risultato si leggono nello stesso posto. */}
      {!governo && (
        <div id={ANCORE_CHIUSURA.pagina} tabIndex={-1}>
          <H>{td('postEventTitle')}</H>
          {/* I valori correnti, non quelli del caricamento: la scheda si
            rimonta ogni volta che la si riapre. */}
          <PostEventConfig
            onPublicPageChange={onPaginaPostEvento}
            event={{
              id: event.id,
              moderatorToken: event.moderatorToken,
              postEventPublic: paginaPostEvento.postEventPublic,
              postEventPublicUntil: paginaPostEvento.postEventPublicUntil,
              libraryListed: event.libraryListed,
              recordingDestination: event.recordingDestination,
              recordingAudience: event.recordingAudience,
              hasPlayableRecording:
                (event.recordingPublished && !!event.recordingUrl) || !!event.youtubeUrl,
              postEventShowQA: event.postEventShowQA,
              postEventShowMaterials: event.postEventShowMaterials,
              postEventShowPolls: event.postEventShowPolls,
              postEventShowFeedback: event.postEventShowFeedback,
              postEventShowRecap: event.postEventShowRecap,
              postEventShowWordCloud: event.postEventShowWordCloud,
              postEventEmailEnabled: event.postEventEmailEnabled,
              recordingNotifyEnabled: event.recordingNotifyEnabled,
              recordingNotifiedAt: event.recordingNotifiedAt,
              feedbackEnabled: event.feedbackEnabled,
              dataRetentionDays: event.dataRetentionDays,
            }}
          />
        </div>
      )}

      {/* Cosa e' successo in sala, da rivedere a evento finito: subito dopo
          le regole su cosa la pagina pubblica mostra. */}
      {isEnded && !governo && (
        <div className="mb-4" id={ANCORE_CHIUSURA.sala} tabIndex={-1}>
          <H>{trr('title')}</H>
          <EventRoomReview
            eventId={event.id}
            slug={event.slug}
            token={event.moderatorToken}
            concluso={status === 'ENDED'}
          />
        </div>
      )}

      {/* Le valutazioni di chi ha partecipato, subito sotto le regole che le
          raccolgono e le pubblicano. */}
      <div className="mb-4" id={ANCORE_CHIUSURA.valutazioni} tabIndex={-1}>
        <H>{tfb('title')}</H>
        <EventFeedbackPanel eventId={event.id} token={viaToken} />
      </div>

      {/* Il resoconto dell'evento: dopo le valutazioni, che ne fanno parte.
          Lo chiede lo staff (accende il modello linguistico), non chi arriva
          con il link del moderatore. */}
      {!viaToken && (
        <div className="mb-4" id={ANCORE_CHIUSURA.resoconto} tabIndex={-1}>
          <H>{trp('title')}</H>
          <EventReportPanel eventId={event.id} locale={locale} />
        </div>
      )}

      {/* CTA prominente verso la gestione AI completa del video:
          trascrizione (testo + diarization), sintesi, traduzioni.
          È il collegamento che mancava fra evento e post-produzione. */}
      <div
        id={ANCORE_CHIUSURA.ai}
        tabIndex={-1}
        className="mb-4 p-4"
        style={{
          border: `1px solid ${C_PRIMARY}33`,
          borderRadius: 12,
          background: 'linear-gradient(135deg, #f5f9ff 0%, #ffffff 70%)',
        }}
      >
        <H>{td('aiManageTitle')}</H>
        <p style={{ color: C_MUTED, fontSize: '0.9rem', maxWidth: 640 }}>
          {td('aiManageDesc')}
        </p>
        {isEnded ? (
          <div className="d-flex flex-column gap-2">
            <div className="d-flex flex-wrap gap-2">
              {hasRecording && !governo && (
                <button
                  type="button"
                  className="btn btn-primary d-inline-flex align-items-center gap-2"
                  onClick={generateAi}
                  disabled={generatingAi}
                >
                  <Svg name="video" size={16} />{' '}
                  {generatingAi ? td('aiGenerateRunning') : td('aiGenerateCta')}
                </button>
              )}
              <Link
                href={percorso(`/admin/postprod?eventId=${event.id}`)}
                className={`btn d-inline-flex align-items-center gap-2 ${
                  hasRecording ? 'btn-outline-primary' : 'btn-primary'
                }`}
              >
                {td('aiManageCta')}
              </Link>
            </div>
            {aiGenMsg && (
              <div
                className={`alert ${aiGenMsg.ok ? 'alert-success' : 'alert-danger'} mb-0 py-2`}
                role="status"
                style={{ fontSize: '0.85rem' }}
              >
                {aiGenMsg.text}
              </div>
            )}
            <small style={{ color: C_MUTED, fontSize: '0.8rem' }}>
              {hasRecording ? td('aiGenerateHelp') : td('aiGenerateNoRecording')}
            </small>
          </div>
        ) : (
          <div
            className="alert alert-info mb-0"
            role="note"
            style={{ fontSize: '0.88rem' }}
          >
            {td('aiManageNotEnded')}
          </div>
        )}
      </div>

      {/* La trascrizione dai sottotitoli live, se l'evento la tiene: si legge
          e si pubblica anche senza video e senza pipeline AI. */}
      {event.captionsTranscriptEnabled && !governo && (
        <div className="mb-4" id={ANCORE_CHIUSURA.trascrizione} tabIndex={-1}>
          <H>{tct('title')}</H>
          <CaptionsTranscriptPanel
            eventId={event.id}
            moderatorToken={event.moderatorToken}
            isEnded={isEnded}
          />
        </div>
      )}

      {/* Il glossario dell'evento: termini e sigle per trascrizione, traduzioni
          e doppiaggio, in aggiunta a quelli dell'istanza. Serve anche prima
          della fine: si compila quando si prepara l'evento. */}
      <div className="mb-4">
        <H>{tg('eventTitle')}</H>
        <p style={{ color: C_MUTED, fontSize: '0.9rem', maxWidth: 680 }}>
          {tg('eventIntro')}
        </p>
        <GlossaryManager
          apiBase={`/api/admin/events/${event.id}/glossary`}
          token={viaToken}
          scope="event"
        />
      </div>

      {!registrazioneInCima && bloccoRegistrazione}

      {/* Le sessioni sono il registro di cio' che e' successo in sala: chi si
          e' collegato, quando, per quanto. Stanno qui perche' si leggono dopo,
          insieme al video e alla trascrizione. */}
      <div className="mt-4">
        {!governo && (
          <div className="mb-4">
            <H>{td('callSessions')}</H>
            <CallSessionsPanel
              eventId={event.id}
              eventSlug={event.slug}
              moderatorToken={event.moderatorToken}
            />
          </div>
        )}

        {/* Le prove dei consensi, con i nomi: solo per lo staff. */}
        {!viaToken && (
          <div className="mb-4">
            <H>{tcp('title')}</H>
            <p style={{ color: C_MUTED, fontSize: '0.9rem', maxWidth: 680 }}>
              {tcp('intro')}
            </p>
            <EventConsentProofsPanel eventId={event.id} locale={locale} />
          </div>
        )}

        {event.gdprAuditLogs.length > 0 && (
          <div>
            <H>{t('gdprAuditLog.title')}</H>
            <div style={{ ...CAPTION, marginBottom: 8 }}>
              {t('gdprAuditLog.subtitle')}
            </div>
            <div className="table-responsive">
              <table
                className="table table-hover align-middle"
                style={{ fontSize: '0.85rem' }}
              >
                <thead>
                  <tr>
                    <th>{t('gdprAuditLog.date')}</th>
                    <th>{t('gdprAuditLog.action')}</th>
                    <th>{t('gdprAuditLog.recordCount')}</th>
                    <th>{t('gdprAuditLog.details')}</th>
                  </tr>
                </thead>
                <tbody>
                  {event.gdprAuditLogs.map((log) => {
                    const c = actionColor(log.action);
                    return (
                      <tr key={log.id}>
                        <td>
                          {format.dateTime(new Date(log.createdAt), {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </td>
                        <td>
                          <span
                            className="px-2 py-1 rounded-pill"
                            style={{
                              fontSize: '0.72rem',
                              fontWeight: 600,
                              background: c.bg,
                              color: c.fg,
                            }}
                          >
                            {t(`gdprAuditLog.actions.${log.action}`)}
                          </span>
                        </td>
                        <td>{log.recordCount}</td>
                        <td style={{ maxWidth: 200 }} className="text-truncate">
                          {log.details ? JSON.stringify(JSON.parse(log.details)) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
