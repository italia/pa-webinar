// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { z } from 'zod';

/**
 * The code of the public administration a staff account belongs to, as the
 * index of public administrations (IPA) gives it: letters, digits and
 * underscores, at most 20. Optional: an empty value, or null, clears it. Only
 * the format is checked, never against the index.
 */
export const IPA_CODE_MAX = 20;

export const ipaCodeSchema = z
  .union([
    z.null(),
    z
      .string()
      .trim()
      .max(IPA_CODE_MAX)
      .regex(/^[A-Za-z0-9_]*$/),
  ])
  .transform((v) => (v ? v : null));
