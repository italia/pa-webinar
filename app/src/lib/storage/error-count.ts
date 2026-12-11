// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Counts the object storage calls that fail, for the storage alert
 * (`eventi_storage_errors_total{domain, operation}`). The wrapper forwards
 * every call unchanged: a failure is counted and thrown again, a result is
 * returned as it is. Calls a provider makes to itself are not counted twice.
 */

import { storageErrorsTotal } from '@/lib/metrics';

export function countStorageErrors<T extends object>(provider: T, domain: string): T {
  return new Proxy(provider, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      const operation = String(prop);
      const count = () => storageErrorsTotal.labels(domain, operation).inc();
      return (...args: unknown[]) => {
        let result: unknown;
        try {
          result = (value as (...a: unknown[]) => unknown).apply(target, args);
        } catch (err) {
          count();
          throw err;
        }
        if (result instanceof Promise) {
          return result.catch((err: unknown) => {
            count();
            throw err;
          });
        }
        return result;
      };
    },
  });
}
