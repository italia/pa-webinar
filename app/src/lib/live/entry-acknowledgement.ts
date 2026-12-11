// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The entry box "I have read the privacy notice and accept the terms".
 *
 * Whoever enters the conference without a registration of their own ticks it
 * in the waiting room: guests, whoever opens someone else's registration link,
 * instant calls, moderators, speakers and the primary link. Registrants tick
 * the same box on the registration form. It is not a consent: it is required,
 * and cannot be withdrawn.
 *
 * The page sends the versions of the two documents it showed
 * (SiteSetting.privacyPolicyVersion, termsVersion) with every token request
 * of the visit, reconnections included. The token route refuses a seat whose
 * request does not carry the versions in force, and answers with them, so a
 * page opened before a change of text asks again. Each accepted seat leaves a
 * proof (EntryAcknowledgement).
 */
import { prisma } from '@/lib/db';
import {
  documentVersionsInForce,
  ENTRY_ACKNOWLEDGEMENT_REQUIRED,
  type DocumentVersions,
} from '@/lib/settings/document-versions';
import { getSettings, leggiOCrea } from '@/lib/settings';

/** The request carries the acceptance of exactly these versions. */
export function acknowledgesVersionsInForce(
  given: DocumentVersions | undefined,
  inForce: DocumentVersions
): boolean {
  return (
    !!given &&
    given.privacyPolicyVersion === inForce.privacyPolicyVersion &&
    given.termsVersion === inForce.termsVersion
  );
}

/**
 * The versions in force, and whether the request accepted them. The settings
 * are cached per process for a minute (lib/settings): right after a change of
 * text the page can have read a newer version than this replica knows, so a
 * mismatch is checked again on the row itself before refusing.
 */
export async function checkEntryAcknowledgement(
  given: DocumentVersions | undefined
): Promise<{ accepted: boolean; inForce: DocumentVersions }> {
  const cached = documentVersionsInForce(await getSettings());
  if (acknowledgesVersionsInForce(given, cached))
    return { accepted: true, inForce: cached };
  if (!given) return { accepted: false, inForce: cached };
  const fresh = documentVersionsInForce(await leggiOCrea());
  return { accepted: acknowledgesVersionsInForce(given, fresh), inForce: fresh };
}

/**
 * The refusal the waiting room recognises: 428, with the versions in force so
 * the page shows the box again on the current texts.
 */
export function entryAcknowledgementRequired(inForce: DocumentVersions): Response {
  return Response.json(
    {
      error: 'The privacy notice and the terms must be accepted to enter',
      code: ENTRY_ACKNOWLEDGEMENT_REQUIRED,
      ...inForce,
    },
    { status: 428, headers: { 'Cache-Control': 'no-store' } }
  );
}

/**
 * The proof for a seat that entered with the box ticked. Best effort, like the
 * consent proofs: a failed write is logged and does not take the token away
 * from someone entering or reconnecting, since the request itself carried the
 * acceptance.
 */
export async function recordEntryAcknowledgement(data: {
  eventId: string;
  jitsiUserId: string;
  versions: DocumentVersions;
  eventModeratorId?: string | null;
  staffAccountId?: string | null;
  emailHash?: string | null;
  locale?: string | null;
}): Promise<boolean> {
  try {
    // The fingerprint of a staff account's address, as on the consent proofs:
    // a request made by email finds the proof after the account is gone.
    const emailHash =
      data.emailHash ??
      (data.staffAccountId
        ? ((
            await prisma.staffAccount.findUnique({
              where: { id: data.staffAccountId },
              select: { emailHash: true },
            })
          )?.emailHash ?? null)
        : null);
    await prisma.entryAcknowledgement.createMany({
      data: [
        {
          eventId: data.eventId,
          jitsiUserId: data.jitsiUserId,
          privacyPolicyVersion: data.versions.privacyPolicyVersion,
          termsVersion: data.versions.termsVersion,
          eventModeratorId: data.eventModeratorId ?? null,
          staffAccountId: data.staffAccountId ?? null,
          emailHash,
          locale: data.locale ?? null,
        },
      ],
      skipDuplicates: true,
    });
    return true;
  } catch (err) {
    console.error('[jitsi/token] entry acknowledgement not recorded', {
      eventId: data.eventId,
      err: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
