// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmProvider } from '@/components/ui/confirm-dialog';
import { ToastProvider } from '@/components/ui/toast';
import messages from '@/i18n/messages/it.json';

import OrganizersManagement from './organizers-management';

/** The IPA code of a staff account: in the creation form and in the list. */

const t = messages.admin.organizers;
const ROW = {
  id: '6f1c2a40-0000-4000-8000-000000000001',
  name: 'Anna Bianchi',
  email: 'anna@example.org',
  role: 'ORGANIZER',
  active: true,
  createdAt: '2026-12-01T09:00:00.000Z',
  lastLoginAt: null,
  mfaEnabled: false,
  ipaCode: 'pcm',
  eventCount: 0,
};

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

async function render() {
  await act(async () => {
    root.render(
      <NextIntlClientProvider locale="it" messages={messages} timeZone="Europe/Rome">
        <ToastProvider>
          <ConfirmProvider>
            <OrganizersManagement />
          </ConfirmProvider>
        </ToastProvider>
      </NextIntlClientProvider>
    );
  });
}

const listField = () =>
  container.querySelector<HTMLInputElement>(
    `input[aria-label="${t.ipaCodeFor.replace('{name}', ROW.name)}"]`
  )!;

async function leave(field: HTMLInputElement, value: string) {
  await act(async () => {
    field.value = value;
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method
      ? { ok: true, status: 200, json: async () => ({ ok: true }) }
      : { ok: true, status: 200, json: async () => ({ rows: [ROW], selfId: null }) }
  );
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const patches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH');

describe('IPA code in the staff list', () => {
  it('shows the saved code and saves a changed one when the field is left', async () => {
    await render();
    expect(listField().value).toBe('pcm');
    await leave(listField(), 'c_h501');
    expect(patches()).toHaveLength(1);
    const [url, init] = patches()[0] as [string, RequestInit];
    expect(url).toBe(`/api/admin/organizers/${ROW.id}`);
    expect(JSON.parse(init.body as string)).toEqual({ ipaCode: 'c_h501' });
  });

  it('saves nothing when the value is the same or not a code', async () => {
    await render();
    await leave(listField(), 'pcm');
    await leave(listField(), 'c-h501');
    expect(patches()).toHaveLength(0);
    expect(listField().value).toBe('pcm');
    expect(document.body.textContent).toContain(t.ipaCodeInvalid);
  });

  it('the creation form sends the code', async () => {
    await render();
    const form = container.querySelector('form')!;
    const set = (id: string, value: string) => {
      const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => {
      set('org-nome', 'Bruno Verdi');
      set('org-email', 'bruno@example.org');
      set('org-ipa', 'm_it');
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST') as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(post[1].body as string)).toMatchObject({ ipaCode: 'm_it' });
  });
});
