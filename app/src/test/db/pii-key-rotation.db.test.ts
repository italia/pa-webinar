// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * A rotation of the personal-data key on a real database: after the key
 * changes, the sweep encrypts again what only the previous key opens, in text
 * columns and in the `{ enc }` wrapper of JSON columns, and leaves everything
 * else as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { decryptPII, encryptJSON, encryptPII, tryDecryptJSON } from '@/lib/crypto/pii';
import { reencryptPersonalData } from '@/lib/crypto/pii-rotation';
import { prisma } from '@/lib/db';

import { creaEvento, creaIscrizione, svuotaDatabase } from './fixtures';

const OLD_KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f91';
const NEW_KEY = '9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a1';

function setKeys(current: string, previous?: string) {
  vi.stubEnv('PII_ENCRYPTION_KEY', current);
  vi.stubEnv('PII_ENCRYPTION_KEY_PREVIOUS', previous ?? '');
}

async function outbox(
  to: string,
  extra: { attachments?: object; text?: string | null } = {}
) {
  return prisma.emailOutbox.create({
    data: {
      toAddress: encryptPII(to),
      subject: 'Subject',
      html: encryptPII('<p>Body</p>'),
      text: extra.text,
      attachments: extra.attachments,
      nextAttemptAt: new Date(Date.now() + 3_600_000),
    },
  });
}

beforeEach(async () => {
  await svuotaDatabase();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('reencryptPersonalData', () => {
  it('encrypts again what only the previous key opens, and nothing else', async () => {
    setKeys(OLD_KEY);
    const old = await outbox('maria@example.org', {
      attachments: encryptJSON({ attachments: [], calendarInvite: 'BEGIN:VCALENDAR' }),
      // The encryption of an empty string: the IV and the tag alone.
      text: encryptPII(''),
    });
    setKeys(NEW_KEY);
    const current = await outbox('luca@example.org', { text: 'a'.repeat(64) });
    const currentRow = await prisma.emailOutbox.findUniqueOrThrow({
      where: { id: current.id },
    });

    setKeys(NEW_KEY, OLD_KEY);
    const first = await reencryptPersonalData();
    expect(first).toMatchObject({
      previousKey: true,
      complete: true,
      next: null,
      reencrypted: 4,
    });
    expect(first.columns).toEqual({
      'email_outbox.attachments': 1,
      'email_outbox.html': 1,
      'email_outbox.text': 1,
      'email_outbox.to_address': 1,
    });

    // The previous key is no longer needed to read anything.
    setKeys(NEW_KEY);
    const after = await prisma.emailOutbox.findUniqueOrThrow({ where: { id: old.id } });
    expect(decryptPII(after.toAddress)).toBe('maria@example.org');
    expect(decryptPII(after.html)).toBe('<p>Body</p>');
    expect(decryptPII(after.text!)).toBe('');
    expect(tryDecryptJSON(after.attachments)).toEqual({
      attachments: [],
      calendarInvite: 'BEGIN:VCALENDAR',
    });
    // The row of the current key, and a value that only looks like base64, are untouched.
    expect(
      await prisma.emailOutbox.findUniqueOrThrow({ where: { id: current.id } })
    ).toEqual(currentRow);

    setKeys(NEW_KEY, OLD_KEY);
    expect(await reencryptPersonalData()).toMatchObject({
      complete: true,
      reencrypted: 0,
    });
  });

  it('reads nothing without a previous key', async () => {
    setKeys(OLD_KEY);
    await outbox('maria@example.org');
    setKeys(NEW_KEY);
    expect(await reencryptPersonalData()).toEqual({
      previousKey: false,
      complete: false,
      next: null,
      reencrypted: 0,
      skipped: 0,
      columns: {},
      unscanned: [],
    });
  });

  it('stops when the time budget runs out, and the next call resumes where it stopped', async () => {
    setKeys(OLD_KEY);
    await outbox('maria@example.org');
    await outbox('luca@example.org');
    setKeys(NEW_KEY, OLD_KEY);
    // A clock that runs out after a few batches of one row each, so calls
    // stop inside the tables as well as between them.
    const budgeted = (from: string | null) => {
      let t = 0;
      return reencryptPersonalData({
        budgetMs: 5,
        now: () => (t += 1),
        from,
        batchRows: 1,
      });
    };
    let from: string | null = null;
    let total = 0;
    let calls = 0;
    do {
      const r = await budgeted(from);
      total += r.reencrypted;
      from = r.next;
      calls += 1;
      expect(r.complete).toBe(from === null);
    } while (from !== null && calls < 5000);
    expect(calls).toBeGreaterThan(2);
    expect(total).toBe(4);
    expect(await reencryptPersonalData()).toMatchObject({
      complete: true,
      reencrypted: 0,
    });
  }, 60_000);

  it('starts over on a cursor whose column no longer exists', async () => {
    setKeys(OLD_KEY);
    await outbox('maria@example.org');
    setKeys(NEW_KEY, OLD_KEY);
    const from = `no_such_table.col:${Buffer.from('[]').toString('base64url')}`;
    expect(await reencryptPersonalData({ from })).toMatchObject({
      complete: true,
      reencrypted: 2,
    });
  });

  it('finds a row the portal updates in the middle of a pass', async () => {
    setKeys(OLD_KEY);
    const rows = [];
    for (const to of ['a@example.org', 'b@example.org', 'c@example.org']) {
      rows.push(await outbox(to));
    }
    setKeys(NEW_KEY, OLD_KEY);
    let from: string | null = null;
    let total = 0;
    let calls = 0;
    do {
      let t = 0;
      const r = await reencryptPersonalData({
        budgetMs: 5,
        now: () => (t += 1),
        from,
        batchRows: 1,
      });
      total += r.reencrypted;
      from = r.next;
      calls += 1;
      // Every row is rewritten on disk between the calls, as the portal does
      // when it records an attempt: its key stays, its place changes.
      await prisma.emailOutbox.updateMany({ data: { attempts: { increment: 1 } } });
    } while (from !== null && calls < 5000);
    expect(total).toBe(6);
    for (const row of rows) {
      const after = await prisma.emailOutbox.findUniqueOrThrow({ where: { id: row.id } });
      setKeys(NEW_KEY);
      expect(decryptPII(after.toAddress)).toMatch(/@example\.org$/);
      setKeys(NEW_KEY, OLD_KEY);
    }
  }, 60_000);

  it('walks every table one row per batch, whatever the type of its key', async () => {
    setKeys(OLD_KEY);
    await prisma.siteSetting.create({ data: { id: 'singleton' } });
    const event = await creaEvento();
    await creaIscrizione(event.id);
    await creaIscrizione(event.id);
    await outbox('maria@example.org');
    const tag = await prisma.tag.create({ data: { slug: 'tag-a', name: { it: 'A' } } });
    await prisma.eventTagLink.create({ data: { eventId: event.id, tagId: tag.id } });
    setKeys(NEW_KEY, OLD_KEY);
    const first = await reencryptPersonalData({ batchRows: 1 });
    expect(first).toMatchObject({
      complete: true,
      next: null,
      skipped: 0,
      unscanned: [],
    });
    expect(first.reencrypted).toBeGreaterThan(2);
    expect(await reencryptPersonalData({ batchRows: 1 })).toMatchObject({
      complete: true,
      reencrypted: 0,
      skipped: 0,
    });
  }, 60_000);
});
