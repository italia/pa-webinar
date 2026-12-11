// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useState, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import {
  Button,
  Card,
  CardBody,
  Input,
  TextArea,
  FormGroup,
  Alert,
  Col,
  Row,
  Badge,
} from 'design-react-kit';

import { Icon } from '@/components/ui/icon';
import ToggleSwitch from '@/components/ui/toggle-switch';
import { useConfirm } from '@/components/ui/confirm-dialog';
import RecordingRetentionSelect from '@/components/admin/recording-retention-select';
import type { Destinazione } from '@/lib/recording/destination';
import { MAX_RETENTION_DAYS } from '@/lib/validation/retention';
import { DEFAULT_RECORDING_RETENTION_DAYS } from '@/lib/recording/retention-options';

interface SerializedTemplate {
  id: string;
  name: string;
  description: string | null;
  icon: string;
  qaEnabled: boolean;
  chatEnabled: boolean;
  agendaEnabled: boolean;
  wordCloudEnabled: boolean;
  whiteboardEnabled: boolean;
  liveCaptionsEnabled: boolean;
  postEventPublic: boolean;
  postEventShowQA: boolean;
  offerAddressBook: boolean;
  audienceAnonymous: boolean;
  nicknamesEnabled: boolean;
  hostsAlwaysRecorded: boolean;
  recordingDestination: Destinazione;
  waitingRoomEngine: 'GARDEN' | 'GAME' | 'CLASSIC' | null;
  recordingEnabled: boolean;
  participantsCanUnmute: boolean;
  participantsCanStartVideo: boolean;
  participantsCanShareScreen: boolean;
  maxParticipants: number;
  defaultDurationMinutes: number | null;
  aiTranscriptEnabled: boolean;
  aiSummaryEnabled: boolean;
  aiTranslationEnabled: boolean;
  aiDubbingEnabled: boolean;
  multitrackRecordingEnabled: boolean;
  retainParticipantTracks: boolean;
  descriptionTemplate: Record<string, string> | null;
  defaultRetentionDays: number | null;
  recordingDeleteAfterDays: number | null;
  defaultExpectedSpeakers: number | null;
  isSystem: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  /** Quanti eventi sono nati da questo modello (Event.templateId). */
  eventCount?: number;
}

interface TemplateManagementProps {
  templates: SerializedTemplate[];
  /** Se l'installazione ha il servizio della lavagna di Jitsi: senza, il
   *  modello non la offre (vedi lib/jitsi/whiteboard.ts). */
  whiteboardInfraReady: boolean;
  /** Se l'installazione ha i sottotitoli live (lib/captions/availability):
   *  senza, il modello non li propone. */
  liveCaptionsAvailable: boolean;
}

interface EditingTemplate {
  name: string;
  description: string;
  icon: string;
  qaEnabled: boolean;
  chatEnabled: boolean;
  agendaEnabled: boolean;
  wordCloudEnabled: boolean;
  whiteboardEnabled: boolean;
  liveCaptionsEnabled: boolean;
  postEventPublic: boolean;
  postEventShowQA: boolean;
  offerAddressBook: boolean;
  audienceAnonymous: boolean;
  nicknamesEnabled: boolean;
  hostsAlwaysRecorded: boolean;
  /** Null: la sceglie chi crea l'evento. */
  recordingDestination: Destinazione;
  waitingRoomEngine: 'GARDEN' | 'GAME' | 'CLASSIC' | null;
  recordingEnabled: boolean;
  participantsCanUnmute: boolean;
  participantsCanStartVideo: boolean;
  participantsCanShareScreen: boolean;
  maxParticipants: number;
  defaultDurationMinutes: number | null;
  aiTranscriptEnabled: boolean;
  aiSummaryEnabled: boolean;
  aiTranslationEnabled: boolean;
  aiDubbingEnabled: boolean;
  multitrackRecordingEnabled: boolean;
  retainParticipantTracks: boolean;
  descriptionTemplateIt: string;
  /** Le altre lingue della descrizione, che qui non si modificano: si
   *  rimandano com'erano finche' l'italiano resta quello, e cadono quando
   *  l'italiano cambia (sarebbero la traduzione di un testo che non c'e' piu'). */
  descriptionTemplateOther: Record<string, string>;
  /** L'italiano com'era all'apertura. */
  descriptionTemplateItOriginal: string;
  defaultRetentionDays: number | null;
  recordingDeleteAfterDays: number | null;
  defaultExpectedSpeakers: number | null;
}

const DEFAULT_NEW: EditingTemplate = {
  name: '',
  description: '',
  icon: 'it-video',
  // Chat primaria, Q&A opt-in — stesso default di defaultMatrix() e dei
  // template di sistema: la chat è il canale principale, la Q&A si attiva
  // quando serve.
  qaEnabled: false,
  chatEnabled: true,
  agendaEnabled: false,
  wordCloudEnabled: false,
  whiteboardEnabled: false,
  // Come sugli eventi: i sottotitoli sono accesi finche' non li si spegne.
  liveCaptionsEnabled: true,
  postEventPublic: true,
  // Come sugli eventi: valgono le colonne, finche' il modello non sceglie.
  postEventShowQA: true,
  offerAddressBook: true,
  audienceAnonymous: false,
  nicknamesEnabled: false,
  hostsAlwaysRecorded: false,
  recordingDestination: null,
  waitingRoomEngine: null,
  recordingEnabled: false,
  participantsCanUnmute: false,
  participantsCanStartVideo: false,
  participantsCanShareScreen: false,
  maxParticipants: 300,
  defaultDurationMinutes: 60,
  aiTranscriptEnabled: false,
  aiSummaryEnabled: false,
  aiTranslationEnabled: false,
  aiDubbingEnabled: false,
  multitrackRecordingEnabled: false,
  retainParticipantTracks: false,
  descriptionTemplateIt: '',
  descriptionTemplateOther: {},
  descriptionTemplateItOriginal: '',
  defaultRetentionDays: null,
  // As on events: 365 days unless the template says otherwise.
  recordingDeleteAfterDays: DEFAULT_RECORDING_RETENTION_DAYS,
  defaultExpectedSpeakers: null,
};

export default function TemplateManagement({
  templates: initialTemplates,
  whiteboardInfraReady,
  liveCaptionsAvailable,
}: TemplateManagementProps) {
  const t = useTranslations('admin.templates');
  const tc = useTranslations('common');
  const confirm = useConfirm();
  const [templates, setTemplates] =
    useState<SerializedTemplate[]>(initialTemplates);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<EditingTemplate>(DEFAULT_NEW);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const startNew = useCallback(() => {
    setForm(DEFAULT_NEW);
    setEditing('new');
    setError('');
  }, []);

  const startEdit = useCallback((tpl: SerializedTemplate) => {
    setForm({
      name: tpl.name,
      description: tpl.description ?? '',
      icon: tpl.icon,
      qaEnabled: tpl.qaEnabled,
      chatEnabled: tpl.chatEnabled,
      agendaEnabled: tpl.agendaEnabled,
      wordCloudEnabled: tpl.wordCloudEnabled,
      whiteboardEnabled: tpl.whiteboardEnabled,
      liveCaptionsEnabled: tpl.liveCaptionsEnabled,
      postEventPublic: tpl.postEventPublic,
      postEventShowQA: tpl.postEventShowQA,
      offerAddressBook: tpl.offerAddressBook,
      audienceAnonymous: tpl.audienceAnonymous,
      nicknamesEnabled: tpl.nicknamesEnabled,
      hostsAlwaysRecorded: tpl.hostsAlwaysRecorded,
      recordingDestination: tpl.recordingDestination,
      waitingRoomEngine: tpl.waitingRoomEngine,
      recordingEnabled: tpl.recordingEnabled,
      participantsCanUnmute: tpl.participantsCanUnmute,
      participantsCanStartVideo: tpl.participantsCanStartVideo,
      participantsCanShareScreen: tpl.participantsCanShareScreen,
      maxParticipants: tpl.maxParticipants,
      defaultDurationMinutes: tpl.defaultDurationMinutes,
      aiTranscriptEnabled: tpl.aiTranscriptEnabled,
      aiSummaryEnabled: tpl.aiSummaryEnabled,
      aiTranslationEnabled: tpl.aiTranslationEnabled,
      aiDubbingEnabled: tpl.aiDubbingEnabled,
      multitrackRecordingEnabled: tpl.multitrackRecordingEnabled,
      retainParticipantTracks: tpl.retainParticipantTracks,
      descriptionTemplateIt: tpl.descriptionTemplate?.it ?? '',
      descriptionTemplateOther: Object.fromEntries(
        Object.entries(tpl.descriptionTemplate ?? {}).filter(([k]) => k !== 'it'),
      ),
      descriptionTemplateItOriginal: tpl.descriptionTemplate?.it ?? '',
      // Un valore salvato prima del limite attuale si riporta entro il
      // massimo: altrimenti il template non si risalverebbe piu'.
      defaultRetentionDays:
        tpl.defaultRetentionDays == null
          ? null
          : Math.min(tpl.defaultRetentionDays, MAX_RETENTION_DAYS),
      recordingDeleteAfterDays: tpl.recordingDeleteAfterDays ?? null,
      defaultExpectedSpeakers: tpl.defaultExpectedSpeakers,
    });
    setEditing(tpl.id);
    setError('');
  }, []);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setError('');
    try {
      const isNew = editing === 'new';
      // Mappa il campo UI `descriptionTemplateIt` sul JSON {it} atteso dall'API.
      const {
        descriptionTemplateIt,
        descriptionTemplateOther,
        descriptionTemplateItOriginal,
        ...rest
      } = form;
      const italiano = descriptionTemplateIt.trim();
      const altre = italiano === descriptionTemplateItOriginal.trim() ? descriptionTemplateOther : {};
      const descrizione = { ...altre, ...(italiano ? { it: italiano } : {}) };
      const payload = {
        ...rest,
        descriptionTemplate: Object.keys(descrizione).length > 0 ? descrizione : null,
      };
      const body = isNew ? payload : { id: editing, ...payload };

      const res = await fetch('/api/admin/templates', {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        // I campi rifiutati, con il nome che hanno nel modulo.
        const body = (await res.json().catch(() => ({}))) as {
          details?: Array<{ path?: Array<string | number> }>;
        };
        const etichette: Record<string, string> = {
          name: t('nameLabel'),
          description: t('descriptionLabel'),
          maxParticipants: t('maxParticipantsLabel'),
          defaultDurationMinutes: t('durationLabel'),
          defaultRetentionDays: t('retentionLabel'),
          recordingDeleteAfterDays: t('recordingRetentionLabel'),
          defaultExpectedSpeakers: t('expectedSpeakersLabel'),
          descriptionTemplate: t('descriptionTemplateLabel'),
        };
        const campi = [
          ...new Set(
            (body.details ?? [])
              .map((d) => etichette[String(d.path?.[0] ?? '')])
              .filter((e): e is string => Boolean(e)),
          ),
        ];
        setError(campi.length > 0 ? t('invalidFields', { fields: campi.join(', ') }) : tc('errorGeneric'));
        return;
      }

      const saved = await res.json();
      if (isNew) {
        setTemplates((prev) => [
          ...prev,
          { ...saved, createdAt: saved.createdAt, updatedAt: saved.updatedAt },
        ]);
      } else {
        // Gli eventi nati dal modello non cambiano salvandolo: il conteggio resta.
        setTemplates((prev) =>
          prev.map((tpl) => (tpl.id === saved.id ? { ...saved, eventCount: tpl.eventCount } : tpl)),
        );
      }
      setEditing(null);
    } catch {
      setError(tc('errorGeneric'));
    } finally {
      setSaving(false);
    }
  }, [editing, form, t, tc]);

  const handleDelete = useCallback(async (id: string) => {
    const ok = await confirm({
      title: tc('delete'),
      message: t('deleteConfirm'),
      confirmLabel: tc('delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/admin/templates?id=${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(String(res.status));
      setTemplates((prev) => prev.filter((tpl) => tpl.id !== id));
    } catch {
      setError(tc('errorGeneric'));
    }
  }, [confirm, t, tc]);

  const setField = useCallback(
    <K extends keyof EditingTemplate>(key: K, value: EditingTemplate[K]) => {
      setForm((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  return (
    <div>
      <div className="d-flex justify-content-end mb-4">
        <Button
          color="primary"
          onClick={startNew}
          disabled={editing !== null}
          className="d-inline-flex align-items-center gap-2"
        >
          <Icon icon="it-plus" size="sm" color="white" />
          {t('create')}
        </Button>
      </div>

      {error && (
        <Alert color="danger" className="mb-3">
          {error}
        </Alert>
      )}

      {editing === 'new' && (
        <Card className="mb-4 border shadow-sm" style={{ borderRadius: 8 }}>
          <CardBody className="p-4">
            <h5 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
              {t('create')}
            </h5>
            <TemplateForm
              form={form}
              setField={setField}
              onSave={handleSave}
              onCancel={() => setEditing(null)}
              saving={saving}
              t={t}
              tc={tc}
              whiteboardInfraReady={whiteboardInfraReady}
              liveCaptionsAvailable={liveCaptionsAvailable}
            />
          </CardBody>
        </Card>
      )}

      <Row>
        {templates.map((tpl) => (
          <Col key={tpl.id} md={6} lg={4} className="mb-4">
            {editing === tpl.id ? (
              <Card
                className="h-100 border shadow-sm"
                style={{ borderRadius: 8 }}
              >
                <CardBody className="p-4">
                  <TemplateForm
                    form={form}
                    setField={setField}
                    onSave={handleSave}
                    onCancel={() => setEditing(null)}
                    saving={saving}
                    t={t}
                    tc={tc}
                    whiteboardInfraReady={whiteboardInfraReady}
                    liveCaptionsAvailable={liveCaptionsAvailable}
                  />
                </CardBody>
              </Card>
            ) : (
              <Card
                className="h-100 border"
                style={{ borderRadius: 8 }}
              >
                <CardBody className="p-4 d-flex flex-column">
                  <div className="d-flex align-items-center gap-2 mb-2">
                    <Icon icon={tpl.icon} size="sm" color="primary" />
                    <h5
                      className="fw-semibold mb-0"
                      style={{ color: 'var(--app-text)' }}
                    >
                      {tpl.name}
                    </h5>
                    {tpl.isSystem && (
                      <Badge color="secondary" style={{ fontSize: '0.7rem' }}>
                        {t('system')}
                      </Badge>
                    )}
                  </div>
                  {tpl.description && (
                    <p
                      className="text-secondary mb-3"
                      style={{ fontSize: '0.85rem' }}
                    >
                      {tpl.description}
                    </p>
                  )}
                  <div
                    className="d-flex flex-wrap gap-1 mb-3"
                    style={{ fontSize: '0.75rem' }}
                  >
                    <Badge color={tpl.qaEnabled ? 'primary' : 'secondary'}>
                      Q&A
                    </Badge>
                    <Badge color={tpl.chatEnabled ? 'primary' : 'secondary'}>
                      Chat
                    </Badge>
                    <Badge
                      color={tpl.recordingEnabled ? 'primary' : 'secondary'}
                    >
                      Rec
                    </Badge>
                    <Badge
                      color={
                        tpl.participantsCanUnmute ? 'primary' : 'secondary'
                      }
                    >
                      Mic
                    </Badge>
                    <Badge
                      color={
                        tpl.participantsCanStartVideo
                          ? 'primary'
                          : 'secondary'
                      }
                    >
                      Video
                    </Badge>
                    <Badge
                      color={
                        tpl.participantsCanShareScreen
                          ? 'primary'
                          : 'secondary'
                      }
                    >
                      Screen
                    </Badge>
                  </div>
                  <div className="text-muted mb-3" style={{ fontSize: '0.8rem' }}>
                    {t('maxParticipantsLabel')}: {tpl.maxParticipants}
                    <br />
                    {t('usedBy', { count: tpl.eventCount ?? 0 })}
                  </div>
                  <div className="mt-auto d-flex gap-2">
                    <Button
                      color="primary"
                      outline
                      size="sm"
                      onClick={() => startEdit(tpl)}
                      disabled={editing !== null}
                    >
                      {tc('edit')}
                    </Button>
                    <Button
                      color="danger"
                      outline
                      size="sm"
                      onClick={() => handleDelete(tpl.id)}
                      disabled={editing !== null}
                    >
                      {tc('delete')}
                    </Button>
                  </div>
                </CardBody>
              </Card>
            )}
          </Col>
        ))}
      </Row>
    </div>
  );
}

function TemplateForm({
  form,
  setField,
  onSave,
  onCancel,
  saving,
  t,
  tc,
  whiteboardInfraReady,
  liveCaptionsAvailable,
}: {
  form: EditingTemplate;
  setField: <K extends keyof EditingTemplate>(
    key: K,
    value: EditingTemplate[K],
  ) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  t: ReturnType<typeof useTranslations>;
  tc: ReturnType<typeof useTranslations>;
  whiteboardInfraReady: boolean;
  liveCaptionsAvailable: boolean;
}) {
  // Etichette già esistenti del form evento: stessi flag, stessi nomi.
  // Duplicarle sotto `admin.templates` vorrebbe dire due testi da tenere
  // allineati in 24 lingue per la stessa cosa.
  const ta = useTranslations('admin.form');
  const tw = useTranslations('admin.wizard.step2');
  const tPost = useTranslations('postEvent');

  return (
    <div>
      <FormGroup className="mb-3">
        <Input
          id="tpl-name"
          label={t('nameLabel')}
          type="text"
          value={form.name}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            setField('name', e.target.value)
          }
          required
        />
      </FormGroup>
      <FormGroup className="mb-3">
        <TextArea
          id="tpl-desc"
          label={t('descriptionLabel')}
          value={form.description}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
            setField('description', e.target.value)
          }
          rows={2}
        />
      </FormGroup>
      <FormGroup className="mb-3">
        <Input
          id="tpl-max"
          label={t('maxParticipantsLabel')}
          type="number"
          value={form.maxParticipants.toString()}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            setField('maxParticipants', Number(e.target.value) || 0)
          }
          min={2}
          max={5000}
        />
      </FormGroup>

      <FormGroup className="mb-3">
        <Input
          id="tpl-duration"
          label={t('durationLabel')}
          type="number"
          value={form.defaultDurationMinutes?.toString() ?? ''}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            setField(
              'defaultDurationMinutes',
              e.target.value.trim() === '' ? null : Number(e.target.value) || null,
            )
          }
          min={5}
          max={1440}
          placeholder="120"
        />
        <small className="form-text text-muted">{t('durationHint')}</small>
      </FormGroup>

      <FormGroup className="mb-3">
        <Input
          id="tpl-retention"
          label={t('retentionLabel')}
          type="number"
          value={form.defaultRetentionDays?.toString() ?? ''}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            setField(
              'defaultRetentionDays',
              e.target.value.trim() === '' ? null : Number(e.target.value) || null,
            )
          }
          min={1}
          max={MAX_RETENTION_DAYS}
        />
      </FormGroup>

      {/* La durata della registrazione degli eventi del modello: le stesse
          scelte del pannello della registrazione. */}
      <div className="mb-3">
        <label className="form-label" htmlFor="tpl-recording-retention">
          {t('recordingRetentionLabel')}
        </label>
        <RecordingRetentionSelect
          id="tpl-recording-retention"
          value={form.recordingDeleteAfterDays}
          onChange={(giorni) => setField('recordingDeleteAfterDays', giorni)}
          describedBy="tpl-recording-retention-help"
        />
        <small id="tpl-recording-retention-help" className="form-text text-muted">
          {t('recordingRetentionHint')}
        </small>
      </div>

      <FormGroup className="mb-3">
        <Input
          id="tpl-speakers"
          label={t('expectedSpeakersLabel')}
          type="number"
          value={form.defaultExpectedSpeakers?.toString() ?? ''}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            setField(
              'defaultExpectedSpeakers',
              e.target.value.trim() === '' ? null : Number(e.target.value) || null,
            )
          }
          min={1}
          max={30}
        />
      </FormGroup>

      <FormGroup className="mb-3">
        <TextArea
          id="tpl-desc-it"
          label={t('descriptionTemplateLabel')}
          rows={3}
          value={form.descriptionTemplateIt}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
            setField('descriptionTemplateIt', e.target.value)
          }
        />
        <small className="form-text text-muted">{t('descriptionTemplateHint')}</small>
        {/* Le altre lingue non si modificano qui: lo si dice, e si dice che
            cambiando l'italiano cadono (tradurrebbero un testo che non c'e' piu'). */}
        {Object.keys(form.descriptionTemplateOther).length > 0 && (
          <small className="form-text text-muted d-block">
            {t('descriptionOtherLanguages', {
              languages: Object.keys(form.descriptionTemplateOther).sort().join(', '),
            })}
          </small>
        )}
      </FormGroup>

      <div className="mb-3">
        <strong className="d-block mb-2" style={{ fontSize: '0.85rem' }}>
          {t('featuresLabel')}
        </strong>
        {(
          [
            ['qaEnabled', 'Q&A'],
            ['chatEnabled', 'Chat'],
            ['agendaEnabled', ta('agendaEnabled')],
            ['wordCloudEnabled', ta('wordCloudEnabled')],
            ['whiteboardEnabled', t('whiteboardLabel')],
            ['liveCaptionsEnabled', ta('liveCaptionsEnabled')],
            ['recordingEnabled', t('recordingLabel')],
            ['participantsCanUnmute', t('unmute')],
            ['participantsCanStartVideo', t('video')],
            ['participantsCanShareScreen', t('screen')],
            ['aiTranscriptEnabled', t('aiTranscript')],
            ['aiSummaryEnabled', t('aiSummary')],
            ['aiTranslationEnabled', t('aiTranslation')],
            // I flag di cattura che prima non si potevano impostare su un
            // template: sono quelli che una serie ricorrente perde ricreando
            // l'occorrenza a mano. Etichette riusate da admin.form — stessi
            // flag, stessi nomi, un testo solo da mantenere in 24 lingue.
            ['aiDubbingEnabled', ta('aiDubbingEnabled')],
            ['multitrackRecordingEnabled', ta('multitrackRecordingEnabled')],
            ['retainParticipantTracks', ta('retainParticipantTracks')],
            ['postEventPublic', t('postEventPublic')],
            ['postEventShowQA', tPost('showQA')],
            ['offerAddressBook', t('offerAddressBook')],
            ['audienceAnonymous', tw('audienceAnonymous')],
            // Acceso qui, il nickname si propone anche dove l'elenco si vede;
            // dove e' nascosto lo e' comunque, di partenza.
            ['nicknamesEnabled', tw('nicknamesEnabled')],
            // Chi conduce e' sempre nel video (lib/live/consent-rule): non e'
            // piu' una scelta, e il modello non la propone.
          ] as const
        )
          // Senza il servizio dei sottotitoli non c'e' niente da scegliere.
          .filter(([key]) => key !== 'liveCaptionsEnabled' || liveCaptionsAvailable)
          .map(([key, label]) => {
          // La lavagna senza il servizio dell'installazione non comparirebbe
          // in sala: non si accende, e la riga dice perche'. Resta spegnibile
          // per togliere un valore gia' salvato.
          const wbBloccata =
            key === 'whiteboardEnabled' && !whiteboardInfraReady;
          return (
            <div
              key={key}
              className="d-flex justify-content-between align-items-center py-2"
              style={{ borderBottom: '1px solid #f0f0f0' }}
            >
              <span style={{ fontSize: '0.85rem' }}>
                {label}
                {wbBloccata && (
                  <small className="d-block text-secondary">
                    {ta('whiteboardUnavailable')}
                  </small>
                )}
              </span>
              <ToggleSwitch
                label=""
                ariaLabel={label}
                checked={form[key] as boolean}
                disabled={wbBloccata && !form.whiteboardEnabled}
                onChange={() =>
                  setField(key, !form[key as keyof EditingTemplate])
                }
              />
            </div>
          );
        })}
      </div>

      {/* Dove va il video degli eventi creati dal modello (null = si sceglie
          creando l'evento). */}
      <div className="mb-3">
        <label className="form-label mb-1" htmlFor="tpl-recording-destination">
          {t('recordingDestination')}
        </label>
        <select
          id="tpl-recording-destination"
          className="form-select form-select-sm"
          style={{ maxWidth: 340 }}
          value={form.recordingDestination ?? ''}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
            setField(
              'recordingDestination',
              e.target.value === '' ? null : (e.target.value as NonNullable<Destinazione>),
            )
          }
        >
          <option value="">{t('recordingDestinationNone')}</option>
          <option value="REGISTRANTS">{tw('recordingDestinationReserved')}</option>
          <option value="PUBLIC">{tw('recordingDestinationPublic')}</option>
        </select>
      </div>

      {/* Motore sala d'attesa pre-popolato nel wizard (null = default sito). */}
      <div className="mb-3">
        <label className="form-label mb-1" htmlFor="tpl-waiting-room-engine">
          {t('waitingRoomEngineLabel')}
        </label>
        <select
          id="tpl-waiting-room-engine"
          className="form-select form-select-sm"
          style={{ maxWidth: 340 }}
          value={form.waitingRoomEngine === 'GARDEN' ? 'GAME' : form.waitingRoomEngine ?? ''}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
            setField(
              'waitingRoomEngine',
              e.target.value === ''
                ? null
                : (e.target.value as 'GARDEN' | 'GAME' | 'CLASSIC'),
            )
          }
        >
          <option value="">{t('waitingRoomEngineSiteDefault')}</option>
          <option value="GAME">{t('waitingRoomEngineGame')}</option>
          <option value="CLASSIC">{t('waitingRoomEngineClassic')}</option>
        </select>
        <small className="form-text text-muted d-block">
          {t('waitingRoomEngineHelp')}
        </small>
      </div>

      <div className="d-flex gap-2">
        <Button color="primary" size="sm" onClick={onSave} disabled={saving}>
          {saving ? tc('loading') : tc('save')}
        </Button>
        <Button
          color="secondary"
          outline
          size="sm"
          onClick={onCancel}
          disabled={saving}
        >
          {tc('cancel')}
        </Button>
      </div>
    </div>
  );
}
