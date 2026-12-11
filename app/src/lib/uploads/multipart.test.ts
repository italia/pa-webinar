// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getFilesStorage } = vi.hoisted(() => ({ getFilesStorage: vi.fn() }));
vi.mock('@/lib/storage', () => ({ getFilesStorage }));

import type { AppError } from '@/lib/errors';

import { declaredLengthWithin, readFormFile, requireFilesStorage } from './multipart';

function failure(run: () => unknown): AppError {
  try {
    run();
  } catch (err) {
    return err as AppError;
  }
  throw new Error('expected a failure');
}

describe('requireFilesStorage', () => {
  beforeEach(() => getFilesStorage.mockReset());

  it('returns the configured storage', () => {
    const storage = { name: 'files' };
    getFilesStorage.mockReturnValue(storage);
    expect(requireFilesStorage()).toBe(storage);
  });

  it('answers 503 as an expected condition when no storage is configured', () => {
    getFilesStorage.mockReturnValue(null);
    const err = failure(requireFilesStorage);
    expect(err.statusCode).toBe(503);
    expect(err.code).toBe('STORAGE_UNAVAILABLE');
    expect(err.expected).toBe(true);
  });
});

describe('declaredLengthWithin', () => {
  const withLength = (value?: string) =>
    new Request('http://localhost/upload', {
      method: 'POST',
      headers: value === undefined ? {} : { 'content-length': value },
    });

  it('returns the declared size when it is within the limit', () => {
    expect(declaredLengthWithin(withLength('100'), 100)).toBe(100);
  });

  it.each([undefined, '', '0', '-5', 'abc'])(
    'asks for a length when the header is %j',
    (value) => {
      const err = failure(() => declaredLengthWithin(withLength(value), 100));
      expect(err.statusCode).toBe(411);
      expect(err.code).toBe('LENGTH_REQUIRED');
    }
  );

  it('refuses a declared size over the limit', () => {
    const err = failure(() => declaredLengthWithin(withLength('101'), 100));
    expect(err.statusCode).toBe(413);
    expect(err.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('readFormFile', () => {
  const post = (body: BodyInit, headers?: HeadersInit) =>
    new Request('http://localhost/upload', { method: 'POST', body, headers });

  it('returns the form and its file', async () => {
    const data = new FormData();
    data.set('file', new File(['abc'], 'a.txt', { type: 'text/plain' }));
    data.set('title', 'Title');
    const { form, file } = await readFormFile(post(data));
    expect(file.name).toBe('a.txt');
    expect(form.get('title')).toBe('Title');
  });

  it('refuses a body that is not a multipart form', async () => {
    await expect(
      readFormFile(post('{}', { 'content-type': 'application/json' }))
    ).rejects.toMatchObject({ statusCode: 415, code: 'UNSUPPORTED_MEDIA_TYPE' });
    // A URL-encoded form is one that another site can post without asking.
    await expect(
      readFormFile(post('file=x', { 'content-type': 'application/x-www-form-urlencoded' }))
    ).rejects.toMatchObject({ statusCode: 415 });
  });

  it('refuses a multipart body that does not parse', async () => {
    await expect(
      readFormFile(post('not a form', { 'content-type': 'multipart/form-data; boundary=x' }))
    ).rejects.toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
  });

  it('refuses a form whose `file` field is text or missing', async () => {
    const data = new FormData();
    data.set('file', 'not a file');
    await expect(readFormFile(post(data))).rejects.toMatchObject({ statusCode: 422 });
    await expect(readFormFile(post(new FormData()))).rejects.toMatchObject({
      statusCode: 422,
    });
  });
});
