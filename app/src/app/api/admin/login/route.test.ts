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

import {
  ADMIN_COOKIE_MAX_AGE_SECONDS,
  ADMIN_SESSION_TTL_SECONDS,
} from '@/lib/auth/admin-session';
import { getStaffSession } from '@/lib/auth/staff-session';
import { flushSignInFailureWrites, resetSignInFailureBudget } from '@/lib/audit/admin-audit';

import { POST } from './route';

const CHIAVE = 'chiave-dell-istanza-di-prova';
const SEGRETO = 'segreto-di-prova-della-sessione-abbastanza-lungo';
let ip = 0;

function accedi(corpo: unknown, indirizzo = `10.3.0.${(ip += 1)}`) {
  const request = new Request('http://localhost:3000/api/admin/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': indirizzo, 'user-agent': 'browser-di-prova' },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  });
  return POST(request as unknown as NextRequest, { params: Promise.resolve({}) });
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
  prisma.adminAuditLog.create.mockResolvedValue({ id: 'riga-1' });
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
    expect(payload.exp! - payload.iat!).toBe(ADMIN_SESSION_TTL_SECONDS);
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
    const created = prisma.adminAuditLog.create.mock.calls.map((c) => c[0].data);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ action: 'ADMIN_LOGIN_FAILED', ip: insistente });
    const last = prisma.adminAuditLog.update.mock.calls.at(-1)?.[0] as { data: { details: string } } | undefined;
    expect(JSON.parse(last?.data.details ?? created[0]!.details)).toMatchObject({ count: 5 });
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
    expect(JSON.stringify(prisma.adminAuditLog.create.mock.calls)).not.toContain(CHIAVE);
    expect(scrittoNeiLog()).not.toContain(CHIAVE);
  });
});

describe('failed sign-ins in the audit register', () => {
  const rows = () => prisma.adminAuditLog.create.mock.calls.map((c) => c[0].data as Record<string, unknown>);
  const lastDetails = (id: string) => {
    const updates = prisma.adminAuditLog.update.mock.calls
      .map((c) => c[0] as { where: { id: string }; data: { details: string } })
      .filter((u) => u.where.id === id);
    return JSON.parse(updates.at(-1)!.data.details) as Record<string, unknown>;
  };

  it('each source has one row, with its address and the count of its failures', async () => {
    let n = 0;
    prisma.adminAuditLog.create.mockImplementation(async () => ({ id: `row-${(n += 1)}` }));
    for (let i = 0; i < 3; i += 1) await accedi({ key: 'sbagliata' }, '10.4.0.1');
    await accedi({ key: 'sbagliata' }, '10.4.0.2');
    await flushSignInFailureWrites();
    expect(rows().map((r) => r.ip)).toEqual(['10.4.0.1', '10.4.0.2']);
    const first = JSON.parse(rows()[0]!.details as string) as { count: number };
    const count = prisma.adminAuditLog.update.mock.calls.length > 0 ? lastDetails('row-1').count : first.count;
    expect(count).toBe(3);
  });

  it('an IPv6 /64 is one source: rotating addresses inside it fills no more slots', async () => {
    let n = 0;
    prisma.adminAuditLog.create.mockImplementation(async () => ({ id: `row-${(n += 1)}` }));
    for (let i = 1; i <= 4; i += 1) await accedi({ key: 'sbagliata' }, `2001:db8:0:1::${i}`);
    await flushSignInFailureWrites();
    expect(rows()).toHaveLength(1);
    expect(JSON.parse(rows()[0]!.details as string)).toMatchObject({ source: '2001:db8:0:1::/64' });
  });

  it('past a hundred sources a minute the rest is counted in one row without an address', async () => {
    let n = 0;
    prisma.adminAuditLog.create.mockImplementation(async () => ({ id: `row-${(n += 1)}` }));
    for (let i = 0; i < 103; i += 1) {
      expect((await accedi({ key: 'sbagliata' }, `10.5.${Math.floor(i / 200)}.${(i % 200) + 1}`)).status).toBe(401);
    }
    await flushSignInFailureWrites();
    expect(rows()).toHaveLength(101);
    const summary = rows()[100]!;
    expect(summary).toMatchObject({ action: 'ADMIN_LOGIN_FAILED', actorHash: 'instance-key', ip: null });
    const created = JSON.parse(summary.details as string) as { reason: string; count: number };
    expect(created.reason).toBe('over_limit');
    const count = prisma.adminAuditLog.update.mock.calls.some((c) => (c[0] as { where: { id: string } }).where.id === 'row-101')
      ? lastDetails('row-101').count
      : created.count;
    expect(count).toBe(3);
  });

  it('writes are merged: a burst from one source makes far fewer writes than requests', async () => {
    let release: () => void = () => {};
    prisma.adminAuditLog.create.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve({ id: 'slow-row' }))),
    );
    prisma.adminAuditLog.update.mockResolvedValue({});
    for (let i = 0; i < 5; i += 1) {
      // The request answers without waiting for the register.
      expect((await accedi({ key: 'sbagliata' }, '10.7.0.1')).status).toBe(401);
    }
    release();
    await flushSignInFailureWrites();
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.adminAuditLog.update).toHaveBeenCalledTimes(1);
    expect(lastDetails('slow-row').count).toBe(5);
  });

  it('a new minute starts with an empty budget', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await accedi({ key: 'sbagliata' }, '10.6.0.1');
      await flushSignInFailureWrites();
      vi.setSystemTime(Date.now() + 61_000);
      await accedi({ key: 'sbagliata' }, '10.6.0.1');
      await flushSignInFailureWrites();
      expect(rows().map((r) => r.ip)).toEqual(['10.6.0.1', '10.6.0.1']);
    } finally {
      vi.useRealTimers();
    }
  });
});
