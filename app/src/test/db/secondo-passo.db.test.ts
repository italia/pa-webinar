// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The second sign-in step of the staff on a real database (ADR-024): setup,
 * code, replay, recovery codes, reset, and the sessions that close.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PATCH as modificaAccount } from '@/app/api/admin/organizers/[id]/route';
import { POST as azzera } from '@/app/api/admin/organizers/[id]/mfa-reset/route';
import { POST as apriLink } from '@/app/api/staff/login-link/verify/route';
import { POST as nuoviCodici } from '@/app/api/staff/mfa/recovery-codes/route';
import { DELETE as disattiva, GET as statoSecondoPasso } from '@/app/api/staff/mfa/route';
import {
  POST as avviaSetup,
  PUT as confermaSetup,
} from '@/app/api/staff/mfa/setup/route';
import { POST as verificaCodice } from '@/app/api/staff/mfa/verify/route';
import { signInstanceKeySession } from '@/lib/auth/instance-key';
import { getStaffSession } from '@/lib/auth/staff-session';
import { verifySecondStep } from '@/lib/auth/staff-mfa';
import { base32Decode, totp } from '@/lib/auth/totp';
import { encryptPII, hashEmail } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';

import { biscotti } from './biscotti';
import { entraCome, svuotaDatabase } from './fixtures';

beforeEach(async () => {
  await svuotaDatabase();
  biscotti.clear();
});

const nessunParametro = { params: Promise.resolve({}) };
let ip = 0;

function chiedi(url: string, method = 'POST', corpo?: unknown): Request {
  return new Request(`http://localhost${url}`, {
    method,
    headers: {
      'x-forwarded-for': `10.9.${Math.floor(ip / 250)}.${(ip += 1) % 250}`,
      ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
}

/** The cookies the answer sets become those of the next request. */
function prendiCookie(r: Response): void {
  for (const c of r.headers.getSetCookie()) {
    const [coppia] = c.split(';');
    const [nome, ...resto] = coppia!.split('=');
    const valore = resto.join('=');
    if (valore) biscotti.set(nome!, valore);
    else biscotti.delete(nome!);
  }
}

const sessione = () =>
  getStaffSession({
    get: (n: string) =>
      biscotti.has(n) ? { name: n, value: biscotti.get(n)! } : undefined,
  } as never);

async function creaAccount(role: 'ADMIN' | 'ORGANIZER') {
  const email = `${randomUUID()}@example.org`;
  return prisma.staffAccount.create({
    data: {
      email: encryptPII(email),
      emailHash: hashEmail(email),
      name: encryptPII('Persona dello staff'),
      role,
    },
  });
}

/** Uses a fresh login link of the account, as the email would; with
 *  `keepCookies`, in a browser that still holds its earlier session. */
async function usaLink(accountId: string, keepCookies = false) {
  const token = randomBytes(32).toString('base64url');
  await prisma.staffLoginToken.create({
    data: {
      accountId,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  if (!keepCookies) biscotti.clear();
  const r = await apriLink(
    chiedi('/api/staff/login-link/verify', 'POST', { token }) as never,
    nessunParametro
  );
  expect(r.status).toBe(200);
  prendiCookie(r);
  return ((await r.json()) as { next: string }).next;
}

const codice = (segreto: string, spostamento = 0) =>
  totp(base32Decode(segreto)!, Date.now() + spostamento);

/** A code that matches no step of the window around now. */
const codiceSbagliato = (segreto: string) => {
  const giusti = [-30_000, 0, 30_000].map((d) => codice(segreto, d));
  let n = 0;
  while (giusti.includes(String(n).padStart(6, '0'))) n += 1;
  return String(n).padStart(6, '0');
};

/** An administrator's first sign-in, through the setup. */
async function primoAccessoAdmin(accountId: string) {
  expect(await usaLink(accountId)).toBe('setup');
  const avvio = await avviaSetup(
    chiedi('/api/staff/mfa/setup', 'POST', { via: 'sign-in' }) as never,
    nessunParametro
  );
  expect(avvio.status).toBe(200);
  const { secret, uri } = (await avvio.json()) as { secret: string; uri: string };
  expect(uri).toMatch(/^otpauth:\/\/totp\//);
  const setupCode = codice(secret);
  const conferma = await confermaSetup(
    chiedi('/api/staff/mfa/setup', 'PUT', { code: setupCode, via: 'sign-in' }) as never,
    nessunParametro
  );
  expect(conferma.status).toBe(200);
  prendiCookie(conferma);
  const { recoveryCodes } = (await conferma.json()) as { recoveryCodes: string[] };
  return { secret, recoveryCodes, setupCode };
}

describe('an administrator', () => {
  it('counts as signed in, for inactivity, only once the second step is passed', async () => {
    const admin = await creaAccount('ADMIN');
    const lungoTempoFa = new Date('2025-01-01T00:00:00Z');
    const segna = () =>
      prisma.staffAccount.update({
        where: { id: admin.id },
        data: { lastLoginAt: lungoTempoFa, deactivationNoticeAt: lungoTempoFa },
      });
    const stato = () =>
      prisma.staffAccount.findUniqueOrThrow({
        where: { id: admin.id },
        select: { lastLoginAt: true, deactivationNoticeAt: true },
      });
    await segna();
    const { secret } = await primoAccessoAdmin(admin.id);
    expect((await stato()).deactivationNoticeAt).toBeNull();
    expect((await stato()).lastLoginAt!.getTime()).toBeGreaterThan(lungoTempoFa.getTime());

    await segna();
    expect(await usaLink(admin.id)).toBe('code');
    // The link alone: nothing moves.
    expect(await stato()).toEqual({
      lastLoginAt: lungoTempoFa,
      deactivationNoticeAt: lungoTempoFa,
    });
    const passo = await verificaCodice(
      chiedi('/api/staff/mfa/verify', 'POST', { code: codice(secret, 30_000) }) as never,
      nessunParametro
    );
    expect(passo.status).toBe(200);
    expect((await stato()).deactivationNoticeAt).toBeNull();
    expect((await stato()).lastLoginAt!.getTime()).toBeGreaterThan(lungoTempoFa.getTime());
  });

  it('sets the app up at the first sign-in, and only then gets the session', async () => {
    const admin = await creaAccount('ADMIN');
    expect(await usaLink(admin.id)).toBe('setup');
    await expect(sessione()).resolves.toBeNull();

    const avvio = await avviaSetup(
      chiedi('/api/staff/mfa/setup', 'POST', { via: 'sign-in' }) as never,
      nessunParametro
    );
    const { secret } = (await avvio.json()) as { secret: string };
    // The key is stored encrypted, not in clear.
    const riga = await prisma.staffAccount.findUniqueOrThrow({ where: { id: admin.id } });
    expect(riga.totpSecret).not.toContain(secret);
    expect(riga.totpEnabledAt).toBeNull();

    const sbagliato = await confermaSetup(
      chiedi('/api/staff/mfa/setup', 'PUT', { code: codiceSbagliato(secret), via: 'sign-in' }) as never,
      nessunParametro
    );
    expect(sbagliato.status).toBe(401);
    await expect(sessione()).resolves.toBeNull();

    const conferma = await confermaSetup(
      chiedi('/api/staff/mfa/setup', 'PUT', { code: codice(secret), via: 'sign-in' }) as never,
      nessunParametro
    );
    expect(conferma.status).toBe(200);
    prendiCookie(conferma);
    const { recoveryCodes } = (await conferma.json()) as { recoveryCodes: string[] };
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    await expect(sessione()).resolves.toMatchObject({
      role: 'admin',
      accountId: admin.id,
    });
    expect(biscotti.has('staff_mfa_pending')).toBe(false);

    const azioni = await prisma.adminAuditLog.findMany({
      where: { target: admin.id },
      orderBy: { createdAt: 'asc' },
      select: { action: true },
    });
    expect(azioni.map((a) => a.action)).toEqual([
      'STAFF_MFA_FAILED',
      'STAFF_MFA_ENABLED',
      'STAFF_LOGIN',
    ]);
    const salvati = await prisma.staffAccount.findUniqueOrThrow({
      where: { id: admin.id },
    });
    expect(salvati.recoveryCodeHashes.join()).not.toContain(
      recoveryCodes[0]!.replace(/-/g, '')
    );
  });

  it('sets the app up for their own account in a browser that still holds another session', async () => {
    // The first install: the instance key creates the administrator, who
    // opens the link in the same browser. Then the same with an organizer
    // signed in there.
    for (const earlier of ['key', 'organizer'] as const) {
      biscotti.clear();
      if (earlier === 'key') {
        process.env.ADMIN_API_KEY ??= 'test-instance-key-long-enough-for-the-checks';
        biscotti.set('admin_session', await signInstanceKeySession());
      } else {
        await entraCome('ORGANIZER');
      }
      const before = await sessione();
      const admin = await creaAccount('ADMIN');
      expect(await usaLink(admin.id, true)).toBe('setup');
      const avvio = await avviaSetup(chiedi('/api/staff/mfa/setup', 'POST', { via: 'sign-in' }) as never, nessunParametro);
      expect(avvio.status).toBe(200);
      const { secret } = (await avvio.json()) as { secret: string };
      const conferma = await confermaSetup(
        chiedi('/api/staff/mfa/setup', 'PUT', { code: codice(secret), via: 'sign-in' }) as never,
        nessunParametro
      );
      expect(conferma.status).toBe(200);
      prendiCookie(conferma);
      expect(await sessione()).toMatchObject({ role: 'admin', accountId: admin.id, mfa: true });
      // The earlier session's account, if any, has no second step turned on.
      if (before?.accountId) {
        const other = await prisma.staffAccount.findUnique({ where: { id: before.accountId } });
        expect(other?.totpEnabledAt).toBeNull();
      }
    }
  });

  it('a later sign-in in the same browser takes the setup over', async () => {
    // An administrator opens their link and walks away; an organizer then
    // signs in there with their own link and turns the second step on from
    // Account security. The organizer's account is the one set up.
    const admin = await creaAccount('ADMIN');
    expect(await usaLink(admin.id)).toBe('setup');
    expect(biscotti.has('staff_mfa_pending')).toBe(true);
    const organizer = await creaAccount('ORGANIZER');
    expect(await usaLink(organizer.id, true)).toBe('done');
    expect(biscotti.has('staff_mfa_pending')).toBe(false);
    const avvio = await avviaSetup(chiedi('/api/staff/mfa/setup', 'POST', { via: 'account' }) as never, nessunParametro);
    const { secret } = (await avvio.json()) as { secret: string };
    const conferma = await confermaSetup(
      chiedi('/api/staff/mfa/setup', 'PUT', { code: codice(secret), via: 'account' }) as never,
      nessunParametro
    );
    expect(conferma.status).toBe(200);
    prendiCookie(conferma);
    expect(await sessione()).toMatchObject({ role: 'organizer', accountId: organizer.id, mfa: true });
    const [a, o] = await Promise.all(
      [admin.id, organizer.id].map((id) => prisma.staffAccount.findUnique({ where: { id } }))
    );
    expect(a?.totpEnabledAt).toBeNull();
    expect(o?.totpEnabledAt).not.toBeNull();
  });

  it('a link left half done in a signed-in browser: each page sets up its own account', async () => {
    // An organizer is signed in; an administrator opens their link in the
    // same browser and walks away at the setup. Account security sets up the
    // organizer; the sign-in page, the administrator.
    const organizer = await creaAccount('ORGANIZER');
    expect(await usaLink(organizer.id)).toBe('done');
    const admin = await creaAccount('ADMIN');
    expect(await usaLink(admin.id, true)).toBe('setup');
    for (const [via, account, role] of [
      ['account', organizer, 'organizer'],
      ['sign-in', admin, 'admin'],
    ] as const) {
      const avvio = await avviaSetup(
        chiedi('/api/staff/mfa/setup', 'POST', { via }) as never,
        nessunParametro
      );
      expect(avvio.status).toBe(200);
      const { secret } = (await avvio.json()) as { secret: string };
      const conferma = await confermaSetup(
        chiedi('/api/staff/mfa/setup', 'PUT', { code: codice(secret), via }) as never,
        nessunParametro
      );
      expect(conferma.status).toBe(200);
      prendiCookie(conferma);
      expect(await sessione()).toMatchObject({ role, accountId: account.id, mfa: true });
      const row = await prisma.staffAccount.findUnique({ where: { id: account.id } });
      expect(row?.totpEnabledAt).not.toBeNull();
    }
  });

  it('the setup says whose it is: no fallback from one way to the other', async () => {
    // Account security with only a pending step, the sign-in page with only
    // a session: neither sets anything up.
    const admin = await creaAccount('ADMIN');
    expect(await usaLink(admin.id)).toBe('setup');
    const r1 = await avviaSetup(chiedi('/api/staff/mfa/setup', 'POST', { via: 'account' }) as never, nessunParametro);
    expect(r1.status).toBe(401);
    const organizer = await creaAccount('ORGANIZER');
    expect(await usaLink(organizer.id)).toBe('done');
    const r2 = await avviaSetup(chiedi('/api/staff/mfa/setup', 'POST', { via: 'sign-in' }) as never, nessunParametro);
    expect(r2.status).toBe(401);
    // Neither way named: the route refuses, rather than picking one.
    const r3 = await avviaSetup(chiedi('/api/staff/mfa/setup', 'POST', {}) as never, nessunParametro);
    expect(r3.status).toBe(422);
  });

  it('gives a code at the next sign-in; the same code does not open twice', async () => {
    const admin = await creaAccount('ADMIN');
    const { secret, setupCode } = await primoAccessoAdmin(admin.id);

    expect(await usaLink(admin.id)).toBe('code');
    // The code used for the setup belongs to a step already spent. It is the
    // same string, not a new one: across a 30-second boundary a new code
    // would belong to the next step and rightly open.
    const ripetuto = await verificaCodice(
      chiedi('/api/staff/mfa/verify', 'POST', { code: setupCode }) as never,
      nessunParametro
    );
    expect(ripetuto.status).toBe(401);
    await expect(sessione()).resolves.toBeNull();

    const nuovo = await verificaCodice(
      chiedi('/api/staff/mfa/verify', 'POST', { code: codice(secret, 30_000) }) as never,
      nessunParametro
    );
    expect(nuovo.status).toBe(200);
    prendiCookie(nuovo);
    await expect(sessione()).resolves.toMatchObject({
      role: 'admin',
      accountId: admin.id,
    });
  });

  it('twenty wrong codes in a day lock the second step until the day is over', async () => {
    const admin = await creaAccount('ADMIN');
    const { secret } = await primoAccessoAdmin(admin.id);
    expect(await usaLink(admin.id)).toBe('code');
    const prova = (code: string) =>
      verificaCodice(chiedi('/api/staff/mfa/verify', 'POST', { code }) as never, nessunParametro);

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      for (let i = 0; i < 20; i += 1) {
        // Past the five a minute, so that only the daily limit can stop it.
        if (i % 4 === 0) vi.setSystemTime(Date.now() + 61_000);
        expect((await prova(codiceSbagliato(secret))).status).toBe(401);
      }
      vi.setSystemTime(Date.now() + 61_000);
      expect((await prova(codice(secret))).status).toBe(429);
      await expect(sessione()).resolves.toBeNull();

      const falliti = await prisma.adminAuditLog.findMany({
        where: { target: admin.id, action: 'STAFF_MFA_FAILED' },
        orderBy: { createdAt: 'asc' },
      });
      expect(falliti).toHaveLength(20);
      expect(falliti.filter((r) => String(r.details).includes('dailyLimitReached'))).toEqual([
        falliti[19],
      ]);

      vi.setSystemTime(Date.now() + 86_400_000);
      expect(await usaLink(admin.id)).toBe('code');
      const aperto = await prova(codice(secret));
      expect(aperto.status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it('two requests with the same code: one opens, the other does not', async () => {
    const admin = await creaAccount('ADMIN');
    const { secret } = await primoAccessoAdmin(admin.id);
    const code = codice(secret, 30_000);
    const esiti = await Promise.all(
      Array.from({ length: 5 }, () => verifySecondStep(admin.id, { code }))
    );
    expect(esiti.filter((e) => e === 'totp')).toHaveLength(1);
  });

  it('a recovery code opens once', async () => {
    const admin = await creaAccount('ADMIN');
    const { recoveryCodes } = await primoAccessoAdmin(admin.id);

    expect(await usaLink(admin.id)).toBe('code');
    const usa = () =>
      verificaCodice(
        chiedi('/api/staff/mfa/verify', 'POST', {
          recoveryCode: recoveryCodes[3]!.toUpperCase(),
        }) as never,
        nessunParametro
      );
    const prima = await usa();
    expect(prima.status).toBe(200);
    await expect(prima.json()).resolves.toMatchObject({ recoveryCodesLeft: 9 });

    expect(await usaLink(admin.id)).toBe('code');
    expect((await usa()).status).toBe(401);
  });

  it('cannot turn the second step off, and can replace the recovery codes with a code', async () => {
    const admin = await creaAccount('ADMIN');
    const { secret, recoveryCodes } = await primoAccessoAdmin(admin.id);
    const stato = await statoSecondoPasso(
      chiedi('/api/staff/mfa', 'GET') as never,
      nessunParametro
    );
    await expect(stato.json()).resolves.toEqual({
      enabled: true,
      required: true,
      recoveryCodesLeft: 10,
    });
    const off = await disattiva(
      chiedi('/api/staff/mfa', 'DELETE', { code: codice(secret, 30_000) }) as never,
      nessunParametro
    );
    expect(off.status).toBe(403);

    const r = await nuoviCodici(
      chiedi('/api/staff/mfa/recovery-codes', 'POST', {
        code: codice(secret, 30_000),
      }) as never,
      nessunParametro
    );
    expect(r.status).toBe(200);
    const { recoveryCodes: nuovi } = (await r.json()) as { recoveryCodes: string[] };
    expect(nuovi).toHaveLength(10);
    expect(
      await verifySecondStep(admin.id, { recoveryCode: recoveryCodes[0]! })
    ).toBeNull();
    expect(await verifySecondStep(admin.id, { recoveryCode: nuovi[0]! })).toBe(
      'recovery'
    );
  });
});

describe('an organizer', () => {
  it('signs in with the link alone, until turning the second step on', async () => {
    const org = await creaAccount('ORGANIZER');
    expect(await usaLink(org.id)).toBe('done');
    await expect(sessione()).resolves.toMatchObject({
      role: 'organizer',
      accountId: org.id,
    });
    const altraSessione = biscotti.get('admin_session')!;

    const avvio = await avviaSetup(
      chiedi('/api/staff/mfa/setup', 'POST', { via: 'account' }) as never,
      nessunParametro
    );
    const { secret } = (await avvio.json()) as { secret: string };
    const conferma = await confermaSetup(
      chiedi('/api/staff/mfa/setup', 'PUT', { code: codice(secret), via: 'account' }) as never,
      nessunParametro
    );
    expect(conferma.status).toBe(200);
    prendiCookie(conferma);
    await expect(sessione()).resolves.toMatchObject({ accountId: org.id });

    // A session opened without the second step no longer holds.
    biscotti.set('admin_session', altraSessione);
    await expect(sessione()).resolves.toBeNull();

    expect(await usaLink(org.id)).toBe('code');
  });

  it('turns it off with a code, which closes the other sessions', async () => {
    const org = await creaAccount('ORGANIZER');
    await usaLink(org.id);
    const { secret } = (await (
      await avviaSetup(chiedi('/api/staff/mfa/setup', 'POST', { via: 'account' }) as never, nessunParametro)
    ).json()) as { secret: string };
    prendiCookie(
      await confermaSetup(
        chiedi('/api/staff/mfa/setup', 'PUT', { code: codice(secret), via: 'account' }) as never,
        nessunParametro
      )
    );
    const altraSessione = biscotti.get('admin_session')!;

    const off = await disattiva(
      chiedi('/api/staff/mfa', 'DELETE', { code: codice(secret, 30_000) }) as never,
      nessunParametro
    );
    expect(off.status).toBe(200);
    prendiCookie(off);
    await expect(sessione()).resolves.toMatchObject({ accountId: org.id });
    biscotti.set('admin_session', altraSessione);
    await expect(sessione()).resolves.toBeNull();
    expect(await usaLink(org.id)).toBe('done');
  });
});

describe('closing sessions', () => {
  it('an administrator resets the second step of another account, and its sessions close', async () => {
    const persa = await creaAccount('ADMIN');
    await primoAccessoAdmin(persa.id);
    const sessionePersa = biscotti.get('admin_session')!;

    const admin = await entraCome('ADMIN');
    const contesto = (id: string) => ({ params: Promise.resolve({ id }) });
    expect(
      (
        await azzera(
          chiedi(`/api/admin/organizers/${admin.id}/mfa-reset`) as never,
          contesto(admin.id)
        )
      ).status
    ).toBe(403);
    const r = await azzera(
      chiedi(`/api/admin/organizers/${persa.id}/mfa-reset`) as never,
      contesto(persa.id)
    );
    expect(r.status).toBe(200);

    const riga = await prisma.staffAccount.findUniqueOrThrow({ where: { id: persa.id } });
    expect(riga).toMatchObject({
      totpSecret: null,
      totpEnabledAt: null,
      recoveryCodeHashes: [],
    });
    expect(
      await prisma.adminAuditLog.count({
        where: { action: 'STAFF_MFA_RESET', target: persa.id },
      })
    ).toBe(1);

    biscotti.set('admin_session', sessionePersa);
    await expect(sessione()).resolves.toBeNull();
    expect(await usaLink(persa.id)).toBe('setup');
  });

  it('a change of role or a deactivation closes the sessions of the account', async () => {
    const org = await creaAccount('ORGANIZER');
    await usaLink(org.id);
    const sessioneOrg = biscotti.get('admin_session')!;

    await entraCome('ADMIN');
    const contesto = { params: Promise.resolve({ id: org.id }) };
    const r = await modificaAccount(
      chiedi(`/api/admin/organizers/${org.id}`, 'PATCH', { role: 'ADMIN' }) as never,
      contesto
    );
    expect(r.status).toBe(200);

    biscotti.set('admin_session', sessioneOrg);
    await expect(sessione()).resolves.toBeNull();
    // Promoted: the next sign-in asks for the setup.
    expect(await usaLink(org.id)).toBe('setup');

    const altro = await creaAccount('ORGANIZER');
    await usaLink(altro.id);
    const sessioneAltro = biscotti.get('admin_session')!;
    await entraCome('ADMIN');
    await modificaAccount(
      chiedi(`/api/admin/organizers/${altro.id}`, 'PATCH', { active: false }) as never,
      { params: Promise.resolve({ id: altro.id }) }
    );
    await prisma.staffAccount.update({ where: { id: altro.id }, data: { active: true } });
    biscotti.set('admin_session', sessioneAltro);
    await expect(sessione()).resolves.toBeNull();
  });
});
