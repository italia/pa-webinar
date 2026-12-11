// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The checks shared by the routes that receive a file in a multipart form:
 * a storage is configured, the declared size is within the limit, and the
 * `file` field really is a file. The file type, its signature and where it
 * goes stay with the route.
 */
import { AppError, ValidationError } from '@/lib/errors';
import { getFilesStorage } from '@/lib/storage';

/**
 * The files storage, or 503 `STORAGE_UNAVAILABLE`. An installation without a
 * files storage is an allowed configuration, not a fault: the client
 * translates the code, and the log line is a `warn`.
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
 * The size the client declares, checked BEFORE the body is read into memory.
 * Content-Length is required: a browser always sends it with a FormData, and
 * without it, leaving the header out would skip the check and stream an
 * endless chunked body. `Number(null)` and `Number('')` give 0, which is
 * refused too.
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

/** The form and its `file` field, or the error that says what is missing. */
export async function readFormFile(
  request: Request
): Promise<{ form: FormData; file: File }> {
  const type = (request.headers.get('content-type') ?? '').toLowerCase();
  if (!type.startsWith('multipart/form-data')) {
    throw new AppError('Request body must be multipart/form-data', 415, 'UNSUPPORTED_MEDIA_TYPE');
  }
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
