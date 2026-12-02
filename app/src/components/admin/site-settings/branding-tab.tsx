// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';
import { Col, FormGroup, Input, Label, Row } from 'design-react-kit';

import ToggleSwitch from '@/components/ui/toggle-switch';
import FileOrUrlInput from '@/components/ui/file-or-url-input';
import { timezoneLabel, timezoneOptions } from '@/lib/time/timezones';

import type { TabProps } from './tab-props';

const WATERMARK_POSITIONS = [
  { value: 'bottom-left', labelKey: 'bottomLeft' },
  { value: 'bottom-right', labelKey: 'bottomRight' },
  { value: 'top-left', labelKey: 'topLeft' },
  { value: 'top-right', labelKey: 'topRight' },
] as const;

const WM_POS_STYLES: Record<string, React.CSSProperties> = {
  'bottom-left': { bottom: 8, left: 8 },
  'bottom-right': { bottom: 8, right: 8 },
  'top-left': { top: 8, left: 8 },
  'top-right': { top: 8, right: 8 },
};

export default function BrandingTab({ settings, updateField }: TabProps) {
  const t = useTranslations('admin.settings.branding');
  const tw = useTranslations('admin.settings.watermark');

  const wmUrl =
    settings.jitsiWatermarkUrl || settings.logoUrl || '/images/default-watermark.svg';

  return (
    <div>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="siteName">{t('siteName')}</Label>
            <Input
              id="siteName"
              value={settings.siteName}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('siteName', e.target.value)
              }
            />
            <small className="text-muted">{t('siteNameHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="primaryColor">{t('primaryColor')}</Label>
            <div className="d-flex align-items-center gap-2">
              <input
                type="color"
                id="primaryColor"
                value={settings.primaryColor}
                onChange={(e) => updateField('primaryColor', e.target.value)}
                style={{ width: 48, height: 36, border: 'none', cursor: 'pointer' }}
              />
              <Input
                value={settings.primaryColor}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  updateField('primaryColor', e.target.value)
                }
                aria-label={t('primaryColorHex')}
                style={{ maxWidth: 120 }}
              />
            </div>
          </FormGroup>
        </Col>
      </Row>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="defaultTimezone">{t('defaultTimezone')}</Label>
            <select
              className="form-select"
              id="defaultTimezone"
              value={settings.defaultTimezone}
              onChange={(e) => updateField('defaultTimezone', e.target.value)}
            >
              {timezoneOptions(settings.defaultTimezone).map((tz) => (
                <option key={tz} value={tz}>
                  {timezoneLabel(tz)}
                </option>
              ))}
            </select>
            <small className="text-muted">{t('defaultTimezoneHelp')}</small>
          </FormGroup>

          <FormGroup>
            <Label htmlFor="waitingRoomEngine">{t('waitingRoomEngine')}</Label>
            <select
              className="form-select"
              id="waitingRoomEngine"
              // GARDEN è un valore storico (il giardino SVG, rimosso): vale
              // GAME, ed è così che va MOSTRATO — un'opzione che non esiste più
              // lascerebbe la select apparentemente vuota.
              value={
                settings.waitingRoomEngine === 'GARDEN'
                  ? 'GAME'
                  : settings.waitingRoomEngine
              }
              onChange={(e) =>
                updateField(
                  'waitingRoomEngine',
                  e.target.value as 'GARDEN' | 'GAME' | 'CLASSIC'
                )
              }
            >
              <option value="GAME">{t('waitingRoomEngineGame')}</option>
              <option value="CLASSIC">{t('waitingRoomEngineClassic')}</option>
            </select>
            <small className="text-muted">
              {t('waitingRoomEngineHelp', { param: '?engine=' })}
            </small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="siteDescription">{t('siteDescription')}</Label>
            <Input
              type="textarea"
              id="siteDescription"
              value={settings.siteDescription}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('siteDescription', e.target.value)
              }
              style={{ minHeight: 60 }}
            />
          </FormGroup>
        </Col>
      </Row>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="organizationName">{t('organizationName')}</Label>
            <Input
              id="organizationName"
              value={settings.organizationName}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('organizationName', e.target.value)
              }
            />
            <small className="text-muted">{t('organizationNameHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="organizationNameShort">{t('organizationNameShort')}</Label>
            <Input
              id="organizationNameShort"
              value={settings.organizationNameShort}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('organizationNameShort', e.target.value)
              }
            />
          </FormGroup>
        </Col>
      </Row>
      <FormGroup>
        <Label htmlFor="organizationUrl">{t('organizationUrl')}</Label>
        <Input
          id="organizationUrl"
          type="url"
          value={settings.organizationUrl}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('organizationUrl', e.target.value)
          }
        />
      </FormGroup>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="parentOrganization">{t('parentOrganization')}</Label>
            <Input
              id="parentOrganization"
              value={settings.parentOrganization}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('parentOrganization', e.target.value)
              }
            />
            <small className="text-muted">{t('parentOrganizationHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="parentOrganizationUrl">{t('parentOrganizationUrl')}</Label>
            <Input
              id="parentOrganizationUrl"
              type="url"
              value={settings.parentOrganizationUrl}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('parentOrganizationUrl', e.target.value)
              }
            />
          </FormGroup>
        </Col>
      </Row>
      <Row>
        <Col md={6}>
          <FormGroup>
            <FileOrUrlInput
              id="logoUrl"
              label={t('logoUrl')}
              assetType="image"
              value={settings.logoUrl ?? null}
              onChange={(v) => updateField('logoUrl', v)}
              helpText={t('logoUrlHelp')}
            />
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <FileOrUrlInput
              id="faviconUrl"
              label={t('faviconUrl')}
              assetType="image"
              value={settings.faviconUrl ?? null}
              onChange={(v) => updateField('faviconUrl', v)}
            />
          </FormGroup>
        </Col>
      </Row>
      {/* Il logo dell'ente, accanto al suo nome nel pie' di pagina («... e'
          un progetto di»): non quello del servizio, qui sopra. */}
      <Row>
        <Col md={6}>
          <FormGroup>
            <FileOrUrlInput
              id="organizationLogoUrl"
              label={t('organizationLogoUrl')}
              assetType="image"
              value={settings.organizationLogoUrl ?? null}
              onChange={(v) => updateField('organizationLogoUrl', v)}
              helpText={t('organizationLogoUrlHelp')}
            />
          </FormGroup>
        </Col>
      </Row>

      {/* ── Video watermark ── */}
      <hr className="my-4" />
      <h6 className="fw-semibold mb-3">{tw('title')}</h6>

      <div className="mb-3">
        <ToggleSwitch
          label={tw('enabled')}
          checked={settings.jitsiWatermarkEnabled}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('jitsiWatermarkEnabled', e.target.checked)
          }
        />
      </div>

      {settings.jitsiWatermarkEnabled && (
        <>
          <FormGroup>
            <FileOrUrlInput
              id="jitsiWatermarkUrl"
              label={tw('url')}
              assetType="image"
              value={settings.jitsiWatermarkUrl ?? null}
              onChange={(v) => updateField('jitsiWatermarkUrl', v)}
              helpText={tw('urlHelp')}
            />
          </FormGroup>

          <Row>
            <Col md={6}>
              <FormGroup>
                <Label htmlFor="jitsiWatermarkOpacity">
                  {tw('opacity')} ({Math.round(settings.jitsiWatermarkOpacity * 100)}%)
                </Label>
                <input
                  type="range"
                  id="jitsiWatermarkOpacity"
                  className="form-range"
                  min={0.1}
                  max={0.8}
                  step={0.05}
                  value={settings.jitsiWatermarkOpacity}
                  onChange={(e) =>
                    updateField('jitsiWatermarkOpacity', parseFloat(e.target.value))
                  }
                />
              </FormGroup>
            </Col>
            <Col md={6}>
              <FormGroup>
                <Label htmlFor="jitsiWatermarkPosition">{tw('position')}</Label>
                <select
                  className="form-select"
                  id="jitsiWatermarkPosition"
                  value={settings.jitsiWatermarkPosition}
                  onChange={(e) => updateField('jitsiWatermarkPosition', e.target.value)}
                >
                  {WATERMARK_POSITIONS.map((pos) => (
                    <option key={pos.value} value={pos.value}>
                      {tw(`positions.${pos.labelKey}`)}
                    </option>
                  ))}
                </select>
              </FormGroup>
            </Col>
          </Row>

          {/* Preview */}
          <div
            className="rounded position-relative mt-2"
            style={{
              backgroundColor: '#1a1a2e',
              height: 160,
              overflow: 'hidden',
            }}
          >
            <div className="position-absolute top-50 start-50 translate-middle text-white-50 small">
              {tw('previewLabel')}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={wmUrl}
              alt=""
              style={{
                position: 'absolute',
                ...(WM_POS_STYLES[settings.jitsiWatermarkPosition] ??
                  WM_POS_STYLES['bottom-left']),
                width: 60,
                opacity: settings.jitsiWatermarkOpacity,
                pointerEvents: 'none',
              }}
            />
          </div>
        </>
      )}
    </div>
  );
}
