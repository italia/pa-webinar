// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Col, FormGroup, Input, Label, Row } from 'design-react-kit';
import type { SiteSetting } from '@prisma/client';

import type { TabProps } from './tab-props';

export default function PagesTab({ settings, updateField }: TabProps) {
  const t = useTranslations('admin.settings.pages');
  const [previewKey, setPreviewKey] = useState<string | null>(null);

  const privacyPolicy = (settings.privacyPolicy ?? {}) as Record<string, string>;
  const accessibility = (settings.accessibility ?? {}) as Record<string, string>;
  const terms = (settings.termsAndConditions ?? {}) as Record<string, string>;

  const updateJsonLocale = (
    field: 'privacyPolicy' | 'accessibility' | 'termsAndConditions',
    current: Record<string, string>,
    locale: string,
    value: string
  ) => {
    const updated = { ...current, [locale]: value };
    if (!value) delete updated[locale];
    // Nessuna lingua compilata = `{}`, che torna al testo predefinito: `null`
    // lo schema lo rifiuta, e con lui l'intero salvataggio.
    updateField(field, updated as SiteSetting[typeof field]);
  };

  return (
    <div>
      <h6 className="fw-semibold mb-3">{t('privacyTitle')}</h6>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="privacyIt">{t('privacyIt')}</Label>
            <Input
              type="textarea"
              id="privacyIt"
              value={privacyPolicy.it ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateJsonLocale('privacyPolicy', privacyPolicy, 'it', e.target.value)
              }
              style={{ fontFamily: 'monospace', fontSize: '0.85rem', minHeight: 200 }}
            />
            <Button
              size="sm"
              color="link"
              className="mt-1 p-0"
              onClick={() =>
                setPreviewKey(previewKey === 'privacyIt' ? null : 'privacyIt')
              }
            >
              {t('preview')}
            </Button>
            {previewKey === 'privacyIt' && privacyPolicy.it && (
              <div
                className="mt-2 p-3 border rounded bg-white"
                dangerouslySetInnerHTML={{
                  __html: privacyPolicy.it,
                }}
              />
            )}
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="privacyEn">{t('privacyEn')}</Label>
            <Input
              type="textarea"
              id="privacyEn"
              value={privacyPolicy.en ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateJsonLocale('privacyPolicy', privacyPolicy, 'en', e.target.value)
              }
              style={{ fontFamily: 'monospace', fontSize: '0.85rem', minHeight: 200 }}
            />
            <Button
              size="sm"
              color="link"
              className="mt-1 p-0"
              onClick={() =>
                setPreviewKey(previewKey === 'privacyEn' ? null : 'privacyEn')
              }
            >
              {t('preview')}
            </Button>
            {previewKey === 'privacyEn' && privacyPolicy.en && (
              <div
                className="mt-2 p-3 border rounded bg-white"
                dangerouslySetInnerHTML={{
                  __html: privacyPolicy.en,
                }}
              />
            )}
          </FormGroup>
        </Col>
      </Row>

      <hr className="my-4" />

      {/* Empty in every language = the instance publishes no terms: no page,
          no footer link, and the entry checkbox cites the privacy notice only.
          A change of text asks everyone to accept the terms again. */}
      <h6 className="fw-semibold mb-1">{t('termsTitle')}</h6>
      <p className="small text-muted mb-3">{t('termsHelp')}</p>
      <Row>
        {(['it', 'en'] as const).map((lingua) => {
          const id = lingua === 'it' ? 'termsIt' : 'termsEn';
          return (
            <Col md={6} key={lingua}>
              <FormGroup>
                <Label htmlFor={id}>{t(id)}</Label>
                <Input
                  type="textarea"
                  id={id}
                  value={terms[lingua] ?? ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    updateJsonLocale('termsAndConditions', terms, lingua, e.target.value)
                  }
                  style={{ fontFamily: 'monospace', fontSize: '0.85rem', minHeight: 200 }}
                />
                <Button
                  size="sm"
                  color="link"
                  className="mt-1 p-0"
                  onClick={() => setPreviewKey(previewKey === id ? null : id)}
                >
                  {t('preview')}
                </Button>
                {previewKey === id && terms[lingua] && (
                  <div
                    className="mt-2 p-3 border rounded bg-white"
                    dangerouslySetInnerHTML={{ __html: terms[lingua] }}
                  />
                )}
              </FormGroup>
            </Col>
          );
        })}
      </Row>

      <hr className="my-4" />

      <h6 className="fw-semibold mb-3">{t('accessibilityTitle')}</h6>
      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="accessibilityIt">{t('accessibilityIt')}</Label>
            <Input
              type="textarea"
              id="accessibilityIt"
              value={accessibility.it ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateJsonLocale('accessibility', accessibility, 'it', e.target.value)
              }
              style={{ fontFamily: 'monospace', fontSize: '0.85rem', minHeight: 200 }}
            />
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="accessibilityEn">{t('accessibilityEn')}</Label>
            <Input
              type="textarea"
              id="accessibilityEn"
              value={accessibility.en ?? ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateJsonLocale('accessibility', accessibility, 'en', e.target.value)
              }
              style={{ fontFamily: 'monospace', fontSize: '0.85rem', minHeight: 200 }}
            />
          </FormGroup>
        </Col>
      </Row>
    </div>
  );
}
