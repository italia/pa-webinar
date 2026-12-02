// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Il primo passo comune dei diritti di accesso e di cancellazione
 * (api/gdpr/export/request, api/gdpr/erasure/request): chi scrive un indirizzo
 * riceve li' un link firmato che vale un'ora (lib/gdpr/request-token), e solo
 * chi legge quella casella puo' proseguire.
 *
 * Due limiti, entrambi per azione:
 *   1. per IP: ferma un singolo host che riempie il modulo. Risponde 429;
 *   2. per impronta dell'indirizzo: ferma chi inonda una casella. Scatta in
 *      silenzio, la risposta resta 200.
 * La risposta e' 200 anche quando l'indirizzo non e' conosciuto: non deve dire
 * chi e' iscritto.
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
import { getClientIp, rateLimit } from '@/lib/rate-limit';
import { localizedUrl } from '@/lib/utils/localized-url';

const requestSchema = z.object({
  email: z.string().email(),
  locale: z.string().min(2).max(5).optional(),
});

export interface GdprLinkRequest {
  action: Extract<GdprAction, 'export' | 'erasure'>;
  /** Percorso interno della pagina che riceve il token, senza lingua. */
  page: string;
  /** Oggetto e corpo per lingua email; l'inglese e' il ripiego. */
  subjects: Record<string, string>;
  bodies: Record<string, (link: string) => { html: string; text: string }>;
}

export async function handleGdprLinkRequest(
  request: Request,
  { action, page, subjects, bodies }: GdprLinkRequest
): Promise<Response> {
  const ip = getClientIp(request);
  const ipRl = rateLimit(`gdpr-${action}-req-ip:${ip}`, {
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
  // La lingua della pagina da cui arriva la richiesta, se e' una lingua della
  // piattaforma; i testi nella lingua email corrispondente (fallback inglese).
  const locale = linguaPagina(parsed.data.locale) ?? defaultLocale;
  const testi = linguaEmail(locale);

  const emailHash = hashEmail(email);
  const emailRl = rateLimit(`gdpr-${action}-req-email:${emailHash}`, {
    limit: 3,
    windowMs: 3_600_000,
  });

  if (emailRl.allowed) {
    const token = issueGdprToken(action, emailHash);
    // Dalla mappa dei percorsi, come ogni altro link nelle email: la pagina
    // esiste nella lingua di chi ha chiesto, con il suo indirizzo localizzato.
    // L'indirizzo di base si legge a runtime: fissato al build, l'email
    // porterebbe `http://localhost:3000` su ogni istanza installata
    // dall'immagine pubblicata.
    const link = localizedUrl(
      emailBaseUrl(),
      `${page}?t=${encodeURIComponent(token)}`,
      locale
    );

    const body = bodies[testi] ?? bodies.en!;
    const subject = subjects[testi] ?? subjects.en!;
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
