// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Public rubrica opt-out endpoint.
 *
 * Participants who received a signed token in their email can use it
 * to withdraw from the address book (GDPR Art. 7.3 — right to withdraw
 * consent at any time). Two methods:
 *
 *   GET  ?token=...   — preview the target display name/organization
 *                       so the confirmation page can show who is being
 *                       opted out. Read-only. Chi e' gia' uscito ma ha una
 *                       spunta in attesa di conferma ha ancora qualcosa da
 *                       ritirare (lib/persons/spunta-in-attesa).
 *   POST ?token=...   — ritira il consenso (`ritiraComunicazioni`): la voce
 *                       perde subito l'email, esce dal selettore e i suoi
 *                       inviti si fermano (`fermaInviti`). Il resto della riga
 *                       lo toglie la corsa successiva di
 *                       /api/cron/rubrica-retention.
 *
 * Tokens are self-signed with APP_SECRET and carry a 90-day TTL.
 */

import { withErrorHandling, parseJsonBody } from '@/lib/api-handler';
import { tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { NotFoundError, ValidationError, UnauthorizedError } from '@/lib/errors';
import { ritiraComunicazioni } from '@/lib/live/consent-withdrawal';
import { verifyRubricaOptOutToken } from '@/lib/persons/opt-out-token';
import { getClientIp, sharedRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

async function resolveToken(token: string) {
  const verified = verifyRubricaOptOutToken(token);
  if (!verified) throw new UnauthorizedError('Invalid or expired token');
  const person = await prisma.person.findUnique({
    where: { id: verified.personId },
    select: {
      id: true, emailHash: true, displayName: true, organization: true,
      optedInToAddressBook: true, optedOutAt: true,
    },
  });
  if (!person) throw new NotFoundError('Person');
  return person;
}

export const GET = withErrorHandling(async (request) => {
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  if (!token) throw new ValidationError('Missing token');
  const person = await resolveToken(token);
  const spunteInAttesa = await prisma.registration.count({
    where: { emailHash: person.emailHash, addressBookPending: true },
  });
  return Response.json(
    {
      displayName: tryDecryptPII(person.displayName),
      organization: person.organization,
      alreadyOptedOut: !person.optedInToAddressBook && spunteInAttesa === 0,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});

export const POST = withErrorHandling(async (request) => {
  const ip = getClientIp(request);
  const rl = await sharedRateLimit(`rubrica-opt-out:${ip}`, { limit: 10, windowMs: 60_000 });
  if (!rl.allowed) throw new ValidationError('Too many requests');

  const url = new URL(request.url);
  const token = url.searchParams.get('token') ?? (await parseJsonBody(request).catch(() => ({})) as { token?: string }).token;
  if (!token) throw new ValidationError('Missing token');

  const person = await resolveToken(token);

  await ritiraComunicazioni(person.emailHash);

  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
});
