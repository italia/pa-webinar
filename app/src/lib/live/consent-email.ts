// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The address a person without a registration, grant or account gives with a
 * consent (the token route's `consentEmail`): the receipt goes there, and with
 * it the person finds and withdraws the consent from their own data. Only its
 * fingerprint is stored, on the proof.
 */

/**
 * The form of the address, the same in the page and in the server's schemas
 * (lib/validation/schemas): the pattern of zod's `email()`, so that an address
 * the page accepts is never refused by the server, which would refuse the whole
 * entry with it.
 */
export const FORMA_INDIRIZZO =
  /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;

/** The longest address taken. */
export const LUNGHEZZA_INDIRIZZO = 254;

/** The address as typed is one the server will take. */
export function indirizzoValido(valore: string | null | undefined): boolean {
  const v = valore?.trim() ?? '';
  return v.length > 0 && v.length <= LUNGHEZZA_INDIRIZZO && FORMA_INDIRIZZO.test(v);
}
