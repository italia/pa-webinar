// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button, Card, CardBody, Spinner } from 'design-react-kit';
import type { SiteSetting } from '@prisma/client';

import { Icon } from '@/components/ui/icon';

import { settingsFieldError, type SettingsFieldError } from './settings-field-error';
import BrandingTab from './site-settings/branding-tab';
import SeoTab from './site-settings/seo-tab';
import HomepageTab from './site-settings/homepage-tab';
import PagesTab from './site-settings/pages-tab';
import FooterTab from './site-settings/footer-tab';
import HeaderTab from './site-settings/header-tab';
import FeaturesTab from './site-settings/features-tab';
import ScalingTab from './site-settings/scaling-tab';
import PostprodTab from './site-settings/postprod-tab';

type Tab = SettingsFieldError['tab'];

interface SiteSettingsFormProps {
  initialSettings: SiteSetting;
}

export default function SiteSettingsForm({
  initialSettings,
}: SiteSettingsFormProps) {
  const t = useTranslations('admin.settings');
  const tc = useTranslations('common');
  const [activeTab, setActiveTab] = useState<Tab>('branding');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  // Il campo da correggere dopo un salvataggio rifiutato, e la sua etichetta
  // letta dal modulo: il messaggio dice quale campo e che cosa scrivere.
  const [fieldError, setFieldError] = useState<SettingsFieldError | null>(null);
  const [fieldLabel, setFieldLabel] = useState('');
  const [settings, setSettings] = useState<SiteSetting>(initialSettings);

  const updateField = useCallback(
    <K extends keyof SiteSetting>(key: K, value: SiteSetting[K]) => {
      setSettings((prev) => ({ ...prev, [key]: value }));
      setSaved(false);
      // Toccare il campo segnalato toglie l'errore: il prossimo salvataggio
      // dira' se va bene.
      setFieldError((cur) => (cur && cur.field === key ? null : cur));
    },
    [],
  );

  const handleSave = useCallback(async () => {
    setSaving(true);
    setError('');
    setFieldError(null);
    setFieldLabel('');
    setSaved(false);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { details?: unknown };
        const campo = res.status === 422 ? settingsFieldError(data.details) : null;
        if (campo) {
          setActiveTab(campo.tab);
          setFieldError(campo);
        } else {
          setError(res.status === 422 ? t('errors.invalid') : t('errors.saveFailed'));
        }
        return;
      }
      const updated = await res.json();
      setSettings(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch {
      setError(t('errors.saveFailed'));
    } finally {
      setSaving(false);
    }
  }, [settings, t]);

  // Portato nella sua scheda, il campo prende il fuoco ed e' segnato come non
  // valido, collegato al messaggio. I campi sono resi dalle schede, una
  // cinquantina: li si cerca nel documento dopo che la scheda si e' disegnata,
  // invece di far passare l'errore per ognuno. Il fuoco si sposta una volta
  // per errore, non a ogni ritorno sulla scheda.
  const portatoRef = useRef<SettingsFieldError | null>(null);
  useEffect(() => {
    if (!fieldError || activeTab !== fieldError.tab) return;
    const id = fieldError.inputId;
    const el =
      document.getElementById(id) ??
      document.querySelector<HTMLElement>(`[id^="${id}-url-"]`) ??
      document.querySelector<HTMLElement>(`[data-testid="${id}"] input`);
    if (!el) {
      // Campo non presente nel modulo: resta il messaggio generico.
      setFieldError(null);
      setError(t('errors.invalid'));
      return;
    }
    const prima = el.getAttribute('aria-describedby');
    const primaInvalid = el.getAttribute('aria-invalid');
    // La classe puo' averla gia' il componente (il proprio errore): in quel
    // caso non e' nostra da togliere.
    const classeNostra = !el.classList.contains('is-invalid');
    el.setAttribute('aria-invalid', 'true');
    el.setAttribute('aria-describedby', [prima, 'settings-save-error'].filter(Boolean).join(' '));
    el.classList.add('is-invalid');
    const etichetta =
      document.querySelector(`label[for="${el.id}"]`)?.textContent?.trim() || el.getAttribute('aria-label') || id;
    setFieldLabel(fieldError.locale ? `${etichetta} (${fieldError.locale.toUpperCase()})` : etichetta);
    if (portatoRef.current !== fieldError) {
      portatoRef.current = fieldError;
      el.focus();
    }
    return () => {
      if (primaInvalid === null) el.removeAttribute('aria-invalid');
      else el.setAttribute('aria-invalid', primaInvalid);
      if (prima) el.setAttribute('aria-describedby', prima);
      else el.removeAttribute('aria-describedby');
      if (classeNostra) el.classList.remove('is-invalid');
    };
  }, [fieldError, activeTab, t]);

  const messaggioCampo = fieldError
    ? fieldError.problem === 'required'
      ? t('errors.required', { field: fieldLabel })
      : fieldError.problem === 'url'
      ? t('errors.url', { field: fieldLabel })
      : fieldError.problem === 'email'
        ? t('errors.email', { field: fieldLabel })
        : fieldError.problem === 'tooLong' && fieldError.limit !== undefined
          ? t('errors.tooLong', { field: fieldLabel, max: fieldError.limit })
          : fieldError.problem === 'min' && fieldError.limit !== undefined
            ? t('errors.min', { field: fieldLabel, min: fieldError.limit })
            : fieldError.problem === 'max' && fieldError.limit !== undefined
              ? t('errors.max', { field: fieldLabel, max: fieldError.limit })
              : t('errors.field', { field: fieldLabel })
    : '';

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'branding', label: t('tabs.branding'), icon: 'it-designers-italia' },
    { id: 'header', label: t('tabs.header'), icon: 'it-burger' },
    { id: 'seo', label: t('tabs.seo'), icon: 'it-search' },
    { id: 'homepage', label: t('tabs.homepage'), icon: 'it-presentation' },
    { id: 'pages', label: t('tabs.pages'), icon: 'it-files' },
    { id: 'footer', label: t('tabs.footer'), icon: 'it-link' },
    { id: 'features', label: t('tabs.features'), icon: 'it-tool' },
    { id: 'scaling', label: t('tabs.scaling'), icon: 'it-chart-line' },
    { id: 'postprod', label: t('tabs.postprod'), icon: 'it-presentation' },
  ];

  return (
    <div>
      {/* Tab navigation. Wrap su più righe invece dello scroll
          orizzontale: con N tab (9 a maggio 2026), lo scroll era
          difficile da scoprire — tab oltre la fold restavano nascoste
          finché l'utente non swipava. Wrap garantisce visibilità di
          tutte le sezioni a colpo d'occhio anche su viewport mobile. */}
      <ul
        className="nav nav-tabs flex-wrap mb-4"
        role="tablist"
      >
        {tabs.map((tab) => (
          <li key={tab.id} className="nav-item" role="presentation">
            <button
              className={`nav-link d-inline-flex align-items-center gap-2 text-nowrap ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-label={tab.label}
              type="button"
            >
              <Icon icon={tab.icon} size="sm" />
              <span className="d-none d-md-inline">{tab.label}</span>
            </button>
          </li>
        ))}
      </ul>

      {/* Tab content */}
      <Card className="border-0 shadow-sm">
        <CardBody className="p-4">
          {activeTab === 'branding' && (
            <BrandingTab settings={settings} updateField={updateField} />
          )}
          {activeTab === 'header' && (
            <HeaderTab
              settings={settings}
              updateField={updateField}
              taglineLocale={fieldError?.field === 'siteTagline' ? fieldError.locale : undefined}
            />
          )}
          {activeTab === 'seo' && (
            <SeoTab settings={settings} updateField={updateField} />
          )}
          {activeTab === 'homepage' && (
            <HomepageTab settings={settings} updateField={updateField} />
          )}
          {activeTab === 'pages' && (
            <PagesTab settings={settings} updateField={updateField} />
          )}
          {activeTab === 'footer' && (
            <FooterTab settings={settings} updateField={updateField} />
          )}
          {activeTab === 'features' && (
            <FeaturesTab settings={settings} updateField={updateField} />
          )}
          {activeTab === 'scaling' && (
            <ScalingTab settings={settings} updateField={updateField} />
          )}
          {activeTab === 'postprod' && (
            <PostprodTab settings={settings} updateField={updateField} />
          )}
        </CardBody>
      </Card>

      {/* Save bar */}
      <div className="d-flex align-items-center gap-3 mt-4">
        <Button
          color="primary"
          onClick={handleSave}
          disabled={saving}
          className="d-inline-flex align-items-center gap-2"
        >
          {saving ? (
            <Spinner active small />
          ) : (
            <Icon icon="it-check-circle" size="sm" color="white" />
          )}
          {saving ? t('saving') : tc('save')}
        </Button>
        {saved && (
          <Alert color="success" className="mb-0">
            {t('saved')}
          </Alert>
        )}
        {error && (
          <Alert color="danger" className="mb-0" role="alert">
            {error}
          </Alert>
        )}
        {fieldError && fieldLabel && (
          <Alert color="danger" className="mb-0" id="settings-save-error" role="alert">
            {messaggioCampo}
          </Alert>
        )}
      </div>
    </div>
  );
}
