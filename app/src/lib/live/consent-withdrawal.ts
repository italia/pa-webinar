// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db';
import { iscrizioneDelPosto } from '@/lib/captions/room';
import { rimozioniDelRitiro } from '@/lib/recording/redaction/requests';
import { bloccaTrascrizioneEvento, togliPersoneDalleTrascrizioni } from '@/lib/captions/transcript';
import { TIMEOUT_DOPO_PULIZIA_MS } from '@/lib/gdpr/cleanup-selection';
import { improntaTitolare, titolareAccount } from '@/lib/gdpr/consent-proofs';
import { ritiraProveDelleIscrizioni } from '@/lib/gdpr/retained-consent-proofs';
import { fermaInviti } from '@/lib/persons/inviti-fermati';
import { pubblicazioneSullaRegistrazione } from '@/lib/recording/destination';
import { getSettings } from '@/lib/settings';

/**
 * Il ritiro dalla sala dei consensi dati per un evento (art. 7.3 GDPR: si
 * ritira con la stessa facilita' con cui si da').
 *
 * Chi ritira prova i propri posti con i token della sala che il portale gli
 * ha consegnato in questa visita (lib/auth/jwt postoDaTokenSala). Dai posti si
 * risale a tutto cio' che porta lo stesso consenso:
 *   - l'iscrizione, per chi e' entrato dal proprio link: il consenso dato
 *     all'iscrizione e le prove legate all'iscrizione, di ogni ingresso;
 *   - per chi conduce dal link primario con la sessione del proprio account,
 *     l'account dello staff a cui sono legate le prove della registrazione e
 *     della trascrizione, con i posti degli ingressi precedenti;
 *   - per gli altri (ospiti, link inoltrati, concessioni nominali), le prove
 *     dei posti dati. Una concessione nominale e' un posto, non una persona:
 *     il link si puo' inoltrare, e il ritiro di chi lo apre non tocca i
 *     consensi di un altro che apre lo stesso link.
 *
 * Cosa cambia:
 *   - la registrazione dell'evento (`registrazione`): la prova resta, con
 *     l'ora del ritiro, e il consenso non vale piu'; con esso si ritira anche
 *     quello alla trascrizione, che senza registrazione non ha luogo, salvo
 *     dove chi partecipa non entra mai nel video (`trascrizione: false`, da
 *     lib/live/consent-rule `ritiroPortaTrascrizione`);
 *   - la trascrizione dei propri interventi (salvo `trascrizione: false`): le frasi dei sottotitoli
 *     gia' salvate perdono testo, nome e posto (ne restano i tempi, come per
 *     chi non ha acconsentito), e le tracce audio per persona non passano piu'
 *     alla trascrizione (lib/captions/room endpointRitirati).
 *
 * Lo stesso ritiro si fa dalla pagina dei propri dati (POST /api/gdpr/consents):
 * li' non ci sono posti, si parte dall'iscrizione provata dal link firmato.
 *
 * Un ritiro che ha letto l'iscrizione mentre la pulizia dello stesso evento la
 * cancellava aspetta il suo turno e vale sulla prova che la pulizia ha conservato.
 *
 * Ogni ritiro lascia una riga nel registro GDPR dell'evento
 * (`CONSENT_WITHDRAWN`, senza dati personali): quante prove, e quando.
 *
 * Il video gia' registrato non si modifica: chi ritira il consenso alla
 * registrazione esce dalla registrazione da quel momento, e per il tratto gia'
 * registrato vale la richiesta di cancellazione a chi organizza (docs/GDPR.md).
 */

export interface EsitoRitiro {
  /** Il consenso alla registrazione e' stato ritirato (c'era qualcosa da ritirare). */
  registrazione: boolean;
  trascrizione: boolean;
  /** The publication was withdrawn on its own (`DaRitirare.pubblicazione`). */
  pubblicazione?: boolean;
}

export interface OpzioniRitiro {
  /** Iscrizioni gia' provate da chi ritira, oltre a quelle dei posti. */
  iscrizioni?: readonly string[];
  /** Da dove arriva il ritiro, per il registro GDPR. */
  origine?: 'room' | 'self-service';
}

/**
 * Cosa si ritira: la registrazione, se `registrazione`, e la trascrizione dei
 * propri interventi, salvo `trascrizione: false` (solo con `registrazione`).
 * `pubblicazione` without `registrazione` withdraws only the publication
 * (lib/live/consent-rule), whatever `trascrizione` says: the recording and the
 * transcription stay, the voice leaves the public video and the published
 * texts from now on. Any withdrawal that ends something, the publication alone
 * included, also asks the recordings already made to take the person out
 * (`rimozioniDelRitiro`): staff handle the request by hand.
 */
export interface DaRitirare {
  registrazione: boolean;
  trascrizione?: boolean;
  pubblicazione?: boolean;
}

export async function ritiraConsensi(
  eventId: string,
  posti: readonly string[],
  cosa: DaRitirare,
  adesso: Date = new Date(),
  { iscrizioni: dalleIscrizioni = [], origine = 'room' }: OpzioniRitiro = {}
): Promise<EsitoRitiro> {
  if (posti.length === 0 && dalleIscrizioni.length === 0) {
    return { registrazione: false, trascrizione: false };
  }
  // Senza la registrazione da ritirare resta solo la trascrizione, salvo il
  // ritiro della sola pubblicazione.
  const soloPubblicazione = !cosa.registrazione && !!cosa.pubblicazione;
  const conTrascrizione = cosa.registrazione ? cosa.trascrizione !== false : !soloPubblicazione;
  let daRimuovere: { iscrizioni: string[]; posti: string[] } | null = null;
  const esito = await prisma.$transaction(
    async (tx) => {
      // In fila con le costruzioni della trascrizione e con le cancellazioni, per
      // prima cosa: una gia' partita non rimette le frasi tolte qui sotto, e nessuno
      // aspetta tenendo le righe che servono all'altro.
      await bloccaTrascrizioneEvento(tx, eventId);
      // Le prove dei posti dati: portano l'iscrizione o l'account dello staff.
      const proveDeiPosti = await tx.recordingConsent.findMany({
        where: { eventId, jitsiUserId: { in: [...posti] } },
        select: { registrationId: true, staffAccountId: true },
      });
      const iscrizioni = new Set<string>(dalleIscrizioni);
      for (const p of posti) {
        const r = iscrizioneDelPosto(p);
        if (r) iscrizioni.add(r);
      }
      const tracceDeiPosti = await tx.multitrackConsent.findMany({
        where: { eventId, jitsiUserId: { in: [...posti] } },
        select: { registrationId: true, staffAccountId: true },
      });
      for (const p of [...proveDeiPosti, ...tracceDeiPosti]) {
        if (p.registrationId) iscrizioni.add(p.registrationId);
      }
      const account = [
        ...new Set(
          [...proveDeiPosti, ...tracceDeiPosti]
            .map((p) => p.staffAccountId)
            .filter((v): v is string => !!v)
        ),
      ];
      // I posti degli ingressi precedenti dello staff dietro il link primario:
      // le prove, di una tabella o dell'altra, li legano allo stesso account.
      const delleProve = { where: { eventId, staffAccountId: { in: account } } };
      const scelta = { select: { jitsiUserId: true } };
      const postiConduce =
        account.length > 0
          ? [
              ...(await tx.recordingConsent.findMany({ ...delleProve, ...scelta })),
              ...(await tx.multitrackConsent.findMany({ ...delleProve, ...scelta })),
            ]
          : [];
      const tuttiIPosti = [
        ...new Set([...posti, ...postiConduce.map((p) => p.jitsiUserId)]),
      ];
      const listaIscrizioni = [...iscrizioni];
      const diChi = [
        { jitsiUserId: { in: tuttiIPosti } },
        ...(listaIscrizioni.length > 0 ? [{ registrationId: { in: listaIscrizioni } }] : []),
        ...(account.length > 0 ? [{ staffAccountId: { in: account } }] : []),
      ];
      const pubblicazioniRitirate = soloPubblicazione
        ? await ritiraPubblicazione(tx, eventId, diChi, listaIscrizioni, adesso)
        : 0;

      let proveRegistrazione = 0;
      if (cosa.registrazione) {
        const prove = await tx.recordingConsent.updateMany({
          where: {
            eventId,
            withdrawnAt: null,
            OR: [
              { jitsiUserId: { in: tuttiIPosti } },
              ...(listaIscrizioni.length > 0
                ? [{ registrationId: { in: listaIscrizioni } }]
                : []),
              ...(account.length > 0 ? [{ staffAccountId: { in: account } }] : []),
            ],
          },
          data: { withdrawnAt: adesso },
        });
        const dateAllIscrizione =
          listaIscrizioni.length > 0
            ? await tx.registration.updateMany({
                where: {
                  eventId,
                  id: { in: listaIscrizioni },
                  consentRecording: true,
                  consentRecordingWithdrawnAt: null,
                },
                data: { consentRecordingWithdrawnAt: adesso },
              })
            : { count: 0 };
        proveRegistrazione = prove.count + dateAllIscrizione.count;
      }

      const proveTracce = conTrascrizione
        ? await tx.multitrackConsent.updateMany({
            where: {
              eventId,
              withdrawnAt: null,
              OR: [
                { jitsiUserId: { in: tuttiIPosti } },
                ...(listaIscrizioni.length > 0
                  ? [{ registrationId: { in: listaIscrizioni } }]
                  : []),
                ...(account.length > 0 ? [{ staffAccountId: { in: account } }] : []),
              ],
            },
            data: { withdrawnAt: adesso },
          })
        : { count: 0 };
      const tracceAllIscrizione =
        conTrascrizione && listaIscrizioni.length > 0
          ? await tx.registration.updateMany({
              where: {
                eventId,
                id: { in: listaIscrizioni },
                consentMultitrack: true,
                consentMultitrackWithdrawnAt: null,
              },
              data: { consentMultitrackWithdrawnAt: adesso },
            })
          : { count: 0 };
      // The publication box of the registration ends with the consent it rides
      // on (lib/recording/destination, `pubblicazioneSullaRegistrazione`),
      // read after the withdrawals above. The proofs end with their own.
      if (!soloPubblicazione && listaIscrizioni.length > 0 && (cosa.registrazione || conTrascrizione)) {
        const tenute = await tx.registration.findMany({
          where: {
            eventId,
            id: { in: listaIscrizioni },
            consentPublication: true,
            consentPublicationWithdrawnAt: null,
          },
          select: {
            id: true,
            consentPublicationAt: true,
            consentRecording: true,
            consentRecordingWithdrawnAt: true,
          },
        });
        const finite = tenute
          .filter((r) =>
            pubblicazioneSullaRegistrazione(r) ? cosa.registrazione : conTrascrizione
          )
          .map((r) => r.id);
        if (finite.length > 0) {
          await tx.registration.updateMany({
            where: { id: { in: finite }, consentPublicationWithdrawnAt: null },
            data: { consentPublicationWithdrawnAt: adesso },
          });
        }
      }
      // Dopo l'evento la trascrizione puo' essere gia' costruita: la persona se ne
      // va anche da li'.
      if (conTrascrizione && (listaIscrizioni.length > 0 || account.length > 0)) {
        await togliPersoneDalleTrascrizioni(
          tx,
          [eventId],
          listaIscrizioni,
          account.map((a) => improntaTitolare(eventId, titolareAccount(a)))
        );
      }
      // Le frasi dei sottotitoli gia' salvate: restano i tempi, come per chi
      // non ha acconsentito (lib/captions/transcript).
      const frasi = conTrascrizione
        ? await tx.captionSegment.updateMany({
            where: {
              eventId,
              OR: [
                { seatId: { in: tuttiIPosti } },
                ...listaIscrizioni.map((r) => ({ seatId: { startsWith: `reg-${r}-` } })),
              ],
            },
            data: { seatId: null, speakerName: null, text: null },
          })
        : { count: 0 };
      // Le iscrizioni possono essere gia' cancellate da una pulizia che ha preso il
      // turno prima: restano le prove che ha copiato.
      const conservate =
        listaIscrizioni.length > 0
          ? await ritiraProveDelleIscrizioni(
              tx,
              eventId,
              listaIscrizioni,
              {
                registrazione: cosa.registrazione,
                trascrizione: conTrascrizione,
                pubblicazione: soloPubblicazione,
              },
              adesso
            )
          : { recording: 0, transcription: 0, publication: 0 };
      proveRegistrazione += conservate.recording;
      const proveTrascrizione =
        proveTracce.count + tracceAllIscrizione.count + conservate.transcription;
      const provePubblicazione =
        pubblicazioniRitirate + (soloPubblicazione ? conservate.publication : 0);
      if (proveRegistrazione + proveTrascrizione + provePubblicazione > 0) {
        daRimuovere = { iscrizioni: listaIscrizioni, posti: tuttiIPosti };
      }
      if (proveRegistrazione + proveTrascrizione + provePubblicazione + frasi.count > 0) {
        await tx.gdprAuditLog.create({
          data: {
            eventId,
            action: 'CONSENT_WITHDRAWN',
            recordCount: proveRegistrazione + proveTrascrizione + provePubblicazione,
            details: JSON.stringify({
              source: origine,
              recording: proveRegistrazione,
              transcription: proveTrascrizione,
              ...(soloPubblicazione && { publication: provePubblicazione }),
              captionSegmentsCleared: frasi.count,
            }),
          },
        });
      }
      return {
        registrazione: proveRegistrazione > 0,
        trascrizione: proveTrascrizione > 0,
        ...(soloPubblicazione && { pubblicazione: provePubblicazione > 0 }),
      };
    },
    { timeout: TIMEOUT_DOPO_PULIZIA_MS }
  );
  // Withdrawn now: the recordings already made of the event are asked to take
  // the person out (lib/recording/redaction/requests). After the withdrawal
  // has committed, so that a failure here never takes it back.
  const daAprire = daRimuovere as { iscrizioni: string[]; posti: string[] } | null;
  if (daAprire) {
    try {
      await prisma.$transaction((tx) => rimozioniDelRitiro(tx, eventId, daAprire), {
        timeout: TIMEOUT_DOPO_PULIZIA_MS,
      });
    } catch (err) {
      console.error('[consent-withdrawal] removal requests not opened', {
        eventId,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return esito;
}

/**
 * The publication withdrawn on its own: the recording and transcription proofs
 * of the person, and the registrations, keep their consent and stop carrying
 * the publication from `adesso` (lib/recording/destination
 * `pubblicazioneDellaProva`, `pubblicazioneDellIscrizione`). Returns how many
 * carried it.
 */
async function ritiraPubblicazione(
  tx: Prisma.TransactionClient,
  eventId: string,
  diChi: Prisma.RecordingConsentWhereInput[],
  iscrizioni: readonly string[],
  adesso: Date
): Promise<number> {
  const registrazione = await tx.recordingConsent.updateMany({
    where: {
      eventId,
      withdrawnAt: null,
      publicationWithdrawnAt: null,
      AND: [
        { OR: diChi },
        { OR: [{ publicationConsentedAt: { not: null } }, { destination: 'PUBLIC' }] },
      ],
    },
    data: { publicationWithdrawnAt: adesso },
  });
  const trascrizione = await tx.multitrackConsent.updateMany({
    where: {
      eventId,
      withdrawnAt: null,
      publicationWithdrawnAt: null,
      publicationConsentedAt: { not: null },
      OR: diChi as Prisma.MultitrackConsentWhereInput[],
    },
    data: { publicationWithdrawnAt: adesso },
  });
  const dateAllIscrizione =
    iscrizioni.length > 0
      ? await tx.registration.updateMany({
          where: {
            eventId,
            id: { in: [...iscrizioni] },
            consentPublicationWithdrawnAt: null,
            OR: [
              { consentPublication: true },
              {
                consentPublication: null,
                consentRecording: true,
                consentRecordingWithdrawnAt: null,
                consentRecordingDestination: 'PUBLIC',
              },
            ],
          },
          data: { consentPublicationWithdrawnAt: adesso },
        })
      : { count: 0 };
  return registrazione.count + trascrizione.count + dateAllIscrizione.count;
}

/**
 * Il ritiro del consenso alle comunicazioni future, dalla pagina dei propri
 * dati o dal link delle email (api/rubrica/opt-out). La stessa casella
 * dell'iscrizione copre comunicazioni e rubrica: si tolgono entrambe, su ogni
 * iscrizione dell'indirizzo, e il registro lo annota per ogni evento toccato, con
 * le spunte in attesa di conferma che il ritiro annulla.
 * Il segno del ritiro va su tutte le iscrizioni, anche su quelle senza la spunta:
 * sopravvive alla voce di rubrica, e una spunta successiva lo trova
 * (`indirizzoFermato`). La voce di rubrica perde subito l'email e gli inviti dell'indirizzo si fermano,
 * anche quelli scritti a mano e le loro email in coda (`fermaInviti`): il resto
 * della riga lo toglie la corsa successiva di api/cron/rubrica-retention. Se una
 * spunta aspettava conferma (lib/persons/spunta-in-attesa), non vale piu'.
 * Chi esce dalla rubrica senza nessuna di queste iscrizioni lascia comunque una
 * riga nel registro, senza evento: la voce non appartiene a nessuno di loro.
 */
export async function ritiraComunicazioni(
  emailHash: string,
  adesso: Date = new Date()
): Promise<boolean> {
  const { publicRegistrationEnabled } = await getSettings();
  return prisma.$transaction(async (tx) => {
    const dove = { emailHash, consentFutureCommunications: true };
    const iscrizioni = await tx.registration.findMany({
      where: { emailHash, OR: [{ consentFutureCommunications: true }, { addressBookPending: true }] },
      select: { eventId: true, consentFutureCommunications: true, addressBookPending: true },
    });
    await tx.registration.updateMany({
      where: dove,
      data: { consentFutureCommunications: false, consentFutureCommunicationsWithdrawnAt: adesso },
    });
    await tx.registration.updateMany({
      where: { emailHash, consentFutureCommunicationsWithdrawnAt: null },
      data: { consentFutureCommunicationsWithdrawnAt: adesso },
    });
    await tx.registration.updateMany({
      where: { emailHash, addressBookPending: true },
      data: { addressBookPending: false },
    });
    const rubrica = await tx.person.updateMany({
      where: { emailHash, optedInToAddressBook: true },
      data: { optedInToAddressBook: false, optedOutAt: adesso, email: null },
    });
    await fermaInviti(
      tx,
      { OR: [{ emailHash }, { person: { emailHash } }] },
      { adesso, publicRegistrationEnabled }
    );
    const righe = iscrizioni.map((r) => ({
      eventId: r.eventId as string | null,
      action: 'CONSENT_WITHDRAWN',
      recordCount: 1,
      details: JSON.stringify({
        source: 'self-service',
        futureCommunications: r.consentFutureCommunications ? 1 : 0,
        ...(r.addressBookPending ? { addressBookPending: 1 } : {}),
      }),
    }));
    if (righe.length === 0 && rubrica.count > 0) {
      righe.push({
        eventId: null,
        action: 'CONSENT_WITHDRAWN',
        recordCount: 1,
        details: JSON.stringify({ source: 'self-service', futureCommunications: 0, addressBook: 1 }),
      });
    }
    await tx.gdprAuditLog.createMany({ data: righe });
    return iscrizioni.length > 0 || rubrica.count > 0;
  });
}
