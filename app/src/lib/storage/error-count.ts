// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Counts the object storage calls that fail, for the storage alert
 * (`eventi_storage_errors_total{domain, operation}`). The wrapper forwards
 * every call unchanged: a failure is counted and thrown again, a result is
 * returned as it is. Calls a provider makes to itself are not counted twice.
 *
 * Errors the caller caused are not storage failures and are not counted:
 * an upload completed before every part arrived (`IncompleteUploadError`)
 * and an invalid upload size (`RangeError`).
 */

import { storageErrorsTotal } from '@/lib/metrics';

import { IncompleteUploadError } from './provider';

/** The provider calls that reach the storage service. */
const OPERATIONS = [
  'put',
  'delete',
  'list',
  'ensure',
  'getDownloadUrl',
  'getUploadUrl',
  'createBrowserUpload',
  'completeBrowserUpload',
  'abortBrowserUpload',
];

const causedByCaller = (err: unknown) =>
  err instanceof IncompleteUploadError || err instanceof RangeError;

export function countStorageErrors<T extends object>(provider: T, domain: string): T {
  // Every series exists from the start: `increase()` does not count the step
  // from no series to the first failure, and the alert reads it.
  for (const operation of OPERATIONS) {
    if (typeof Reflect.get(provider, operation) === 'function') {
      storageErrorsTotal.labels(domain, operation).inc(0);
    }
  }
  return new Proxy(provider, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      const operation = String(prop);
      const count = (err: unknown) => {
        if (!causedByCaller(err)) storageErrorsTotal.labels(domain, operation).inc();
      };
      return (...args: unknown[]) => {
        let result: unknown;
        try {
          result = (value as (...a: unknown[]) => unknown).apply(target, args);
        } catch (err) {
          count(err);
          throw err;
        }
        if (result instanceof Promise) {
          return result.catch((err: unknown) => {
            count(err);
            throw err;
          });
        }
        return result;
      };
    },
  });
}
