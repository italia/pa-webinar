// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
/**
 * The first step of the rights of access and of erasure: whoever types an
 * address receives a signed link there, and the answer never says whether the
 * address is known.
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
const newIp = () => `10.9.${Math.floor((host += 1) / 250)}.${host % 250}`;
const newMailbox = () => `person${(mailbox += 1)}@example.com`;

const CASES = [
  {
    name: 'export',
    POST: exportData,
    action: 'export',
    page: 'my-data',
    kind: 'gdpr-export-request',
  },
  {
    name: 'erasure',
    POST: erasure,
    action: 'erasure',
    page: 'my-data/erasure',
    kind: 'gdpr-erasure-request',
  },
] as const;

describe.each(CASES)(
  'POST /api/gdpr/$name/request',
  ({ name, POST, action, page, kind }) => {
    function send(body: unknown, ip = newIp()) {
      const request = new Request(`http://localhost:3000/api/gdpr/${name}/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify(body),
      });
      return POST(request as unknown as NextRequest, { params: Promise.resolve({}) });
    }

    function lastEmail() {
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
      const email = newMailbox();
      const res = await send({ email, locale: 'en' });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(enqueueEmail).toHaveBeenCalledTimes(1);

      const sent = lastEmail();
      expect(sent.to).toBe(email);
      expect(sent.metadata).toEqual({ kind });

      const link = sent.text.match(/https?:\/\/\S+/)?.[0] ?? '';
      const url = new URL(link);
      expect(url.pathname.endsWith(`/${page}`)).toBe(true);
      expect(sent.html).toContain(link.replace(/&/g, '&amp;'));

      const token = url.searchParams.get('t') ?? '';
      expect(verifyGdprToken(token, action as GdprAction)).toEqual({
        emailHash: hashEmail(email),
      });
      const other: GdprAction = action === 'export' ? 'erasure' : 'export';
      expect(verifyGdprToken(token, other)).toBeNull();
    });

    it('writes the email in the language of the page, English when it has no email text', async () => {
      await send({ email: newMailbox(), locale: 'it' });
      const italian = lastEmail();
      await send({ email: newMailbox(), locale: 'en' });
      const english = lastEmail();
      await send({ email: newMailbox(), locale: 'mt' });
      const maltese = lastEmail();

      expect(italian.subject).not.toBe(english.subject);
      expect(maltese.subject).toBe(english.subject);
      // The link stays in the page language also when the text falls back.
      expect(maltese.text).toContain('/mt/');
    });

    it('rejects a body without a valid address', async () => {
      const res = await send({ email: 'not-an-address' });
      expect(res.status).toBe(422);
      expect(enqueueEmail).not.toHaveBeenCalled();
    });

    it('stops sending to the same mailbox after three requests, and still answers 200', async () => {
      const email = newMailbox();
      for (let i = 0; i < 4; i += 1) {
        const res = await send({ email });
        expect(res.status).toBe(200);
      }
      expect(enqueueEmail).toHaveBeenCalledTimes(3);
    });

    it('answers 429 after five requests from the same address', async () => {
      const ip = newIp();
      for (let i = 0; i < 5; i += 1) {
        expect((await send({ email: newMailbox() }, ip)).status).toBe(200);
      }
      const res = await send({ email: newMailbox() }, ip);
      expect(res.status).toBe(429);
      expect(enqueueEmail).toHaveBeenCalledTimes(5);
    });
  }
);

it('counts the two actions separately for the same mailbox', async () => {
  enqueueEmail.mockClear();
  const email = newMailbox();
  const send = (POST: typeof erasure, name: string) =>
    POST(
      new Request(`http://localhost:3000/api/gdpr/${name}/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': newIp() },
        body: JSON.stringify({ email }),
      }) as unknown as NextRequest,
      { params: Promise.resolve({}) }
    );
  for (let i = 0; i < 3; i += 1) await send(exportData, 'export');
  await send(erasure, 'erasure');
  expect(enqueueEmail).toHaveBeenCalledTimes(4);
});
