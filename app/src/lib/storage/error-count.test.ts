// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { beforeEach, describe, expect, it } from 'vitest';

import { storageErrorsTotal } from '@/lib/metrics';

import { countStorageErrors } from './error-count';

async function counted(domain: string, operation: string): Promise<number> {
  const metric = await storageErrorsTotal.get();
  return (
    metric.values.find(
      (v) => v.labels.domain === domain && v.labels.operation === operation
    )?.value ?? 0
  );
}

class FakeProvider {
  label = 'fake';
  calls = 0;
  async upload(key: string): Promise<string> {
    this.calls += 1;
    if (key === 'bad') throw new Error('refused');
    return `stored ${key}`;
  }
  async replace(key: string): Promise<string> {
    // A call the provider makes to itself is counted once, by the outer call.
    return this.upload(key);
  }
  publicUrl(key: string): string {
    if (!key) throw new Error('no key');
    return `https://storage.example/${key}`;
  }
}

describe('countStorageErrors', () => {
  beforeEach(() => storageErrorsTotal.reset());

  it('returns results unchanged and counts nothing when calls succeed', async () => {
    const p = countStorageErrors(new FakeProvider(), 'files');
    await expect(p.upload('a')).resolves.toBe('stored a');
    expect(p.publicUrl('a')).toBe('https://storage.example/a');
    expect(p.label).toBe('fake');
    expect(p).toBeInstanceOf(FakeProvider);
    expect(await counted('files', 'upload')).toBe(0);
  });

  it('counts a rejected call by domain and operation, and rethrows it', async () => {
    const p = countStorageErrors(new FakeProvider(), 'recordings');
    await expect(p.upload('bad')).rejects.toThrow('refused');
    await expect(p.upload('bad')).rejects.toThrow('refused');
    expect(await counted('recordings', 'upload')).toBe(2);
    expect(await counted('files', 'upload')).toBe(0);
  });

  it('counts a call that throws at once', async () => {
    const p = countStorageErrors(new FakeProvider(), 'files');
    expect(() => p.publicUrl('')).toThrow('no key');
    expect(await counted('files', 'publicUrl')).toBe(1);
  });

  it('counts a failure once, under the operation the caller asked for', async () => {
    const p = countStorageErrors(new FakeProvider(), 'files');
    await expect(p.replace('bad')).rejects.toThrow('refused');
    expect(await counted('files', 'replace')).toBe(1);
    expect(await counted('files', 'upload')).toBe(0);
  });
});
