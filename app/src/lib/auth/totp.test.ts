// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it } from 'vitest';

import {
  base32Decode,
  base32Encode,
  hotp,
  newTotpSecret,
  otpauthUri,
  totp,
  totpStep,
  verifyTotp,
} from './totp';

// The SHA-1 key of the test vectors of RFC 4226 and RFC 6238.
const KEY = Buffer.from('12345678901234567890');

describe('HOTP (RFC 4226, appendix D)', () => {
  it('matches the published values', () => {
    const expected = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ];
    expected.forEach((code, i) => expect(hotp(KEY, BigInt(i))).toBe(code));
  });
});

describe('TOTP (RFC 6238, appendix B, SHA-1)', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('at %i s gives %s', (seconds, code) => {
    expect(totp(KEY, seconds * 1000, 8)).toBe(code);
  });
});

describe('verifyTotp', () => {
  const now = 1_765_000_000_000;

  it('accepts the current code and one step either side, returning the step', () => {
    for (const d of [-1, 0, 1]) {
      const code = totp(KEY, now + d * 30_000);
      expect(verifyTotp(KEY, code, now)).toBe(totpStep(now + d * 30_000));
    }
  });

  it('refuses a code two steps away, a malformed code and a used step', () => {
    expect(verifyTotp(KEY, totp(KEY, now - 60_000), now)).toBeNull();
    expect(verifyTotp(KEY, '12345', now)).toBeNull();
    expect(verifyTotp(KEY, 'abcdef', now)).toBeNull();
    const code = totp(KEY, now);
    expect(verifyTotp(KEY, code, now, totpStep(now))).toBeNull();
  });

  it('ignores spaces inside the code', () => {
    const code = totp(KEY, now);
    expect(verifyTotp(KEY, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(
      totpStep(now)
    );
  });
});

describe('base32 and secrets', () => {
  it('round-trips, and decodes the RFC 4648 example', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw 6ytb oi==')?.toString()).toBe('foobar');
    expect(base32Decode('not base32!')).toBeNull();
  });

  it('a new secret is 160 bits of base32', () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s)).toHaveLength(20);
  });

  it('the otpauth link carries the parameters the code uses', () => {
    const uri = otpauthUri('MZXW6YTBOI', 'PA Webinar', 'a@example.org');
    expect(uri).toBe(
      'otpauth://totp/PA%20Webinar:a%40example.org?secret=MZXW6YTBOI&issuer=PA+Webinar&algorithm=SHA1&digits=6&period=30'
    );
  });
});
