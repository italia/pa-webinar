// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
/**
 * The terms page exists only when the instance wrote terms, and shows a text
 * in another language, marked as such, rather than nothing.
 */
import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, locale: 'en' }));
vi.mock('@/lib/settings', () => ({ getSettings: async () => m.settings }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => m.locale,
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/components/layout/legal-document-page', () => ({ default: () => null }));

import TermsPage from './page';

async function props(): Promise<Record<string, unknown>> {
  const el = await TermsPage();
  if (!isValidElement(el)) throw new Error('not an element');
  return el.props as Record<string, unknown>;
}

describe('terms page', () => {
  it('is not found without terms', async () => {
    m.settings = { termsAndConditions: {}, defaultLocale: 'it' };
    await expect(TermsPage()).rejects.toThrow('NEXT_NOT_FOUND');
    m.settings = { termsAndConditions: { it: '  ' }, defaultLocale: 'it' };
    await expect(TermsPage()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it("shows the reader's language when it exists", async () => {
    m.locale = 'en';
    m.settings = {
      termsAndConditions: { it: '<p>IT</p>', en: '<p>EN</p>' },
      defaultLocale: 'it',
    };
    const p = await props();
    expect(p.htmlContent).toBe('<p>EN</p>');
    expect(p.htmlLang).toBeUndefined();
  });

  it('falls back to the default language and says which one', async () => {
    m.locale = 'de';
    m.settings = { termsAndConditions: { it: '<p>IT</p>' }, defaultLocale: 'it' };
    const p = await props();
    expect(p.htmlContent).toBe('<p>IT</p>');
    expect(p.htmlLang).toBe('it');
  });
});
