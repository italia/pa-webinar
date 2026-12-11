// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Chi puo' leggere e modificare il glossario di un evento: chi lo modera,
 * con il proprio token (la pagina dell'evento si apre anche dal link del
 * moderatore), oppure chi passa la guardia dello staff che la rotta indica.
 */

import { moderatorSeatActor } from '@/lib/audit/admin-audit';
import { extractModeratorToken, isEventModerator, resolveGrantForEvent } from '@/lib/auth/moderator';
import { prisma } from '@/lib/db';
import { AppError, NotFoundError } from '@/lib/errors';
import { isUuid } from '@/lib/events/event-param';

/** The event id, if the caller may use its glossary, and the moderator
 *  seat when the caller came with a moderator link (never the token), for
 *  the audit log. The token is tried
 *  first: whoever opens the page from the moderator link may also hold a
 *  staff session that does not manage this event. */
export async function eventoDelGlossario(
  request: Request,
  id: string,
  guardiaStaff: () => Promise<void>,
): Promise<{ eventId: string; seat?: string }> {
  if (!isUuid(id)) throw new AppError('id must be a UUID', 400, 'BAD_REQUEST');
  const token = extractModeratorToken(request);
  const event = token
    ? await prisma.event.findUnique({ where: { id }, select: { id: true, moderatorToken: true } })
    : null;
  if (event && token && (await isEventModerator(event, token))) {
    const seat = await resolveGrantForEvent(event, token);
    return { eventId: id, ...(seat && { seat: moderatorSeatActor(seat) }) };
  }
  await guardiaStaff();
  const esiste = await prisma.event.findUnique({ where: { id }, select: { id: true } });
  if (!esiste) throw new NotFoundError('Event');
  return { eventId: id };
}
