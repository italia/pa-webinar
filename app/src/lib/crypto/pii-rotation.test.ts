// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ queryRaw: vi.fn(), executeRaw: vi.fn() }));
vi.mock('@/lib/db', () => ({
  prisma: { $queryRaw: db.queryRaw, $executeRaw: db.executeRaw },
}));
vi.mock('./pii', () => ({
  hasPreviousPiiKey: () => true,
  reencryptWithCurrentKey: (value: string) => (value === 'old' ? 'new' : null),
}));

import { groupsBySize, parseCursor, reencryptPersonalData } from './pii-rotation';

const MiB = 1024 * 1024;

const key = (n: number) => [`0000000${n}-0000-4000-8000-000000000000`];
const cursor = (column: string, after: string[]) =>
  `${column}:${Buffer.from(JSON.stringify(after)).toString('base64url')}`;

describe('groupsBySize', () => {
  it('fetches small values together and large ones apart, as runs of keys', () => {
    const rows = [
      { key: key(1), size: 100 },
      { key: key(2), size: 200 },
      { key: key(3), size: 11 * MiB },
      { key: key(4), size: 11 * MiB },
      { key: key(5), size: 40 * MiB },
      { key: key(6), size: 50 },
    ];
    expect(groupsBySize(rows)).toEqual([
      { first: key(1), last: key(3) },
      { first: key(4), last: key(4) },
      { first: key(5), last: key(5) },
      { first: key(6), last: key(6) },
    ]);
  });

  it('gives nothing for no rows', () => {
    expect(groupsBySize([])).toEqual([]);
  });
});

describe('parseCursor', () => {
  it('reads the cursor it writes, an empty key included', () => {
    expect(parseCursor(cursor('registrations.email', key(1)))).toEqual({
      column: 'registrations.email',
      after: key(1),
    });
    expect(parseCursor(cursor('registrations.email', []))).toEqual({
      column: 'registrations.email',
      after: [],
    });
  });

  it('refuses anything else', () => {
    for (const bad of [
      null,
      '',
      'registrations:1',
      'a.b',
      'a.b:256',
      'a"b.c:W10',
      `a.b:${Buffer.from('{"x":1}').toString('base64url')}`,
      `a.b:${Buffer.from('[1]').toString('base64url')}`,
      `a.b:${Buffer.from('["x"]').toString('base64url')};drop`,
    ]) {
      expect(parseCursor(bad)).toBeNull();
    }
  });
});

describe('reencryptPersonalData', () => {
  // One text column of a table keyed by uuid: one batch of two rows of
  // 10 MiB, so two fetch groups, then an empty batch.
  let fetches = 0;
  beforeEach(() => {
    fetches = 0;
    db.queryRaw.mockReset();
    db.executeRaw.mockReset();
    db.queryRaw.mockImplementation((strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('information_schema')) {
        return [
          {
            table_name: 'notes',
            column_name: 'body',
            data_type: 'text',
            key: [{ name: 'id', type: 'uuid' }],
          },
          { table_name: 'loose', column_name: 'body', data_type: 'text', key: null },
        ];
      }
      if (sql.includes('LIMIT')) {
        return sql.includes('WHERE')
          ? []
          : [
              { key: key(1), candidate: true, size: 10 * MiB },
              { key: key(2), candidate: true, size: 10 * MiB },
              { key: key(3), candidate: false, size: 10 },
            ];
      }
      fetches += 1;
      return [{ key: key(fetches), value: 'old' }];
    });
  });

  it('counts a value the portal changed before the write as skipped', async () => {
    db.executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const result = await reencryptPersonalData();
    expect(result).toMatchObject({
      complete: true,
      next: null,
      reencrypted: 1,
      skipped: 1,
      columns: { 'notes.body': 1 },
      unscanned: ['loose'],
    });
  });

  it('stops between fetch groups when the budget runs out, after the last key handled', async () => {
    let clock = 0;
    db.executeRaw.mockImplementation(async () => {
      clock = 5_000;
      return 1;
    });
    const result = await reencryptPersonalData({ budgetMs: 1_000, now: () => clock });
    expect(result).toMatchObject({ complete: false, reencrypted: 1 });
    expect(parseCursor(result.next)).toEqual({ column: 'notes.body', after: key(1) });
    expect(db.executeRaw).toHaveBeenCalledTimes(1);
  });
});
