// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';
import { Col, FormGroup, Input, Label, Row } from 'design-react-kit';

import ToggleSwitch from '@/components/ui/toggle-switch';

import ApplyRecordingRetention from './apply-recording-retention';
import type { TabProps } from './tab-props';

export default function FeaturesTab({ settings, updateField }: TabProps) {
  const t = useTranslations('admin.settings.features');
  return (
    <div>
      <div className="mb-4">
        <ToggleSwitch
          label={t('statusPageEnabled')}
          checked={settings.statusPageEnabled}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('statusPageEnabled', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">{t('statusPageEnabledHelp')}</small>
      </div>
      <div className="mb-4">
        <ToggleSwitch
          label={t('guestAccessEnabled')}
          checked={settings.guestAccessEnabled}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('guestAccessEnabled', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">{t('guestAccessEnabledHelp')}</small>
      </div>
      <div className="mb-4">
        <ToggleSwitch
          label={t('publicRegistrationEnabled')}
          checked={settings.publicRegistrationEnabled}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('publicRegistrationEnabled', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">
          {t('publicRegistrationEnabledHelp')}
        </small>
      </div>
      <div className="mb-4" data-testid="addressBookEnabled">
        <ToggleSwitch
          label={t('addressBookEnabled')}
          checked={settings.addressBookEnabled ?? true}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('addressBookEnabled', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">{t('addressBookEnabledHelp')}</small>
      </div>
      <div className="mb-4" data-testid="recordingKeepForeverAllowed">
        <ToggleSwitch
          label={t('recordingKeepForeverAllowed')}
          checked={settings.recordingKeepForeverAllowed ?? false}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('recordingKeepForeverAllowed', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">
          {t('recordingKeepForeverAllowedHelp')}
        </small>
        <ApplyRecordingRetention />
      </div>
      <div className="mb-4">
        <ToggleSwitch
          label={t('calendarPublic')}
          checked={settings.calendarPublic ?? false}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('calendarPublic', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">{t('calendarPublicHelp')}</small>
      </div>
      <div className="mb-4">
        <ToggleSwitch
          label={t('parseTitleKicker')}
          checked={settings.parseTitleKicker ?? false}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('parseTitleKicker', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">{t('parseTitleKickerHelp')}</small>
      </div>
      <hr className="my-4" />
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="githubUrl">{t('githubUrl')}</Label>
            <Input
              id="githubUrl"
              type="url"
              value={settings.githubUrl ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('githubUrl', e.target.value || null)
              }
            />
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="supportEmail">{t('supportEmail')}</Label>
            <Input
              id="supportEmail"
              type="email"
              value={settings.supportEmail ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('supportEmail', e.target.value || null)
              }
            />
          </FormGroup>
        </Col>
      </Row>

      <hr className="my-4" />
      <h3 className="h5 mb-3">{t('avatarTitle')}</h3>
      <Row>
        <Col md={12}>
          <FormGroup check className="mb-3">
            <Input
              id="gravatarEnabled"
              type="checkbox"
              checked={settings.gravatarEnabled ?? false}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('gravatarEnabled', e.target.checked)
              }
            />
            <Label check htmlFor="gravatarEnabled">
              {t('gravatarEnabled')}
            </Label>
            <div>
              <small className="text-muted">{t('gravatarEnabledHelp')}</small>
            </div>
          </FormGroup>
        </Col>
      </Row>

      <hr className="my-4" />
      <h3 className="h5 mb-3">{t('liveCaptionsTitle')}</h3>
      <Row>
        <Col md={12}>
          <FormGroup check className="mb-3">
            <Input
              id="liveCaptionsEnabled"
              type="checkbox"
              checked={settings.liveCaptionsEnabled ?? true}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('liveCaptionsEnabled', e.target.checked)
              }
            />
            <Label check htmlFor="liveCaptionsEnabled">
              {t('liveCaptionsEnabled')}
            </Label>
            <div>
              <small className="text-muted">{t('liveCaptionsEnabledHelp')}</small>
            </div>
          </FormGroup>
        </Col>
      </Row>

      <hr className="my-4" />
      <h3 className="h5 mb-3">{t('emailSenderTitle')}</h3>
      <p className="text-muted small mb-3">{t('emailSenderHelp')}</p>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="emailFromName">{t('emailFromName')}</Label>
            <Input
              id="emailFromName"
              value={settings.emailFromName ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('emailFromName', e.target.value || null)
              }
            />
            <small className="text-muted">{t('emailFromNameHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="emailReplyTo">{t('emailReplyTo')}</Label>
            <Input
              id="emailReplyTo"
              type="email"
              value={settings.emailReplyTo ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('emailReplyTo', e.target.value || null)
              }
            />
            <small className="text-muted">{t('emailReplyToHelp')}</small>
          </FormGroup>
        </Col>
      </Row>

      <hr className="my-4" />
      <h3 className="h5 mb-3">{t('jvbScalingTitle')}</h3>
      <p className="text-muted small mb-3">{t('jvbScalingHelp')}</p>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="jvbInactiveGraceMinutes">
              {t('jvbInactiveGraceMinutes')}
            </Label>
            <Input
              id="jvbInactiveGraceMinutes"
              type="number"
              min={5}
              max={240}
              step={5}
              value={settings.jvbInactiveGraceMinutes}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('jvbInactiveGraceMinutes', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('jvbInactiveGraceMinutesHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="jvbPreScaleMinutes">{t('jvbPreScaleMinutes')}</Label>
            <Input
              id="jvbPreScaleMinutes"
              type="number"
              min={1}
              max={60}
              step={1}
              value={settings.jvbPreScaleMinutes}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('jvbPreScaleMinutes', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('jvbPreScaleMinutesHelp')}
            </small>
          </FormGroup>
        </Col>
      </Row>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="jvbEmptyCloseMinutes">{t('jvbEmptyCloseMinutes')}</Label>
            <Input
              id="jvbEmptyCloseMinutes"
              type="number"
              min={-1}
              max={240}
              step={1}
              value={settings.jvbEmptyCloseMinutes}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('jvbEmptyCloseMinutes', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('jvbEmptyCloseMinutesHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="waitingRoomLeadMinutes">{t('waitingRoomLeadMinutes')}</Label>
            <Input
              id="waitingRoomLeadMinutes"
              type="number"
              min={0}
              max={1440}
              step={1}
              value={settings.waitingRoomLeadMinutes}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('waitingRoomLeadMinutes', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('waitingRoomLeadMinutesHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="reactionsMode">{t('reactionsMode')}</Label>
            <select
              className="form-select"
              id="reactionsMode"
              value={settings.reactionsMode}
              onChange={(e) =>
                updateField('reactionsMode', e.target.value as 'NATIVE' | 'CUSTOM')
              }
            >
              <option value="NATIVE">{t('reactionsModeNative')}</option>
              <option value="CUSTOM">{t('reactionsModeCustom')}</option>
            </select>
            <small className="text-muted d-block mt-1">{t('reactionsModeHelp')}</small>
          </FormGroup>
        </Col>
      </Row>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="jvbStressWarnPercent">{t('jvbStressWarnPercent')}</Label>
            <Input
              id="jvbStressWarnPercent"
              type="number"
              min={0}
              max={100}
              step={5}
              value={settings.jvbStressWarnPercent}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('jvbStressWarnPercent', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('jvbStressWarnPercentHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="jvbStressCriticalPercent">
              {t('jvbStressCriticalPercent')}
            </Label>
            <Input
              id="jvbStressCriticalPercent"
              type="number"
              min={0}
              max={100}
              step={5}
              value={settings.jvbStressCriticalPercent}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('jvbStressCriticalPercent', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('jvbStressCriticalPercentHelp')}
            </small>
          </FormGroup>
        </Col>
      </Row>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="jvbProvisioningTimeoutMinutes">
              {t('jvbProvisioningTimeoutMinutes')}
            </Label>
            <Input
              id="jvbProvisioningTimeoutMinutes"
              type="number"
              min={1}
              max={120}
              step={1}
              value={settings.jvbProvisioningTimeoutMinutes}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('jvbProvisioningTimeoutMinutes', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('jvbProvisioningTimeoutMinutesHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="statusPollIntervalSeconds">
              {t('statusPollIntervalSeconds')}
            </Label>
            <Input
              id="statusPollIntervalSeconds"
              type="number"
              min={5}
              max={600}
              step={5}
              value={settings.statusPollIntervalSeconds}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) updateField('statusPollIntervalSeconds', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('statusPollIntervalSecondsHelp')}
            </small>
          </FormGroup>
        </Col>
      </Row>
    </div>
  );
}
