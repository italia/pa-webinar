// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/admin/organizers/[id]/mfa-reset — an administrator resets the
 * second sign-in step of another account (ADR-024), for a person who lost
 * the app and the recovery codes. The account's open sessions close; an
 * administrator sets the step up again at the next sign-in.
 */
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { withErrorHandling } from '@/lib/api-handler';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { secondStepOff } from '@/lib/auth/staff-mfa';
import { requireAdmin } from '@/lib/auth/staff-session';
import { prisma } from '@/lib/db';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { isUuid } from '@/lib/events/event-param';

export const dynamic = 'force-dynamic';

export const POST = withErrorHandling(async (request, context) => {
  const session = await requireAdmin(await cookies());
  const { id } = await (context as { params: Promise<{ id: string }> }).params;
  if (!isUuid(id)) throw new NotFoundError('Organizer');
  // Not on oneself: an administrator who could reset their own second step
  // would not need the first one to be theirs.
  if (id === session.accountId) throw new ForbiddenError('not_on_self');
  const { count } = await prisma.staffAccount.updateMany({
    where: { id },
    data: secondStepOff(),
  });
  if (count === 0) throw new NotFoundError('Organizer');
  await logAdminAction({ request, action: 'STAFF_MFA_RESET', target: id });
  return NextResponse.json({ ok: true });
});
