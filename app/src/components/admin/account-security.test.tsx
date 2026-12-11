// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment jsdom
/**
 * Account security sets up the second step of the signed-in account: both
 * setup requests say so (`via: "account"`), and the route never falls back on
 * a sign-in left half done in the same browser (ADR-024).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui/toast';
import messages from '@/i18n/messages/it.json';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

import AccountSecurity from './account-security';

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;
const mfa = messages.admin.mfa;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    if (key === 'GET /api/staff/mfa')
      return Response.json({ enabled: false, required: false, recoveryCodesLeft: 0 });
    if (key === 'POST /api/staff/mfa/setup')
      return Response.json({
        secret: 'JBSWY3DPEHPK3PXP',
        uri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP',
      });
    if (key === 'PUT /api/staff/mfa/setup')
      return Response.json({ ok: true, recoveryCodes: ['aaaa-bbbb'] });
    throw new Error(`unexpected ${key}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('account security', () => {
  it('sets up the signed-in account', async () => {
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="it" messages={messages} timeZone="Europe/Rome">
          <ToastProvider>
            <AccountSecurity />
          </ToastProvider>
        </NextIntlClientProvider>
      );
    });
    const turnOn = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === mfa.turnOn
    )!;
    await act(async () => turnOn.click());
    const input = container.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        '123456'
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const bodies = fetchMock.mock.calls
      .filter(([u]) => u === '/api/staff/mfa/setup')
      .map(([, init]) => JSON.parse((init as RequestInit).body as string));
    expect(bodies).toEqual([{ via: 'account' }, { code: '123456', via: 'account' }]);
    expect(container.textContent).toContain('aaaa-bbbb');
  });
});
