// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/auth/admin-session';
import { logAdminAction } from '@/lib/audit/admin-audit';
import { withErrorHandling, parseJsonBody } from '@/lib/api-handler';
import { UnauthorizedError, ValidationError } from '@/lib/errors';
import { parzialeSenzaDefault } from '@/lib/validation/parziale';
import { MAX_RETENTION_DAYS } from '@/lib/validation/retention';
import { assertKeepForeverAllowed } from '@/lib/recording/keep-forever';
import { DEFAULT_RECORDING_RETENTION_DAYS } from '@/lib/recording/retention-options';
import { coerceMatrix } from '@/lib/utils/permission-matrix';

const templateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).nullish(),
  icon: z.string().max(50).optional(),
  qaEnabled: z.boolean().optional(),
  chatEnabled: z.boolean().optional(),
  recordingEnabled: z.boolean().optional(),
  autoStartRecording: z.boolean().optional(),
  agendaEnabled: z.boolean().optional(),
  wordCloudEnabled: z.boolean().optional(),
  // La pagina dopo l'evento e' pubblica? (Event.postEventPublic)
  postEventPublic: z.boolean().optional(),
  // Le domande restano su quella pagina (Event.postEventShowQA).
  postEventShowQA: z.boolean().optional(),
  // Dove va il video degli eventi creati dal modello. null = lo sceglie chi crea
  // l'evento (Event.recordingDestination).
  recordingDestination: z.enum(['PUBLIC', 'REGISTRANTS']).nullish(),
  // Il modulo d'iscrizione propone la rubrica (Event.offerAddressBook).
  offerAddressBook: z.boolean().optional(),
  // Chi partecipa compare con uno pseudonimo (Event.audienceAnonymous).
  audienceAnonymous: z.boolean().optional(),
  // Chi partecipa puo' usare un nickname anche dove l'elenco si vede
  // (Event.nicknamesEnabled; dove e' nascosto lo e' comunque, di partenza).
  nicknamesEnabled: z.boolean().optional(),
  // Chi conduce e' sempre nella registrazione (Event.hostsAlwaysRecorded).
  hostsAlwaysRecorded: z.boolean().optional(),
  whiteboardEnabled: z.boolean().optional(),
  // I sottotitoli live degli eventi creati dal modello (Event.liveCaptionsEnabled).
  liveCaptionsEnabled: z.boolean().optional(),
  // Motore sala d'attesa pre-popolato nel wizard. null = default sito.
  waitingRoomEngine: z.enum(['GARDEN', 'GAME', 'CLASSIC']).nullish(),
  participantsCanUnmute: z.boolean().optional(),
  participantsCanStartVideo: z.boolean().optional(),
  participantsCanShareScreen: z.boolean().optional(),
  maxParticipants: z.number().int().min(2).max(5000).optional(),
  // Default wizard (semplificazione utenti meno esperti): pre-popolano i
  // campi alla creazione, restano modificabili.
  defaultDurationMinutes: z.number().int().min(5).max(1440).nullish(),
  aiTranscriptEnabled: z.boolean().optional(),
  aiSummaryEnabled: z.boolean().optional(),
  aiTranslationEnabled: z.boolean().optional(),
  aiDubbingEnabled: z.boolean().optional(),
  // Cattura per-partecipante: è la condizione dell'attribuzione certa del
  // parlato. Va nel template perché è proprio il flag che si perdeva
  // ricreando a mano un'occorrenza di una serie.
  multitrackRecordingEnabled: z.boolean().optional(),
  retainParticipantTracks: z.boolean().optional(),
  // Elenco di lingue separate da virgola; null = eredita dal sito.
  aiTargetLocales: z.string().max(200).nullish(),
  descriptionTemplate: z.record(z.string(), z.string()).nullish(),
  defaultRetentionDays: z.number().int().min(1).max(MAX_RETENTION_DAYS).nullish(),
  // La durata della registrazione degli eventi creati dal modello
  // (Event.recordingDeleteAfterDays). null = nessuna cancellazione automatica.
  recordingDeleteAfterDays: z.number().int().min(1).max(365).nullish(),
  defaultExpectedSpeakers: z.number().int().min(1).max(30).nullish(),
  // Matrice ruolo × funzione (lib/utils/permission-matrix.ts). Facoltativa:
  // se c'è, precompila il passo «Permessi» del wizard; se manca, il wizard la
  // ricava dai permessi qui sopra.
  permissionMatrix: z.record(z.string(), z.array(z.string())).nullish(),
  sortOrder: z.number().int().optional(),
});

/**
 * Normalizza il campo JSON nullable `descriptionTemplate` per Prisma:
 * un `null` esplicito (cancellazione) va espresso come `Prisma.DbNull`,
 * non come `null` raw. `undefined` lascia il campo invariato.
 */
function toTemplateData<
  T extends {
    descriptionTemplate?: Record<string, string> | null;
    permissionMatrix?: Record<string, string[]> | null;
  },
>(d: T) {
  const { descriptionTemplate, permissionMatrix, ...rest } = d;
  return {
    ...rest,
    // Un modello non avvia mai la registrazione da solo: la avvia chi conduce.
    ...('autoStartRecording' in rest && { autoStartRecording: false }),
    ...(descriptionTemplate !== undefined && {
      descriptionTemplate:
        descriptionTemplate === null ? Prisma.DbNull : descriptionTemplate,
    }),
    // Coerce to a valid matrix (drops unknown keys/roles, clamps the
    // moderator invariant). An explicit null clears the column.
    ...(permissionMatrix !== undefined && {
      permissionMatrix:
        permissionMatrix === null
          ? Prisma.DbNull
          : (coerceMatrix(permissionMatrix) ?? Prisma.DbNull),
    }),
  };
}

export const GET = withErrorHandling(async () => {
  const isAdmin = await isAdminAuthenticated(await cookies());
  if (!isAdmin) throw new UnauthorizedError();

  const templates = await prisma.eventTemplate.findMany({
    orderBy: { sortOrder: 'asc' },
  });
  return NextResponse.json(templates);
});

export const POST = withErrorHandling(async (request: NextRequest) => {
  const isAdmin = await isAdminAuthenticated(await cookies());
  if (!isAdmin) throw new UnauthorizedError();

  const body = await parseJsonBody(request);
  const result = templateSchema.safeParse(body);
  if (!result.success) {
    // Con i campi: l'editor dice quale correggere.
    throw new ValidationError(
      'Validation failed',
      result.error.issues.map((i) => ({ path: i.path, message: i.message })),
    );
  }

  // "No deletion" only where the instance allows it; nothing given: 365 days.
  await assertKeepForeverAllowed(result.data.recordingDeleteAfterDays, undefined);

  const maxOrder = await prisma.eventTemplate.aggregate({
    _max: { sortOrder: true },
  });

  const template = await prisma.eventTemplate.create({
    data: {
      ...toTemplateData(result.data),
      recordingDeleteAfterDays:
        result.data.recordingDeleteAfterDays === undefined
          ? DEFAULT_RECORDING_RETENTION_DAYS
          : result.data.recordingDeleteAfterDays,
      sortOrder: result.data.sortOrder ?? (maxOrder._max.sortOrder ?? 0) + 1,
    },
  });

  await logAdminAction({
    request,
    action: 'EVENT_TEMPLATE_CREATE',
    target: template.id,
  });

  return NextResponse.json(template, { status: 201 });
});

export const PUT = withErrorHandling(async (request: NextRequest) => {
  const isAdmin = await isAdminAuthenticated(await cookies());
  if (!isAdmin) throw new UnauthorizedError();

  const body = await parseJsonBody(request);
  const { id, ...data } = (body ?? {}) as { id: string } & Record<string, unknown>;

  if (!id) throw new ValidationError('Missing template id');

  const existing = await prisma.eventTemplate.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: 'Template not found' }, { status: 404 });
  }

  const result = parzialeSenzaDefault(templateSchema).safeParse(data);
  if (!result.success) {
    // Con i campi: l'editor dice quale correggere.
    throw new ValidationError(
      'Validation failed',
      result.error.issues.map((i) => ({ path: i.path, message: i.message })),
    );
  }

  await assertKeepForeverAllowed(
    result.data.recordingDeleteAfterDays,
    existing.recordingDeleteAfterDays
  );

  const updated = await prisma.eventTemplate.update({
    where: { id },
    data: toTemplateData(result.data),
  });

  await logAdminAction({
    request,
    action: 'EVENT_TEMPLATE_UPDATE',
    target: updated.id,
    details: { fields: Object.keys(result.data) },
  });

  return NextResponse.json(updated);
});

export const DELETE = withErrorHandling(async (request: NextRequest) => {
  const isAdmin = await isAdminAuthenticated(await cookies());
  if (!isAdmin) throw new UnauthorizedError();

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) throw new ValidationError('Missing template id');

  const existing = await prisma.eventTemplate.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: 'Template not found' }, { status: 404 });
  }
  // System (seeded) templates are deletable too: an admin curating the
  // template list for their PA must be able to remove the generic demos.
  // Deleting a template is non-destructive to existing events: they copy the
  // template's values at creation, and their catalogue reference
  // (Event.templateId) goes to NULL while the template name they took stays.
  // Note: on local dev the seed re-creates the system templates; test/prod
  // run `migrate deploy` only, so the deletion persists there.
  await prisma.eventTemplate.delete({ where: { id } });

  await logAdminAction({
    request,
    action: 'EVENT_TEMPLATE_DELETE',
    target: id,
  });

  return NextResponse.json({ success: true });
});
