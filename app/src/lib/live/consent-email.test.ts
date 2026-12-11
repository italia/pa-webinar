// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import { jitsiTokenRequestSchema } from '@/lib/validation/schemas';

import { indirizzoValido } from './consent-email';

const INDIRIZZI = [
  'ospite@example.org',
  ' ospite@example.org ',
  'nome.cognome+tag@ente.gov.it',
  "o'neil@example.ie",
  'nome@università.it',
  'àlvaro@example.org',
  'ospite@example.c',
  'nome@dominio.it.',
  'senza-chiocciola',
  'due@@example.org',
  '',
  `${'a'.repeat(250)}@x.it`,
];

describe('indirizzoValido', () => {
  it('takes what the server takes, and nothing else', () => {
    for (const a of INDIRIZZI) {
      const esito = jitsiTokenRequestSchema.safeParse({ consentEmail: a });
      const server = !esito.error?.issues.some((i) => i.path[0] === 'consentEmail');
      expect([a, indirizzoValido(a)]).toEqual([a, a.trim() !== '' && server]);
    }
  });

  it("is zod's own email check", () => {
    for (const a of INDIRIZZI) {
      const t = a.trim();
      const zod = t.length <= 254 && z.email().safeParse(t).success;
      expect([a, indirizzoValido(a)]).toEqual([a, zod]);
    }
  });
});
