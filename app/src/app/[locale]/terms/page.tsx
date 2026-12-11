// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';

import { getSettings } from '@/lib/settings';
import LegalDocumentPage from '@/components/layout/legal-document-page';
import { getLocalizedWithLocale, type LocalizedField } from '@/lib/utils/locale';

interface TermsPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: TermsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'legal.terms' });
  return { title: t('metaTitle') };
}

/**
 * The instance's terms and conditions, written by an administrator in the
 * site settings. There is no built-in text: an instance without terms has no
 * page. Unlike the privacy notice, a reader whose language has no text sees
 * the text in the language it was written in, marked with `lang`, because
 * these are the terms they accept on entry.
 */
export default async function TermsPage() {
  const t = await getTranslations('legal.terms');
  const locale = await getLocale();
  const settings = await getSettings();

  const { testo, lingua } = getLocalizedWithLocale(
    settings.termsAndConditions as LocalizedField,
    locale,
    settings.defaultLocale || 'it'
  );
  if (!testo) notFound();

  return (
    <LegalDocumentPage
      title={t('title')}
      htmlContent={testo}
      htmlLang={lingua && lingua !== locale ? lingua : undefined}
    />
  );
}
