// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import type { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db';
import { publicSettings } from '@/lib/settings/public-projection';
import { isAdminAuthenticated } from '@/lib/auth/admin-session';
import { RETIRED_SETTING_FIELDS, updateSettingsSchema } from '@/lib/validation/site-settings';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { withErrorHandling, parseJsonBody } from '@/lib/api-handler';
import { UnauthorizedError, ValidationError } from '@/lib/errors';
import { invalidateSettingsCache, leggiOCrea } from '@/lib/settings';
import {
  documentVersionIncrements,
  SERVER_MANAGED_SETTING_FIELDS,
} from '@/lib/settings/document-versions';


export const GET = withErrorHandling(async () => {
  const cookieStore = await cookies();
  const isAdmin = await isAdminAuthenticated(cookieStore);

  // Letta senza cache (il pannello rilegge subito cio' che ha appena
  // salvato) e creata al primo uso con la stessa creazione idempotente di
  // getSettings: su un'installazione nuova le prime richieste arrivano
  // insieme, e una sola crea la riga.
  const settings = await leggiOCrea();

  if (isAdmin) {
    return NextResponse.json(settings);
  }

  return NextResponse.json(publicSettings(settings), {
    headers: {
      'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
    },
  });
});

export const PUT = withErrorHandling(async (request: NextRequest) => {
  const isAdmin = await isAdminAuthenticated(await cookies());
  if (!isAdmin) {
    throw new UnauthorizedError();
  }

  const body = await parseJsonBody(request);
  const { id: _id, updatedAt: _updatedAt, ...cleanBody } = body as Record<string, unknown>;
  // The form sends back the row it read: the document versions in it are the
  // server's to raise, below, never the client's to set.
  for (const field of SERVER_MANAGED_SETTING_FIELDS) delete cleanBody[field];
  for (const field of RETIRED_SETTING_FIELDS) delete cleanBody[field];
  const parsed = updateSettingsSchema.safeParse(cleanBody);
  if (!parsed.success) {
    // Oltre al percorso, il tipo di controllo fallito e i suoi limiti: il
    // pannello porta al campo e spiega che cosa scrivere
    // (components/admin/settings-field-error).
    throw new ValidationError(
      'Validation failed',
      parsed.error.issues.map((i) => ({
        path: i.path,
        message: i.message,
        code: i.code,
        ...('format' in i && typeof i.format === 'string' && { format: i.format }),
        ...('origin' in i && typeof i.origin === 'string' && { origin: i.origin }),
        ...('minimum' in i && { minimum: Number(i.minimum) }),
        ...('maximum' in i && { maximum: Number(i.maximum) }),
      })),
    );
  }

  // A change to the text of the privacy notice or of the terms raises that
  // document's version. The stored texts are read under a row lock in the same
  // transaction as the write: two saves at once would otherwise each compare
  // against a text the other is replacing, and one change could keep the
  // version of the text before it.
  const { updated, increments } = await prisma.$transaction(async (tx) => {
    let increments: ReturnType<typeof documentVersionIncrements> = {};
    if ('privacyPolicy' in parsed.data || 'termsAndConditions' in parsed.data) {
      const [stored] = await tx.$queryRaw<
        { privacy_policy: unknown; terms_and_conditions: unknown }[]
      >`SELECT privacy_policy, terms_and_conditions FROM site_settings WHERE id = 'singleton' FOR UPDATE`;
      increments = documentVersionIncrements(
        { privacyPolicy: stored?.privacy_policy, termsAndConditions: stored?.terms_and_conditions },
        parsed.data,
      );
    }
    // Zod Record<string,string> is structurally InputJsonValue but TS can't prove it
    const updated = await tx.siteSetting.update({
      where: { id: 'singleton' },
      data: { ...parsed.data, ...increments } as Prisma.SiteSettingUpdateInput,
    });
    return { updated, increments };
  });

  invalidateSettingsCache();

  await logAdminAction({
    request,
    action: 'SITE_SETTINGS_UPDATE',
    details: { fields: Object.keys(parsed.data), raisedVersions: Object.keys(increments) },
  });

  return NextResponse.json(updated);
});
