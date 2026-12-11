// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Una voce del glossario di un evento (vedi ../route.ts per chi puo' usarla).
 *
 *   PATCH  — modifica la voce
 *   DELETE — la cancella
 */

import { cookies } from 'next/headers';

import { deleteGlossaryTerm, glossaryTermPatchSchema, updateGlossaryTerm } from '@/lib/ai/glossary';
import { eventoDelGlossario } from '@/lib/ai/glossary-access';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { parseJsonBody, withErrorHandling } from '@/lib/api-handler';
import { requireEventManager } from '@/lib/auth/staff-session';
import { AppError } from '@/lib/errors';
import { isUuid } from '@/lib/events/event-param';

export const dynamic = 'force-dynamic';

async function voce(request: Request, context: { params: Promise<Record<string, string>> }) {
  const { id, termId } = await context.params;
  const { eventId, seat } = await eventoDelGlossario(request, id ?? '', async () => {
    await requireEventManager(await cookies(), id ?? '');
  });
  if (!termId || !isUuid(termId)) throw new AppError('termId must be a UUID', 400, 'BAD_REQUEST');
  return { eventId, termId, seat };
}

export const PATCH = withErrorHandling(async (request, context) => {
  const { eventId, termId, seat } = await voce(request, context);
  const patch = glossaryTermPatchSchema.parse(await parseJsonBody(request));
  const term = await updateGlossaryTerm(termId, eventId, patch);
  await logAdminAction({
    request,
    action: 'EVENT_GLOSSARY_TERM_UPDATE',
    target: termId,
    seat,
    details: { eventId, fields: Object.keys(patch) },
  });
  return Response.json({ ...term, canEdit: true });
});

export const DELETE = withErrorHandling(async (request, context) => {
  const { eventId, termId, seat } = await voce(request, context);
  await deleteGlossaryTerm(termId, eventId);
  await logAdminAction({ request, action: 'EVENT_GLOSSARY_TERM_DELETE', target: termId, seat, details: { eventId } });
  return Response.json({ deleted: true, id: termId });
});
