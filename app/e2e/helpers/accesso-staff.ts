// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { randomUUID } from 'crypto';

import { expect, type APIRequestContext, type APIResponse } from '@playwright/test';

import { base32Decode, totp } from '../../src/lib/auth/totp';

import { linkDallaCasella } from './casella';

/**
 * Un account nominale dello staff, usato come lo usa una persona: lo crea la
 * sessione della chiave dell'istanza, il link di accesso arriva per email e lo
 * si consuma come fa la pagina del link.
 *
 * Serve dove la chiave dell'istanza non basta: la sessione della chiave non ha
 * una persona dietro, e il contenuto di una registrazione e' di chi organizza
 * l'evento (ADR-021). Gli eventi creati con la sessione dell'account sono suoi.
 */
export interface AccountStaff {
  id: string;
  email: string;
}

/** Crea l'account, con la sessione della chiave dell'istanza che `admin` porta. */
export async function creaAccountStaff(
  admin: APIRequestContext,
  ruolo: 'ADMIN' | 'ORGANIZER'
): Promise<AccountStaff> {
  const email = `e2e-staff-${randomUUID()}@example.com`;
  const res = await admin.post('/api/admin/organizers', {
    data: { name: 'Staff E2E', email, role: ruolo, invite: true, locale: 'it' },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { id, invited } = (await res.json()) as { id: string; invited: boolean };
  expect(invited, 'link di accesso non accodato').toBe(true);
  return { id, email };
}

/**
 * Signs in with the link sent to the account's address, as the link page
 * does: an administrator, the first time, also sets up the authenticator app,
 * with a code computed here from the secret it receives (ADR-024). The
 * session stays in the cookies of `request`, in place of the one there was.
 * The answer is that of the step that opened the session.
 */
export async function accediConLink(
  request: APIRequestContext,
  account: AccountStaff
): Promise<APIResponse> {
  const link = await linkDallaCasella(request, account.email);
  const token = new URL(link).searchParams.get('t');
  expect(token, `link senza token: ${link}`).toBeTruthy();
  const verify = await request.post('/api/staff/login-link/verify', { data: { token } });
  if (!verify.ok()) return verify;
  const { next } = (await verify.json()) as { next: 'done' | 'setup' | 'code' };
  if (next === 'done') return verify;
  // A new account has no app yet: the code step would need one.
  expect(next, 'second step of a new account').toBe('setup');
  const setup = await request.post('/api/staff/mfa/setup', { data: { via: 'sign-in' } });
  expect(setup.status(), await setup.text()).toBe(200);
  const { secret } = (await setup.json()) as { secret: string };
  const key = base32Decode(secret);
  expect(key, 'secret not in base32').toBeTruthy();
  return request.put('/api/staff/mfa/setup', {
    data: { code: totp(key!, Date.now()), via: 'sign-in' },
  });
}

/**
 * Elimina l'account con la sessione della chiave dell'istanza. I suoi eventi
 * vanno eliminati prima: l'eliminazione dell'account cambia i loro link da
 * moderatore.
 */
export function eliminaAccountStaff(
  admin: APIRequestContext,
  account: AccountStaff
): Promise<APIResponse> {
  return admin.delete(`/api/admin/organizers/${account.id}`);
}
