// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Quality indicators of the AI post-production, from data the platform
 * already keeps: no labelling, no reference set.
 *
 * - Transcripts: the word error rate of the machine text against the text a
 *   person corrected in the editor, and the share of segments given to
 *   another speaker there. The machine text is the copy kept at the first
 *   correction (`PostprodOriginalBody`); a transcript nobody corrected is
 *   counted as produced, not as error-free.
 * - Summaries: the share of words a person changed.
 * - Human review: the share of outputs approved, and how long approval took.
 *
 * Only numbers leave this module. The texts are decrypted here, compared and
 * dropped: no name, no word, no event. The indicators have no thresholds:
 * they are a baseline to read over time (docs/POSTPROD.md § Quality
 * indicators).
 */

import type { PostprodArtifactType } from '@prisma/client';

import { tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';

/** Words, lower case, without punctuation: the usual normalisation of a WER. */
export function words(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Word-level edit distance (substitutions, insertions, deletions). */
export function wordEdits(reference: string[], hypothesis: string[]): number {
  if (reference.length === 0) return hypothesis.length;
  if (hypothesis.length === 0) return reference.length;
  let previous = Array.from({ length: hypothesis.length + 1 }, (_, j) => j);
  for (let i = 1; i <= reference.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= hypothesis.length; j += 1) {
      const cost = reference[i - 1] === hypothesis[j - 1] ? 0 : 1;
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + cost
      );
    }
    previous = current;
  }
  return previous[hypothesis.length]!;
}

interface Segment {
  text?: unknown;
  speaker?: unknown;
}

function segmentsOf(body: string | null): Segment[] | null {
  const text = tryDecryptPII(body);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { segments?: unknown };
    return Array.isArray(parsed.segments) ? (parsed.segments as Segment[]) : null;
  } catch {
    return null;
  }
}

const textOf = (s: Segment | undefined) => (typeof s?.text === 'string' ? s.text : '');
const speakerOf = (s: Segment | undefined) =>
  typeof s?.speaker === 'string' ? s.speaker : null;

export interface TranscriptComparison {
  /** Word edits from the machine text to the corrected one. */
  edits: number;
  /** Words of the corrected text: the reference of the WER. */
  referenceWords: number;
  segments: number;
  /** Segments whose speaker changed in the editor. */
  reassigned: number;
}

/**
 * Compares the machine transcript with the corrected one, segment by segment.
 * The editor neither adds nor removes segments; when the counts differ the
 * two cannot be aligned, and the pair is left out (null).
 */
export function compareTranscripts(
  machine: Segment[],
  corrected: Segment[]
): TranscriptComparison | null {
  if (machine.length !== corrected.length) return null;
  const result: TranscriptComparison = {
    edits: 0,
    referenceWords: 0,
    segments: corrected.length,
    reassigned: 0,
  };
  corrected.forEach((segment, i) => {
    const reference = words(textOf(segment));
    result.edits += wordEdits(reference, words(textOf(machine[i])));
    result.referenceWords += reference.length;
    if (speakerOf(segment) !== speakerOf(machine[i])) result.reassigned += 1;
  });
  return result;
}

/** All the text of a summary: Markdown as it is, JSON as its string values. */
export function summaryText(
  type: PostprodArtifactType,
  body: string | null
): string | null {
  const text = tryDecryptPII(body);
  if (text === null || type !== 'SUMMARY_JSON') return text;
  const parts: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === 'string') parts.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  try {
    walk(JSON.parse(text));
  } catch {
    return null;
  }
  return parts.join(' ');
}

/** A ratio with its sample: the indicator and how many items it rests on. */
export interface Ratio {
  value: number | null;
  basis: number;
}

const ratio = (part: number, whole: number, basis = whole): Ratio => ({
  value: whole > 0 ? part / whole : null,
  basis,
});

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface QualityIndicators {
  from: Date;
  to: Date;
  transcripts: {
    produced: number;
    corrected: number;
    /** Word error rate of the corrected transcripts, all words pooled. */
    wordErrorRate: Ratio;
    /** Share of segments given to another speaker, in the corrected transcripts. */
    speakerReassigned: Ratio;
  };
  summaries: {
    produced: number;
    corrected: number;
    /** Share of words changed in the corrected summaries, all words pooled. */
    wordsChanged: Ratio;
  };
  review: {
    produced: number;
    approvedCount: number;
    /** Share of the outputs produced in the period that a person approved. */
    approved: Ratio;
    /** Median time from production to approval, in hours. */
    medianHoursToApproval: number | null;
  };
}

/** The outputs that go to the public and so wait for approval. */
const REVIEWED: PostprodArtifactType[] = [
  'TRANSCRIPT_VTT',
  'SUMMARY_MD',
  'SUMMARY_JSON',
  'SUBTITLE_VTT',
  'TRANSLATION_VTT',
  'TRANSLATION_MD',
  'DUBBED_AUDIO',
];

/** The indicators of the outputs produced between `from` and `to`. */
export async function qualityIndicators(
  from: Date,
  to: Date
): Promise<QualityIndicators> {
  const produced = { createdAt: { gte: from, lt: to } };

  const [transcriptsProduced, transcripts, summariesProduced, summaries, reviewed] =
    await Promise.all([
      prisma.postprodArtifact.count({ where: { ...produced, type: 'TRANSCRIPT_JSON' } }),
      prisma.postprodArtifact.findMany({
        where: {
          ...produced,
          type: 'TRANSCRIPT_JSON',
          original: { certainMachineOrigin: true },
        },
        select: { inlineBody: true, original: { select: { body: true } } },
      }),
      prisma.postprodArtifact.count({
        where: { ...produced, type: { in: ['SUMMARY_MD', 'SUMMARY_JSON'] } },
      }),
      prisma.postprodArtifact.findMany({
        where: {
          ...produced,
          type: { in: ['SUMMARY_MD', 'SUMMARY_JSON'] },
          original: { certainMachineOrigin: true },
        },
        select: { type: true, inlineBody: true, original: { select: { body: true } } },
      }),
      prisma.postprodArtifact.findMany({
        where: { ...produced, type: { in: REVIEWED } },
        select: { createdAt: true, approvedAt: true },
      }),
    ]);

  let edits = 0;
  let referenceWords = 0;
  let segments = 0;
  let reassigned = 0;
  let comparedTranscripts = 0;
  for (const t of transcripts) {
    const machine = segmentsOf(t.original?.body ?? null);
    const corrected = segmentsOf(t.inlineBody);
    const c = machine && corrected ? compareTranscripts(machine, corrected) : null;
    if (!c) continue;
    comparedTranscripts += 1;
    edits += c.edits;
    referenceWords += c.referenceWords;
    segments += c.segments;
    reassigned += c.reassigned;
  }

  let summaryEdits = 0;
  let summaryWords = 0;
  let comparedSummaries = 0;
  for (const s of summaries) {
    const machine = summaryText(s.type, s.original?.body ?? null);
    const corrected = summaryText(s.type, s.inlineBody);
    if (machine === null || corrected === null) continue;
    const reference = words(corrected);
    comparedSummaries += 1;
    summaryEdits += wordEdits(reference, words(machine));
    summaryWords += reference.length;
  }

  const approved = reviewed.filter((r) => r.approvedAt !== null);
  const hours = approved.map(
    (r) => (r.approvedAt!.getTime() - r.createdAt.getTime()) / 3_600_000
  );

  return {
    from,
    to,
    transcripts: {
      produced: transcriptsProduced,
      corrected: comparedTranscripts,
      wordErrorRate: ratio(edits, referenceWords, comparedTranscripts),
      speakerReassigned: ratio(reassigned, segments, comparedTranscripts),
    },
    summaries: {
      produced: summariesProduced,
      corrected: comparedSummaries,
      wordsChanged: ratio(summaryEdits, summaryWords, comparedSummaries),
    },
    review: {
      produced: reviewed.length,
      approvedCount: approved.length,
      approved: ratio(approved.length, reviewed.length),
      medianHoursToApproval: median(hours.map((h) => Math.max(0, h))),
    },
  };
}
