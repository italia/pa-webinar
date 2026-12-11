// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The first step shared by the rights of access and of erasure
 * (api/gdpr/export/request, api/gdpr/erasure/request): whoever types an
 * address receives a signed link there, valid for one hour
 * (lib/gdpr/request-token), and only the reader of that mailbox can go on.
 *
 * Two limits, both per action:
 *   1. per IP address: stops one host from flooding the form. Answers 429;
 *   2. per address hash: stops flooding one mailbox. It applies silently, and
 *      the answer stays 200.
 * The answer is 200 also when the address is unknown: it must not reveal who
 * is registered.
 */
import { z } from 'zod';

import { defaultLocale } from '@/i18n/config';
import { parseJsonBody } from '@/lib/api-handler';
import { hashEmail } from '@/lib/crypto/pii';
import { linguaEmail, linguaPagina } from '@/lib/email/lingua';
import { emailBaseUrl } from '@/lib/email/links';
import { enqueueEmail } from '@/lib/email/outbox';
import { RateLimitError, ValidationError } from '@/lib/errors';
import { issueGdprToken, type GdprAction } from '@/lib/gdpr/request-token';
import { getClientIp, sharedRateLimit } from '@/lib/rate-limit';
import { localizedUrl } from '@/lib/utils/localized-url';

const requestSchema = z.object({
  email: z.string().email(),
  locale: z.string().min(2).max(5).optional(),
});

export interface GdprLinkRequest {
  action: Extract<GdprAction, 'export' | 'erasure'>;
  /** Internal path of the page that receives the token, without the language. */
  page: string;
  /** Subject and body per email language; English is the fallback. */
  subjects: Record<string, string>;
  bodies: Record<string, (link: string) => { html: string; text: string }>;
}

export async function handleGdprLinkRequest(
  request: Request,
  { action, page, subjects, bodies }: GdprLinkRequest
): Promise<Response> {
  const ip = getClientIp(request);
  const ipRl = await sharedRateLimit(`gdpr-${action}-req-ip:${ip}`, {
    limit: 5,
    windowMs: 3_600_000,
  });
  if (!ipRl.allowed) {
    throw new RateLimitError((ipRl.resetAt - Date.now()) / 1000);
  }

  const parsed = requestSchema.safeParse(await parseJsonBody(request));
  if (!parsed.success) {
    throw new ValidationError('Validation failed', parsed.error.issues);
  }
  const email = parsed.data.email.trim();
  // The language of the page the request comes from, when the platform has
  // it; the texts in the matching email language (English as fallback).
  const locale = linguaPagina(parsed.data.locale) ?? defaultLocale;
  const emailLocale = linguaEmail(locale);

  const emailHash = hashEmail(email);
  const emailRl = await sharedRateLimit(`gdpr-${action}-req-email:${emailHash}`, {
    limit: 3,
    windowMs: 3_600_000,
  });

  if (emailRl.allowed) {
    const token = issueGdprToken(action, emailHash);
    // Built from the path map, like every other link in an email: the page
    // exists in the requester's language, at its localized address. The base
    // address is read at runtime: fixed at build time, the email would carry
    // `http://localhost:3000` on every installation of the published image.
    const link = localizedUrl(
      emailBaseUrl(),
      `${page}?t=${encodeURIComponent(token)}`,
      locale
    );

    const body = bodies[emailLocale] ?? bodies.en!;
    const subject = subjects[emailLocale] ?? subjects.en!;
    const { html, text } = body(link);

    await enqueueEmail({
      to: email,
      subject,
      html,
      text,
      metadata: { kind: `gdpr-${action}-request` },
    });
  }

  return Response.json({ ok: true });
}
