// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { Col, FormGroup, Input, Label, Row } from 'design-react-kit';

import LocaleTabBar from '@/components/ui/locale-tab-bar';
import { localeNames, type Locale } from '@/i18n/config';
import FileOrUrlInput from '@/components/ui/file-or-url-input';

import type { TabProps } from './tab-props';

export default function HeaderTab({
  settings,
  updateField,
  taglineLocale,
}: TabProps & { taglineLocale?: string }) {
  const t = useTranslations('admin.settings.header');
  // Il motto si scrive per lingua, tra quelle attive del sito.
  const lingueAttive =
    Array.isArray(settings.availableLocales) && settings.availableLocales.length > 0
      ? (settings.availableLocales as string[])
      : ['it', 'en'];
  const linguaPredefinita = settings.defaultLocale || 'it';
  const [linguaMotto, setLinguaMotto] = useState(linguaPredefinita);
  // Un motto rifiutato si apre nella lingua che ha l'errore.
  useEffect(() => {
    if (taglineLocale) setLinguaMotto(taglineLocale);
  }, [taglineLocale]);
  const motto = (
    settings.siteTagline &&
    typeof settings.siteTagline === 'object' &&
    !Array.isArray(settings.siteTagline)
      ? settings.siteTagline
      : {}
  ) as Record<string, string>;
  const scriviMotto = (valore: string) => {
    const nuovo = { ...motto, [linguaMotto]: valore };
    if (!valore.trim()) delete nuovo[linguaMotto];
    updateField('siteTagline', nuovo);
  };

  return (
    <div>
      <h6 className="fw-semibold mb-3">{t('slimBarTitle')}</h6>
      <p className="text-muted" style={{ fontSize: '0.85rem' }}>
        {t('slimBarDescription')}
      </p>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="hdr-parentOrg">{t('parentOrganization')}</Label>
            <Input
              id="hdr-parentOrg"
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
            <Label htmlFor="hdr-parentOrgUrl">{t('parentOrganizationUrl')}</Label>
            <Input
              id="hdr-parentOrgUrl"
              type="url"
              value={settings.parentOrganizationUrl}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('parentOrganizationUrl', e.target.value)
              }
            />
          </FormGroup>
        </Col>
      </Row>
      <FormGroup>
        <Label htmlFor="hdr-tagline">
          {t('siteTagline')} — {localeNames[linguaMotto as Locale] ?? linguaMotto}
        </Label>
        <LocaleTabBar
          enabledLocales={lingueAttive}
          defaultLocale={linguaPredefinita}
          activeLocale={linguaMotto}
          onSelectLocale={setLinguaMotto}
          filledLocales={Object.keys(motto).filter((k) => motto[k]?.trim())}
        />
        <Input
          id="hdr-tagline"
          lang={linguaMotto}
          value={motto[linguaMotto] ?? ''}
          maxLength={200}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            scriviMotto(e.target.value)
          }
          aria-describedby="hdr-tagline-help"
        />
        <small id="hdr-tagline-help" className="text-muted">
          {t('siteTaglineHelp')}
        </small>
      </FormGroup>

      <hr className="my-4" />

      <h6 className="fw-semibold mb-3">{t('centerBarTitle')}</h6>
      <p className="text-muted" style={{ fontSize: '0.85rem' }}>
        {t('centerBarDescription')}
      </p>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="hdr-siteName">{t('appName')}</Label>
            <Input
              id="hdr-siteName"
              value={settings.siteName}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('siteName', e.target.value)
              }
            />
            <small className="text-muted">{t('appNameHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="hdr-orgShort">{t('organizationShort')}</Label>
            <Input
              id="hdr-orgShort"
              value={settings.organizationNameShort}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('organizationNameShort', e.target.value)
              }
            />
          </FormGroup>
        </Col>
      </Row>
      <Row>
        <Col md={6}>
          <FormGroup>
            <FileOrUrlInput
              id="hdr-logo"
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
            <Label htmlFor="hdr-orgUrl">{t('organizationUrl')}</Label>
            <Input
              id="hdr-orgUrl"
              type="url"
              value={settings.organizationUrl}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField('organizationUrl', e.target.value)
              }
            />
          </FormGroup>
        </Col>
      </Row>
    </div>
  );
}
