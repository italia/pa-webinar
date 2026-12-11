// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/crypto/pii', () => ({ tryDecryptPII: (v: string | null) => v }));

import {
  compareTranscripts,
  producedTime,
  summaryText,
  wordEdits,
  words,
} from './quality';

describe('words', () => {
  it('lower-cases and drops punctuation, keeping apostrophes and accents', () => {
    expect(words('Buongiorno, è l’ora: PA-Webinar 2026!')).toEqual([
      'buongiorno',
      'è',
      "l'ora",
      'pa',
      'webinar',
      '2026',
    ]);
    expect(words("dell'ente")).toEqual(["dell'ente"]);
    // The typographic apostrophe is the same word: no edit for a smart quote.
    expect(words('dell’ente dellʼente')).toEqual(["dell'ente", "dell'ente"]);
    expect(wordEdits(words("dell'ente"), words('dell’ente'))).toBe(0);
    // Quotes around a word are not part of it, typographic or not.
    expect(words("il ‘smart working’ e 'altro'")).toEqual([
      'il',
      'smart',
      'working',
      'e',
      'altro',
    ]);
    expect(words('  ')).toEqual([]);
  });
});

describe('wordEdits', () => {
  it('counts substitutions, insertions and deletions', () => {
    expect(wordEdits(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(0);
    expect(wordEdits(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(1);
    expect(wordEdits(['a', 'b', 'c'], ['a', 'c'])).toBe(1);
    expect(wordEdits(['a', 'c'], ['a', 'b', 'c'])).toBe(1);
    expect(wordEdits([], ['a', 'b'])).toBe(2);
    expect(wordEdits(['a', 'b'], [])).toBe(2);
    expect(wordEdits(['the', 'cat', 'sat'], ['a', 'cat', 'sat', 'down'])).toBe(2);
  });
});

describe('compareTranscripts', () => {
  const machine = [
    { text: 'buongiorno a tutti', speaker: 'SPEAKER_00' },
    { text: 'parliamo di intelligenza artificale', speaker: 'SPEAKER_00' },
    { text: 'grazie', speaker: 'SPEAKER_01' },
  ];

  it('pools the word edits and counts the segments given to another speaker', () => {
    const corrected = [
      { text: 'Buongiorno a tutti.', speaker: 'SPEAKER_00' },
      { text: 'parliamo di intelligenza artificiale', speaker: 'SPEAKER_01' },
      { text: 'grazie', speaker: 'SPEAKER_01' },
    ];
    expect(compareTranscripts(machine, corrected)).toEqual({
      edits: 1,
      referenceWords: 8,
      segments: 3,
      reassigned: 1,
    });
  });

  it('leaves out a pair whose segments cannot be aligned', () => {
    expect(compareTranscripts(machine, machine.slice(1))).toBeNull();
  });
});

describe('summaryText', () => {
  it('keeps Markdown as it is and reads every string of a JSON summary', () => {
    expect(summaryText('SUMMARY_MD', '# Title\n\nText')).toBe('# Title\n\nText');
    expect(
      summaryText(
        'SUMMARY_JSON',
        JSON.stringify({
          overall_summary: 'Uno',
          topics: [{ title: 'Due', start_mmss: '01:00' }],
        })
      )
    ).toBe('Uno Due 01:00');
    expect(summaryText('SUMMARY_JSON', 'not json')).toBeNull();
  });
});

describe('producedTime', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 0, 1, h));
  const job = { createdAt: at(1), startedAt: at(2) };

  it('takes the time the pipeline recorded for the current content', () => {
    expect(producedTime({ createdAt: at(0), producedAt: at(5), job })).toEqual(at(5));
  });

  it('takes the start of the job when a previous release rewrote the row', () => {
    // Left at an earlier run, or empty on a row the previous release created.
    expect(producedTime({ createdAt: at(0), producedAt: at(0), job })).toEqual(at(2));
    expect(producedTime({ createdAt: at(0), producedAt: null, job })).toEqual(at(2));
    expect(
      producedTime({
        createdAt: at(0),
        producedAt: null,
        job: { ...job, startedAt: null },
      })
    ).toEqual(at(1));
  });
});
