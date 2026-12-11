// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useTranslations, useFormatter } from 'next-intl';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
} from 'design-react-kit';

import { Icon } from '@/components/ui/icon';
import ToggleSwitch from '@/components/ui/toggle-switch';
import { useRouter, Link, percorso } from '@/i18n/navigation';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { codiceErrore, messaggioErroreApi } from '@/lib/api-error-message';
import { esitoPubblicazione, type Destinazione } from '@/lib/recording/destination';
import {
  NESSUNA_CANCELLAZIONE,
  RETENTION_OPTIONS,
  retentionChoices,
} from '@/lib/recording/retention-options';
import { useOptionalSettings } from '@/lib/settings-context';
import { durataEffettiva, limiteDurataPrecedente } from '@/lib/recording/legacy-retention';

import RecordingUploadWidget from './recording-upload-widget';

interface RecordingManagementProps {
  event: {
    id: string;
    slug: string;
    status: string;
    eventType: string;
    recordingEnabled: boolean;
    recordingDestination: Destinazione;
    recordingUrl: string | null;
    tempRecordingUrl: string | null;
    tempRecordingStartedAt: string | null;
    recordingPublished: boolean;
    recordingPublishedAt: string | null;
    recordingAudience: 'PUBLIC' | 'REGISTRANTS';
    recordingFileSize: number | null;
    recordingDuration: number | null;
    recordingDeleteAfterDays: number | null;
    /** Evento nato prima che la registrazione si separasse dai dati
     *  (lib/recording/legacy-retention): con `dataRetentionDays`, il limite della
     *  durata finche' il video non e' pubblicato. */
    legacyRecordingRetention?: boolean;
    dataRetentionDays?: number;
    moderatorToken: string;
  };
  jibriAvailable?: boolean;
  /** Chi guarda puo' aprire il file dalla rotta dell'app: chi organizza
   *  l'evento, o chiunque se e' pubblicato per tutti. Con il solo link di
   *  conduzione la rotta lo rifiuterebbe: niente riproduci e scarica. */
  riproducibile?: boolean;
  /** La registrazione del video, quando ha slide presentate in sala da
   *  regolare (pagina della post-produzione, scheda «Slide»). */
  slidesRecordingId?: string | null;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(1)} GB`;
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(0)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

export default function RecordingManagement({
  event,
  jibriAvailable = true,
  riproducibile = true,
  slidesRecordingId = null,
}: RecordingManagementProps) {
  const t = useTranslations('recording');
  const tApi = useTranslations('apiErrors');
  const toast = useToast();
  const confirm = useConfirm();
  const fmt = useFormatter();
  const router = useRouter();

  const [published, setPublished] = useState(event.recordingPublished);
  const [audience, setAudience] = useState(event.recordingAudience);
  const [retentionDays, setRetentionDays] = useState<number | null>(event.recordingDeleteAfterDays);
  // "No deletion" only where the instance allows it, or while it is the value.
  const keepForeverAllowed = useOptionalSettings()?.recordingKeepForeverAllowed ?? false;
  const [saving, setSaving] = useState(false);
  const [liveElapsed, setLiveElapsed] = useState('');
  const intervalRef = useRef<ReturnType<typeof setInterval>>(undefined);

  const hasRecording = !!(event.recordingUrl || event.tempRecordingUrl);
  // Negli eventi nati prima della regola, finche' il video non e' pubblicato, la
  // durata non va oltre la conservazione dei dati: le scelte piu' lunghe e
  // «nessuna cancellazione» si spengono, e il pannello mostra quella che vale.
  const vecchiaRegola = {
    legacyRecordingRetention: event.legacyRecordingRetention,
    recordingPublished: published,
    dataRetentionDays: event.dataRetentionDays ?? 30,
  };
  const limiteDurata = limiteDurataPrecedente(vecchiaRegola);
  const durataMostrata = durataEffettiva({
    ...vecchiaRegola,
    recordingDeleteAfterDays: retentionDays,
  });
  const sceltePossibili = [
    ...retentionChoices(keepForeverAllowed, retentionDays).map((o) => ({
      value: o.value as number,
      label: t(o.labelKey),
    })),
    // La conservazione dei dati come scelta, se non e' gia' fra le altre.
    ...(limiteDurata !== null && !RETENTION_OPTIONS.some((o) => o.value === limiteDurata)
      ? [{ value: limiteDurata, label: t('retention.days', { count: limiteDurata }) }]
      : []),
  ].sort((a, b) =>
    a.value === NESSUNA_CANCELLAZIONE ? 1 : b.value === NESSUNA_CANCELLAZIONE ? -1 : a.value - b.value
  );
  const isLive = event.status === 'LIVE';
  const esito = esitoPubblicazione(event);

  // Un evento senza destinazione non si blocca: i consensi raccolti non dicono
  // dove sarebbe andato il video, e lo si dice a chi pubblica, compreso chi lo
  // fa caricando un file, che si pubblica da solo.
  const avvisoDestinazione = esito === 'senzaDestinazione' && (
    <Alert color="warning" className="mb-3">
      {t('destinationMissing')}
    </Alert>
  );

  // Il file caricato cambia pubblicazione e pubblico sul server: quando la
  // pagina si rilegge, le scelte mostrate seguono.
  useEffect(() => setPublished(event.recordingPublished), [event.recordingPublished]);
  useEffect(() => setAudience(event.recordingAudience), [event.recordingAudience]);

  useEffect(() => {
    if (!isLive || !event.tempRecordingStartedAt) return;
    const startMs = new Date(event.tempRecordingStartedAt).getTime();
    function tick() {
      const elapsed = Math.floor((Date.now() - startMs) / 1000);
      setLiveElapsed(formatDuration(Math.max(0, elapsed)));
    }
    tick();
    intervalRef.current = setInterval(tick, 1000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [isLive, event.tempRecordingStartedAt]);

  /** Salva un campo dell'evento: il motivo se il server non l'ha salvato, null
   *  se l'ha salvato. Un rifiuto per la destinazione dice cosa non si puo' fare. */
  const updateField = useCallback(
    async (data: Record<string, unknown>): Promise<string | null> => {
      setSaving(true);
      try {
        const r = await fetch(`/api/events/${event.id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${event.moderatorToken}`,
          },
          body: JSON.stringify(data),
        });
        if (r.ok) return null;
        return messaggioErroreApi(r.status, tApi, t('saveFailed'), {}, await codiceErrore(r));
      } catch {
        return t('saveFailed');
      } finally {
        setSaving(false);
      }
    },
    [event.id, event.moderatorToken, t, tApi],
  );

  // Pubblicazione e pubblico decidono chi vede il video: se il server non
  // salva, la scelta torna com'era e lo si dice, invece di mostrare uno stato
  // che non e' quello vero.
  const handleTogglePublish = useCallback(async () => {
    const next = !published;
    setPublished(next);
    const errore = await updateField({ recordingPublished: next });
    if (errore) {
      setPublished(!next);
      toast.error(errore);
    }
  }, [published, updateField, toast]);

  const handleAudienceChange = useCallback(
    async (next: 'PUBLIC' | 'REGISTRANTS') => {
      const prima = audience;
      setAudience(next);
      const errore = await updateField({ recordingAudience: next });
      if (errore) {
        setAudience(prima);
        toast.error(errore);
        return;
      }
      // Il pubblico decide anche cio' che la pagina dice delle domande e della
      // libreria: il pannello qui accanto rilegge l'evento.
      router.refresh();
    },
    [audience, updateField, toast, router],
  );

  // La durata decide quando la registrazione si cancella: se il server non la
  // salva, la scelta torna com'era e lo si dice.
  const handleRetentionChange = useCallback(
    async (days: number) => {
      const prima = retentionDays;
      const val = days === NESSUNA_CANCELLAZIONE ? null : days;
      setRetentionDays(val);
      const errore = await updateField({ recordingDeleteAfterDays: val });
      if (errore) {
        setRetentionDays(prima);
        toast.error(errore);
      }
    },
    [retentionDays, updateField, toast],
  );

  const handleDelete = useCallback(async () => {
    const ok = await confirm({
      title: t('deleteConfirmTitle'),
      message: t('deleteConfirm'),
      confirmLabel: t('delete'),
      danger: true,
    });
    if (!ok) return;
    const r = await fetch(`/api/events/${event.slug}/recording`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${event.moderatorToken}` },
    });
    if (!r.ok) {
      toast.error(t('deleteFailed'));
      return;
    }
    toast.success(t('deleteSuccess'));
    router.refresh();
  }, [event.slug, event.moderatorToken, t, router, confirm, toast]);

  if (!event.recordingEnabled && !hasRecording) {
    return (
      <Card className="shadow-sm border-0 mb-4" style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}>
        <CardBody className="p-4">
          <h5 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
            {t('management')}
          </h5>
          <div className="text-muted mb-3" style={{ fontSize: '0.9rem' }}>
            {t('disabledHint')}
          </div>
          {avvisoDestinazione}
          <RecordingUploadWidget eventId={event.id} />
        </CardBody>
      </Card>
    );
  }

  if (!jibriAvailable && !hasRecording) {
    return (
      <Card className="shadow-sm border-0 mb-4" style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}>
        <CardBody className="p-4">
          <h5 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
            {t('management')}
          </h5>
          <Alert color="warning" className="mb-0">
            {t('notConfigured')}
          </Alert>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card className="shadow-sm border-0 mb-4" style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}>
      <CardBody className="p-4">
        <div className="d-flex justify-content-between align-items-center mb-3">
          <h5 className="fw-semibold mb-0" style={{ color: 'var(--app-text)' }}>
            {t('management')}
          </h5>
          {isLive && event.tempRecordingStartedAt && (
            <Badge color="danger" pill className="px-2 py-1">
              <span className="me-1 pulse-dot" aria-hidden="true">●</span>
              {t('inProgress')}
            </Badge>
          )}
        </div>

        {/* Live recording in progress */}
        {isLive && event.tempRecordingStartedAt && (
          <div className="mb-3 p-3 rounded" style={{ background: '#FFF3CD' }}>
            <div className="d-flex justify-content-between align-items-center">
              <div>
                <div className="fw-semibold" style={{ fontSize: '0.9rem' }}>
                  {t('duration')}: <span className="font-monospace">{liveElapsed}</span>
                </div>
                <div className="text-muted" style={{ fontSize: '0.82rem' }}>
                  {t('startedAt')}: {fmt.dateTime(new Date(event.tempRecordingStartedAt), { hour: '2-digit', minute: '2-digit', second: '2-digit' })} ({t('automatic')})
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Recording available (post-event) */}
        {!isLive && hasRecording && (
          <>
            {/* L'icona la disegna Bootstrap Italia: niente padding orizzontale
                ridotto, niente seconda icona (globals.scss, .alert). */}
            <Alert color="success" className="mb-3">
              <span className="fw-semibold">{t('available')}</span>
            </Alert>

            {avvisoDestinazione}

            {event.recordingDuration && (
              <div className="text-muted mb-1" style={{ fontSize: '0.85rem' }}>
                {t('duration')}: {formatDuration(event.recordingDuration)}
              </div>
            )}
            {event.recordingFileSize && (
              <div className="text-muted mb-1" style={{ fontSize: '0.85rem' }}>
                {t('fileSize')}: {formatFileSize(event.recordingFileSize)}
              </div>
            )}
            {event.recordingUrl && (
              <div
                className="mb-3 mt-2"
                style={{
                  background: '#f5f7fb',
                  padding: 8,
                  borderRadius: 4,
                  wordBreak: 'break-all',
                  fontSize: 12,
                  fontFamily: "'Roboto Mono', monospace",
                }}
              >
                {event.recordingUrl}
              </div>
            )}

            {/* Publish toggle */}
            <div className="border rounded p-3 mb-3">
              <div className="d-flex justify-content-between align-items-start">
                <div className="me-3">
                  <div className="fw-semibold" style={{ color: 'var(--app-text)' }}>
                    {t('publish')}
                  </div>
                  <div className="text-secondary" style={{ fontSize: '0.85rem' }}>
                    {t('publishDesc')}
                  </div>
                </div>
                <ToggleSwitch
                  label=""
                  ariaLabel={t('publish')}
                  checked={published}
                  onChange={handleTogglePublish}
                  disabled={saving}
                />
              </div>
              {/* La pagina come la vedra' chi la apre, video compreso, anche
                  prima di pubblicare (solo per lo staff). */}
              <Link
                href={percorso(`/events/${event.slug}?anteprima=1`)}
                target="_blank"
                className="d-inline-flex align-items-center gap-1 mt-2 small"
              >
                <Icon icon="it-external-link" size="sm" />
                {t('previewPublicPage')}
              </Link>
            </div>

            {/* Chi vede la registrazione pubblicata (lib/recording/audience). */}
            <div className="border rounded p-3 mb-3">
              <fieldset className="border-0 p-0 m-0">
                <legend
                  className="fw-semibold mb-2 fs-6 float-none w-auto p-0"
                  style={{ color: 'var(--app-text)' }}
                >
                  {t('audienceLabel')}
                </legend>
                {(['PUBLIC', 'REGISTRANTS'] as const).map((value) => (
                  <div key={value} className="form-check my-1">
                    <input
                      type="radio"
                      id={`audience-${value}`}
                      name="recording-audience"
                      checked={audience === value}
                      onChange={() => handleAudienceChange(value)}
                      disabled={saving || (value === 'PUBLIC' && esito === 'riservata')}
                    />
                    <label htmlFor={`audience-${value}`}>
                      {value === 'PUBLIC' ? t('audiencePublic') : t('audienceRegistrants')}
                      <span className="d-block text-secondary" style={{ fontSize: '0.85rem' }}>
                        {value === 'PUBLIC' ? t('audiencePublicDesc') : t('audienceRegistrantsDesc')}
                      </span>
                    </label>
                  </div>
                ))}
                {esito === 'riservata' && (
                  <div className="text-muted mt-2" style={{ fontSize: '0.8rem' }}>
                    {t('audienceReservedNote')}
                  </div>
                )}
              </fieldset>
            </div>

            {/* Action buttons */}
            <div className="d-flex align-items-center gap-3 flex-wrap">
              {event.recordingUrl && riproducibile && (
                <>
                  <a
                    href={event.recordingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
                  >
                    <Icon icon="it-video" size="sm" color="white" />
                    {t('play')}
                  </a>
                  <a
                    href={event.recordingUrl}
                    download
                    className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-1"
                  >
                    <Icon icon="it-download" size="sm" />
                    {t('download')}
                  </a>
                  {/* Apre la gestione post-produzione (trascrizione, speaker,
                      traduzione, editor) per questo evento. */}
                  <Link
                    href={percorso(`/admin/postprod?eventId=${event.id}`)}
                    className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1"
                  >
                    <Icon icon="it-comment" size="sm" />
                    {t('transcriptManage')}
                  </Link>
                  {/* Le slide presentate in sala, accanto al video sulla
                      pagina pubblica: si mostrano, si allineano e si provano
                      dalla scheda «Slide» della registrazione. */}
                  {slidesRecordingId && (
                    <Link
                      href={percorso(`/admin/postprod/${slidesRecordingId}?tab=slides`)}
                      className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1"
                    >
                      <Icon icon="it-presentation" size="sm" />
                      {t('slidesManage')}
                    </Link>
                  )}
                </>
              )}
              <Button
                color="danger"
                outline
                size="sm"
                className="d-inline-flex align-items-center gap-1"
                onClick={handleDelete}
              >
                <Icon icon="it-delete" size="sm" />
                {t('delete')}
              </Button>
            </div>
          </>
        )}

        {/* La durata della registrazione: una scelta dell'evento, non del
            file. Vale anche prima che il video ci sia, e dopo che lo si e'
            tolto, per cio' che resta (trascrizioni, sintesi, traduzioni). Le
            scelte del design system (form-check): il pallino nativo da 13 px
            era troppo piccolo da colpire. Il bordo sul contenitore: su quello
            del fieldset la legenda si siederebbe sopra la linea, tagliandola. */}
        {!isLive && (
          <div className="border rounded p-3 mb-3">
            <fieldset className="border-0 p-0 m-0">
              <legend
                className="fw-semibold mb-2 fs-6 float-none w-auto p-0"
                style={{ color: 'var(--app-text)' }}
              >
                {t('retentionLabel')}
              </legend>
              {sceltePossibili.map(({ value, label }) => (
                <div key={value} className="form-check my-1">
                  <input
                    type="radio"
                    id={`retention-${value}`}
                    name="retention"
                    checked={
                      value === NESSUNA_CANCELLAZIONE ? durataMostrata === null : durataMostrata === value
                    }
                    onChange={() => handleRetentionChange(value)}
                    disabled={
                      saving ||
                      (limiteDurata !== null &&
                        (value === NESSUNA_CANCELLAZIONE || value > limiteDurata))
                    }
                    aria-describedby={limiteDurata !== null ? 'retention-legacy' : undefined}
                  />
                  <label htmlFor={`retention-${value}`} style={{ fontSize: '0.88rem' }}>
                    {label}
                  </label>
                </div>
              ))}
              {limiteDurata !== null && (
                <div id="retention-legacy" className="mt-2" style={{ fontSize: '0.8rem' }}>
                  {t('retentionLegacy', { days: limiteDurata })}
                </div>
              )}
              <div className="text-muted mt-2" style={{ fontSize: '0.8rem' }}>
                {t('retentionNote')}
              </div>
            </fieldset>
          </div>
        )}

        {/* Replace the existing recording with a different MP4 —
            useful after editing the Jibri output offline or swapping
            for a MsTeams export. Hidden while a live recording is
            running to avoid racing against Jibri's own upload. */}
        {!isLive && (
          <>
            {!hasRecording && avvisoDestinazione}
            <RecordingUploadWidget eventId={event.id} compact />
          </>
        )}
      </CardBody>
    </Card>
  );
}
