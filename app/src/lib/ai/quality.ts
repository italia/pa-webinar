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
 * - Summaries: the share of words a person changed in the summary in the
 *   language of the event. One text per summary: the structured summary the
 *   editor always saves, or its Markdown when only that changed.
 * - Human review: the share of public outputs approved, and how long approval
 *   took. The approvals the upgrade gave to outputs already public are left
 *   out: no person gave them.
 *
 * An output belongs to the period in which its current content was produced
 * (`producedTime`), since a new run rewrites the same row.
 *
 * Only numbers leave this module. The texts are decrypted here, compared and
 * dropped: no name, no word, no event. The indicators have no thresholds:
 * they are a baseline to read over time (docs/POSTPROD.md § Quality
 * indicators).
 */

import type { PostprodArtifactType } from '@prisma/client';

import { tryDecryptPII } from '@/lib/crypto/pii';
import { prisma } from '@/lib/db';
import { TIPI_PUBBLICI } from '@/lib/events/closing';

/** Words, lower case, without punctuation: the usual normalisation of a WER. */
export function words(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      // One apostrophe, whichever the keyboard typed: dell’ente is dell'ente.
      .replace(/[\u2018\u2019\u02bc]/gu, "'")
      .replace(/[^\p{L}\p{N}\s']/gu, ' ')
      .split(/\s+/)
      // An apostrophe counts only inside a word: ‘quoted’ is quoted.
      .map((w) => w.replace(/^'+|'+$/g, ''))
      .filter(Boolean)
  );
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

/** The times that date an output, and the job that wrote its current content. */
export interface OutputTimes {
  createdAt: Date;
  producedAt: Date | null;
  job: { createdAt: Date; startedAt: Date | null };
}

const TIMES = {
  createdAt: true,
  producedAt: true,
  job: { select: { createdAt: true, startedAt: true } },
} as const;

/**
 * When the current content of an output was produced. The pipeline sets
 * `producedAt` at every write. A release before that column, during the
 * rollout or after a rollback, leaves it empty or at an earlier run, but
 * records the job that wrote the content: its start is the later time.
 */
export function producedTime(a: OutputTimes): Date {
  const own = a.producedAt ?? a.createdAt;
  const job = a.job.startedAt ?? a.job.createdAt;
  return own > job ? own : job;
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

/** The indicators of the outputs produced between `from` and `to`. */
export async function qualityIndicators(
  from: Date,
  to: Date
): Promise<QualityIndicators> {
  const period = { gte: from, lt: to };
  // Every output whose own time or job start falls in the period: the
  // production time is the later of the two, checked below.
  const candidates = {
    OR: [
      { producedAt: period },
      { producedAt: null, createdAt: period },
      { job: { startedAt: period } },
      { job: { startedAt: null, createdAt: period } },
    ],
  };
  const inPeriod = (a: OutputTimes) => {
    const t = producedTime(a);
    return t >= from && t < to;
  };

  const [transcriptsAll, transcriptsCorrected, summaryRows, reviewedAll] =
    await Promise.all([
      prisma.postprodArtifact.findMany({
        where: { ...candidates, type: 'TRANSCRIPT_JSON' },
        select: TIMES,
      }),
      prisma.postprodArtifact.findMany({
        where: {
          ...candidates,
          type: 'TRANSCRIPT_JSON',
          original: { certainMachineOrigin: true },
        },
        select: { ...TIMES, inlineBody: true, original: { select: { body: true } } },
      }),
      prisma.postprodArtifact.findMany({
        where: { ...candidates, type: { in: ['SUMMARY_MD', 'SUMMARY_JSON'] } },
        select: {
          ...TIMES,
          recordingId: true,
          language: true,
          type: true,
          inlineBody: true,
          original: { select: { body: true, certainMachineOrigin: true } },
        },
      }),
      prisma.postprodArtifact.findMany({
        where: { ...candidates, type: { in: TIPI_PUBBLICI } },
        select: {
          ...TIMES,
          approvedAt: true,
          approvedByStaffId: true,
          upgradeApprovedAt: true,
        },
      }),
    ]);
  const transcriptsProduced = transcriptsAll.filter(inPeriod).length;
  const transcripts = transcriptsCorrected.filter(inPeriod);
  const reviewed = reviewedAll.filter(inPeriod);

  // The upgrade to human review approved what was already public, with no
  // person: those outputs leave the count and the share. A later approval by
  // a person has another instant.
  const reviewedByPeople = reviewed.filter(
    (r) =>
      !(
        r.approvedAt &&
        r.approvedByStaffId === null &&
        r.upgradeApprovedAt?.getTime() === r.approvedAt.getTime()
      )
  );

  let edits = 0;
  let referenceWords = 0;
  let segments = 0;
  let reassigned = 0;
  let comparedTranscripts = 0;
  for (const t of transcripts) {
    const machine = segmentsOf(t.original?.body ?? null);
    const corrected = segmentsOf(t.inlineBody);
    const c = machine && corrected ? compareTranscripts(machine, corrected) : null;
    // Saved without a change: nobody corrected anything.
    if (!c || (c.edits === 0 && c.reassigned === 0)) continue;
    comparedTranscripts += 1;
    edits += c.edits;
    referenceWords += c.referenceWords;
    segments += c.segments;
    reassigned += c.reassigned;
  }

  // A summary is the one in the language of the event: the language of its
  // Markdown, since a translation is TRANSLATION_MD with a structured copy.
  const key = (r: { recordingId: string; language: string | null }) =>
    `${r.recordingId}\u0000${r.language ?? ''}`;
  const rows = summaryRows.filter(inPeriod);
  const sources = new Set(rows.filter((r) => r.type === 'SUMMARY_MD').map(key));
  const changedWords = (r: (typeof rows)[number]) => {
    if (!r.original?.certainMachineOrigin) return null;
    const machine = summaryText(r.type, r.original.body);
    const corrected = summaryText(r.type, r.inlineBody);
    if (machine === null || corrected === null) return null;
    const reference = words(corrected);
    const changed = wordEdits(reference, words(machine));
    return changed > 0 ? { changed, words: reference.length } : null;
  };
  let summaryEdits = 0;
  let summaryWords = 0;
  let comparedSummaries = 0;
  for (const k of sources) {
    const of = (type: PostprodArtifactType) =>
      rows.find((r) => r.type === type && key(r) === k);
    const json = of('SUMMARY_JSON');
    const md = of('SUMMARY_MD');
    // The editor always saves the structured summary, and the Markdown only
    // when a person changed it by hand: one text per summary, the structured
    // one first.
    const c = (json && changedWords(json)) ?? (md && changedWords(md)) ?? null;
    if (!c) continue;
    comparedSummaries += 1;
    summaryEdits += c.changed;
    summaryWords += c.words;
  }

  const approved = reviewedByPeople.filter((r) => r.approvedAt !== null);
  const hours = approved.map(
    (r) => (r.approvedAt!.getTime() - producedTime(r).getTime()) / 3_600_000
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
      produced: sources.size,
      corrected: comparedSummaries,
      wordsChanged: ratio(summaryEdits, summaryWords, comparedSummaries),
    },
    review: {
      produced: reviewedByPeople.length,
      approvedCount: approved.length,
      approved: ratio(approved.length, reviewedByPeople.length),
      // An approval earlier than the content it approved cannot be measured
      // (a run dated by its job's start, for one): left out, not instant.
      medianHoursToApproval: median(hours.filter((h) => h >= 0)),
    },
  };
}
