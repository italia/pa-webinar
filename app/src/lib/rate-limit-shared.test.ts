// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { createHash, createHmac } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as RedisModule from './redis';

/** A Redis with the few commands the shared limiter uses, and expiries. */
class FakeRedis {
  private store = new Map<string, { value: number; expiresAt: number | null }>();
  failing = false;

  private live(key: string) {
    const entry = this.store.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  keys(): string[] {
    return [...this.store.keys()];
  }

  setWithoutExpiry(key: string, value: number): void {
    this.store.set(key, { value, expiresAt: null });
  }

  multi() {
    const ops: Array<() => unknown> = [];
    const chain = {
      set: (key: string, value: number, _px: 'PX', ms: number, _nx: 'NX') => {
        ops.push(() => {
          if (this.live(key)) return null;
          this.store.set(key, { value: Number(value), expiresAt: Date.now() + ms });
          return 'OK';
        });
        return chain;
      },
      incr: (key: string) => {
        ops.push(() => {
          const entry = this.live(key);
          if (!entry) {
            this.store.set(key, { value: 1, expiresAt: null });
            return 1;
          }
          entry.value += 1;
          return entry.value;
        });
        return chain;
      },
      pttl: (key: string) => {
        ops.push(() => {
          const entry = this.live(key);
          if (!entry) return -2;
          return entry.expiresAt === null ? -1 : entry.expiresAt - Date.now();
        });
        return chain;
      },
      exec: async () => {
        if (this.failing) throw new Error('connection lost');
        return ops.map((op) => [null, op()] as [null, unknown]);
      },
    };
    return chain;
  }

  pexpire = vi.fn(async (key: string, ms: number) => {
    const entry = this.live(key);
    if (entry) entry.expiresAt = Date.now() + ms;
    return entry ? 1 : 0;
  });

  get = vi.fn(async (key: string) => {
    if (this.failing) throw new Error('connection lost');
    const entry = this.live(key);
    return entry ? String(entry.value) : null;
  });
}

const state = vi.hoisted(() => ({
  redis: null as unknown,
  ready: true,
}));

vi.mock('./redis', async (importOriginal) => ({
  ...(await importOriginal<typeof RedisModule>()),
  getRedis: () => state.redis,
}));
vi.mock('./live-state/pubsub', () => ({
  liveRedisReady: async () => state.redis !== null && state.ready,
}));

/** A replica: the module with its own memory, sharing the same Redis. */
async function replica() {
  vi.resetModules();
  return import('./rate-limit');
}

const WINDOW = { limit: 5, windowMs: 60_000 };
const hashed = (key: string) =>
  `rl:${createHmac('sha256', process.env.APP_SECRET ?? '')
    .update(key)
    .digest('hex')}`;

describe('sharedRateLimit', () => {
  let redis: FakeRedis;

  beforeEach(() => {
    redis = new FakeRedis();
    state.redis = redis;
    state.ready = true;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('counts once for every replica', async () => {
    const a = await replica();
    const b = await replica();
    const results = [];
    for (let i = 0; i < 6; i++) {
      results.push(
        (await (i % 2 ? b : a).sharedRateLimit('admin-login:192.0.2.1', WINDOW)).allowed
      );
    }
    // Each replica alone would have allowed all six.
    expect(results).toEqual([true, true, true, true, true, false]);
  });

  it('keeps in Redis a hash of the key, never the address, with the window as expiry', async () => {
    const { sharedRateLimit } = await replica();
    const r = await sharedRateLimit('admin-login:192.0.2.1', WINDOW);
    expect(redis.keys()).toEqual([hashed('admin-login:192.0.2.1')]);
    expect(redis.keys().join()).not.toContain('192.0.2.1');
    expect(r.resetAt).toBe(Date.now() + 60_000);
    expect(r.remaining).toBe(4);
  });

  it('derives the key from APP_SECRET, not from the limiter key alone', async () => {
    vi.stubEnv('APP_SECRET', 'first-secret-'.repeat(4));
    const { sharedRateLimit } = await replica();
    await sharedRateLimit('admin-login:192.0.2.1', WINDOW);
    vi.stubEnv('APP_SECRET', 'second-secret-'.repeat(4));
    await sharedRateLimit('admin-login:192.0.2.1', WINDOW);
    vi.unstubAllEnvs();
    const plain = `rl:${createHash('sha256').update('admin-login:192.0.2.1').digest('hex')}`;
    const keys = redis.keys();
    expect(keys).toHaveLength(2);
    expect(keys).not.toContain(plain);
    expect(keys).not.toContain(
      `rl:${createHmac('sha256', '').update('admin-login:192.0.2.1').digest('hex')}`
    );
  });

  it('starts again once the window has passed', async () => {
    const { sharedRateLimit } = await replica();
    for (let i = 0; i < 5; i++) await sharedRateLimit('k', WINDOW);
    expect((await sharedRateLimit('k', WINDOW)).allowed).toBe(false);
    vi.advanceTimersByTime(60_001);
    expect((await sharedRateLimit('k', WINDOW)).allowed).toBe(true);
  });

  it('gives an expiry to a count left without one', async () => {
    const { sharedRateLimit } = await replica();
    redis.setWithoutExpiry(hashed('k'), 2);
    const r = await sharedRateLimit('k', WINDOW);
    expect(redis.pexpire).toHaveBeenCalledWith(hashed('k'), 60_000);
    expect(r).toMatchObject({ allowed: true, remaining: 2 });
  });

  it('reads whether the shared count is used up', async () => {
    const a = await replica();
    const b = await replica();
    for (let i = 0; i < 3; i++)
      await a.sharedRateLimit('net', { limit: 3, windowMs: 60_000 });
    expect(await b.sharedRateLimitReached('net', 3)).toBe(true);
    expect(await b.sharedRateLimitReached('other', 3)).toBe(false);
  });

  it('without Redis counts in this replica, as rateLimit', async () => {
    state.redis = null;
    const { sharedRateLimit, sharedRateLimitReached } = await replica();
    for (let i = 0; i < 5; i++)
      expect((await sharedRateLimit('k', WINDOW)).allowed).toBe(true);
    expect((await sharedRateLimit('k', WINDOW)).allowed).toBe(false);
    expect(await sharedRateLimitReached('k', 5)).toBe(true);
  });

  it('when Redis does not answer, counts in this replica and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { sharedRateLimit, sharedRateLimitReached } = await replica();
    const key = 'admin-login:198.51.100.7';
    redis.failing = true;
    for (let i = 0; i < 5; i++)
      expect((await sharedRateLimit(key, WINDOW)).allowed).toBe(true);
    expect((await sharedRateLimit(key, WINDOW)).allowed).toBe(false);
    expect(await sharedRateLimitReached(key, 5)).toBe(true);
    state.ready = false;
    expect((await sharedRateLimit(key, WINDOW)).allowed).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('198.51.100.7');
  });
});
