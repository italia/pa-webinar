// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The code of the administration a staff account belongs to (IPA), on a real
 * database: written at creation, changed and cleared by an administrator,
 * shown in the list, refused when it is not letters, digits and underscores.
 */
import { describe, expect, it, beforeEach } from 'vitest';

import { PATCH as editAccount } from '@/app/api/admin/organizers/[id]/route';
import { GET as list, POST as create } from '@/app/api/admin/organizers/route';
import { prisma } from '@/lib/db';

import { entraCome, esci, richiesta, svuotaDatabase } from './fixtures';

const noParams = { params: Promise.resolve({}) };

async function createAccount(body: Record<string, unknown>) {
  return create(
    richiesta('/api/admin/organizers', 'POST', {
      name: 'Persona dello staff',
      email: `persona-${Math.random().toString(36).slice(2)}@example.org`,
      invite: false,
      ...body,
    }) as never,
    noParams as never
  );
}

const edit = (id: string, body: Record<string, unknown>) =>
  editAccount(richiesta(`/api/admin/organizers/${id}`, 'PATCH', body) as never, {
    params: Promise.resolve({ id }),
  });

const stored = async (id: string) =>
  (
    await prisma.staffAccount.findUniqueOrThrow({
      where: { id },
      select: { ipaCode: true },
    })
  ).ipaCode;

beforeEach(async () => {
  await svuotaDatabase();
});

describe('IPA code of a staff account', () => {
  it('is written at creation, shown in the list, changed and cleared', async () => {
    await entraCome('ADMIN');
    const res = await createAccount({ ipaCode: ' c_h501 ' });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(await stored(id)).toBe('c_h501');

    const rows = (await (
      await list(richiesta('/api/admin/organizers') as never, noParams as never)
    ).json()) as {
      rows: { id: string; ipaCode: string | null }[];
    };
    expect(rows.rows.find((r) => r.id === id)?.ipaCode).toBe('c_h501');

    expect((await edit(id, { ipaCode: 'pcm' })).status).toBe(200);
    expect(await stored(id)).toBe('pcm');
    expect((await edit(id, { ipaCode: '' })).status).toBe(200);
    expect(await stored(id)).toBeNull();
    // A change of something else leaves it as it is.
    await edit(id, { ipaCode: 'pcm' });
    expect((await edit(id, { name: 'Altro nome' })).status).toBe(200);
    expect(await stored(id)).toBe('pcm');
  });

  it('without one the account has none; a wrong format is refused', async () => {
    await entraCome('ADMIN');
    const { id } = (await (await createAccount({})).json()) as { id: string };
    expect(await stored(id)).toBeNull();

    for (const ipaCode of ['c-h501', 'ente con spazi', 'x'.repeat(21), 'ä_1']) {
      expect((await createAccount({ ipaCode })).status, ipaCode).toBe(422);
      expect((await edit(id, { ipaCode })).status, ipaCode).toBe(422);
    }
    expect(await stored(id)).toBeNull();
  });

  it('only an administrator writes it', async () => {
    await entraCome('ADMIN');
    const { id } = (await (await createAccount({})).json()) as { id: string };
    esci();
    await entraCome('ORGANIZER');
    expect((await edit(id, { ipaCode: 'pcm' })).status).toBe(401);
    expect(await stored(id)).toBeNull();
  });
});
