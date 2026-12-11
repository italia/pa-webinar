// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Transcript serialisation helpers (TS side).
 *
 * Mirror of `infra/ai/worker/vtt.py` so that a transcript edited from
 * the admin editor regenerates a WebVTT artifact byte-compatible with
 * what the Python worker would have produced. Keeping the two in sync
 * matters: the player loads `TRANSCRIPT_VTT` directly, and the public
 * download endpoint derives `.srt`/`.txt` from `TRANSCRIPT_JSON`. After
 * an edit we rewrite the JSON (source of truth) and regenerate the VTT
 * from the same segments, so every downstream consumer stays coherent.
 */

import { createHash } from 'crypto';

import { VTT_MARKER_LINE } from '@/lib/ai/marking';
import { tryDecryptPII } from '@/lib/crypto/pii';

/**
 * Decode an inline (encrypted) TRANSCRIPT_JSON body into an object.
 * Shared by the admin transcript editor, the public transcript route, and
 * the reliability panel so all three read transcripts identically — returns
 * null on missing/undecryptable/corrupt input.
 */
export function parseInlineTranscriptJson<T = unknown>(inlineBody: string | null): T | null {
  if (!inlineBody) return null;
  const decoded = tryDecryptPII(inlineBody);
  if (!decoded) return null;
  try {
    return JSON.parse(decoded) as T;
  } catch {
    return null;
  }
}

export interface TranscriptSegmentLike {
  start: number;
  end: number;
  text: string;
  speaker?: string | null;
}

/** HH:MM:SS.mmm — matches the worker's `_format_ts`. */
function formatTs(seconds: number): string {
  const s = seconds < 0 ? 0 : seconds;
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  // 06.3f → two integer digits, three decimals, zero-padded.
  const ss = secs.toFixed(3).padStart(6, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Serialise segments to a WebVTT string identical in shape to the
 * worker's `segments_to_vtt`: each cue carries a `<v Label>` voice tag
 * AND a visible `Label: ` text prefix (browsers hide `<v>` and `::cue(v)`
 * styling is inconsistent, so the redundant prefix is the only reliable
 * way to show who is speaking in the overlay).
 *
 * `speakerNames` maps diarLabel → human displayName. When a label has
 * no mapping we keep the raw diar label, exactly like the worker.
 *
 * Like the worker's file, it opens with the bare machine-readable AI marker
 * (`NOTE` + `ai-generated: true`), so the file stays marked when it is served
 * from storage rather than through `markVtt`.
 */
export function buildVtt(
  segments: TranscriptSegmentLike[],
  speakerNames: Map<string, string> = new Map(),
): string {
  const lines: string[] = ['WEBVTT', '', 'NOTE', VTT_MARKER_LINE, ''];
  let i = 1;
  for (const seg of segments) {
    const text = (seg.text ?? '').trim();
    if (!text) continue;
    const start = formatTs(Number(seg.start) || 0);
    const end = formatTs(Number(seg.end) || 0);
    const speaker = seg.speaker ?? null;
    const label = speaker ? speakerNames.get(speaker) ?? speaker : null;
    lines.push(String(i));
    lines.push(`${start} --> ${end}`);
    lines.push(label ? `<v ${label}>${label}: ${text}` : text);
    lines.push('');
    i += 1;
  }
  return lines.join('\n');
}

/**
 * Il testo semplice della trascrizione, nello stesso formato del file che
 * produce il worker (`segments_to_plain_text`):
 * `[HH:MM:SS] Nome: testo`, una riga per segmento non vuoto. Senza un nome
 * per l'etichetta resta l'etichetta, come nel file del worker.
 */
export function buildPlainText(
  segments: TranscriptSegmentLike[],
  speakerNames: Map<string, string> = new Map(),
): string {
  const out: string[] = [];
  for (const seg of segments) {
    const text = (seg.text ?? '').trim();
    if (!text) continue;
    const ts = formatTs(Number(seg.start) || 0).split('.')[0];
    const speaker = seg.speaker || 'SPEAKER_??';
    out.push(`[${ts}] ${speakerNames.get(speaker) ?? speaker}: ${text}`);
  }
  return out.join('\n');
}

/** sha256 hex of a UTF-8 string — matches the worker's content_hash. */
export function sha256Hex(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}
