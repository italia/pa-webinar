// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';
import { Col, FormGroup, Input, Label, Row } from 'design-react-kit';
import type { SiteSetting } from '@prisma/client';

import ToggleSwitch from '@/components/ui/toggle-switch';
import { Link, percorso } from '@/i18n/navigation';

import type { TabProps } from './tab-props';

/**
 * Tab "Postprod AI" — controlli per la pipeline di post-produzione
 * (trascrizione, sintesi, traduzione, dubbing). Kill-switch generale
 * + provider routing + retention. La pipeline è disabled di default,
 * va attivata esplicitamente qui dopo aver verificato i prerequisiti
 * (vedi docs/POSTPROD.md, "Operational checklist").
 *
 * Stile visivo coerente con FeaturesTab (toggle switch + small helper
 * text) e ScalingTab (number input per i parametri operativi).
 */
export default function PostprodTab({ settings, updateField }: TabProps) {
  const t = useTranslations('admin.settings.postprod');
  const tLingue = useTranslations('admin.languages');

  return (
    <div>
      {/* Prerequisiti operativi. NIENTE <Icon> nell'alert: Bootstrap
          Italia ne disegna già una "i" via ::before. */}
      <div className="alert alert-info" role="note" style={{ fontSize: '0.88rem' }}>
        {t('prerequisitesNote')}
      </div>

      <div className="mb-4">
        <ToggleSwitch
          label={t('pipelineEnabled')}
          checked={settings.aiPipelineEnabled ?? false}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('aiPipelineEnabled', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">{t('pipelineEnabledHelp')}</small>
      </div>

      <div className="mb-4">
        <ToggleSwitch
          label={t('outputsRequireApproval')}
          checked={settings.aiOutputsRequireApproval ?? true}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('aiOutputsRequireApproval', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">{t('outputsRequireApprovalHelp')}</small>
      </div>

      {/* Nota tempistica: pipeline solo post-evento, no live captioning.
          Idem niente <Icon>: l'alert.alert-warning ne ha già una. */}
      <div className="alert alert-warning" role="note" style={{ fontSize: '0.88rem' }}>
        {t('timingNote')}
      </div>

      <hr className="my-4" />

      <h6 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
        {t('providersSection')}
      </h6>
      <p className="text-muted mb-3" style={{ fontSize: '0.85rem' }}>
        {t('providersIntro')}
      </p>

      <Row>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="aiAsrProvider">{t('asrProvider')}</Label>
            {/* Native <select> — il wrapper <Input type="select"> di
                design-react-kit ha provocato React #137 in produzione.
                Si usa il <select> nativo con className="form-select"
                (la freccia del campo vale solo per quella classe). Le option sono
                hardcoded perché i provider supportati sono fissati al
                deploy: per aggiungerne uno servono changes in
                lib/ai/providers.ts + Zod schema + Deployment k8s. */}
            <select
              id="aiAsrProvider"
              className="form-select"
              value={settings.aiAsrProvider ?? 'whisperx'}
              onChange={(e) => updateField('aiAsrProvider', e.target.value as 'whisperx')}
            >
              <option value="whisperx">{t('asrOptionWhisperx')}</option>
            </select>
            <small className="text-muted d-block mt-1">{t('asrProviderHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="aiLlmProvider">{t('llmProvider')}</Label>
            <select
              id="aiLlmProvider"
              className="form-select"
              value={settings.aiLlmProvider ?? 'vllm'}
              onChange={(e) => updateField('aiLlmProvider', e.target.value as 'vllm')}
            >
              <option value="vllm">{t('llmOptionVllm')}</option>
            </select>
            <small className="text-muted d-block mt-1">{t('llmProviderHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={6}>
          <FormGroup>
            <Label htmlFor="aiTtsEngine">{t('ttsEngine')}</Label>
            <select
              id="aiTtsEngine"
              className="form-select"
              value={settings.aiTtsEngine ?? 'piper'}
              onChange={(e) => updateField('aiTtsEngine', e.target.value as 'piper')}
            >
              <option value="piper">{t('ttsOptionPiper')}</option>
            </select>
            <small className="text-muted d-block mt-1">{t('ttsEngineHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={12}>
          {/* Le lingue di sottotitoli e sintesi sono le lingue dell'evento, e
              quelle predefinite si scelgono con le lingue del sito. Il blocco
              prende il fuoco se il server rifiuta il campo. */}
          <p id="aiDefaultTargetLocales" className="small mb-3" tabIndex={-1}>
            {tLingue('eventLanguagesMoved')}{' '}
            <Link href={percorso('/admin/settings/languages')}>
              {tLingue('eventLanguagesLink')}
            </Link>
          </p>
        </Col>
      </Row>

      <hr className="my-4" />

      <h6 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
        {t('limitsSection')}
      </h6>

      <Row>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="aiMaxConcurrentJobs">{t('maxConcurrentJobs')}</Label>
            <Input
              id="aiMaxConcurrentJobs"
              type="number"
              min={1}
              max={20}
              value={settings.aiMaxConcurrentJobs ?? 2}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = Number(e.target.value);
                if (!Number.isNaN(v)) updateField('aiMaxConcurrentJobs', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('maxConcurrentJobsHelp')}
            </small>
          </FormGroup>
        </Col>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="aiJobMaxAttempts">{t('jobMaxAttempts')}</Label>
            <Input
              id="aiJobMaxAttempts"
              type="number"
              min={1}
              max={20}
              value={settings.aiJobMaxAttempts ?? 5}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = Number(e.target.value);
                if (!Number.isNaN(v)) updateField('aiJobMaxAttempts', v);
              }}
            />
            <small className="text-muted d-block mt-1">{t('jobMaxAttemptsHelp')}</small>
          </FormGroup>
        </Col>
        <Col md={4}>
          <FormGroup>
            <Label htmlFor="aiArtifactRetentionDays">{t('artifactRetentionDays')}</Label>
            <Input
              id="aiArtifactRetentionDays"
              type="number"
              min={0}
              max={3650}
              value={settings.aiArtifactRetentionDays ?? 0}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = Number(e.target.value);
                if (!Number.isNaN(v)) updateField('aiArtifactRetentionDays', v);
              }}
            />
            <small className="text-muted d-block mt-1">
              {t('artifactRetentionDaysHelp')}
            </small>
          </FormGroup>
        </Col>
      </Row>

      <hr className="my-4" />

      <h6 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
        {t('voiceCloningSection')}
      </h6>
      {/* Nota stabile sull'esclusione del voice cloning. Stesso vincolo
          dell'alert sopra: niente <Icon> dentro l'alert. */}
      <div className="alert alert-warning" role="note" style={{ fontSize: '0.88rem' }}>
        {t('voiceCloningNote')}
      </div>

      <hr className="my-4" />

      <h6 className="fw-semibold mb-3" style={{ color: 'var(--app-text)' }}>
        {t('consentDisclosureSection')}
      </h6>
      <p className="text-muted mb-3" style={{ fontSize: '0.85rem' }}>
        {t('consentDisclosureHelp')}
      </p>
      <Row>
        {(['it', 'en', 'fr'] as const).map((loc) => {
          // JSONB per-locale (vedi PagesTab.updateJsonLocale): rimuove la
          // chiave quando il testo è vuoto così il default i18n riprende.
          const disclosure = (settings.aiConsentDisclosure ?? {}) as Record<
            string,
            string
          >;
          return (
            <Col md={4} key={loc}>
              <FormGroup>
                <Label htmlFor={`aiConsentDisclosure-${loc}`}>{loc.toUpperCase()}</Label>
                <Input
                  id={`aiConsentDisclosure-${loc}`}
                  type="textarea"
                  value={disclosure[loc] ?? ''}
                  placeholder={t('consentDisclosurePlaceholder')}
                  maxLength={2000}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const updated = { ...disclosure, [loc]: e.target.value };
                    if (!e.target.value) delete updated[loc];
                    updateField(
                      'aiConsentDisclosure',
                      updated as SiteSetting['aiConsentDisclosure']
                    );
                  }}
                  style={{ fontSize: '0.85rem', minHeight: 110 }}
                />
              </FormGroup>
            </Col>
          );
        })}
      </Row>
    </div>
  );
}
