// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
/**
 * Il rinnovo silenzioso della sessione: allunga solo una sessione valida, tiene
 * il ruolo che l'account ha adesso e non regala mai i poteri dell'istanza a un
 * organizzatore. Non e' un'azione da registro.
 */
import { jwtVerify, SignJWT } from 'jose';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma, barattolo } = vi.hoisted(() => ({
  prisma: {
    adminAuditLog: { create: vi.fn() },
    staffAccount: { findUnique: vi.fn() },
  },
  barattolo: { sessione: undefined as string | undefined },
}));

vi.mock('@/lib/db', () => ({ prisma }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nome: string) =>
      nome === 'admin_session' && barattolo.sessione
        ? { value: barattolo.sessione }
        : undefined,
  }),
}));

import {
  ADMIN_COOKIE_MAX_AGE_SECONDS,
  ADMIN_SESSION_TTL_SECONDS,
} from '@/lib/auth/admin-session';
import { withSessionFactors } from '@/test/staff-session';

import { POST } from './route';

const SEGRETO = 'segreto-di-prova-della-sessione-abbastanza-lungo';
const ACCOUNT_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const chiaveJwt = new TextEncoder().encode(SEGRETO);

function firma(
  claims: Record<string, unknown>,
  opzioni: { segreto?: string; soggetto?: string; scade?: string | number } = {}
) {
  const jwt = new SignJWT(withSessionFactors(claims, opzioni.soggetto))
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(opzioni.scade ?? '1h');
  if (opzioni.soggetto) jwt.setSubject(opzioni.soggetto);
  return jwt.sign(new TextEncoder().encode(opzioni.segreto ?? SEGRETO));
}

function rinnova() {
  const request = new Request('http://localhost:3000/api/admin/refresh', {
    method: 'POST',
  });
  return POST(request as unknown as NextRequest, { params: Promise.resolve({}) });
}

function account(ruolo: 'ADMIN' | 'ORGANIZER', extra: Record<string, unknown> = {}) {
  return {
    id: ACCOUNT_ID,
    active: true,
    role: ruolo,
    emailHash: 'impronta-dell-indirizzo',
    name: 'nome-cifrato',
    ...extra,
  };
}

async function nuovoToken(r: Response) {
  const valore =
    /admin_session=([^;]*)/.exec(r.headers.get('set-cookie') ?? '')?.[1] ?? '';
  return (await jwtVerify(valore, chiaveJwt)).payload;
}

async function atteso401() {
  const r = await rinnova();
  expect(r.status).toBe(401);
  expect(r.headers.get('set-cookie')).toBeNull();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  process.env.APP_SECRET = SEGRETO;
  barattolo.sessione = undefined;
  prisma.staffAccount.findUnique.mockResolvedValue(account('ORGANIZER'));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('cosa si rinnova', () => {
  it('senza cookie non c’e’ niente da rinnovare', async () => {
    await atteso401();
  });

  it('un token firmato altrove e’ 401', async () => {
    barattolo.sessione = await firma(
      { role: 'admin' },
      { segreto: 'un-altro-segreto-lungo-quanto-basta-per-firmare' }
    );
    await atteso401();
  });

  it('un token scaduto non torna in vita', async () => {
    barattolo.sessione = await firma({ role: 'admin' }, { scade: 1000 });
    await atteso401();
  });

  it('il permesso della password di un evento non vale come sessione', async () => {
    barattolo.sessione = await firma({ eventId: 'ev-1', role: 'guest' });
    await atteso401();
  });

  it('un ruolo inventato, o un account malformato, non passa', async () => {
    barattolo.sessione = await firma({ role: 'root' }, { soggetto: ACCOUNT_ID });
    await atteso401();
    barattolo.sessione = await firma({ role: 'admin' }, { soggetto: 'non-un-uuid' });
    await atteso401();
    expect(prisma.staffAccount.findUnique).not.toHaveBeenCalled();
  });

  it('l’account disattivato o cancellato non si rinnova', async () => {
    barattolo.sessione = await firma({ role: 'admin' }, { soggetto: ACCOUNT_ID });
    prisma.staffAccount.findUnique.mockResolvedValue(account('ADMIN', { active: false }));
    await atteso401();
    prisma.staffAccount.findUnique.mockResolvedValue(null);
    await atteso401();
  });

  it('con un segreto troppo corto si rifiuta, non si firma', async () => {
    barattolo.sessione = await firma({ role: 'admin' });
    process.env.APP_SECRET = 'corto';
    await atteso401();
  });
});

describe('il ruolo del nuovo token', () => {
  it('a session opened with the instance key is not renewed: no cookie, same expiry', async () => {
    barattolo.sessione = await firma({ role: 'admin' });
    const r = await rinnova();
    expect(r.status).toBe(200);
    await expect(r.json()).resolves.toEqual({ success: true, renewed: false });
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(prisma.staffAccount.findUnique).not.toHaveBeenCalled();
  });

  it('the session version and the passed second step carry over', async () => {
    prisma.staffAccount.findUnique.mockResolvedValue(account('ADMIN', { sessionVersion: 3 }));
    barattolo.sessione = await firma({ role: 'admin', sv: 3 }, { soggetto: ACCOUNT_ID });
    const token = await nuovoToken(await rinnova());
    expect(token).toMatchObject({ role: 'admin', sv: 3, mfa: true, sub: ACCOUNT_ID });
  });

  it('a closed session (older version) or an administrator without the second step is 401', async () => {
    prisma.staffAccount.findUnique.mockResolvedValue(account('ADMIN', { sessionVersion: 4 }));
    barattolo.sessione = await firma({ role: 'admin', sv: 3 }, { soggetto: ACCOUNT_ID });
    await atteso401();
    prisma.staffAccount.findUnique.mockResolvedValue(account('ADMIN'));
    barattolo.sessione = await firma({ role: 'admin', mfa: false }, { soggetto: ACCOUNT_ID });
    await atteso401();
  });

  it('a promotion that lands during the refresh does not reach the new token', async () => {
    // The session is checked against the account as it was; an administrator
    // then promotes it (version 1). The new token keeps what was verified, so
    // it closes at its next request instead of carrying the promotion with
    // no second step.
    prisma.staffAccount.findUnique
      .mockResolvedValueOnce(account('ORGANIZER', { sessionVersion: 0 }))
      .mockResolvedValue(account('ADMIN', { sessionVersion: 1 }));
    barattolo.sessione = await firma({ role: 'organizer', sv: 0, mfa: false }, { soggetto: ACCOUNT_ID });
    const token = await nuovoToken(await rinnova());
    expect(token).toMatchObject({ role: 'organizer', sv: 0, mfa: false, sub: ACCOUNT_ID });
    expect(prisma.staffAccount.findUnique).toHaveBeenCalledTimes(1);
  });

  it('l’organizzatore resta organizzatore', async () => {
    barattolo.sessione = await firma({ role: 'organizer' }, { soggetto: ACCOUNT_ID });
    const token = await nuovoToken(await rinnova());
    expect(token.role).toBe('organizer');
    expect(token.sub).toBe(ACCOUNT_ID);
  });

  it('un token che dice admin non vale piu’ dell’account: il declassato scende', async () => {
    barattolo.sessione = await firma({ role: 'admin' }, { soggetto: ACCOUNT_ID });
    const token = await nuovoToken(await rinnova());
    expect(token.role).toBe('organizer');
    expect(token.sub).toBe(ACCOUNT_ID);
  });

  it('chi e’ stato nominato amministratore sale', async () => {
    prisma.staffAccount.findUnique.mockResolvedValue(account('ADMIN'));
    barattolo.sessione = await firma({ role: 'organizer' }, { soggetto: ACCOUNT_ID });
    const token = await nuovoToken(await rinnova());
    expect(token.role).toBe('admin');
    expect(token.sub).toBe(ACCOUNT_ID);
  });
});

describe('il rinnovo', () => {
  it('riparte dalla durata piena per un account', async () => {
    barattolo.sessione = await firma(
      { role: 'organizer' },
      { soggetto: ACCOUNT_ID, scade: '5m' }
    );
    const organizzatore = await nuovoToken(await rinnova());
    expect(organizzatore.exp! - organizzatore.iat!).toBe(ADMIN_SESSION_TTL_SECONDS);
  });

  it('il cookie resta HttpOnly e SameSite, e Secure in produzione', async () => {
    barattolo.sessione = await firma({ role: 'organizer' }, { soggetto: ACCOUNT_ID });
    const cookie = (await rinnova()).headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/;\s*HttpOnly/i);
    expect(cookie).toMatch(/;\s*SameSite=lax/i);
    expect(cookie).toContain(`Max-Age=${ADMIN_COOKIE_MAX_AGE_SECONDS}`);
    expect(cookie).not.toMatch(/;\s*Secure/i);

    vi.stubEnv('NODE_ENV', 'production');
    const inProduzione = (await rinnova()).headers.get('set-cookie') ?? '';
    expect(inProduzione).toMatch(/;\s*Secure/i);
  });

  it('non scrive nel registro delle azioni', async () => {
    barattolo.sessione = await firma({ role: 'admin' });
    await rinnova();
    expect(prisma.adminAuditLog.create).not.toHaveBeenCalled();
  });
});
