// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment jsdom
/**
 * The overview of a recording lists its AI outputs with their approval for the
 * public, and approves them one by one or all together.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '@/components/ui/toast';
import messages from '@/i18n/messages/it.json';

import RecordingOverview from './recording-overview';

const REC = '33333333-3333-4333-8333-333333333333';
const A1 = '44444444-4444-4444-8444-444444444441';
const A2 = '44444444-4444-4444-8444-444444444442';

const artefatto = (id: string, type: string, approvedAt: string | null) => ({
  id,
  type,
  language: type === 'TRANSCRIPT_JSON' ? null : 'it',
  sizeBytes: 10,
  blobKey: '',
  modelId: null,
  watermark: null,
  approvedAt,
  contentHash: id.slice(-1).repeat(64),
});

const dettagli = (contenuto = true) => ({
  recording: {
    id: REC,
    status: 'POSTPROD_DONE',
    runCount: 1,
    sourceLanguage: 'it',
    durationSec: 60,
    fileSizeBytes: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    retentionUntil: null,
    eventTitle: 'Evento',
    eventSlug: 'evento',
  },
  participants: { peak: null },
  tracks: { count: 0, purged: 0, items: [] },
  jobs: [],
  artifacts: [
    artefatto(A1, 'TRANSCRIPT_JSON', null),
    artefatto(A2, 'SUMMARY_MD', '2026-12-01T11:00:00.000Z'),
  ],
  storageFiles: [],
  llm: { perLanguage: {}, model: null },
  dubbedAudio: [],
  speakers: [],
  contenuto,
});

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

async function monta(contenuto = true) {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
    init?.method === 'PUT'
      ? new Response(JSON.stringify({ approved: true, changed: 1 }), { status: 200 })
      : new Response(JSON.stringify(dettagli(contenuto)), { status: 200 })
  );
  vi.stubGlobal('fetch', fetchMock);
  await act(async () => {
    root.render(
      <NextIntlClientProvider locale="it" messages={messages} timeZone="Europe/Rome">
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
          <ToastProvider>
            <RecordingOverview recordingId={REC} />
          </ToastProvider>
        </SWRConfig>
      </NextIntlClientProvider>
    );
  });
}

const pulsante = (testo: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === testo);
const richiestePut = () =>
  fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')
    .map(([url, init]) => ({
      url: url as string,
      body: JSON.parse((init as RequestInit).body as string),
    }));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('approval of AI outputs in the overview', () => {
  it('shows each output with its state and how many wait', async () => {
    await monta();
    const ov = messages.admin.postprod.ov;
    expect(container.textContent).toContain(ov.approvalTitle);
    expect(container.textContent).toContain(ov.approvalPending.replace('{n}', '1'));
    expect(container.textContent).toContain(ov.approved);
    expect(pulsante(ov.approve)).toBeDefined();
    expect(pulsante(ov.withdrawApproval)).toBeDefined();
  });

  it('approve all sends one request for the whole recording', async () => {
    await monta();
    await act(async () => pulsante(messages.admin.postprod.ov.approveAll)!.click());
    expect(richiestePut()).toEqual([
      {
        url: `/api/admin/postprod/recordings/${REC}/approval`,
        // The outputs still to approve, each with the content on the page.
        body: {
          approved: true,
          all: true,
          artifacts: [{ id: A1, contentHash: '1'.repeat(64) }],
        },
      },
    ]);
  });

  it('one output is approved or withdrawn on its own', async () => {
    await monta();
    await act(async () => pulsante(messages.admin.postprod.ov.withdrawApproval)!.click());
    expect(richiestePut()[0]!.body).toEqual({
      approved: false,
      artifacts: [{ id: A2, contentHash: '2'.repeat(64) }],
    });
  });

  it('an output that changed meanwhile says so and reloads the overview', async () => {
    await monta();
    const prima = fetchMock.mock.calls.length;
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'PUT'
        ? new Response(JSON.stringify({ error: 'conflict' }), { status: 409 })
        : new Response(JSON.stringify(dettagli()), { status: 200 })
    );
    await act(async () => pulsante(messages.admin.postprod.ov.approve)!.click());
    expect(document.body.textContent).toContain(messages.admin.postprod.ov.approvalStale);
    // The PUT, then a new read of the details.
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(prima + 2);
  });

  it('who does not see the content gets no approval controls', async () => {
    await monta(false);
    expect(container.textContent).not.toContain(messages.admin.postprod.ov.approvalTitle);
  });
});
