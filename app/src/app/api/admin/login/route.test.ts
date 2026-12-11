// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
/**
 * L'ingresso con la chiave dell'istanza: la sessione nasce solo dalla chiave
 * giusta, i tentativi si contano per indirizzo anche quando la chiave e' giusta,
 * e la chiave non esce mai dal server.
 */
import { jwtVerify } from 'jose';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma } = vi.hoisted(() => ({
  prisma: {
    adminAuditLog: { create: vi.fn(), update: vi.fn() },
    staffAccount: { findUnique: vi.fn() },
  },
}));

vi.mock('@/lib/db', () => ({ prisma }));
// The real limiter, watched: the order of the limits is part of the contract.
vi.mock('@/lib/rate-limit', async (importActual) => {
  const actual = await importActual<typeof RateLimitModule>();
  return { ...actual, sharedRateLimit: vi.fn(actual.sharedRateLimit) };
});

import { ADMIN_COOKIE_MAX_AGE_SECONDS } from '@/lib/auth/admin-session';
import { INSTANCE_KEY_SESSION_SECONDS, instanceKeyFingerprint } from '@/lib/auth/instance-key';
import { getStaffSession } from '@/lib/auth/staff-session';
import { flushSignInFailureWrites, resetSignInFailureBudget } from '@/lib/audit/admin-audit';
import { sharedRateLimit } from '@/lib/rate-limit';
import type * as RateLimitModule from '@/lib/rate-limit';

import { POST } from './route';

const CHIAVE = 'chiave-dell-istanza-di-prova';
const SEGRETO = 'segreto-di-prova-della-sessione-abbastanza-lungo';
let ip = 0;

function accedi(corpo: unknown, indirizzo = `10.3.0.${(ip += 1)}`) {
  const request = new Request('http://localhost:3000/api/admin/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': indirizzo, 'user-agent': 'browser-di-prova' },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  });
  return POST(request as unknown as NextRequest, { params: Promise.resolve({}) });
}

/** The failed sign-in rows as they end up: the created row with its last update. */
function failureRows(): Array<Record<string, unknown>> {
  const updates = prisma.adminAuditLog.update.mock.calls.map(
    (c) => c[0] as { where: { id: string }; data: { details: string } },
  );
  return prisma.adminAuditLog.create.mock.calls
    .map((c, i) => ({ id: `riga-${i + 1}`, data: c[0].data as Record<string, unknown> }))
    .filter((r) => r.data.action === 'ADMIN_LOGIN_FAILED')
    .map((r) => {
      const last = updates.filter((u) => u.where.id === r.id).at(-1);
      return { ip: r.data.ip, ...(JSON.parse(last?.data.details ?? (r.data.details as string)) as object) };
    });
}

const cookieDi = (r: Response) => r.headers.get('set-cookie') ?? '';
const tokenDi = (r: Response) => /admin_session=([^;]*)/.exec(cookieDi(r))?.[1] ?? '';
const spieDeiLog = () => [
  vi.spyOn(console, 'log'),
  vi.spyOn(console, 'warn'),
  vi.spyOn(console, 'error'),
];
const scrittoNeiLog = () =>
  JSON.stringify(spieDeiLog().flatMap((spia) => spia.mock.calls));

beforeEach(() => {
  vi.clearAllMocks();
  for (const spia of spieDeiLog()) spia.mockImplementation(() => {});
  process.env.ADMIN_API_KEY = CHIAVE;
  process.env.APP_SECRET = SEGRETO;
  delete process.env.TRUSTED_PROXY_HOPS;
  let created = 0;
  prisma.adminAuditLog.create.mockImplementation(async () => ({ id: `riga-${(created += 1)}` }));
  resetSignInFailureBudget();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('chi entra', () => {
  it('con la chiave giusta nasce una sessione dell’istanza, senza account', async () => {
    const r = await accedi({ key: CHIAVE });
    expect(r.status).toBe(200);
    await expect(r.json()).resolves.toEqual({ success: true });

    const token = tokenDi(r);
    const { payload, protectedHeader } = await jwtVerify(
      token,
      new TextEncoder().encode(SEGRETO)
    );
    expect(protectedHeader.alg).toBe('HS256');
    expect(payload.role).toBe('admin');
    expect(payload.sub).toBeUndefined();
    // A fixed lifetime, bound to the key it was opened with (ADR-024).
    expect(payload.exp! - payload.iat!).toBe(INSTANCE_KEY_SESSION_SECONDS);
    expect(payload.kf).toBe(instanceKeyFingerprint());
  });

  it('la sessione e’ quella che il resto dell’area riconosce', async () => {
    const token = tokenDi(await accedi({ key: CHIAVE }));
    const cookies = { get: () => ({ value: token }) } as unknown as Parameters<
      typeof getStaffSession
    >[0];
    await expect(getStaffSession(cookies)).resolves.toEqual({
      role: 'admin',
      accountId: null,
    });
  });

  it('changing the key closes the sessions opened with the old one', async () => {
    const token = tokenDi(await accedi({ key: CHIAVE }));
    const cookies = { get: () => ({ value: token }) } as unknown as Parameters<
      typeof getStaffSession
    >[0];
    process.env.ADMIN_API_KEY = `${CHIAVE}-nuova`;
    await expect(getStaffSession(cookies)).resolves.toBeNull();
    delete process.env.ADMIN_API_KEY;
    await expect(getStaffSession(cookies)).resolves.toBeNull();
    process.env.ADMIN_API_KEY = CHIAVE;
    await expect(getStaffSession(cookies)).resolves.toEqual({ role: 'admin', accountId: null });
  });

  it('a similar key is not enough: no cookie, and a failed attempt without the key', async () => {
    const tried = ['sbagliata', CHIAVE.slice(0, -1), `${CHIAVE}x`, CHIAVE.toUpperCase(), ''];
    for (const key of tried) {
      const r = await accedi({ key });
      expect(r.status).toBe(401);
      expect(r.headers.get('set-cookie')).toBeNull();
    }
    await flushSignInFailureWrites();
    const rows = prisma.adminAuditLog.create.mock.calls.map((c) => c[0].data);
    expect(rows).toHaveLength(tried.length);
    for (const row of rows) {
      expect(row).toMatchObject({ action: 'ADMIN_LOGIN_FAILED', actorHash: 'instance-key' });
      expect(JSON.parse(row.details)).toMatchObject({ reason: 'invalid_key', count: 1 });
      expect(row.ip).toMatch(/^10\.3\.0\./);
    }
    // Not even a fragment of what was typed reaches the row.
    const written = JSON.stringify(rows);
    expect(written).not.toContain('sbagliata');
    expect(written).not.toContain(CHIAVE.slice(0, 8));
  });

  it('without a configured key the failed attempt says so', async () => {
    delete process.env.ADMIN_API_KEY;
    await accedi({ key: 'qualcosa' });
    await flushSignInFailureWrites();
    const row = prisma.adminAuditLog.create.mock.calls[0]![0].data;
    expect(row.action).toBe('ADMIN_LOGIN_FAILED');
    expect(JSON.parse(row.details)).toMatchObject({ reason: 'key_not_configured' });
  });

  it('copiata con spazi o un a capo ai lati entra lo stesso', async () => {
    for (const key of [` ${CHIAVE}`, `${CHIAVE} `, `  ${CHIAVE}\n`, `\t${CHIAVE}\r\n`]) {
      expect((await accedi({ key })).status).toBe(200);
    }
  });

  it('gli spazi in mezzo restano una chiave diversa', async () => {
    const meta = Math.floor(CHIAVE.length / 2);
    const r = await accedi({ key: `${CHIAVE.slice(0, meta)} ${CHIAVE.slice(meta)}` });
    expect(r.status).toBe(401);
    expect((await accedi({ key: '   ' })).status).toBe(401);
  });

  it('senza chiave nel corpo e’ 401', async () => {
    expect((await accedi({})).status).toBe(401);
    expect((await accedi({ key: null })).status).toBe(401);
  });

  it('senza ADMIN_API_KEY configurata non entra nessuno, nemmeno con la chiave vuota', async () => {
    delete process.env.ADMIN_API_KEY;
    expect((await accedi({ key: '' })).status).toBe(401);
    expect((await accedi({})).status).toBe(401);
    process.env.ADMIN_API_KEY = '';
    const r = await accedi({ key: '' });
    expect(r.status).toBe(401);
    expect(r.headers.get('set-cookie')).toBeNull();
  });

  it('il rifiuto non dice se una chiave e’ configurata', async () => {
    const conChiave = await (await accedi({ key: 'sbagliata' })).text();
    delete process.env.ADMIN_API_KEY;
    const senzaChiave = await (await accedi({ key: 'sbagliata' })).text();
    expect(senzaChiave).toBe(conChiave);
  });

  it('una chiave che non e’ un testo e’ un rifiuto, non un errore del server', async () => {
    for (const corpo of [{ key: 123 }, { key: ['x'] }, { key: {} }, null, 'null', '[]']) {
      const r = await accedi(corpo);
      expect(r.status).toBe(401);
      expect(r.headers.get('set-cookie')).toBeNull();
    }
  });

  it('un corpo che non e’ JSON e’ 400, senza cookie', async () => {
    const r = await accedi('non json');
    expect(r.status).toBe(400);
    expect(r.headers.get('set-cookie')).toBeNull();
  });
});

describe('i tentativi', () => {
  it('dal sesto in un minuto e’ 429, anche con la chiave giusta', async () => {
    const insistente = '10.3.200.1';
    for (let i = 0; i < 5; i += 1) {
      expect((await accedi({ key: 'sbagliata' }, insistente)).status).toBe(401);
    }
    const fermato = await accedi({ key: CHIAVE }, insistente);
    expect(fermato.status).toBe(429);
    expect(Number(fermato.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(fermato.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    expect(fermato.headers.get('set-cookie')).toBeNull();
    // One row for the address, with the count of its five failures; the
    // blocked attempt never reaches the key.
    await flushSignInFailureWrites();
    expect(failureRows()).toEqual([expect.objectContaining({ ip: insistente, reason: 'invalid_key', count: 5 })]);
  });

  it('un indirizzo fermato non ferma gli altri', async () => {
    const insistente = '10.3.200.2';
    for (let i = 0; i < 6; i += 1) await accedi({ key: 'sbagliata' }, insistente);
    expect((await accedi({ key: CHIAVE }, '10.3.200.3')).status).toBe(200);
  });

  it('inventare voci a sinistra in X-Forwarded-For non apre un contatore nuovo', async () => {
    for (let i = 0; i < 5; i += 1) {
      await accedi({ key: 'sbagliata' }, `198.51.100.${i + 1}, 10.3.200.4`);
    }
    const r = await accedi({ key: CHIAVE }, '198.51.100.99, 10.3.200.4');
    expect(r.status).toBe(429);
  });
});

describe('il cookie della sessione', () => {
  it('clears the second step of a sign-in left halfway in this browser', async () => {
    const r = await accedi({ key: CHIAVE });
    expect(r.headers.getSetCookie().some((c) => /^staff_mfa_pending=;.*Max-Age=0/i.test(c))).toBe(true);
  });

  it('non si legge da JavaScript e non viaggia fra siti', async () => {
    const cookie = cookieDi(await accedi({ key: CHIAVE }));
    expect(cookie).toMatch(/;\s*HttpOnly/i);
    expect(cookie).toMatch(/;\s*SameSite=lax/i);
    expect(cookie).toMatch(/;\s*Path=\/\s*(;|$)/i);
    expect(cookie).toContain(`Max-Age=${ADMIN_COOKIE_MAX_AGE_SECONDS}`);
  });

  it('in produzione viaggia solo su HTTPS', async () => {
    expect(cookieDi(await accedi({ key: CHIAVE }))).not.toMatch(/;\s*Secure/i);
    vi.stubEnv('NODE_ENV', 'production');
    expect(cookieDi(await accedi({ key: CHIAVE }))).toMatch(/;\s*Secure/i);
  });

  it('in produzione con un segreto corto non si firma niente', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    process.env.APP_SECRET = 'corto';
    const r = await accedi({ key: CHIAVE });
    expect(r.status).toBe(500);
    await expect(r.json()).resolves.toMatchObject({ error: 'server_misconfigured' });
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(prisma.adminAuditLog.create).not.toHaveBeenCalled();
  });
});

describe('la traccia dell’accesso', () => {
  it('l’accesso riuscito lascia una riga con indirizzo e browser', async () => {
    await accedi({ key: CHIAVE }, '10.3.200.5');
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.adminAuditLog.create.mock.calls[0]![0].data).toMatchObject({
      action: 'ADMIN_LOGIN',
      ip: '10.3.200.5',
      userAgent: 'browser-di-prova',
    });
  });

  it('la chiave non finisce in risposta, nel registro o nei log', async () => {
    const riuscito = await accedi({ key: CHIAVE });
    const rifiutato = await accedi({ key: `${CHIAVE}x` });
    expect(await riuscito.text()).not.toContain(CHIAVE);
    expect(await rifiutato.text()).not.toContain(CHIAVE);
    expect(cookieDi(riuscito)).not.toContain(CHIAVE);
    await flushSignInFailureWrites();
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(prisma.adminAuditLog.create.mock.calls)).not.toContain(CHIAVE);
    expect(scrittoNeiLog()).not.toContain(CHIAVE);
  });
});

describe('failed sign-ins in the audit register', () => {
  const rows = () => prisma.adminAuditLog.create.mock.calls.map((c) => c[0].data as Record<string, unknown>);
  const details = (r: Record<string, unknown>) => JSON.parse(r.details as string) as Record<string, unknown>;

  it('each source has one row, with its address and the count of its failures', async () => {
    for (let i = 0; i < 3; i += 1) await accedi({ key: 'sbagliata' }, '10.4.0.1');
    await accedi({ key: 'sbagliata' }, '10.4.0.2');
    await flushSignInFailureWrites();
    expect(failureRows().map((r) => [r.ip, r.count])).toEqual([
      ['10.4.0.1', 3],
      ['10.4.0.2', 1],
    ]);
  });

  it('an IPv6 /64 is one source in the register, and has a looser limit of its own', async () => {
    // Twenty failures from rotating addresses: each address is under its own
    // limit, the /64 reaches its own.
    for (let i = 1; i <= 20; i += 1) {
      expect((await accedi({ key: 'sbagliata' }, `2001:db8:0:1::${i}`)).status).toBe(401);
    }
    expect((await accedi({ key: CHIAVE }, '2001:db8:0:1::99')).status).toBe(429);
    // Another host of a different /64 is not affected.
    expect((await accedi({ key: CHIAVE }, '2001:db8:0:2::1')).status).toBe(200);
    await flushSignInFailureWrites();
    const failures = failureRows();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ count: 20 });
    // The prefix is not kept apart from the address: the 90-day scrub of the
    // address removes it too.
    // Neither the address nor the prefix is copied into the details.
    const written = [
      ...prisma.adminAuditLog.create.mock.calls.map((c) => c[0].data.details as string),
      ...prisma.adminAuditLog.update.mock.calls.map((c) => (c[0] as { data: { details: string } }).data.details),
    ];
    for (const d of written) expect(d ?? '').not.toContain('2001');
    // Nor anywhere else in the row: only the address column holds it.
    expect(JSON.stringify(prisma.adminAuditLog.create.mock.calls)).not.toContain('::/64');
  });

  it('hosts that share a /64 keep their own five attempts', async () => {
    for (let i = 0; i < 5; i += 1) await accedi({ key: 'sbagliata' }, '2001:db8:0:3::1');
    expect((await accedi({ key: CHIAVE }, '2001:db8:0:3::1')).status).toBe(429);
    expect((await accedi({ key: CHIAVE }, '2001:db8:0:3::2')).status).toBe(200);
  });

  it('a write that fails is tried again at a later round', async () => {
    prisma.adminAuditLog.create.mockRejectedValueOnce(new Error('db down')).mockResolvedValue({ id: 'row-r' });
    await accedi({ key: 'sbagliata' }, '10.8.0.1');
    await flushSignInFailureWrites();
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    await flushSignInFailureWrites();
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(2);
    expect(details(rows()[1]!)).toMatchObject({ count: 1 });
  });

  it('while the database is down a round stops at the first failure, and old counts are dropped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      prisma.adminAuditLog.create.mockRejectedValue(new Error('db down'));
      await accedi({ key: 'sbagliata' }, '10.9.0.1');
      await accedi({ key: 'sbagliata' }, '10.9.0.2');
      await flushSignInFailureWrites();
      // Two rounds so far (the first row starts one at once), each with one
      // failed write and one log line, not one per pending row.
      expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(2);
      await flushSignInFailureWrites();
      expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(3);
      expect(scrittoNeiLog().match(/failed to record failed sign-ins/g)).toHaveLength(3);

      // Back after a long outage: what is older than ten minutes is gone.
      prisma.adminAuditLog.create.mockResolvedValue({ id: 'row-late' });
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await flushSignInFailureWrites();
      expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(3);
      expect(scrittoNeiLog()).toContain('dropped unwritten failed sign-ins');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a host past its own five does not use up its neighbours\' attempts', async () => {
    for (let i = 0; i < 20; i += 1) await accedi({ key: 'sbagliata' }, '2001:db8:0:4::1');
    expect((await accedi({ key: CHIAVE }, '2001:db8:0:4::2')).status).toBe(200);
  });

  it('past the /64 limit, rotating addresses adds no per-address entries', async () => {
    for (let i = 1; i <= 20; i += 1) await accedi({ key: 'sbagliata' }, `2001:db8:0:5::${i}`);
    vi.mocked(sharedRateLimit).mockClear();
    expect((await accedi({ key: 'sbagliata' }, '2001:db8:0:5::21')).status).toBe(429);
    expect(vi.mocked(sharedRateLimit)).not.toHaveBeenCalled();
  });

  it('attempts sent at once from one /64 still get twenty tries a minute', async () => {
    const answers = await Promise.all(
      Array.from({ length: 40 }, (_, i) => accedi({ key: 'sbagliata' }, `2001:db8:0:6::${i + 1}`)),
    );
    const statuses = answers.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(20);
    expect(statuses.filter((s) => s === 429)).toHaveLength(20);
  });

  it('past a hundred sources a minute the rest is counted in one row without an address', async () => {
    for (let i = 0; i < 103; i += 1) {
      expect((await accedi({ key: 'sbagliata' }, `10.5.${Math.floor(i / 200)}.${(i % 200) + 1}`)).status).toBe(401);
    }
    await flushSignInFailureWrites();
    expect(rows()).toHaveLength(101);
    expect(rows()[100]).toMatchObject({ action: 'ADMIN_LOGIN_FAILED', actorHash: 'instance-key', ip: null });
    expect(failureRows()[100]).toMatchObject({ reason: 'over_limit', count: 3 });
  });

  it('a new row is written at once, and later counts update the same row', async () => {
    prisma.adminAuditLog.create.mockResolvedValue({ id: 'row-a' });
    prisma.adminAuditLog.update.mockResolvedValue({});
    expect((await accedi({ key: 'sbagliata' }, '10.7.0.1')).status).toBe(401);
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    await flushSignInFailureWrites();
    await accedi({ key: 'sbagliata' }, '10.7.0.1');
    await accedi({ key: 'sbagliata' }, '10.7.0.1');
    await flushSignInFailureWrites();
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.adminAuditLog.update).toHaveBeenCalledTimes(1);
    const update = prisma.adminAuditLog.update.mock.calls[0]![0] as { where: { id: string }; data: { details: string } };
    expect(update.where.id).toBe('row-a');
    expect(JSON.parse(update.data.details)).toMatchObject({ count: 3 });
  });

  it('a new minute starts new rows', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await accedi({ key: 'sbagliata' }, '10.6.0.1');
      vi.setSystemTime(Date.now() + 61_000);
      await accedi({ key: 'sbagliata' }, '10.6.0.1');
      await flushSignInFailureWrites();
      expect(failureRows().map((r) => [r.ip, r.count])).toEqual([
        ['10.6.0.1', 1],
        ['10.6.0.1', 1],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
