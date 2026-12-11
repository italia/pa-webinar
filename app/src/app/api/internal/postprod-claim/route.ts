// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/internal/postprod-claim
 *
 * Worker → app: claim the next runnable PostprodJob.
 *
 * "Runnable" = status=PENDING + next_attempt_at<=NOW + dependency (if
 * any) is DONE. We claim in a single round-trip with `FOR UPDATE SKIP
 * LOCKED` + immediate lease push, mirroring the EmailOutbox pattern
 * (`app/src/app/api/cron/email-outbox/route.ts`).
 *
 * The response is the worker's whole work-order: signed download URL
 * for the source MP4, signed upload URLs for every artifact the kind
 * is expected to produce, and provider hints (which LLM / model to
 * call). Workers never need to do their own presigning or DB writes
 * for ownership-sensitive paths.
 *
 * Auth: CRON_API_KEY (x-api-key). The worker pod gets the secret via
 * envFrom — same Secret as the cron jobs. No HMAC body signature here
 * because the worker is in-cluster only (and the network policy will
 * additionally restrict ingress to the app pod CIDR).
 */

import { Prisma } from '@prisma/client';
import { z } from 'zod';

import { buildAsrInitialPrompt } from '@/lib/ai/asr-prompt';
import { glossaryForEvent, glossaryHints } from '@/lib/ai/glossary';
import { POSTPROD_JOB_KINDS, type PostprodJobKind } from '@/lib/ai/job-classes';
import { withErrorHandling } from '@/lib/api-handler';
import { assertCronApiKey } from '@/lib/auth/cron';
import { AppError, NotFoundError, ValidationError } from '@/lib/errors';
import { prisma } from '@/lib/db';
import { buildLiveTimeline, recordingTimeZero } from '@/lib/postprod/live-timeline';
import {
  artifactMimeType,
  artifactPath,
  expectedArtifactsForJob,
  postprodJobPayloadSchema,
} from '@/lib/ai';
import type { redactPayloadSchema, reportPayloadSchema, translateTextPayloadSchema } from '@/lib/ai/schemas';
import {
  resolveAsrProvider,
  resolveLlmProvider,
  resolveMtProvider,
  resolveTtsProvider,
} from '@/lib/ai/providers';
import {
  presignArtifactDownload,
  presignArtifactUpload,
} from '@/lib/storage/postprod';
import { sottotitoliPerIlWorker, trascrizionePerIlWorker } from '@/lib/ai/transcript-input';
import { tryDecryptPII } from '@/lib/crypto/pii';
import { postprodJobAttemptsTotal, postprodJobsCompletedTotal } from '@/lib/metrics';
import { buildEventFeedbackReport } from '@/lib/feedback/event-feedback-report';
import { ingressoResoconto } from '@/lib/report/input';
import { scriviNumeriResoconto } from '@/lib/report/job';
import { metricheResoconto } from '@/lib/report/metrics';
import { MOTIVO_MOTORE_ASSENTE } from '@/lib/text-translation/enqueue';
import { cartelloRimozione } from '@/lib/recording/redaction/card';
import { MOTIVO_VIDEO_CAMBIATO, URL_RIMOZIONE_MINUTI } from '@/lib/recording/redaction/job';
import { riapriRichiesteSenzaLavoro } from '@/lib/recording/redaction/requests';
import {
  chiudiLavoroPresoSenzaTracce,
  tracceUtilizzabili,
  type RegistrazioneConTracce,
} from '@/lib/ai/track-inputs';
import { logPostprodJob } from '@/lib/audit/admin-audit';

export const dynamic = 'force-dynamic';

const claimRequestSchema = z.object({
  /** Worker pod name — recorded as leased_by for observability. */
  workerId: z.string().min(1).max(120),
  /** Lease horizon, in minutes. Default 30, max 120. */
  leaseMinutes: z.number().int().min(1).max(120).optional(),
  /** I tipi di job che questo worker sa eseguire (lib/ai/job-classes): un
   *  worker senza GPU non prende una trascrizione. Assente: tutti. */
  kinds: z.array(z.enum(POSTPROD_JOB_KINDS)).min(1).max(POSTPROD_JOB_KINDS.length).optional(),
});

interface ClaimedRow {
  id: string;
  /** Nullo per i lavori dell'evento (REPORT, TRANSLATE_TEXT). */
  recording_id: string | null;
  kind: PostprodJobKind;
  payload: unknown;
  attempts: number;
  next_attempt_at: Date;
  depends_on_id: string | null;
}

export const POST = withErrorHandling(async (request) => {
  assertCronApiKey(request);

  const body = (await request.json()) as unknown;
  const { workerId, leaseMinutes, kinds } = claimRequestSchema.parse(body);
  const soloTipi = kinds
    ? Prisma.sql`AND j.kind::text = ANY(${[...kinds]}::text[])`
    : Prisma.empty;
  const lease = leaseMinutes ?? 30;
  const leaseUntil = new Date(Date.now() + lease * 60_000);

  // Atomic claim. Two conditions on the dependency:
  //   - depends_on_id IS NULL, OR
  //   - the depended-on job is DONE
  // We don't lock the parent because we don't update it.
  const claimed = await prisma.$queryRaw<ClaimedRow[]>`
    WITH ready AS (
      SELECT j.id
      FROM postprod_jobs j
      LEFT JOIN postprod_jobs dep ON dep.id = j.depends_on_id
      WHERE j.status = 'PENDING'
        AND j.next_attempt_at <= NOW()
        AND (j.depends_on_id IS NULL OR dep.status = 'DONE')
        ${soloTipi}
      ORDER BY j.next_attempt_at ASC
      LIMIT 1
      -- Lock ONLY j (the row we claim). Without OF j, Postgres tries to
      -- lock both sides of the LEFT JOIN and rejects locking the
      -- nullable dep side with SQLSTATE 0A000 (FOR UPDATE cannot be
      -- applied to the nullable side of an outer join), which made every
      -- cluster claim 500. We never update dep, so locking it was never
      -- intended.
      FOR UPDATE OF j SKIP LOCKED
    )
    UPDATE postprod_jobs o
    SET status = 'CLAIMED',
        leased_at = NOW(),
        leased_by = ${workerId},
        next_attempt_at = ${leaseUntil},
        attempts = o.attempts + 1,
        updated_at = NOW()
    FROM ready
    WHERE o.id = ready.id
    RETURNING o.id, o.recording_id, o.kind, o.payload, o.attempts,
              o.next_attempt_at, o.depends_on_id
  `;

  if (claimed.length === 0) {
    // 204 No Content MUST NOT carry a body — `Response.json(..., 204)`
    // throws "Invalid response status code 204" in undici and surfaces
    // as a 500. The worker treats 204 as "nothing to claim" (see
    // client.py claim()), so return a bodyless 204.
    return new Response(null, { status: 204 });
  }

  const row = claimed[0]!;
  // Conta ogni claim come "attempt" — il counter cresce monotone ogni
  // volta che un worker riceve un job, indipendentemente dal fatto che
  // poi vada DONE o FAILED. rate(...[5m]) mostra il throughput dei
  // worker attivi.
  postprodJobAttemptsTotal.labels(row.kind).inc();
  await logPostprodJob('POSTPROD_JOB_STARTED', { id: row.id, kind: row.kind, recordingId: row.recording_id }, {
    attempt: row.attempts,
  });

  // Re-validate the payload at claim time. A malformed row stays
  // CLAIMED with attempts++ — the orchestrator's retry policy will
  // eventually move it to FAILED. Returning a 500 lets the worker
  // simply re-poll on the next loop.
  const parsed = postprodJobPayloadSchema.safeParse({
    kind: row.kind,
    payload: row.payload,
  });
  if (!parsed.success) {
    throw new ValidationError(
      `postprod_job ${row.id} has malformed payload: ${parsed.error.message}`,
    );
  }

  // Il resoconto dell'evento non scarica media ne' carica file: gli ingressi
  // si raccolgono adesso (lib/report), i numeri restano nel lavoro e il
  // risultato torna alla rotta del resoconto.
  if (parsed.data.kind === 'REPORT') {
    return rispostaResoconto(row, parsed.data.payload, leaseUntil);
  }
  // La traduzione di titolo e descrizione: il testo e' nel lavoro, il motore
  // e' quello su CPU (nessuna richiesta a vLLM), il risultato torna a
  // api/internal/event-text-translation.
  if (parsed.data.kind === 'TRANSLATE_TEXT') {
    return rispostaTraduzioneTesti(row, parsed.data.payload, leaseUntil);
  }
  // La rimozione di una persona da un video: il video, dove caricare quello
  // ripulito, gli intervalli e il cartello; il risultato torna a
  // api/internal/recording-redaction.
  if (parsed.data.kind === 'REDACT') {
    return rispostaRimozione(row, parsed.data.payload, leaseUntil);
  }
  if (!row.recording_id) {
    throw new ValidationError(`postprod_job ${row.id} (${row.kind}) has no recording`);
  }

  // Fetch Recording + Event for provider routing + source path.
  const recording = await prisma.recording.findUnique({
    where: { id: row.recording_id },
    include: {
      event: {
        select: {
          id: true,
          slug: true,
          aiTargetLocales: true,
          title: true,
          organizerName: true,
          organizers: { select: { name: true }, orderBy: { sortOrder: 'asc' } },
          speakersInfo: true,
          expectedSpeakers: true,
          // Agenda/note (se la funzione è attiva): confluisce nel prompt
          // della sintesi (job SUMMARIZE) — vedi più sotto.
          agendaItems: {
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            select: { label: true, completed: true, status: true, plannedMinutes: true },
          },
        },
      },
      callSession: { select: { endedAt: true } },
      _count: { select: { tracks: true } },
    },
  });
  if (!recording) throw new NotFoundError('Recording');

  const siteSettings = await prisma.siteSetting.findUnique({
    where: { id: 'singleton' },
    select: {
      aiLlmProvider: true,
      aiAsrProvider: true,
      aiTtsEngine: true,
    },
  });

  const llm = resolveLlmProvider({
    siteProvider: siteSettings?.aiLlmProvider ?? 'vllm',
  });
  const asr = resolveAsrProvider({
    siteProvider: siteSettings?.aiAsrProvider ?? 'whisperx',
  });
  const tts = resolveTtsProvider({
    siteProvider: siteSettings?.aiTtsEngine ?? 'piper',
  });

  // Build the upload-targets map: one presigned PUT URL per expected
  // artifact for this job.
  const expected = expectedArtifactsForJob(
    row.kind,
    parsed.data.payload as Record<string, string | undefined>,
  );
  const uploadTargets: Record<
    string,
    { url: string; blobKey: string; contentType: string }
  > = {};
  for (const a of expected) {
    const blobKey = artifactPath(
      {
        eventId: recording.eventId,
        recordingId: recording.id,
        runCount: recording.runCount,
      },
      a.type,
      a.language,
    );
    const contentType = artifactMimeType(a.type);
    const { uploadUrl } = await presignArtifactUpload({
      blobKey,
      contentType,
      expiresInMinutes: lease,
    });
    uploadTargets[a.role] = { url: uploadUrl, blobKey, contentType };
  }

  // Waveform peaks are an OPTIONAL extra output of TRANSCRIBE — handed
  // to the worker as an upload target but deliberately kept OUT of
  // `expectedArtifactsForJob` so the job's DONE accounting (which keys
  // off the expected count) is unaffected. This decouples app/worker
  // rollouts: an old worker that ignores this target still completes
  // the job, and a new worker just registers a bonus WAVEFORM_JSON
  // artifact. The admin transcript editor uses it to draw a waveform
  // without downloading the source MP4.
  if (row.kind === 'TRANSCRIBE' || row.kind === 'TRANSCRIBE_MULTITRACK') {
    const waveformKey = artifactPath(
      {
        eventId: recording.eventId,
        recordingId: recording.id,
        runCount: recording.runCount,
      },
      'WAVEFORM_JSON',
      null,
    );
    const waveformMime = artifactMimeType('WAVEFORM_JSON');
    const presigned = await presignArtifactUpload({
      blobKey: waveformKey,
      contentType: waveformMime,
      expiresInMinutes: lease,
    });
    uploadTargets.waveform = {
      url: presigned.uploadUrl,
      blobKey: waveformKey,
      contentType: waveformMime,
    };
  }

  // DUBBED_VIDEO is an OPTIONAL extra output of DUB (source MP4 muxed
  // with the dubbed audio track). Like waveform, it's kept OUT of
  // expectedArtifactsForJob (best-effort: a mux failure must NOT fail
  // the DUB job — the dubbed AUDIO is the primary deliverable) and the
  // upload target is handed out manually here.
  if (row.kind === 'DUB') {
    const targetLang = (parsed.data.payload as { targetLanguage?: string }).targetLanguage;
    if (targetLang) {
      const dvKey = artifactPath(
        { eventId: recording.eventId, recordingId: recording.id, runCount: recording.runCount },
        'DUBBED_VIDEO',
        targetLang,
      );
      const dvMime = artifactMimeType('DUBBED_VIDEO');
      const dvPresigned = await presignArtifactUpload({
        blobKey: dvKey,
        contentType: dvMime,
        expiresInMinutes: lease,
      });
      uploadTargets.dubbedVideo = {
        url: dvPresigned.uploadUrl,
        blobKey: dvKey,
        contentType: dvMime,
      };
    }
  }

  // Inputs: dependency artifacts the worker needs to read. For now
  // SUMMARIZE/TRANSLATE need the transcript raw JSON produced by
  // TRANSCRIBE (which is recorded as TRANSCRIPT_JSON). We look it up
  // by (recordingId, type, language=NULL).
  const inputs: Array<{
    role: string;
    downloadUrl: string;
    blobKey: string;
    participantId?: string;
    displayName?: string | null;
    startOffsetMs?: number;
  }> = [];
  // Mappa diarLabel→nome reale (Speaker DB): la passiamo al worker per
  // SUMMARIZE/TRANSLATE così la SINTESI e i sottotitoli tradotti usano il
  // nome reale del relatore invece di "SPEAKER_00". Su multitrack i nomi (JWT)
  // ci sono se le tracce li portano (tracceAlWorker); su blind diarization
  // compaiono dopo il mapping admin (→ ri-esegui SUMMARIZE).
  // Speaker.displayName è in chiaro (vedi transcript route che lo usa diretto).
  const speakerNames: Record<string, string> = {};
  const sourceDownloadUrl = await presignArtifactDownload({
    blobKey: recording.blobKey,
    expiresInMinutes: lease,
  });

  if (row.kind === 'TRANSCRIBE_MULTITRACK') {
    // ADR-013: una traccia audio per partecipante. Passiamo al worker le
    // signed URL + l'identità certa (dal JWT del portale, decifrata qui)
    // + l'offset per il merge. Il worker trascrive ogni traccia senza
    // diarization e fonde via multitrack.merge_tracks.
    const tracce = await tracceAlWorker(recording, lease, { daTrascrivere: true });
    // Le tracce sono sparite dopo l'accodamento: al worker il lavoro fallirebbe a
    // ogni tentativo, quindi si chiude qui.
    if (tracce.length === 0) {
      await chiudiLavoroPresoSenzaTracce(row.id, recording.id, row.attempts);
      return new Response(null, { status: 204 });
    }
    inputs.push(...tracce);
  }

  if (row.kind === 'ARCHIVE') {
    // Archivio multi-traccia. Il worker muxa:
    //   - il mix video Jibri (sourceDownloadUrl, già presignato sopra),
    //   - una traccia audio per partecipante (role="track", con nome +
    //     offset; allineate via cross-correlazione lato worker),
    //   - i sottotitoli sorgente (role="subtitle", il TRANSCRIPT_VTT).
    // Le tracce purgate (audioPurgedAt) non sono più disponibili: se
    // l'evento non ha retainParticipantTracks l'archivio conterrà solo
    // il video + i sottotitoli (degradazione pulita).
    inputs.push(...(await tracceAlWorker(recording, lease, { daTrascrivere: false })));
    // Sottotitoli sorgente (best-effort): se il TRANSCRIBE non è ancora
    // completato non c'è VTT — l'archivio si genera comunque senza.
    // Corretti anch'essi, se la trascrizione e' stata rivista
    // (lib/ai/transcript-input).
    const vtt = await sottotitoliPerIlWorker(recording, lease);
    if (vtt) {
      inputs.push({
        role: 'subtitle',
        downloadUrl: vtt.downloadUrl,
        blobKey: vtt.blobKey,
        displayName: vtt.language ?? recording.sourceLanguage ?? 'it',
      });
    }
  }

  if (row.kind === 'SUMMARIZE' || row.kind === 'TRANSLATE' || row.kind === 'DUB') {
    // Prisma's findUnique on a composite key with a nullable column
    // can't match NULL via the generated input type (NULL is treated
    // as "distinct" in SQL but not as a value in TypeScript), so we
    // use findFirst with the equality semantics we need.
    // La trascrizione corretta a mano si riscrive nell'archivio prima di
    // firmarne l'indirizzo: il worker legge il file, non la banca dati
    // (lib/ai/transcript-input).
    const transcript = await trascrizionePerIlWorker(recording, lease);
    if (!transcript) {
      // Defensive: dependency check above should have prevented this, and the
      // translations route refuses a transcript from the live captions (no
      // stored file to hand over).
      throw new AppError(
        `claim ${row.id}: transcript missing (or from the live captions) despite DONE dependency`,
        500,
        'POSTPROD_INCONSISTENT_DEPS',
      );
    }
    inputs.push({
      role: 'transcript',
      downloadUrl: transcript.downloadUrl,
      blobKey: transcript.blobKey,
    });

    // Nomi reali per la sintesi/traduzione (vedi speakerNames sopra).
    const speakerRows = await prisma.speaker.findMany({
      where: { recordingId: recording.id, displayName: { not: null } },
      select: { diarLabel: true, displayName: true },
    });
    for (const sp of speakerRows) {
      if (sp.displayName) speakerNames[sp.diarLabel] = sp.displayName;
    }

    // TRANSLATE: fornisci ANCHE la sintesi strutturata SORGENTE
    // (SUMMARY_JSON nella lingua sorgente) così il worker la traduce →
    // SUMMARY_JSON[target] + TRANSLATION_MD[target]. Se l'evento non ha
    // aiSummaryEnabled l'artifact non esiste: input assente e il worker
    // salta la sintesi tradotta (niente più placeholder vuoto).
    if (row.kind === 'TRANSLATE') {
      const srcLang =
        recording.sourceLanguage ??
        (parsed.data.payload as { sourceLanguage?: string }).sourceLanguage ??
        'it';
      const summaryJson = await prisma.postprodArtifact.findFirst({
        where: { recordingId: recording.id, type: 'SUMMARY_JSON', language: srcLang },
        select: { blobKey: true },
      });
      if (summaryJson) {
        const sUrl = await presignArtifactDownload({
          blobKey: summaryJson.blobKey,
          expiresInMinutes: lease,
        });
        inputs.push({ role: 'summary', downloadUrl: sUrl, blobKey: summaryJson.blobKey });
      }
    }

    // DUB richiede ANCHE il TRANSLATION_VTT della lingua target —
    // contiene i segmenti tradotti con timestamp originali su cui
    // il TTS allinea l'audio generato.
    if (row.kind === 'DUB') {
      const targetLang = (parsed.data.payload as { targetLanguage?: string })
        .targetLanguage;
      if (!targetLang) {
        throw new AppError('DUB payload missing targetLanguage', 400, 'POSTPROD_BAD_PAYLOAD');
      }
      const translation = await prisma.postprodArtifact.findFirst({
        where: {
          recordingId: recording.id,
          type: 'TRANSLATION_VTT',
          language: targetLang,
        },
        select: { blobKey: true },
      });
      if (!translation) {
        throw new AppError(
          `DUB claim ${row.id}: TRANSLATION_VTT for ${targetLang} missing despite DONE dep`,
          500,
          'POSTPROD_INCONSISTENT_DEPS',
        );
      }
      const tUrl = await presignArtifactDownload({
        blobKey: translation.blobKey,
        expiresInMinutes: lease,
      });
      inputs.push({
        role: 'translatedTranscript',
        downloadUrl: tUrl,
        blobKey: translation.blobKey,
      });
    }
  }

  // Per la sintesi: inietta l'agenda (punti + stato) nel payload, così il
  // worker la include nel prompt LLM. Funzione opzionale: se non ci sono
  // item (agenda spenta/vuota) il payload resta senza.
  // E la cronologia della sala, sulla base dei tempi della trascrizione:
  // quando si e' aperto un argomento, chiuso un sondaggio, alzata una mano.
  const agenda = recording.event.agendaItems ?? [];
  let payloadOut: unknown = parsed.data.payload;
  if (row.kind === 'SUMMARIZE') {
    const multitrack = recording._count.tracks > 0;
    // Una registrazione composita nasce a file caricato: il suo avvio vero e'
    // quello che chi modera ha riferito dalla sala, se c'e'. Si cerca dove
    // deve stare: circa una durata prima della creazione (il caricamento la
    // sposta in avanti di qualche minuto, mai indietro). Un avvio fuori da
    // quella finestra e' di un'altra registrazione.
    const durataMs = (recording.durationSec ?? 0) * 1000;
    const avviata =
      multitrack || durataMs <= 0
        ? null
        : await prisma.liveAction
            .findFirst({
              where: {
                eventId: recording.event.id,
                kind: 'recording.started',
                at: {
                  gte: new Date(recording.createdAt.getTime() - durataMs - 30 * 60_000),
                  lte: new Date(recording.createdAt.getTime() - durataMs + 2 * 60_000),
                },
              },
              orderBy: { at: 'desc' },
              select: { at: true },
            })
            .catch(() => null);
    const { t0, exact } = recordingTimeZero({
      mediaStartedAt: recording.mediaStartedAt,
      createdAt: recording.createdAt,
      durationSec: recording.durationSec,
      multitrack,
      journaledStart: avviata?.at ?? null,
    });
    // La cronologia arricchisce la sintesi, non la condiziona: se non si
    // legge, la sintesi parte senza (il job e' gia' preso in carico).
    let timeline: Awaited<ReturnType<typeof buildLiveTimeline>> | null = null;
    try {
      timeline = await buildLiveTimeline({
        eventId: recording.event.id,
        t0,
        exact,
        // Fino alla fine di questa registrazione, se se ne sa la durata: una
        // sessione con piu' registrazioni non mescola le loro cronologie.
        until:
          durataMs > 0
            ? new Date(t0.getTime() + durataMs)
            : (recording.callSession?.endedAt ?? new Date()),
      });
    } catch (err) {
      console.error(`[postprod-claim] job ${row.id}: cronologia della sala non letta`, err);
    }
    payloadOut = {
      ...(parsed.data.payload as Record<string, unknown>),
      ...(agenda.length > 0 && { agenda }),
      ...(timeline && (timeline.entries.length > 0 || timeline.chapters.length > 0) && { timeline }),
    };
  }

  const glossary = await glossaryForEvent(recording.event.id);

  return Response.json(
    {
      claimed: true,
      jobId: row.id,
      recordingId: row.recording_id,
      kind: row.kind,
      payload: payloadOut,
      attempts: row.attempts,
      leaseExpiresAt: leaseUntil.toISOString(),
      sourceDownloadUrl,
      uploadTargets,
      inputs,
      speakerNames,
      providerHints: {
        llmProvider: llm.provider,
        asrProvider: asr.provider,
        ttsProvider: tts.engine,
        llmBaseUrl: llm.baseUrl,
        llmModelId: llm.modelId,
        asrModelId: asr.modelId,
        ttsVoicesPath: tts.voicesPath,
        // Context-aware quality knobs (TRANSCRIBE job).
        // - initial_prompt: nomi propri + termini specifici dell'evento. Non
        //   alla multitraccia: le tracce di una persona sono quasi tutte
        //   silenzio, e su un silenzio Whisper ripete il suggerimento.
        // - expectedSpeakers: forza k nella diarization se admin lo sa.
        ...(row.kind === 'TRANSCRIBE'
          ? {
              asrInitialPrompt: buildAsrInitialPrompt(recording.event, glossary),
              expectedSpeakers: recording.event.expectedSpeakers ?? undefined,
            }
          : {}),
        // Il glossario (lib/ai/glossary): forme della trascrizione,
        // traduzioni fisse e pronunce del doppiaggio.
        glossary: glossaryHints(glossary),
      },
    },
    { status: 200 },
  );
});

/** Il claim di un lavoro REPORT: gli ingressi del resoconto e il modello da usare. */
async function rispostaResoconto(
  row: ClaimedRow,
  payload: z.infer<typeof reportPayloadSchema>,
  leaseUntil: Date
): Promise<Response> {
  // Le valutazioni servono ai numeri e al testo: si leggono una volta.
  const valutazioni = await buildEventFeedbackReport(payload.eventId);
  const metrics = await metricheResoconto(
    payload.eventId,
    payload.sourceLanguage,
    valutazioni
  );
  const reportInput = metrics
    ? await ingressoResoconto(
        payload.eventId,
        payload.sourceLanguage,
        metrics,
        valutazioni
      )
    : null;
  if (!metrics || !reportInput) throw new NotFoundError('Event');
  // I numeri restano nel lavoro: la consegna li rilegge di qui, non dal
  // worker. Se nel frattempo il lavoro e' stato preso da un claim successivo
  // o cancellato, non si rifa'.
  if (!(await scriviNumeriResoconto(row.id, row.attempts, metrics))) return new Response(null, { status: 204 });
  const siteSettings = await prisma.siteSetting.findUnique({
    where: { id: 'singleton' },
    select: { aiLlmProvider: true },
  });
  const llm = resolveLlmProvider({ siteProvider: siteSettings?.aiLlmProvider ?? 'vllm' });
  const glossary = await glossaryForEvent(payload.eventId);
  return Response.json({
    claimed: true,
    jobId: row.id,
    recordingId: row.recording_id,
    kind: row.kind,
    payload: {
      eventId: payload.eventId,
      sourceLanguage: payload.sourceLanguage,
      targetLanguages: payload.targetLanguages,
    },
    attempts: row.attempts,
    leaseExpiresAt: leaseUntil.toISOString(),
    sourceDownloadUrl: '',
    uploadTargets: {},
    inputs: [],
    reportInput,
    providerHints: {
      llmProvider: llm.provider,
      llmBaseUrl: llm.baseUrl,
      llmModelId: llm.modelId,
      glossary: glossaryHints(glossary),
    },
  });
}

/**
 * Il claim di un lavoro TRANSLATE_TEXT: il testo da tradurre, il motore di
 * traduzione su CPU e il glossario. Senza motore (tolto dall'installazione
 * dopo la richiesta) il lavoro non potrebbe mai andare: si chiude come
 * fallito invece di tornare in coda a ogni giro.
 */
async function rispostaTraduzioneTesti(
  row: ClaimedRow,
  payload: z.infer<typeof translateTextPayloadSchema>,
  leaseUntil: Date
): Promise<Response> {
  const motore = resolveMtProvider();
  if (!motore) {
    const chiusi = await prisma.$executeRaw`
      UPDATE postprod_jobs
      SET status = 'FAILED', completed_at = NOW(), leased_at = NULL, leased_by = NULL,
          last_error = ${MOTIVO_MOTORE_ASSENTE}, updated_at = NOW()
      WHERE id = ${row.id}::uuid AND status = 'CLAIMED' AND attempts = ${row.attempts}
    `;
    if (chiusi > 0) postprodJobsCompletedTotal.labels('TRANSLATE_TEXT', 'FAILED').inc();
    return new Response(null, { status: 204 });
  }
  const glossary = await glossaryForEvent(payload.eventId);
  return Response.json({
    claimed: true,
    jobId: row.id,
    recordingId: null,
    kind: row.kind,
    payload: {
      eventId: payload.eventId,
      sourceLanguage: payload.sourceLanguage,
      targetLanguages: payload.targetLanguages,
      sourceHash: payload.sourceHash,
    },
    attempts: row.attempts,
    leaseExpiresAt: leaseUntil.toISOString(),
    sourceDownloadUrl: '',
    uploadTargets: {},
    inputs: [],
    textInput: {
      sourceLanguage: payload.sourceLanguage,
      targetLanguages: payload.targetLanguages,
      title: payload.title,
      description: payload.description,
      sourceHash: payload.sourceHash,
    },
    providerHints: {
      mtBaseUrl: motore.baseUrl,
      mtModelId: motore.modelId,
      glossary: glossaryHints(glossary),
    },
  });
}

/**
 * Il claim di un lavoro REDACT: il video da cui partire, dove caricare quello
 * ripulito, gli intervalli e il cartello nella lingua della registrazione. Se
 * nel frattempo la registrazione ha un altro video (o non c'e' piu'), il lavoro
 * si chiude come fallito: la richiesta torna allo staff, che la invia di nuovo.
 * Gli indirizzi firmati durano piu' del lease: ricodificare un video lungo
 * richiede tempo, e il caricamento arriva alla fine.
 */
async function rispostaRimozione(
  row: ClaimedRow,
  payload: z.infer<typeof redactPayloadSchema>,
  leaseUntil: Date
): Promise<Response> {
  const registrazione = await prisma.recording.findUnique({
    where: { id: payload.recordingId },
    select: { blobKey: true, durationSec: true },
  });
  if (!registrazione || registrazione.blobKey !== payload.sourceKey) {
    const chiusi = await prisma.$executeRaw`
      UPDATE postprod_jobs
      SET status = 'FAILED', completed_at = NOW(), leased_at = NULL, leased_by = NULL,
          last_error = ${MOTIVO_VIDEO_CAMBIATO}, updated_at = NOW()
      WHERE id = ${row.id}::uuid AND status = 'CLAIMED' AND attempts = ${row.attempts}
    `;
    if (chiusi > 0) {
      postprodJobsCompletedTotal.labels('REDACT', 'FAILED').inc();
      await riapriRichiesteSenzaLavoro(prisma, row.id);
    }
    return new Response(null, { status: 204 });
  }
  const sourceDownloadUrl = await presignArtifactDownload({
    blobKey: payload.sourceKey,
    expiresInMinutes: URL_RIMOZIONE_MINUTI,
  });
  const { uploadUrl } = await presignArtifactUpload({
    blobKey: payload.targetKey,
    contentType: 'video/mp4',
    expiresInMinutes: URL_RIMOZIONE_MINUTI,
  });
  return Response.json({
    claimed: true,
    jobId: row.id,
    recordingId: null,
    kind: row.kind,
    payload: {
      requestId: payload.requestId,
      recordingId: payload.recordingId,
      intervals: payload.intervals,
      language: payload.language,
    },
    attempts: row.attempts,
    leaseExpiresAt: leaseUntil.toISOString(),
    sourceDownloadUrl,
    uploadTargets: {
      redactedVideo: { url: uploadUrl, blobKey: payload.targetKey, contentType: 'video/mp4' },
    },
    inputs: [],
    redaction: {
      intervals: payload.intervals,
      durationSec: registrazione.durationSec,
      // Il cartello in PNG (base64), o null: il worker copre allora con un riquadro scuro.
      card: await cartelloRimozione(payload.language),
    },
    providerHints: {},
  });
}

/**
 * Le tracce per partecipante da passare al worker (trascrizione multitraccia,
 * archivio): quelle utilizzabili (lib/ai/track-inputs), con l'identita' certa
 * (dal JWT del portale, decifrata qui), l'offset per il merge e un indirizzo
 * firmato. Senza nome al worker, nome e voce non si legano mai: l'etichetta
 * della voce resta anonima nella sintesi e nell'archivio. Il nome dato dallo
 * staff alla voce resta com'e'.
 */
async function tracceAlWorker(
  recording: RegistrazioneConTracce,
  lease: number,
  { daTrascrivere }: { daTrascrivere: boolean },
): Promise<Array<{
  role: 'track';
  downloadUrl: string;
  blobKey: string;
  participantId: string;
  displayName: string | null;
  startOffsetMs: number;
}>> {
  const tracce = [];
  for (const tr of await tracceUtilizzabili(prisma, recording, { daTrascrivere })) {
    tracce.push({
      role: 'track' as const,
      downloadUrl: await presignArtifactDownload({ blobKey: tr.blobKey, expiresInMinutes: lease }),
      blobKey: tr.blobKey,
      participantId: tr.participantId,
      displayName: tr.displayName && tr.nominabile ? tryDecryptPII(tr.displayName) : null,
      startOffsetMs: tr.startOffsetMs,
    });
  }
  return tracce;
}
