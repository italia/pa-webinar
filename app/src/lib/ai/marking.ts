// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Marcatura degli output della post-produzione AI quando lasciano il portale
 * (AI Act, art. 50): nella pagina il badge lo dice a chi legge, ma un file
 * scaricato o un sottotitolo caricato da un altro player viaggiano da soli.
 *
 * La marcatura si aggiunge al momento di servire il file, non nel worker: vale
 * cosi' anche per gli output gia' prodotti, e il file conservato resta quello
 * che il worker rilegge (le traduzioni partono dai sottotitoli conservati).
 */

/** Intestazione HTTP su ogni risposta che serve un output AI. */
export const AI_GENERATED_HEADER = 'X-AI-Generated';
export const AI_GENERATED_HEADER_VALUE = 'true';

const NOTICE =
  'AI-generated content (EU AI Act, Art. 50): produced automatically by the ' +
  'PA Webinar post-production pipeline; it may contain errors, and the ' +
  'recording remains the authoritative source.';

const REVISED = 'Revised by a person after automatic generation.';

/**
 * First line of the machine-readable NOTE block. The worker writes the bare
 * block (`NOTE` + this line) into every WebVTT file it stores, and
 * `buildVtt` does the same for the files the portal rewrites, so a subtitle
 * served straight from storage is marked too.
 */
export const VTT_MARKER_LINE = 'ai-generated: true';

/**
 * WebVTT: a NOTE block right after the header, which players ignore. When
 * the file already holds the bare block, the notice and the revision line
 * are added to it instead of writing a second one.
 */
export function markVtt(vtt: string, opts: { revised?: boolean } = {}): string {
  const lines = vtt.replace(/^\uFEFF/, '').split('\n');
  const extra = [`ai-notice: ${NOTICE}`, ...(opts.revised ? [`ai-revision: ${REVISED}`] : [])];

  const existing = lines.findIndex(
    (line, i) => line.trim() === VTT_MARKER_LINE && lines[i - 1]?.trim() === 'NOTE',
  );
  if (existing !== -1) {
    let end = existing + 1;
    while (end < lines.length && lines[end]!.trim() !== '') end += 1;
    const block = lines.slice(existing, end);
    const missing = extra.filter((l) => !block.some((b) => b.startsWith(l.slice(0, l.indexOf(':') + 1))));
    if (missing.length === 0) return vtt;
    return [...lines.slice(0, end), ...missing, ...lines.slice(end)].join('\n');
  }

  const note = ['NOTE', VTT_MARKER_LINE, ...extra].join('\n');
  // The header is the first line (WEBVTT, optionally followed by text), then
  // metadata lines up to the first blank line.
  let end = 1;
  while (end < lines.length && lines[end]!.trim() !== '') end += 1;
  return [...lines.slice(0, end), '', note, ...lines.slice(end)].join('\n');
}

/**
 * SubRip has no comments: the notice becomes the first cue, in the language
 * of the subtitles. It lasts up to four seconds and ends before the first
 * real cue when there is room for it; with speech from the very start the
 * two cues overlap and players show both.
 */
export const SRT_NOTICE_MAX_SECONDS = 4;

export function srtNoticeEnd(firstCueStart: number | undefined): number {
  if (firstCueStart === undefined || firstCueStart < 1) return SRT_NOTICE_MAX_SECONDS;
  return Math.min(SRT_NOTICE_MAX_SECONDS, firstCueStart);
}

/** Testo piano: una riga d'avviso in testa. */
export function markPlainText(text: string, opts: { revised?: boolean } = {}): string {
  const head = `[${NOTICE}${opts.revised ? ` ${REVISED}` : ''}]`;
  return `${head}\n\n${text}`;
}

/** Markdown: un commento leggibile da macchina e la stessa riga d'avviso. */
export function markMarkdown(md: string, opts: { revised?: boolean } = {}): string {
  const meta = `<!-- ai-generated: true${opts.revised ? '; ai-revision: human' : ''} -->`;
  return `${meta}\n\n_${NOTICE}${opts.revised ? ` ${REVISED}` : ''}_\n\n${md}`;
}
