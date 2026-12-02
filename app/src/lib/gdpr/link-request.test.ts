// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
/**
 * Il primo passo dei diritti di accesso e di cancellazione: chi scrive un
 * indirizzo riceve li' un link firmato, e la risposta non dice mai se
 * quell'indirizzo e' conosciuto.
 */
import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { enqueueEmail } = vi.hoisted(() => ({
  enqueueEmail: vi.fn(async () => undefined),
}));
vi.mock('@/lib/email/outbox', () => ({ enqueueEmail }));

import { POST as erasure } from '@/app/api/gdpr/erasure/request/route';
import { POST as exportData } from '@/app/api/gdpr/export/request/route';
import { hashEmail } from '@/lib/crypto/pii';

import { verifyGdprToken, type GdprAction } from './request-token';

let host = 0;
let mailbox = 0;
const nuovoIp = () => `10.9.${Math.floor((host += 1) / 250)}.${host % 250}`;
const nuovaCasella = () => `persona${(mailbox += 1)}@example.com`;

const CASI = [
  {
    nome: 'export',
    POST: exportData,
    action: 'export',
    pagina: 'my-data',
    kind: 'gdpr-export-request',
  },
  {
    nome: 'erasure',
    POST: erasure,
    action: 'erasure',
    pagina: 'my-data/erasure',
    kind: 'gdpr-erasure-request',
  },
] as const;

describe.each(CASI)(
  'POST /api/gdpr/$nome/request',
  ({ nome, POST, action, pagina, kind }) => {
    function chiedi(body: unknown, ip = nuovoIp()) {
      const request = new Request(`http://localhost:3000/api/gdpr/${nome}/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify(body),
      });
      return POST(request as unknown as NextRequest, { params: Promise.resolve({}) });
    }

    function ultimaEmail() {
      const [email] = enqueueEmail.mock.calls.at(-1) as unknown as [
        { to: string; subject: string; html: string; text: string; metadata: unknown },
      ];
      return email;
    }

    beforeEach(() => {
      enqueueEmail.mockClear();
      vi.stubEnv('APP_URL', 'https://webinar.example.com');
      vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://webinar.example.com');
    });

    it('sends a link that carries a token for this action and this mailbox', async () => {
      const email = nuovaCasella();
      const res = await chiedi({ email, locale: 'en' });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(enqueueEmail).toHaveBeenCalledTimes(1);

      const sent = ultimaEmail();
      expect(sent.to).toBe(email);
      expect(sent.metadata).toEqual({ kind });

      const link = sent.text.match(/https?:\/\/\S+/)?.[0] ?? '';
      const url = new URL(link);
      expect(url.pathname.endsWith(`/${pagina}`)).toBe(true);
      expect(sent.html).toContain(link.replace(/&/g, '&amp;'));

      const token = url.searchParams.get('t') ?? '';
      expect(verifyGdprToken(token, action as GdprAction)).toEqual({
        emailHash: hashEmail(email),
      });
      const altra: GdprAction = action === 'export' ? 'erasure' : 'export';
      expect(verifyGdprToken(token, altra)).toBeNull();
    });

    it('writes the email in the language of the page, English when it has no email text', async () => {
      await chiedi({ email: nuovaCasella(), locale: 'it' });
      const italiano = ultimaEmail();
      await chiedi({ email: nuovaCasella(), locale: 'en' });
      const inglese = ultimaEmail();
      await chiedi({ email: nuovaCasella(), locale: 'mt' });
      const maltese = ultimaEmail();

      expect(italiano.subject).not.toBe(inglese.subject);
      expect(maltese.subject).toBe(inglese.subject);
      // Il link resta nella lingua della pagina anche quando il testo ripiega.
      expect(maltese.text).toContain('/mt/');
    });

    it('rejects a body without a valid address', async () => {
      const res = await chiedi({ email: 'non-un-indirizzo' });
      expect(res.status).toBe(422);
      expect(enqueueEmail).not.toHaveBeenCalled();
    });

    it('stops sending to the same mailbox after three requests, and still answers 200', async () => {
      const email = nuovaCasella();
      for (let i = 0; i < 4; i += 1) {
        const res = await chiedi({ email });
        expect(res.status).toBe(200);
      }
      expect(enqueueEmail).toHaveBeenCalledTimes(3);
    });

    it('answers 429 after five requests from the same address', async () => {
      const ip = nuovoIp();
      for (let i = 0; i < 5; i += 1) {
        expect((await chiedi({ email: nuovaCasella() }, ip)).status).toBe(200);
      }
      const res = await chiedi({ email: nuovaCasella() }, ip);
      expect(res.status).toBe(429);
      expect(enqueueEmail).toHaveBeenCalledTimes(5);
    });
  }
);

it('counts the two actions separately for the same mailbox', async () => {
  enqueueEmail.mockClear();
  const email = nuovaCasella();
  const chiedi = (POST: typeof erasure, nome: string) =>
    POST(
      new Request(`http://localhost:3000/api/gdpr/${nome}/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': nuovoIp() },
        body: JSON.stringify({ email }),
      }) as unknown as NextRequest,
      { params: Promise.resolve({}) }
    );
  for (let i = 0; i < 3; i += 1) await chiedi(exportData, 'export');
  await chiedi(erasure, 'erasure');
  expect(enqueueEmail).toHaveBeenCalledTimes(4);
});
