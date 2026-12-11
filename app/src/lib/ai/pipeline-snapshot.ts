// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Costruzione del `Recording.pipelineSnapshot` — fotografia degli
 * engine/modelli/voci/lingue usati dalla pipeline AI, per la trasparenza
 * AI Act Art. 50 (esposta nella card "Trasparenza del processing").
 *
 * Derivato dagli artefatti realmente prodotti (modelId/modelVersion/
 * watermarkType) + dagli Speaker, quando il Recording raggiunge
 * POSTPROD_DONE/PARTIAL. Prima era sempre `{}` per le run in-cluster
 * (solo la pipeline locale lo popolava).
 */

import { getPublicEnv } from '@/lib/env';

/** License of the Piper engine package that the worker installs. */
export const PIPER_ENGINE_LICENSE = 'MIT';

export interface SnapshotArtifact {
  type: string;
  language: string | null;
  modelId: string | null;
  modelVersion: string | null;
  watermarkType: string | null;
}

export interface SnapshotSpeaker {
  diarLabel: string;
  displayName: string | null;
  totalSpeechSec: number;
}

export function buildPipelineSnapshot(
  artifacts: SnapshotArtifact[],
  speakers: SnapshotSpeaker[],
  sourceLanguage: string | null,
  runAtIso: string,
): Record<string, unknown> {
  const first = (t: string) => artifacts.find((a) => a.type === t) ?? null;
  const distinctLangs = (t: string) =>
    Array.from(
      new Set(
        artifacts
          .filter((a) => a.type === t && a.language)
          .map((a) => a.language as string),
      ),
    );

  const transcript = first('TRANSCRIPT_JSON');
  const summary = first('SUMMARY_JSON') ?? first('SUMMARY_MD');
  const dub = first('DUBBED_AUDIO');
  const isMultitrack = transcript?.modelId === 'multitrack';
  const watermarks = Array.from(
    new Set(artifacts.map((a) => a.watermarkType).filter((w): w is string => !!w)),
  );

  return {
    asr: {
      engine: 'whisperx',
      model: transcript?.modelId ?? 'large-v3',
      version: transcript?.modelVersion ?? null,
    },
    diarization: {
      engine: isMultitrack ? 'multitrack-recorder' : 'pyannote.audio',
      method: isMultitrack ? 'per-participant-track' : 'blind-diarization',
    },
    llm: { engine: 'vllm', model: summary?.modelId ?? null, vendor: 'Mistral AI', license: 'Apache-2.0' },
    // `license` is the license of the Piper engine (piper-tts, pinned in
    // infra/ai/worker/requirements.txt), not of the voices: each voice has
    // its own terms, recorded in scripts/licenses/models.json.
    tts: dub
      ? { engine: 'piper', voice: dub.modelId ?? null, version: dub.modelVersion ?? null, license: PIPER_ENGINE_LICENSE }
      : null,
    watermark: watermarks.length ? watermarks : null,
    // Languages whose dubbed audio has no watermark: it failed, or the
    // operator turned it off with a declared reason (AI_WATERMARK_OFF_REASON).
    dubbingWithoutWatermark: Array.from(
      new Set(
        artifacts
          .filter((a) => a.type === 'DUBBED_AUDIO' && a.language && !a.watermarkType)
          .map((a) => a.language as string),
      ),
    ),
    speakers: speakers.map((s) => ({
      diarLabel: s.diarLabel,
      displayName: s.displayName ?? null,
      totalSpeechSec: s.totalSpeechSec,
    })),
    languages: {
      source: sourceLanguage ?? 'it',
      translation: distinctLangs('TRANSLATION_VTT'),
      dubbing: distinctLangs('DUBBED_AUDIO'),
    },
    runAt: runAtIso,
    // A runtime: la lettura puntata di NEXT_PUBLIC_APP_VERSION la fissava il build.
    pipelineVersion: process.env.GIT_SHA ?? (getPublicEnv('NEXT_PUBLIC_APP_VERSION') || 'cluster'),
  };
}

/**
 * Lo snapshot senza i nomi delle persone: resta la fotografia dei modelli e
 * delle etichette dei parlanti, non chi erano. Si applica quando gli output AI
 * di una registrazione vengono eliminati, perche' i nomi non sopravvivano agli
 * output (e alle righe Speaker) da cui sono stati copiati. Uno snapshot che non
 * e' un oggetto, o senza parlanti, torna invariato.
 */
export function withoutSpeakerNames(snapshot: unknown): unknown {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
  const record = snapshot as Record<string, unknown>;
  const conNomi = NAMED_ARRAYS.filter((k) => Array.isArray(record[k]));
  if (conNomi.length === 0) return snapshot;
  const out: Record<string, unknown> = { ...record };
  for (const k of conNomi) {
    out[k] = (record[k] as unknown[]).map((s) =>
      s && typeof s === 'object' ? { ...(s as Record<string, unknown>), displayName: null } : s,
    );
  }
  return out;
}

/** Gli elenchi dello snapshot che portano nomi di persone: i parlanti e le voci
 *  assegnate dal doppiaggio. */
const NAMED_ARRAYS = ['speakers', 'voiceAssignments'] as const;
