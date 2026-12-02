// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';
import { FormGroup, Input, Label } from 'design-react-kit';

import ToggleSwitch from '@/components/ui/toggle-switch';
import FileOrUrlInput from '@/components/ui/file-or-url-input';

import type { TabProps } from './tab-props';

export default function SeoTab({ settings, updateField }: TabProps) {
  const t = useTranslations('admin.settings.seo');
  return (
    <div>
      <FormGroup>
        <Label htmlFor="seoTitle">{t('title')}</Label>
        <Input
          id="seoTitle"
          value={settings.seoTitle}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('seoTitle', e.target.value)
          }
        />
        <small className="text-muted">{t('titleHelp')}</small>
      </FormGroup>
      <FormGroup>
        <Label htmlFor="seoDescription">{t('description')}</Label>
        <Input
          type="textarea"
          id="seoDescription"
          value={settings.seoDescription}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('seoDescription', e.target.value)
          }
          style={{ minHeight: 90 }}
        />
        <small className="text-muted">{t('descriptionHelp')}</small>
      </FormGroup>
      <FormGroup>
        <FileOrUrlInput
          id="seoImage"
          label={t('image')}
          assetType="image"
          // Le anteprime per i social le scaricano i loro server: la CSP del
          // portale non le riguarda, un'immagine di un altro sito va bene.
          avvisoImmagineEsterna={false}
          value={settings.seoImage ?? null}
          onChange={(v) => updateField('seoImage', v)}
          helpText={t('imageHelp')}
        />
      </FormGroup>

      <hr className="my-4" />

      {/* Cosa entra nell'anteprima che compare quando qualcuno incolla il link
          di un evento. Sono interruttori e non un modello libero perche' ogni
          campo in piu' toglie spazio al titolo: la scelta e' quali tre cose
          contano per questo ente, non quante se ne possono stipare. */}
      <h5 className="fw-semibold mb-1" style={{ color: 'var(--app-text)' }}>
        {t('ogSection')}
      </h5>
      <p className="text-muted mb-3" style={{ fontSize: '0.88rem' }}>
        {t('ogIntro')}
      </p>

      <div className="mb-3">
        <ToggleSwitch
          label={t('ogCardEnabled')}
          checked={settings.ogCardEnabled}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            updateField('ogCardEnabled', e.target.checked)
          }
        />
        <small className="text-muted d-block mt-1">{t('ogCardEnabledHelp')}</small>
      </div>

      {/* Gli interruttori di dettaglio restano visibili ma inerti quando la
          scheda e' spenta: nasconderli farebbe sparire la spiegazione di cosa
          si sta rinunciando ad avere. */}
      <div
        className="ps-3"
        style={{
          borderLeft: '3px solid var(--app-border, #d4d8dd)',
          opacity: settings.ogCardEnabled ? 1 : 0.55,
        }}
      >
        {(
          [
            ['ogShowPoster', 'ogShowPosterHelp'],
            ['ogShowDate', 'ogShowDateHelp'],
            ['ogShowSpeakers', 'ogShowSpeakersHelp'],
            ['ogShowOrganization', 'ogShowOrganizationHelp'],
          ] as const
        ).map(([campo, aiuto]) => (
          <div className="mb-3" key={campo}>
            <ToggleSwitch
              label={t(campo)}
              checked={settings[campo]}
              disabled={!settings.ogCardEnabled}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                updateField(campo, e.target.checked)
              }
            />
            <small className="text-muted d-block mt-1">{t(aiuto)}</small>
          </div>
        ))}
      </div>
    </div>
  );
}
