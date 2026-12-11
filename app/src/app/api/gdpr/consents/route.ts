// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/gdpr/consents
 *
 * Il ritiro di un singolo consenso dai propri dati, prima o dopo l'evento,
 * senza cancellare l'iscrizione (art. 7.3 GDPR). Il token lo consegna la pagina
 * dei propri dati (GET /api/gdpr/export) e porta l'impronta dell'indirizzo: si
 * tocca solo un'iscrizione o una prova di quell'indirizzo.
 *
 * Il corpo porta esattamente uno tra:
 *  - `registrationId` con `consent`, l'iscrizione che esiste ancora: gli effetti
 *    sono gli stessi del ritiro dalla sala (lib/live/consent-withdrawal);
 *  - `proofId`, the proof kept after the registration was deleted
 *    (lib/gdpr/retained-consent-proofs), for the recording, the transcription
 *    or the publication: future communications have no kept proof. The answer
 *    lists in `withdrawnProofIds` the kept proofs it ended, which the page
 *    marks;
 *  - `registrationId` con `confirmAddressBook`, la conferma della spunta della
 *    rubrica rimasta in attesa (lib/persons/spunta-in-attesa). Il token prova la
 *    casella e il pulsante e' la scelta. Per annullarla si ritirano le
 *    comunicazioni future, come dal link delle email;
 *  - `registrationId` con `consent` e `give`, il consenso dato di nuovo
 *    (lib/gdpr/consent-giving), con la stessa prova di quello dato in sala. Per
 *    la registrazione la pagina rimanda la destinazione del testo che ha mostrato
 *    (`recordingDestination`, null se non ne dichiara una) e la sua versione
 *    (`recordingVersion`), come il modulo d'iscrizione, e per la trascrizione la
 *    casella (`transcriptionText`). Vale dal prossimo ingresso in sala.
 *
 * Il ritiro della registrazione ritira anche la trascrizione, salvo dove chi
 * partecipa non entra mai nel video (lib/live/consent-rule
 * `ritiroPortaTrascrizione`): li' la voce la decide la sola trascrizione.
 */
import { z } from 'zod';

import { parseJsonBody, withErrorHandling } from '@/lib/api-handler';
import {
  cambiDelRitiro,
  ricevutaAlTitolare,
  senzaFermare,
  titolareDeiPosti,
  type CambioDiConsenso,
} from '@/lib/email/consent-receipt';
import { lingueIscrizione, linguaPagina } from '@/lib/email/lingua';
import { prisma } from '@/lib/db';
import { AppError, NotFoundError, RateLimitError, ValidationError } from '@/lib/errors';
import { verifyGdprToken } from '@/lib/gdpr/request-token';
import { daiConsenso, type EsitoConsensoDato } from '@/lib/gdpr/consent-giving';
import { provaDiSalaDellaPersona } from '@/lib/gdpr/consent-proofs';
import { ritiraProvaConservata } from '@/lib/gdpr/retained-consent-proofs';
import { ritiroPortaTrascrizione } from '@/lib/live/consent-rule';
import { ritiraComunicazioni, ritiraConsensi } from '@/lib/live/consent-withdrawal';
import { applicaSpuntaInAttesa } from '@/lib/persons/spunta-in-attesa';
import { getClientIp, sharedRateLimit } from '@/lib/rate-limit';
import { partecipantiNelVideo } from '@/lib/recording/availability';
import { versioneTestoRegistrazione } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

const token = z.string().min(1).max(512);
const destinatariVideo = z.enum(['PUBLIC', 'REGISTRANTS']);
const schema = z.union([
  z
    .object({
      token,
      registrationId: z.guid(),
      consent: z.enum(['recording', 'transcription', 'publication', 'futureCommunications']),
    })
    .strict(),
  z
    .object({
      token,
      proofId: z.guid(),
      consent: z.enum(['recording', 'transcription', 'publication']),
    })
    .strict(),
  // A room proof in force, given without a registration (lib/gdpr/consent-proofs
  // `idProvaDiSala`): withdrawn as from the room.
  z
    .object({
      token,
      roomProofId: z
        .string()
        .regex(/^(recording|transcription):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
      consent: z.enum(['recording', 'transcription', 'publication']),
    })
    .strict(),
  z
    .object({
      token,
      registrationId: z.guid(),
      confirmAddressBook: z.literal(true),
    })
    .strict(),
  z
    .object({
      token,
      registrationId: z.guid(),
      consent: z.enum(['recording', 'transcription', 'publication', 'futureCommunications']),
      give: z.literal(true),
      recordingDestination: destinatariVideo.nullable().optional(),
      recordingVersion: versioneTestoRegistrazione.optional(),
      // The publication box, given with the recording consent or left empty
      // (lib/live/consent-rule). Absent from a page opened before it existed.
      publication: z.boolean().optional(),
      transcriptionText: z.enum(['multitrack', 'multitrackRetained']).optional(),
      locale: z.string().max(10).optional(),
    })
    .strict()
    // Il consenso alla registrazione vale per il testo letto: la pagina lo dice.
    // Senza la versione, o senza la casella della trascrizione, la risposta e'
    // «testo cambiato», che fa ricaricare la pagina (lib/gdpr/consent-giving).
    .refine((c) => c.consent !== 'recording' || c.recordingDestination !== undefined),
]);

/** Perche' un consenso non si e' potuto dare: la pagina lo spiega. */
const RIFIUTI: Partial<Record<EsitoConsensoDato, { messaggio: string; codice: string }>> = {
  nonOfferto: { messaggio: 'This consent cannot be given now', codice: 'CONSENT_NOT_OFFERED' },
  serveRegistrazione: {
    messaggio: 'The recording consent comes first',
    codice: 'RECORDING_CONSENT_REQUIRED',
  },
  testoCambiato: { messaggio: 'The consent text has changed', codice: 'CONSENT_TEXT_CHANGED' },
};

export const POST = withErrorHandling(async (request) => {
  const rl = await sharedRateLimit(`gdpr-consents:${getClientIp(request)}`, {
    limit: 30,
    windowMs: 3_600_000,
  });
  if (!rl.allowed) throw new RateLimitError((rl.resetAt - Date.now()) / 1000);

  const parsed = schema.safeParse(await parseJsonBody(request, 2048));
  if (!parsed.success) throw new ValidationError('Invalid body');
  const corpo = parsed.data;
  const verificato = verifyGdprToken(corpo.token, 'consents');
  if (!verificato) throw new AppError('Invalid or expired token', 401, 'UNAUTHORIZED');
  const risposta = (esito: Record<string, unknown>) =>
    Response.json(esito, { headers: { 'Cache-Control': 'no-store' } });
  // The receipt of the change, to the registration's address, in its language
  // (lib/email/consent-receipt).
  // A failure here never turns a change that succeeded into an error.
  const ricevuta = async (registrationId: string, changes: CambioDiConsenso[]) => {
    if (changes.length === 0) return;
    await senzaFermare(registrationId, async () => {
      const r = await prisma.registration.findUnique({
        where: { id: registrationId },
        select: { locale: true, event: { select: { id: true, title: true, timezone: true } } },
      });
      if (!r) return;
      await ricevutaAlTitolare(
        { registrationId },
        { locale: lingueIscrizione(r.locale).pagina, event: r.event, at: new Date(), changes }
      );
    });
  };

  if ('give' in corpo) {
    const esito = await daiConsenso(verificato.emailHash, corpo.registrationId, corpo.consent, {
      letto: {
        destinazione: corpo.recordingDestination ?? null,
        versione: corpo.recordingVersion,
        trascrizione: corpo.transcriptionText,
        pubblicazione: corpo.publication,
      },
      locale: linguaPagina(corpo.locale),
    });
    if (esito === 'nonTrovata') throw new NotFoundError('Registration');
    const rifiuto = RIFIUTI[esito];
    if (rifiuto) throw new AppError(rifiuto.messaggio, 409, rifiuto.codice);
    if (esito === 'dato') {
      // The recording given with the publication, on the text of a public
      // video (a text that changed answered 409 above): both.
      await ricevuta(corpo.registrationId, [
        { consent: corpo.consent, given: true },
        ...(corpo.consent === 'recording' &&
        corpo.publication === true &&
        corpo.recordingDestination === 'PUBLIC'
          ? [{ consent: 'publication' as const, given: true }]
          : []),
      ]);
    }
    return risposta({ given: corpo.consent });
  }

  // Si legge com'e' oggi l'installazione, come per il consenso dato.
  const conTrascrizione = ritiroPortaTrascrizione(partecipantiNelVideo());

  if ('proofId' in corpo) {
    const ritirate = await ritiraProvaConservata(
      verificato.emailHash,
      corpo.proofId,
      corpo.consent,
      new Date(),
      { trascrizione: conTrascrizione }
    );
    if (!ritirate) throw new NotFoundError('Consent proof');
    // The kept proofs it ended: the page marks those, as the rule chose them.
    return risposta({ withdrawn: corpo.consent, withdrawnProofIds: ritirate });
  }

  if ('roomProofId' in corpo) {
    const prova = await provaDiSalaDellaPersona(verificato.emailHash, corpo.roomProofId);
    if (!prova) throw new NotFoundError('Consent proof');
    const titolare = await titolareDeiPosti(prova.eventId, prova.posti);
    const esito = await ritiraConsensi(
      prova.eventId,
      prova.posti,
      {
        registrazione: corpo.consent === 'recording',
        trascrizione: conTrascrizione,
        pubblicazione: corpo.consent === 'publication',
      },
      new Date(),
      { origine: 'self-service' }
    );
    // A guest's address is not stored: their receipt went with the consent,
    // and the page says the withdrawal.
    const cambi = cambiDelRitiro(esito);
    if (titolare && cambi.length > 0) {
      await senzaFermare(prova.eventId, async () => {
        const evento = await prisma.event.findUnique({
          where: { id: prova.eventId },
          select: { id: true, title: true, timezone: true },
        });
        if (evento) {
          await ricevutaAlTitolare(titolare, {
            locale: titolare.locale,
            event: evento,
            at: new Date(),
            changes: cambi,
          });
        }
      });
    }
    return risposta({ withdrawn: corpo.consent });
  }

  const iscrizione = await prisma.registration.findFirst({
    where: { id: corpo.registrationId, emailHash: verificato.emailHash },
    select: { id: true, eventId: true },
  });
  if (!iscrizione) throw new NotFoundError('Registration');

  if ('confirmAddressBook' in corpo) {
    const confermata = await applicaSpuntaInAttesa(iscrizione.id, 'self-service');
    if (!confermata) throw new NotFoundError('Address book request');
    return risposta({ confirmed: 'addressBook' });
  }

  const { consent } = corpo;
  if (consent === 'futureCommunications') {
    if (await ritiraComunicazioni(verificato.emailHash)) {
      await ricevuta(iscrizione.id, [{ consent, given: false }]);
    }
  } else {
    const esito = await ritiraConsensi(
      iscrizione.eventId,
      [],
      {
        registrazione: consent === 'recording',
        trascrizione: conTrascrizione,
        pubblicazione: consent === 'publication',
      },
      new Date(),
      {
        iscrizioni: [iscrizione.id],
        origine: 'self-service',
      }
    );
    await ricevuta(iscrizione.id, cambiDelRitiro(esito));
  }
  return risposta({ withdrawn: consent });
});
