// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db';

import { hasPreviousPiiKey, reencryptWithCurrentKey } from './pii';

/**
 * Encrypts again with the current `PII_ENCRYPTION_KEY` every stored value that
 * only `PII_ENCRYPTION_KEY_PREVIOUS` opens.
 *
 * It reads the columns from the database catalog instead of a list kept by
 * hand, so a column added later is not forgotten: every text column whose
 * value looks like a ciphertext (base64, at least as long as the encryption of
 * an empty string), and every JSON column holding the `{ "enc": … }` wrapper of
 * `encryptJSON`. A value that neither key opens is left alone: the GCM tag
 * makes a wrong match impossible in practice.
 *
 * Each table is walked in the order of its primary key, a batch of rows at a
 * time, through the primary key index. A row keeps its key when the portal
 * updates it, so the walk meets every row that exists when the pass starts,
 * wherever the update puts it on disk. Within a batch, the candidate rows are
 * listed first with the size of their value, and the values are then fetched
 * in groups of bounded size, so a column of large transcripts never loads
 * more than `FETCH_BYTES` at a time. Each update is conditional on the value
 * it read: a write of the portal in the meantime wins, is counted in
 * `skipped`, and the next pass finds the row.
 *
 * A call stops when its time budget runs out and returns a cursor (`next`):
 * the column and the last primary key it handled. The following call resumes
 * there. `next: null` means the pass reached the end of the last column. A
 * pass that encrypts nothing again and skips nothing proves that no row
 * present when it started needs the previous key, and rows written since
 * then use the current key.
 */

/** Tables with nothing written by `encryptPII`. */
const SKIPPED_TABLES = new Set(['_prisma_migrations']);

/** Characters at the start of any `encryptPII` output that are surely base64. */
const CIPHERTEXT_PREFIX = 36;

/** Rows listed per query, in primary key order. */
const BATCH_ROWS = 1000;

/** Upper bound of the values fetched in one query, in bytes. */
const FETCH_BYTES = 16 * 1024 * 1024;

/** Primary key types whose values the cursor can carry, with their shape. */
const KEY_SHAPES: { type: RegExp; value: RegExp }[] = [
  {
    type: /^uuid$/,
    value: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  },
  { type: /^(text|character varying(\(\d+\))?)$/, value: /^[\x20-\x7e]{1,200}$/ },
  { type: /^(integer|bigint|smallint)$/, value: /^-?\d{1,19}$/ },
];

interface KeyPart {
  name: string;
  type: string;
}

interface Column {
  table: string;
  column: string;
  json: boolean;
  key: KeyPart[];
}

export interface ReencryptResult {
  /** False when no previous key is configured: nothing was read. */
  previousKey: boolean;
  /** True when this call reached the end of the last column. */
  complete: boolean;
  /** Where the next call resumes, or null at the end of the pass. */
  next: string | null;
  /** Values encrypted again with the current key, in this call. */
  reencrypted: number;
  /**
   * Values of the previous key that the portal changed between the read and
   * the write, in this call: left for the next pass.
   */
  skipped: number;
  /** Per table and column, the values encrypted again in this call. */
  columns: Record<string, number>;
  /**
   * Tables with a candidate column that the pass cannot walk, because they
   * have no primary key or one of a type the cursor does not carry.
   */
  unscanned: string[];
}

function ident(name: string): Prisma.Sql {
  return Prisma.raw(`"${name.replace(/"/g, '""')}"`);
}

function columnName(col: Column): string {
  return `${col.table}.${col.column}`;
}

/**
 * `table.column:<base64url of the JSON array of the last key handled>`, as
 * returned in `next`; an empty array means the column from its start.
 */
function formatCursor(col: Column, key: string[]): string {
  return `${columnName(col)}:${Buffer.from(JSON.stringify(key)).toString('base64url')}`;
}

/** The column and the last key of a cursor. Null for anything else. */
export function parseCursor(
  value: string | null
): { column: string; after: string[] } | null {
  const m = value?.match(/^([A-Za-z0-9_]+\.[A-Za-z0-9_]+):([A-Za-z0-9_-]{1,2048})$/);
  if (!m) return null;
  try {
    const after: unknown = JSON.parse(Buffer.from(m[2]!, 'base64url').toString('utf8'));
    if (
      !Array.isArray(after) ||
      after.length > 8 ||
      !after.every((v) => typeof v === 'string')
    ) {
      return null;
    }
    return { column: m[1]!, after: after as string[] };
  } catch {
    return null;
  }
}

function keyIsWalkable(key: KeyPart[]): boolean {
  return key.length > 0 && key.every((k) => KEY_SHAPES.some((s) => s.type.test(k.type)));
}

/** True when the values have the shape of the key's types, so they can be cast. */
function fitsKey(key: KeyPart[], values: string[]): boolean {
  return (
    values.length === key.length &&
    key.every((k, i) => {
      const shape = KEY_SHAPES.find((s) => s.type.test(k.type));
      return shape !== undefined && shape.value.test(values[i]!);
    })
  );
}

async function candidateColumns(): Promise<{ columns: Column[]; unscanned: string[] }> {
  const rows = await prisma.$queryRaw<
    {
      table_name: string;
      column_name: string;
      data_type: string;
      key: KeyPart[] | null;
    }[]
  >`
    SELECT c.table_name, c.column_name, c.data_type,
      (SELECT json_agg(json_build_object(
                'name', a.attname,
                'type', format_type(a.atttypid, a.atttypmod)) ORDER BY k.ord)
       FROM pg_index i
       CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
       WHERE i.indrelid = format('%I.%I', c.table_schema, c.table_name)::regclass
         AND i.indisprimary) AS key
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = current_schema()
      AND t.table_type = 'BASE TABLE'
      AND c.data_type IN ('text', 'character varying', 'jsonb', 'json')
    ORDER BY c.table_name, c.column_name`;
  const columns: Column[] = [];
  const unscanned = new Set<string>();
  for (const r of rows) {
    if (SKIPPED_TABLES.has(r.table_name)) continue;
    const key = r.key ?? [];
    if (!keyIsWalkable(key)) {
      unscanned.add(r.table_name);
      continue;
    }
    columns.push({
      table: r.table_name,
      column: r.column_name,
      json: r.data_type === 'jsonb' || r.data_type === 'json',
      key,
    });
  }
  return { columns, unscanned: [...unscanned] };
}

/** The value of a column as text: the column itself, or the `enc` of the wrapper. */
function valueOf(col: Column): Prisma.Sql {
  const c = ident(col.column);
  return col.json ? Prisma.sql`(${c}::jsonb ->> 'enc')` : Prisma.sql`${c}::text`;
}

/**
 * Whether the value may be a ciphertext. For text, only the first characters
 * are read, which PostgreSQL can do without loading a large value whole; the
 * decryption decides the rest.
 */
function isCandidate(col: Column): Prisma.Sql {
  const c = ident(col.column);
  if (col.json) {
    return Prisma.sql`(jsonb_typeof(${c}::jsonb) = 'object'
      AND jsonb_typeof(${c}::jsonb -> 'enc') = 'string')`;
  }
  return Prisma.sql`(octet_length(${c}) >= 40
    AND substr(${c}, 1, ${Prisma.raw(String(CIPHERTEXT_PREFIX))}) ~ '^[A-Za-z0-9+/]+$')`;
}

/**
 * Size of the value without loading it: its stored size, which for a
 * ciphertext (base64 of random bytes) is close to its length.
 */
function sizeOf(col: Column): Prisma.Sql {
  return Prisma.sql`pg_column_size(${ident(col.column)})`;
}

function keyColumns(col: Column): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(col.key.map((k) => ident(k.name)))})`;
}

function keyText(col: Column): Prisma.Sql {
  return Prisma.sql`ARRAY[${Prisma.join(col.key.map((k) => Prisma.sql`${ident(k.name)}::text`))}]`;
}

/** The key values as a row of the key's own types, for comparing in index order. */
function keyValues(col: Column, values: string[]): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(
    col.key.map((k, i) => Prisma.sql`${values[i]!}::${Prisma.raw(k.type)}`)
  )})`;
}

/** The next batch of rows after `after`, in key order, with candidate flag and size. */
async function listBatch(col: Column, after: string[] | null, limit: number) {
  const from = after
    ? Prisma.sql`WHERE ${keyColumns(col)} > ${keyValues(col, after)}`
    : Prisma.empty;
  return prisma.$queryRaw<
    { key: string[]; candidate: boolean | null; size: number | null }[]
  >`
    SELECT ${keyText(col)} AS key, ${isCandidate(col)} AS candidate, ${sizeOf(col)}::int AS size
    FROM ${ident(col.table)}
    ${from}
    ORDER BY ${keyColumns(col)}
    LIMIT ${limit}`;
}

/** The candidate values between two keys, both included, in key order. */
async function fetchValues(col: Column, first: string[], last: string[]) {
  return prisma.$queryRaw<{ key: string[]; value: string | null }[]>`
    SELECT ${keyText(col)} AS key, ${valueOf(col)} AS value
    FROM ${ident(col.table)}
    WHERE ${keyColumns(col)} >= ${keyValues(col, first)}
      AND ${keyColumns(col)} <= ${keyValues(col, last)}
      AND ${isCandidate(col)}
    ORDER BY ${keyColumns(col)}`;
}

async function writeValue(col: Column, key: string[], old: string, next: string) {
  const t = ident(col.table);
  const c = ident(col.column);
  const where = Prisma.sql`${keyColumns(col)} = ${keyValues(col, key)}`;
  if (col.json) {
    return prisma.$executeRaw`
      UPDATE ${t}
      SET ${c} = jsonb_set(${c}::jsonb, '{enc}', to_jsonb(${next}::text))
      WHERE ${where} AND (${c}::jsonb ->> 'enc') = ${old}`;
  }
  return prisma.$executeRaw`
    UPDATE ${t} SET ${c} = ${next}
    WHERE ${where} AND ${c} = ${old}`;
}

/**
 * Runs of rows, in key order, whose values add up to at most `FETCH_BYTES`
 * (one row may exceed it alone): the first and last key of each run.
 */
export function groupsBySize(
  rows: { key: string[]; size: number }[]
): { first: string[]; last: string[] }[] {
  const groups: { first: string[]; last: string[] }[] = [];
  let group: { first: string[]; last: string[] } | null = null;
  let size = 0;
  for (const row of rows) {
    if (group && size + row.size > FETCH_BYTES) {
      groups.push(group);
      group = null;
      size = 0;
    }
    if (group) group.last = row.key;
    else group = { first: row.key, last: row.key };
    size += row.size;
  }
  if (group) groups.push(group);
  return groups;
}

/**
 * One call of a pass, from `from` (a `next` of an earlier call) or from the
 * start, until `budgetMs` runs out or the last column ends.
 */
export async function reencryptPersonalData(
  options: {
    budgetMs?: number;
    now?: () => number;
    from?: string | null;
    /** Rows listed per query; smaller in tests. */
    batchRows?: number;
  } = {}
): Promise<ReencryptResult> {
  const result: ReencryptResult = {
    previousKey: hasPreviousPiiKey(),
    complete: false,
    next: null,
    reencrypted: 0,
    skipped: 0,
    columns: {},
    unscanned: [],
  };
  if (!result.previousKey) return result;
  const now = options.now ?? Date.now;
  const deadline = now() + (options.budgetMs ?? 50_000);
  const cursor = parseCursor(options.from ?? null);
  const batchRows = options.batchRows ?? BATCH_ROWS;

  const { columns, unscanned } = await candidateColumns();
  result.unscanned = unscanned;
  let start = cursor ? columns.findIndex((c) => columnName(c) === cursor.column) : 0;
  // A column that no longer exists: start over, nothing is lost.
  if (start < 0) start = 0;

  for (let i = start; i < columns.length; i++) {
    const col = columns[i]!;
    // A key that no longer has that shape: this column from its start.
    let after =
      i === start && cursor?.column === columnName(col) && fitsKey(col.key, cursor.after)
        ? cursor.after
        : null;
    for (;;) {
      if (now() > deadline) {
        result.next = formatCursor(col, after ?? []);
        return result;
      }
      const rows = await listBatch(col, after, batchRows);
      if (rows.length === 0) break;
      const candidates = rows
        .filter((r) => r.candidate === true)
        .map((r) => ({ key: r.key, size: r.size ?? 0 }));
      const groups = groupsBySize(candidates);
      for (let g = 0; g < groups.length; g++) {
        // Large values make a batch slow: stop between groups too, after the
        // last key handled.
        if (g > 0 && now() > deadline) {
          result.next = formatCursor(col, groups[g - 1]!.last);
          return result;
        }
        const { first, last } = groups[g]!;
        for (const row of await fetchValues(col, first, last)) {
          if (row.value === null) continue;
          const next = reencryptWithCurrentKey(row.value);
          if (next === null) continue;
          if ((await writeValue(col, row.key, row.value, next)) > 0) {
            result.reencrypted += 1;
            const key = columnName(col);
            result.columns[key] = (result.columns[key] ?? 0) + 1;
          } else {
            result.skipped += 1;
          }
        }
      }
      after = rows[rows.length - 1]!.key;
      if (rows.length < batchRows) break;
    }
  }
  result.complete = true;
  return result;
}
