// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { PIPER_ENGINE_LICENSE, buildPipelineSnapshot, withoutSpeakerNames } from './pipeline-snapshot';

/** Shape projection for assertions (buildPipelineSnapshot returns a loose
 *  Record<string, unknown>; we narrow it here for typed access in tests). */
interface SnapShape {
  asr: { model: string };
  diarization: { engine: string };
  llm: { model: string | null };
  tts: { engine: string; license: string } | null;
  watermark: string[] | null;
  languages: { source: string; translation: string[]; dubbing: string[] };
  speakers: Array<{ displayName: string | null }>;
  runAt: string;
}

describe('buildPipelineSnapshot', () => {
  const runAt = '2026-06-11T08:00:00.000Z';

  it('derives engines/models/languages/watermark from artifacts', () => {
    const snap = buildPipelineSnapshot(
      [
        { type: 'TRANSCRIPT_JSON', language: null, modelId: 'large-v3', modelVersion: 'whisperx-3.1', watermarkType: null },
        { type: 'SUMMARY_JSON', language: 'it', modelId: 'mistral-small', modelVersion: null, watermarkType: null },
        { type: 'TRANSLATION_VTT', language: 'en', modelId: 'mistral-small', modelVersion: null, watermarkType: null },
        { type: 'TRANSLATION_VTT', language: 'fr', modelId: 'mistral-small', modelVersion: null, watermarkType: null },
        { type: 'DUBBED_AUDIO', language: 'en', modelId: 'piper:en_US-lessac', modelVersion: 'piper-1.2', watermarkType: 'audioseal' },
        { type: 'DUBBED_AUDIO', language: 'fr', modelId: 'piper:fr_FR-tom', modelVersion: 'piper-1.2', watermarkType: 'audioseal' },
      ],
      [{ diarLabel: 'SPEAKER_00', displayName: 'Paolo', totalSpeechSec: 120 }],
      'it',
      runAt,
    ) as unknown as SnapShape;

    expect(snap.asr.model).toBe('large-v3');
    expect(snap.diarization.engine).toBe('pyannote.audio');
    expect(snap.llm.model).toBe('mistral-small');
    expect(snap.tts?.engine).toBe('piper');
    expect(snap.watermark).toEqual(['audioseal']);
    expect(snap.languages).toEqual({ source: 'it', translation: ['en', 'fr'], dubbing: ['en', 'fr'] });
    expect(snap.speakers).toHaveLength(1);
    expect(snap.speakers[0]?.displayName).toBe('Paolo');
    expect(snap.runAt).toBe(runAt);
  });

  it('names the license of the Piper engine the worker pins, not of the voices', () => {
    const requirements = readFileSync(
      path.join(__dirname, '../../../../infra/ai/worker/requirements.txt'),
      'utf8',
    );
    const version = requirements.match(/^piper-tts==(\d+)\.(\d+)\.\d+\s*$/m);
    expect(version).not.toBeNull();
    // piper-tts is MIT up to 1.2 and GPL-3.0-or-later from 1.3 on.
    const [major, minor] = [Number(version![1]), Number(version![2])];
    expect(major === 1 && minor <= 2).toBe(true);
    expect(PIPER_ENGINE_LICENSE).toBe('MIT');

    const snap = buildPipelineSnapshot(
      [{ type: 'DUBBED_AUDIO', language: 'fr', modelId: 'piper:fr_FR-tom-medium', modelVersion: '1.2.0', watermarkType: null }],
      [],
      'it',
      runAt,
    ) as unknown as SnapShape;
    expect(snap.tts?.license).toBe(PIPER_ENGINE_LICENSE);
  });

  it('records the dubbed languages that went out without a watermark', () => {
    const snap = buildPipelineSnapshot(
      [
        { type: 'DUBBED_AUDIO', language: 'fr', modelId: 'piper:fr', modelVersion: '1.2.0', watermarkType: 'audioseal' },
        { type: 'DUBBED_AUDIO', language: 'de', modelId: 'piper:de', modelVersion: '1.2.0', watermarkType: null },
        { type: 'TRANSLATION_VTT', language: 'en', modelId: null, modelVersion: null, watermarkType: null },
      ],
      [],
      'it',
      runAt,
    ) as unknown as { dubbingWithoutWatermark: string[]; watermark: string[] | null };
    expect(snap.dubbingWithoutWatermark).toEqual(['de']);
    expect(snap.watermark).toEqual(['audioseal']);
  });

  it('flags multitrack diarization and null tts when no dub', () => {
    const snap = buildPipelineSnapshot(
      [{ type: 'TRANSCRIPT_JSON', language: null, modelId: 'multitrack', modelVersion: null, watermarkType: null }],
      [],
      'it',
      runAt,
    ) as unknown as SnapShape;
    expect(snap.diarization.engine).toBe('multitrack-recorder');
    expect(snap.tts).toBeNull();
    expect(snap.watermark).toBeNull();
    expect(snap.languages.translation).toEqual([]);
  });
});

describe('withoutSpeakerNames', () => {
  it('drops the names and keeps labels and speaking time', () => {
    const out = withoutSpeakerNames({
      asr: { engine: 'whisperx' },
      speakers: [{ diarLabel: 'SPEAKER_00', displayName: 'Anna Rossi', totalSpeechSec: 42 }],
    }) as { asr: unknown; speakers: Array<Record<string, unknown>> };
    expect(out.speakers).toEqual([{ diarLabel: 'SPEAKER_00', displayName: null, totalSpeechSec: 42 }]);
    expect(out.asr).toEqual({ engine: 'whisperx' });
  });

  it('drops the names of the dubbing voice assignments too', () => {
    const out = withoutSpeakerNames({
      voiceAssignments: [{ diarLabel: 'SPEAKER_01', displayName: 'Mario', voice: 'it_IT-paola' }],
    }) as { voiceAssignments: Array<Record<string, unknown>> };
    expect(out.voiceAssignments).toEqual([{ diarLabel: 'SPEAKER_01', displayName: null, voice: 'it_IT-paola' }]);
  });

  it('returns other values unchanged', () => {
    expect(withoutSpeakerNames(null)).toBeNull();
    const snap = { asr: {} };
    expect(withoutSpeakerNames(snap)).toBe(snap);
  });
});
