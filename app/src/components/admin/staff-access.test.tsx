// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment jsdom
/**
 * The landing page of the sign-in link: who needs a second step gives a code,
 * or sets up the authenticator app and sees the recovery codes once, before
 * reaching the area (ADR-024).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '@/i18n/messages/it.json';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

import StaffAccess from './staff-access';

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;
const assign = vi.fn();
const mfa = messages.admin.mfa;

function risposte(mappa: Record<string, (init?: RequestInit) => Response>) {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const chiave = `${init?.method ?? 'GET'} ${url}`;
    const r = mappa[chiave];
    if (!r) throw new Error(`unexpected ${chiave}`);
    return r(init);
  });
  vi.stubGlobal('fetch', fetchMock);
}
const json =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status });

async function monta() {
  await act(async () => {
    root.render(
      <NextIntlClientProvider locale="it" messages={messages} timeZone="Europe/Rome">
        <StaffAccess token="link" />
      </NextIntlClientProvider>
    );
  });
}

const pulsante = (testo: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === testo)!;

async function clicca(testo: string) {
  await act(async () => pulsante(testo).click());
}

async function scrivi(valore: string) {
  const input = container.querySelector('input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!;
    setter.call(input, valore);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function invia() {
  await act(async () => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

const corpi = (url: string) =>
  fetchMock.mock.calls
    .filter(([u]) => u === url)
    .map(([, init]) =>
      JSON.parse(((init as RequestInit).body as string | undefined) ?? 'null')
    );

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  assign.mockReset();
  vi.stubGlobal('location', { ...window.location, assign });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('the sign-in link page', () => {
  it('without a second step goes straight to the area', async () => {
    risposte({ 'POST /api/staff/login-link/verify': json({ ok: true, next: 'done' }) });
    await monta();
    await clicca(messages.admin.staffLogin.enter);
    expect(assign).toHaveBeenCalledWith('/it/admin/eventi');
  });

  it('asks for the code, says when it is wrong, and enters with the right one', async () => {
    let tentativi = 0;
    risposte({
      'POST /api/staff/login-link/verify': json({ ok: true, next: 'code' }),
      'POST /api/staff/mfa/verify': () =>
        (tentativi += 1) === 1
          ? new Response(JSON.stringify({ error: 'invalid_code' }), { status: 401 })
          : new Response(JSON.stringify({ ok: true }), { status: 200 }),
    });
    await monta();
    await clicca(messages.admin.staffLogin.enter);
    expect(container.textContent).toContain(mfa.codeTitle);
    expect(assign).not.toHaveBeenCalled();

    await scrivi('123 456');
    await invia();
    expect(container.textContent).toContain(mfa.invalidCode);
    expect(assign).not.toHaveBeenCalled();

    await scrivi('654321');
    await invia();
    expect(corpi('/api/staff/mfa/verify')).toEqual([
      { code: '123456' },
      { code: '654321' },
    ]);
    expect(assign).toHaveBeenCalledWith('/it/admin/eventi');
  });

  it('accepts a recovery code instead', async () => {
    risposte({
      'POST /api/staff/login-link/verify': json({ ok: true, next: 'code' }),
      'POST /api/staff/mfa/verify': json({ ok: true, recoveryCodesLeft: 9 }),
    });
    await monta();
    await clicca(messages.admin.staffLogin.enter);
    await clicca(mfa.useRecovery);
    await scrivi('abcd-efgh-ijkl-mnop');
    await invia();
    expect(corpi('/api/staff/mfa/verify')).toEqual([
      { recoveryCode: 'abcd-efgh-ijkl-mnop' },
    ]);
    expect(assign).toHaveBeenCalled();
  });

  it('sets up the app, shows the recovery codes once, then enters', async () => {
    const codici = Array.from({ length: 10 }, (_, i) => `aaaa-bbbb-cccc-000${i}`);
    risposte({
      'POST /api/staff/login-link/verify': json({ ok: true, next: 'setup' }),
      'POST /api/staff/mfa/setup': json({
        secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
        uri: 'otpauth://totp/Istanza:persona?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      }),
      'PUT /api/staff/mfa/setup': json({ ok: true, recoveryCodes: codici }),
    });
    await monta();
    await clicca(messages.admin.staffLogin.enter);
    expect(container.textContent).toContain(mfa.setupTitle);
    expect(container.textContent).toContain('JBSW Y3DP EHPK 3PXP');
    expect(container.querySelector('a[href^="otpauth://"]')).not.toBeNull();

    await scrivi('111222');
    await invia();
    // Both requests say whose setup it is; the confirmation carries the code.
    expect(corpi('/api/staff/mfa/setup')).toEqual([
      { via: 'sign-in' },
      { code: '111222', via: 'sign-in' },
    ]);
    expect(container.textContent).toContain(mfa.codesTitle);
    for (const c of codici) expect(container.textContent).toContain(c);
    expect(assign).not.toHaveBeenCalled();

    await clicca(mfa.codesSaved);
    expect(assign).toHaveBeenCalledWith('/it/admin/eventi');
  });
});
