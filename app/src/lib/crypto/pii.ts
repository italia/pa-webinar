// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

/**
 * True for the development placeholders shipped in the (now public)
 * `.env.example` / `docker-compose.yml`, and for any key of the same shape.
 * Encrypting PII with a value that is public in the repo gives no
 * confidentiality, so in production we fail closed — the same stance
 * `APP_SECRET` already takes.
 *
 * The test is GENERIC on purpose: every such placeholder is a short block
 * repeated to length (`c0ffee00`×8, `0123456789abcdef`×4, `0`×64), while a key
 * from `openssl rand -hex 32` has no short period. Matching the literal strings
 * instead would silently stop protecting the moment the example file changes —
 * which is exactly what happened once already.
 */
function isPlaceholderKey(hex: string): boolean {
  const k = hex.toLowerCase();
  for (let period = 1; period <= 16; period++) {
    if (k.length % period !== 0) continue;
    const block = k.slice(0, period);
    if (k === block.repeat(k.length / period)) return true;
  }
  return false;
}

/**
 * Misconfiguration, not a decryption failure. It is a distinct class because
 * the `tryDecrypt*` helpers swallow decrypt errors by design (legacy plaintext
 * rows) — swallowing THIS one would render PII as raw base64 in the admin
 * lists and GDPR exports instead of surfacing the bad key.
 */
export class PiiKeyError extends Error {}

/**
 * The local stack (`docker compose up`) runs the production image, which bakes
 * `NODE_ENV=production`, with the dummy key from `docker-compose.yml` — so the
 * guard below would fail-close on every write. This escape hatch is set THERE
 * and nowhere else: `.env.example` deliberately does not carry it, so a real
 * deployment that copies the template still gets the guard.
 */
function insecureKeyAllowed(): boolean {
  return process.env.ALLOW_INSECURE_PII_KEY === 'true';
}

function parseKey(name: string, value: string | undefined): Buffer {
  // A Secret loaded from a file often ends with a newline.
  const hex = value?.trim();
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new PiiKeyError(`${name} must be a 64-char hex string (32 bytes)`);
  }
  if (
    process.env.NODE_ENV === 'production' &&
    isPlaceholderKey(hex) &&
    !insecureKeyAllowed()
  ) {
    throw new PiiKeyError(
      `${name} is a public placeholder key (a short block repeated); ` +
        'generate a real one with `openssl rand -hex 32`. ' +
        'For the local docker-compose stack set ALLOW_INSECURE_PII_KEY=true.',
    );
  }
  return Buffer.from(hex, 'hex');
}

function getKey(): Buffer {
  return parseKey('PII_ENCRYPTION_KEY', process.env.PII_ENCRYPTION_KEY);
}

/**
 * A second key the portal reads with and never writes with. During a
 * rotation it holds first the next key, so that every replica can read what
 * the replicas already on the new key write, and then the old one, while the
 * stored values are encrypted again (`lib/crypto/pii-rotation.ts`). Unset,
 * or equal to the current key, means there is none.
 */
function getPreviousKey(): Buffer | null {
  const value = process.env.PII_ENCRYPTION_KEY_PREVIOUS;
  if (!value?.trim()) return null;
  const previous = parseKey('PII_ENCRYPTION_KEY_PREVIOUS', value);
  return previous.equals(getKey()) ? null : previous;
}

/**
 * The second key: `unset`, `set`, or `same` as the current key, which is
 * ignored for reading but is a mistake during a rotation (step 3 not done).
 */
export function previousPiiKeyState(): 'unset' | 'same' | 'set' {
  const value = process.env.PII_ENCRYPTION_KEY_PREVIOUS;
  if (!value?.trim()) return 'unset';
  return getPreviousKey() === null ? 'same' : 'set';
}

/** True when a second key is configured for a rotation in progress. */
export function hasPreviousPiiKey(): boolean {
  return getPreviousKey() !== null;
}

/**
 * Encrypt PII with AES-256-GCM.
 * Output format: base64(iv + authTag + ciphertext)
 */
export function encryptPII(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([iv, authTag, encrypted]).toString('base64');
}

function decryptWith(key: Buffer, buf: Buffer): string {
  const iv = buf.subarray(0, IV_LENGTH);
  const authTag = buf.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const encrypted = buf.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);

  return Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * Decrypt PII encrypted with encryptPII, with the current key or, during a
 * rotation, with `PII_ENCRYPTION_KEY_PREVIOUS`. The value carries no key
 * identifier: the GCM tag tells the keys apart, since a wrong key fails its
 * check. Keeping the format unchanged lets a release that does not know about
 * rotation read every value written with the current key.
 */
export function decryptPII(ciphertext: string): string {
  const key = getKey();
  const buf = Buffer.from(ciphertext, 'base64');
  try {
    return decryptWith(key, buf);
  } catch (err) {
    const previous = getPreviousKey();
    if (!previous) throw err;
    return decryptWith(previous, buf);
  }
}

/**
 * Decrypt with the current key only: for a ciphertext a caller sends back,
 * which the portal issued itself. During a rotation the second key may be
 * the leaked one, and its holder could forge such values.
 */
export function decryptPIIWithCurrentKey(ciphertext: string): string {
  return decryptWith(getKey(), Buffer.from(ciphertext, 'base64'));
}

/**
 * The value encrypted again with the current key, when it decrypts only with
 * the previous one; `null` for a value of the current key, plaintext, or
 * anything neither key opens.
 */
export function reencryptWithCurrentKey(value: string): string | null {
  const previous = getPreviousKey();
  if (!previous) return null;
  const buf = Buffer.from(value, 'base64');
  // An empty string encrypts to the IV and the tag alone.
  if (buf.length < IV_LENGTH + AUTH_TAG_LENGTH) return null;
  try {
    decryptWith(getKey(), buf);
    return null;
  } catch {
    // Not the current key: try the previous one.
  }
  let plaintext: string;
  try {
    plaintext = decryptWith(previous, buf);
  } catch {
    return null;
  }
  return encryptPII(plaintext);
}

/**
 * Try to decrypt a PII column that may hold either ciphertext (new
 * rows) or legacy plaintext (rows written before encryption was
 * enabled). On any decryption failure — wrong size, bad auth tag, not
 * base64 — return the input untouched so callers see the original
 * plaintext.
 *
 * Detection heuristic: legitimate ciphertext from encryptPII is at
 * least IV (12) + tag (16) + 1 byte ciphertext = 29 bytes ≈ 40 chars
 * base64. Email addresses are usually shorter and contain '@', so we
 * short-circuit on them — saves a noisy decrypt failure per read.
 */
export function tryDecryptPII(value: string | null | undefined): string | null {
  if (value == null) return null;
  if (value.length < 40 || value.includes('@')) return value;
  try {
    return decryptPII(value);
  } catch (err) {
    // Una chiave sbagliata NON è una riga legacy in chiaro: inghiottirla
    // mostrerebbe base64 grezzo al posto di nomi ed email (liste admin,
    // export GDPR). Si propaga.
    if (err instanceof PiiKeyError) throw err;
    return value;
  }
}

/**
 * Encrypt a value when non-empty, otherwise pass through. Convenience
 * for write paths that previously stored plaintext into a nullable
 * column.
 */
export function encryptPIIOrNull(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return encryptPII(trimmed);
}

/**
 * Encrypt an arbitrary JSON-serialisable value, returning a wrapper
 * object suitable for storage in a JSONB column that previously held
 * the plaintext shape. The wrapper has a single `enc` key holding the
 * base64 ciphertext produced by `encryptPII`.
 *
 * Storing a wrapper object (instead of replacing the column type) lets
 * legacy readers detect "this is not the legacy shape" via a simple
 * `Array.isArray(value) === false` check and fall through to the
 * dual-read path (`tryDecryptJSON`).
 */
export function encryptJSON(value: unknown): { enc: string } {
  return { enc: encryptPII(JSON.stringify(value)) };
}

/**
 * Inverse of `encryptJSON`. Accepts either:
 *   - a `{ enc: "<ciphertext>" }` wrapper produced by `encryptJSON`
 *     → decrypts and JSON.parses the payload.
 *   - any other shape (legacy plaintext row, e.g. an array)
 *     → returns it untouched.
 *   - `null` / `undefined` → returns the fallback (default `null`).
 *
 * Errors during decryption or JSON.parse fall back to returning the
 * original input, mirroring `tryDecryptPII`'s "be lenient on read"
 * contract so a single bad row never breaks the admin list.
 */
export function tryDecryptJSON<T = unknown>(
  stored: unknown,
  fallback: T | null = null,
): T | null {
  if (stored == null) return fallback;
  if (
    typeof stored === 'object' &&
    stored !== null &&
    !Array.isArray(stored) &&
    'enc' in (stored as Record<string, unknown>) &&
    typeof (stored as { enc: unknown }).enc === 'string'
  ) {
    try {
      const plaintext = decryptPII((stored as { enc: string }).enc);
      return JSON.parse(plaintext) as T;
    } catch (err) {
      if (err instanceof PiiKeyError) throw err; // configurazione, non riga legacy
      return stored as T;
    }
  }
  return stored as T;
}

/**
 * HMAC-SHA-256 hash of an email (lowercased, trimmed) for deduplication.
 * Uses APP_SECRET as HMAC key to prevent rainbow table attacks.
 * Falls back to plain SHA-256 only if APP_SECRET is not set (dev mode).
 */
export function hashEmail(email: string): string {
  const normalized = email.toLowerCase().trim();
  const secret = process.env.APP_SECRET;
  if (secret) {
    return createHmac('sha256', secret)
      .update(normalized)
      .digest('hex');
  }
  return createHash('sha256')
    .update(normalized)
    .digest('hex');
}
