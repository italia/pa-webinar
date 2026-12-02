// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * I controlli comuni delle rotte che ricevono un file in un modulo
 * multipart: lo storage c'e', la dimensione dichiarata sta nel limite, il
 * campo `file` e' davvero un file. Tipo, firma e destinazione del file
 * restano alla rotta.
 */
import { AppError, ValidationError } from '@/lib/errors';
import { getFilesStorage } from '@/lib/storage';

/**
 * Lo storage dei file, o 503 `STORAGE_UNAVAILABLE`. Un'installazione senza
 * storage per i file e' una configurazione ammessa, non un guasto: il client
 * traduce il codice, e nel log va un `warn`.
 */
export function requireFilesStorage(): NonNullable<ReturnType<typeof getFilesStorage>> {
  const storage = getFilesStorage();
  if (!storage) {
    const err = new AppError(
      'Files storage is not configured',
      503,
      'STORAGE_UNAVAILABLE'
    );
    err.expected = true;
    throw err;
  }
  return storage;
}

/**
 * La dimensione dichiarata dal client, controllata PRIMA di leggere il corpo
 * in memoria. Il Content-Length e' obbligatorio: un browser lo manda sempre
 * con un FormData, e senza basterebbe ometterlo per saltare il controllo e
 * mandare un corpo a pezzi senza fine. `Number(null)` e `Number('')` danno
 * 0: rifiutati anche quelli.
 */
export function declaredLengthWithin(request: Request, maxBytes: number): number {
  const declared = Number(request.headers.get('content-length'));
  if (!Number.isFinite(declared) || declared <= 0) {
    throw new AppError('Content-Length header is required', 411, 'LENGTH_REQUIRED');
  }
  if (declared > maxBytes) {
    throw new AppError('File too large', 413, 'PAYLOAD_TOO_LARGE');
  }
  return declared;
}

/** Il modulo e il suo campo `file`, o l'errore che dice cosa manca. */
export async function readFormFile(
  request: Request
): Promise<{ form: FormData; file: File }> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new AppError('Request body must be multipart/form-data', 400, 'BAD_REQUEST');
  }
  const file = form.get('file');
  if (!(file instanceof File)) {
    throw new ValidationError('Missing `file` field in form data');
  }
  return { form, file };
}
