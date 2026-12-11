// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The receipt of a change to one's consents: sent at every consent given or
 * withdrawn, wherever it happened (the registration form, the page of one's
 * own data, the room), to the address of whoever holds it: the
 * registration's, the grant's, the staff account's, or the one a guest left
 * with the consent. It says which event, what was given or withdrawn and
 * when, and links to the page of one's own data, where each consent is
 * withdrawn with the same address.
 *
 * The texts are in the email language of the page (EMAIL_LOCALES, English
 * fallback); the link in the page's language. The outbox stores address and
 * body encrypted. One receipt per change: the same change sent twice (a retry,
 * a double click answered twice) is queued once.
 */
import { createHash } from 'node:crypto';

import { getTranslations } from 'next-intl/server';

import { iscrizioneDelPosto } from '@/lib/captions/room';
import { hashEmail, tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { getPublicEnv } from '@/lib/env';
import { lingueIscrizione } from '@/lib/email/lingua';
import { linkIMieiDati } from '@/lib/email/my-data-link';
import { enqueueEmailOnce, PREFISSO_RICEVUTA_CONSENSO } from '@/lib/email/outbox';
import { ctaButton, escapeHtml, layout } from '@/lib/email/templates';
import { getSettings } from '@/lib/settings';
import { formatDate, formatTimeWithZone } from '@/lib/utils/date-format';
import { getLocalized, type LocalizedField } from '@/lib/utils/locale';

export type ConsensoDellaRicevuta =
  'recording' | 'transcription' | 'publication' | 'futureCommunications';

export interface CambioDiConsenso {
  consent: ConsensoDellaRicevuta;
  given: boolean;
}

export interface RicevutaDaInviare {
  to: string;
  /** The language of the page where the change happened, or the one the
   *  consent was given in; null: the installation's default. */
  locale: string | null;
  /** The title as stored (one text per language): the email's is used. */
  event: { id: string; title: unknown; timezone?: string | null };
  changes: readonly CambioDiConsenso[];
  at: Date;
  /** Who holds the consent (registration, grant, account or seat): with the
   *  event, the changes and the time it makes the change unique. */
  holder: string;
  /** Deleting the registration takes the receipt out of the outbox too. */
  registrationId?: string | null;
  /** The address came with the request and nothing confirms it is the
   *  person's (a guest's): it gets at most `RICEVUTE_SENZA_CONFERMA_AL_GIORNO`
   *  receipts a day, so that no one can make the instance flood a mailbox. */
  nonConfermato?: boolean;
}

/** Receipts a day, over all events, to an address that nothing confirms. */
export const RICEVUTE_SENZA_CONFERMA_AL_GIORNO = 5;

const ORDINE: readonly ConsensoDellaRicevuta[] = [
  'recording',
  'transcription',
  'publication',
  'futureCommunications',
];

/** The deduplication key: no address in it, and a fixed length. */
export function chiaveRicevuta(r: Omit<RicevutaDaInviare, 'to' | 'locale'>): string {
  const cambi = [...r.changes]
    .sort((a, b) => ORDINE.indexOf(a.consent) - ORDINE.indexOf(b.consent))
    .map((c) => `${c.consent}:${c.given ? 'given' : 'withdrawn'}`)
    .join(',');
  const impronta = createHash('sha256')
    .update(`${r.event.id}|${r.holder}|${cambi}|${r.at.toISOString()}`)
    .digest('hex')
    .slice(0, 40);
  return `${PREFISSO_RICEVUTA_CONSENSO}${impronta}`;
}

/** The day's keys of an unconfirmed address: one per receipt allowed, so the
 *  unique index of the outbox holds the limit, also under concurrent requests. */
export function chiaviDelGiorno(emailHash: string, at: Date): string[] {
  const giorno = at.toISOString().slice(0, 10);
  return Array.from({ length: RICEVUTE_SENZA_CONFERMA_AL_GIORNO }, (_, i) => {
    const impronta = createHash('sha256')
      .update(`unconfirmed|${emailHash}|${giorno}|${i}`)
      .digest('hex')
      .slice(0, 40);
    return `${PREFISSO_RICEVUTA_CONSENSO}${impronta}`;
  });
}

/** Queues the receipt. False: nothing changed, or this change already had one. */
export async function enqueueConsentReceipt(r: RicevutaDaInviare): Promise<boolean> {
  if (r.changes.length === 0 || !r.to) return false;
  // The fingerprint goes with the row: erasure by address finds every receipt.
  const emailHash = hashEmail(r.to);
  let chiaviLibere: string[] = [];
  if (r.nonConfermato) {
    const chiavi = chiaviDelGiorno(emailHash, r.at);
    const usate = new Set(
      (
        await prisma.emailOutbox.findMany({
          where: { dedupKey: { in: chiavi } },
          select: { dedupKey: true },
        })
      ).map((x) => x.dedupKey)
    );
    chiaviLibere = chiavi.filter((k) => !usate.has(k));
    if (chiaviLibere.length === 0) {
      console.warn('[consent-receipt] daily limit of an unconfirmed address', {
        eventId: r.event.id,
      });
      return false;
    }
  }
  const { siteName, defaultLocale } = await getSettings();
  // Title and link in the page's language, texts in the email's.
  const { pagina, testi: lingua } = lingueIscrizione(r.locale, defaultLocale);
  const t = await getTranslations({ locale: lingua, namespace: 'email.consentReceipt' });
  const link = await linkIMieiDati(getPublicEnv('NEXT_PUBLIC_APP_URL'), pagina);
  const fuso = r.event.timezone ?? undefined;
  const titolo = getLocalized(r.event.title as LocalizedField, pagina);
  const intro = t('intro', {
    event: titolo,
    date: formatDate(r.at, lingua, fuso),
    time: formatTimeWithZone(r.at, lingua, fuso),
  });
  const righe = [...r.changes]
    .sort((a, b) => ORDINE.indexOf(a.consent) - ORDINE.indexOf(b.consent))
    .map((c) => t(c.given ? 'given' : 'withdrawn', { consent: t(`kinds.${c.consent}`) }));
  const body = `
<p style="margin:0 0 16px;">${escapeHtml(intro)}</p>
<ul style="margin:0 0 16px;padding-left:20px;">${righe
    .map((x) => `<li style="margin:0 0 4px;">${escapeHtml(x)}</li>`)
    .join('')}</ul>
<p style="margin:0 0 16px;">${escapeHtml(t('myData'))}</p>
${ctaButton(link.label, link.url)}
<p style="margin:16px 0 0;color:#516B7E;font-size:14px;">${escapeHtml(t('notYou'))}</p>`;
  const html = layout(escapeHtml(t('heading')), body, '', lingua, siteName);
  const text = [
    t('heading'),
    '',
    intro,
    ...righe.map((x) => `- ${x}`),
    '',
    t('myData'),
    `${link.label}: ${link.url}`,
    '',
    t('notYou'),
  ].join('\n');
  const email = {
    to: r.to,
    subject: t('subject', { event: titolo }),
    html,
    text,
    metadata: {
      kind: 'consent-receipt',
      eventId: r.event.id,
      emailHash,
      ...(r.registrationId ? { registrationId: r.registrationId } : {}),
    },
  };
  if (!r.nonConfermato)
    return enqueueEmailOnce({ ...email, dedupKey: chiaveRicevuta(r) });
  // A key taken in the meantime by a concurrent request: the next one.
  for (const dedupKey of chiaviLibere) {
    if (await enqueueEmailOnce({ ...email, dedupKey })) return true;
  }
  return false;
}

/** Who holds a consent: the registration, the grant or the staff account it
 *  was given with, or a seat alone (a guest). */
export interface TitolareDelConsenso {
  registrationId?: string | null;
  eventModeratorId?: string | null;
  staffAccountId?: string | null;
  jitsiUserId?: string | null;
}

/** The holder's key in the deduplication key. */
export function chiaveTitolare(t: TitolareDelConsenso): string {
  if (t.registrationId) return `reg:${t.registrationId}`;
  if (t.eventModeratorId) return `grant:${t.eventModeratorId}`;
  if (t.staffAccountId) return `staff:${t.staffAccountId}`;
  return `seat:${t.jitsiUserId ?? ''}`;
}

/**
 * The address of whoever holds a consent: the registration's, the grant's or
 * the staff account's. Null for a seat alone: a guest's address is never
 * stored, and comes with the request that changes the consent.
 */
export async function indirizzoDelTitolare(
  t: TitolareDelConsenso
): Promise<string | null> {
  if (t.registrationId) {
    const r = await prisma.registration.findUnique({
      where: { id: t.registrationId },
      select: { email: true },
    });
    return tryDecryptPII(r?.email) ?? null;
  }
  if (t.eventModeratorId) {
    const g = await prisma.eventModerator.findUnique({
      where: { id: t.eventModeratorId },
      select: { email: true },
    });
    return tryDecryptPII(g?.email) ?? null;
  }
  if (t.staffAccountId) {
    const a = await prisma.staffAccount.findUnique({
      where: { id: t.staffAccountId },
      select: { email: true },
    });
    return tryDecryptPII(a?.email) ?? null;
  }
  return null;
}

/**
 * The receipt to whoever holds the consent, at their address or, for a guest,
 * at the one given with the change. A receipt that cannot be queued does not
 * undo the change: it is logged, without the address.
 */
export async function ricevutaAlTitolare(
  titolare: TitolareDelConsenso & { email?: string | null },
  r: Omit<RicevutaDaInviare, 'to' | 'holder' | 'registrationId'>
): Promise<boolean> {
  try {
    // The stored address first; a guest's is the one given with the change.
    const archiviato = await indirizzoDelTitolare(titolare);
    const to = archiviato ?? titolare.email ?? null;
    if (!to) return false;
    return await enqueueConsentReceipt({
      ...r,
      to,
      holder: chiaveTitolare(titolare),
      registrationId: titolare.registrationId ?? null,
      nonConfermato: !archiviato,
    });
  } catch (err) {
    console.error('[consent-receipt] not queued', {
      eventId: r.event.id,
      err: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/** The changes a withdrawal made (lib/live/consent-withdrawal), for its receipt. */
export function cambiDelRitiro(esito: {
  registrazione: boolean;
  trascrizione: boolean;
  pubblicazione?: boolean;
}): CambioDiConsenso[] {
  return [
    ...(esito.registrazione ? [{ consent: 'recording' as const, given: false }] : []),
    ...(esito.trascrizione ? [{ consent: 'transcription' as const, given: false }] : []),
    ...(esito.pubblicazione ? [{ consent: 'publication' as const, given: false }] : []),
  ];
}

/**
 * The receipt's own work, after or around a change: a failure is logged
 * without the address and never stops the change or its answer.
 */
export async function senzaFermare<T>(
  eventId: string,
  lavoro: () => Promise<T>
): Promise<T | null> {
  try {
    return await lavoro();
  } catch (err) {
    console.error('[consent-receipt] not queued', {
      eventId,
      err: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Who holds the consents of the room's seats, for a withdrawal's receipt: the
 * registration, grant or account a proof of those seats carries, or a guest
 * whose proof has the fingerprint of the address the page gives back. The
 * language is the one the consent was given in. Null also when the lookup
 * fails: the withdrawal goes on without a receipt.
 */
export function titolareDeiPosti(
  eventId: string,
  posti: readonly string[],
  email?: string | null
): Promise<(TitolareDelConsenso & { email?: string; locale: string | null }) | null> {
  return senzaFermare(eventId, () => cercaTitolare(eventId, posti, email));
}

async function cercaTitolare(
  eventId: string,
  posti: readonly string[],
  email?: string | null
): Promise<(TitolareDelConsenso & { email?: string; locale: string | null }) | null> {
  const where = { eventId, jitsiUserId: { in: [...posti] } };
  const select = {
    jitsiUserId: true,
    registrationId: true,
    eventModeratorId: true,
    staffAccountId: true,
    emailHash: true,
    locale: true,
  } as const;
  const [registrazioni, trascrizioni] = await Promise.all([
    prisma.recordingConsent.findMany({ where, select }),
    prisma.multitrackConsent.findMany({ where, select }),
  ]);
  const prove = [...registrazioni, ...trascrizioni];
  const conTitolare = prove.find(
    (p) => p.registrationId || p.eventModeratorId || p.staffAccountId
  );
  if (conTitolare) {
    return {
      registrationId: conTitolare.registrationId,
      eventModeratorId: conTitolare.eventModeratorId,
      staffAccountId: conTitolare.staffAccountId,
      locale: conTitolare.locale,
    };
  }
  // A registration's seat without a proof: its consents are on the registration.
  const dallIscrizione = posti.map(iscrizioneDelPosto).find((r): r is string => !!r);
  if (dallIscrizione) {
    const r = await prisma.registration.findUnique({
      where: { id: dallIscrizione },
      select: { locale: true },
    });
    return r ? { registrationId: dallIscrizione, locale: r.locale } : null;
  }
  if (!email) return null;
  const impronta = hashEmail(email);
  const ospite = prove.find((p) => p.emailHash === impronta);
  return ospite
    ? { jitsiUserId: ospite.jitsiUserId, email, locale: ospite.locale }
    : null;
}
