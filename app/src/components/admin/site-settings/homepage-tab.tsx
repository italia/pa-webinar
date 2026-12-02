// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';
import { FormGroup, Input, Label } from 'design-react-kit';

import type { TabProps } from './tab-props';

export default function HomepageTab({ settings, updateField }: TabProps) {
  const t = useTranslations('admin.settings.homepage');
  return (
    <div>
      <FormGroup tag="fieldset">
        <legend className="h6 fw-semibold mb-3">{t('modeLabel')}</legend>
        {(
          [
            'LANDING',
            'LANDING_ISTITUZIONALE',
            'LANDING_SEMPLICE',
            'EVENTS_LIST',
            'CUSTOM',
          ] as const
        ).map((mode) => (
          <FormGroup check key={mode} className="mb-2">
            <Input
              id={`mode-${mode}`}
              type="radio"
              name="homePageMode"
              checked={settings.homePageMode === mode}
              onChange={() => updateField('homePageMode', mode)}
            />
            <Label check htmlFor={`mode-${mode}`}>
              <strong>{t(`modes.${mode}.title`)}</strong>
              <br />
              <small className="text-muted">{t(`modes.${mode}.description`)}</small>
            </Label>
          </FormGroup>
        ))}
      </FormGroup>
      <FormGroup check className="mt-4">
        <Input
          id="home-show-project"
          type="checkbox"
          checked={settings.homeShowProject}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('homeShowProject', e.target.checked)
          }
          aria-describedby="home-show-project-help"
        />
        <Label check htmlFor="home-show-project">
          {t('showProject')}
        </Label>
        <small id="home-show-project-help" className="d-block text-muted">
          {t('showProjectHelp')}
        </small>
      </FormGroup>
      {settings.homePageMode === 'CUSTOM' && (
        <FormGroup className="mt-4">
          <Label htmlFor="customHomeHtml">{t('customHtmlLabel')}</Label>
          <Input
            type="textarea"
            id="customHomeHtml"
            value={settings.customHomeHtml ?? ''}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              updateField('customHomeHtml', e.target.value || null)
            }
            style={{ fontFamily: 'monospace', fontSize: '0.85rem', minHeight: 300 }}
          />
          <small className="text-muted">{t('customHtmlHelp')}</small>
        </FormGroup>
      )}
    </div>
  );
}
