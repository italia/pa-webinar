// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';
import {
  Alert,
  Badge,
  Card,
  CardBody,
  Col,
  FormGroup,
  Input,
  Label,
  Row,
} from 'design-react-kit';
import type { SiteSetting } from '@prisma/client';

import { Icon } from '@/components/ui/icon';
import { videoQualityMaxHeight } from '@/lib/jitsi/config';
import {
  OVERTIME_CAP_DEFAULT_MINUTES,
  OVERTIME_EMPTY_DEFAULT_MINUTES,
} from '@/lib/events/overtime-defaults';

import type { TabProps } from './tab-props';

// Per-cluster JVB/Jibri sizing knobs. Defaults are calibrated for
// Azure F16s_v2 (16 vCPU / 32 GiB), the node size of the reference
// deployment. Any PA reusing the platform tweaks these
// here instead of forking the scaler code.

export default function ScalingTab({ settings, updateField }: TabProps) {
  const t = useTranslations('admin.settings.scaling');

  // A number field is stored only when it holds a number in range. While the
  // administrator is still typing ("" after clearing the field, or a lone "-")
  // the stored value stays as it is, so the field is not rewritten under them.
  const setNumber = (
    key:
      | 'jvbCpuCoresPerPod'
      | 'jvbReceiversPerCore'
      | 'jvbSendersPerCore'
      | 'jvbMaxReplicas'
      | 'jibriCpuCoresPerPod'
      | 'eventGracePeriodMinutes',
    raw: string,
    /** Exclusive lower bound for the sizing figures, inclusive for the cap. */
    min: number
  ) => {
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) return;
    if (key === 'eventGracePeriodMinutes' ? value < min : value <= min) return;
    updateField(key, value);
  };

  // Forecast preview: given the current settings, how many JVBs would
  // we need for a 100-person event with the default sender ratio? Gives
  // the admin a quick sanity check before saving.
  const previewParticipants = 100;
  const ratio = (settings.defaultSenderRatioPct ?? 30) / 100;
  const senders = Math.ceil(previewParticipants * ratio);
  const receivers = previewParticipants - senders;
  const coresNeeded =
    senders / Math.max(0.1, settings.jvbSendersPerCore ?? 3.125) +
    receivers / Math.max(0.1, settings.jvbReceiversPerCore ?? 18.75);
  const jvbsNeeded = Math.max(
    1,
    Math.min(
      Math.ceil(coresNeeded / Math.max(1, settings.jvbCpuCoresPerPod ?? 16)),
      settings.jvbMaxReplicas ?? 6
    )
  );

  return (
    <div>
      {/* Nessuna <Icon> qui dentro: Bootstrap Italia disegna già la sua
          nell'.alert, e la seconda comparirebbe accanto alla prima. */}
      <Alert color="info" className="mb-4">
        {t('intro')}
      </Alert>

      {/* ── Qualità video/audio ───────────────────────────────────── */}
      <h5 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
        {t('videoQualitySection')}
      </h5>
      <Row className="mb-4 align-items-stretch">
        <Col md={5}>
          <FormGroup>
            <Label htmlFor="videoQuality">{t('videoQuality')}</Label>
            {/* <select> nativo, non <Input type="select">: quel wrapper rende
                un <input>, e un elemento vuoto con dei figli fa cadere React
                (#137) portandosi via l'intera schermata delle impostazioni —
                non solo questa scheda. È già successo, ed è per questo che il
                resto del file usa il <select> nativo. */}
            <select
              className="form-select"
              id="videoQuality"
              value={settings.videoQuality ?? 'HIGH'}
              onChange={(e) =>
                updateField('videoQuality', e.target.value as SiteSetting['videoQuality'])
              }
            >
              {/* Order high→low so the recommended default sits near the top */}
              {(['MAX', 'HIGH', 'BALANCED', 'SAVE_DATA'] as const).map((q) => (
                <option key={q} value={q}>
                  {t(`videoQualityOptions.${q}`)}
                </option>
              ))}
            </select>
            <small className="text-muted d-block mt-1">{t('videoQualityHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={7}>
          {/* Live spec preview of the selected preset */}
          <div
            className="h-100 rounded p-3 d-flex flex-column justify-content-center"
            style={{
              background: 'var(--app-surface-2, #f3f5f8)',
              border: '1px solid var(--app-border, #d4d8dd)',
            }}
          >
            <div className="d-flex align-items-center gap-2 mb-1">
              <Icon icon="it-video" size="sm" />
              <span className="fw-semibold" style={{ color: 'var(--app-text)' }}>
                {t(`videoQualityOptions.${settings.videoQuality ?? 'HIGH'}`)}
              </span>
              <Badge color="primary" pill>
                {videoQualityMaxHeight(settings.videoQuality ?? 'HIGH')}p
              </Badge>
            </div>
            <small className="text-muted">
              {t(`videoQualityDesc.${settings.videoQuality ?? 'HIGH'}`)}
            </small>
          </div>
        </Col>
      </Row>

      <h5 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
        {t('jvbSection')}
      </h5>
      <Row>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="jvbCpuCoresPerPod">{t('jvbCpuCoresPerPod')}</Label>
            <Input
              id="jvbCpuCoresPerPod"
              type="number"
              min={1}
              max={128}
              value={settings.jvbCpuCoresPerPod ?? 16}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setNumber('jvbCpuCoresPerPod', e.target.value, 0)
              }
            />
            <small className="text-muted d-block mt-1">
              {t('jvbCpuCoresPerPodHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="jvbReceiversPerCore">{t('jvbReceiversPerCore')}</Label>
            <Input
              id="jvbReceiversPerCore"
              type="number"
              step="0.01"
              min={0.1}
              max={100}
              value={settings.jvbReceiversPerCore ?? 18.75}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setNumber('jvbReceiversPerCore', e.target.value, 0)
              }
            />
            <small className="text-muted d-block mt-1">
              {t('jvbReceiversPerCoreHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="jvbSendersPerCore">{t('jvbSendersPerCore')}</Label>
            <Input
              id="jvbSendersPerCore"
              type="number"
              step="0.01"
              min={0.1}
              max={100}
              value={settings.jvbSendersPerCore ?? 3.125}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setNumber('jvbSendersPerCore', e.target.value, 0)
              }
            />
            <small className="text-muted d-block mt-1">
              {t('jvbSendersPerCoreHelp')}
            </small>
          </FormGroup>
        </Col>
      </Row>

      <Row>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="jvbMaxReplicas">{t('jvbMaxReplicas')}</Label>
            <Input
              id="jvbMaxReplicas"
              type="number"
              min={1}
              max={50}
              value={settings.jvbMaxReplicas ?? 6}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setNumber('jvbMaxReplicas', e.target.value, 0)
              }
            />
            <small className="text-muted d-block mt-1">{t('jvbMaxReplicasHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="jibriCpuCoresPerPod">{t('jibriCpuCoresPerPod')}</Label>
            <Input
              id="jibriCpuCoresPerPod"
              type="number"
              min={1}
              max={32}
              value={settings.jibriCpuCoresPerPod ?? 4}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setNumber('jibriCpuCoresPerPod', e.target.value, 0)
              }
            />
            <small className="text-muted d-block mt-1">
              {t('jibriCpuCoresPerPodHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="defaultSenderRatioPct">{t('defaultSenderRatioPct')}</Label>
            <div className="d-flex align-items-center gap-2">
              <Input
                id="defaultSenderRatioPct"
                type="number"
                min={0}
                max={100}
                value={settings.defaultSenderRatioPct ?? 30}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  updateField(
                    'defaultSenderRatioPct',
                    Math.max(0, Math.min(100, Number(e.target.value) || 0))
                  )
                }
              />
              <span className="text-muted">%</span>
            </div>
            <small className="text-muted d-block mt-1">
              {t('defaultSenderRatioPctHelp')}
            </small>
          </FormGroup>
        </Col>
      </Row>

      <Card className="border-0 shadow-sm mb-4" style={{ background: '#F5F7FB' }}>
        <CardBody className="p-3">
          <div
            className="fw-semibold mb-1"
            style={{ color: 'var(--app-text)', fontSize: '0.9rem' }}
          >
            {t('previewTitle')}
          </div>
          <div className="text-muted" style={{ fontSize: '0.88rem' }}>
            {t('previewBody', {
              participants: previewParticipants,
              ratio: settings.defaultSenderRatioPct ?? 30,
              senders,
              receivers,
              cores: coresNeeded.toFixed(1),
              jvbs: jvbsNeeded,
            })}
          </div>
        </CardBody>
      </Card>

      <h5 className="fw-semibold mb-3 mt-4" style={{ color: 'var(--app-text)' }}>
        {t('graceSection')}
      </h5>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="eventGracePeriodMinutes">
              {t('eventGracePeriodMinutes')}
            </Label>
            <Input
              id="eventGracePeriodMinutes"
              type="number"
              min={-1}
              max={240}
              value={settings.eventGracePeriodMinutes ?? OVERTIME_CAP_DEFAULT_MINUTES}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setNumber('eventGracePeriodMinutes', e.target.value, -1)
              }
            />
            <small className="text-muted d-block mt-1">
              {t('eventGracePeriodMinutesHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="eventOvertimeEmptyMinutes">
              {t('eventOvertimeEmptyMinutes')}
            </Label>
            <Input
              id="eventOvertimeEmptyMinutes"
              type="number"
              min={5}
              max={240}
              value={settings.eventOvertimeEmptyMinutes ?? OVERTIME_EMPTY_DEFAULT_MINUTES}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('eventOvertimeEmptyMinutes', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('eventOvertimeEmptyMinutesHelp')}
            </small>
          </FormGroup>
        </Col>
      </Row>
    </div>
  );
}
