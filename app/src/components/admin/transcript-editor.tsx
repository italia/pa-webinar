// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

/**
 * Admin transcript editor.
 *
 * Loaded lazily inside an expanded recording row in the postprod
 * dashboard. Lets the operator fix ASR mistakes (text) and diarization
 * mis-attributions (speaker) segment-by-segment, then saves a sparse
 * batch of edits to `/api/admin/postprod/recordings/[id]/transcript`.
 *
 * State model: `edits` holds only changed segments keyed by index. A
 * segment is "dirty" when its working value differs from the value the
 * API returned. Saving PUTs the dirty set, then refetches.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { useTranslations } from 'next-intl';

import { SkeletonLines } from '@/components/ui/skeleton';

import TranscriptTimeline, {
  type TimelineControls,
  type Waveform,
} from './transcript-timeline';

class FetchError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

const fetcher = (url: string): Promise<unknown> =>
  fetch(url, { credentials: 'include' }).then((r) => {
    if (!r.ok) throw new FetchError(r.status);
    return r.json();
  });

interface EditableSegment {
  index: number;
  start: number;
  end: number;
  text: string;
  speaker: string | null;
  /** Il testo come l'ha prodotto la macchina, solo dove differisce da quello
   *  corrente. Null quando coincidono o quando non è stato conservato. */
  originalText?: string | null;
}

interface RosterEntry {
  diarLabel: string;
  displayName: string | null;
}

interface TranscriptResponse {
  recordingId: string;
  sourceLanguage: string;
  durationSec: number | null;
  segments: EditableSegment[];
  speakers: RosterEntry[];
  waveform: Waveform | null;
  /** Null per la trascrizione dai sottotitoli live: non c'e' audio. */
  mediaUrl: string | null;
  /** False when no TRANSCRIPT_JSON exists yet (pipeline not run / still
   *  processing) — distinct from an existing transcript with 0 segments. */
  hasTranscript: boolean;
  /** Presente dalla prima correzione: dice quando è stato conservato il testo
   *  della macchina e quale modello l'aveva prodotto. */
  original?: {
    capturedAt: string;
    modelId: string | null;
    modelVersion: string | null;
    /** Falso se il numero di segmenti non coincide: in quel caso non si
     *  confronta riga per riga. */
    comparable: boolean;
    /** Falso quando il testo conservato potrebbe già includere correzioni
     *  fatte prima che questa funzione esistesse. */
    certainMachineOrigin: boolean;
  } | null;
  /** Quando una persona ha corretto questa trascrizione. */
  revisedAt?: string | null;
}

interface Draft {
  text: string;
  speaker: string | null;
}

function fmtTs(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export default function TranscriptEditor({
  recordingId,
  status,
  onSaved,
}: {
  recordingId: string;
  /** Recording.status — lets the not-ready state say "processing" vs "run AI". */
  status?: string;
  onSaved?: () => void;
}) {
  const t = useTranslations('admin.postprod');
  const { data, error, isLoading, mutate } = useSWR<TranscriptResponse>(
    `/api/admin/postprod/recordings/${recordingId}/transcript`,
    fetcher as (url: string) => Promise<TranscriptResponse>,
  );

  // index -> working draft. Absent = untouched.
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  // Spento di default: la versione della macchina è un riferimento da
  // consultare, non qualcosa che deve stare sempre sotto gli occhi mentre si
  // corregge.
  const [mostraOriginale, setMostraOriginale] = useState(false);
  // Cancellazione, non correzione: applica le stesse modifiche anche al testo
  // conservato della macchina. Spento di default, perché una correzione
  // ordinaria non deve riscrivere ciò che la macchina aveva prodotto — ma
  // senza questo comando una riga svuotata resterebbe nella copia, e chi la
  // svuota crederebbe di averla cancellata.
  const [redazione, setRedazione] = useState(false);
  const playerRef = useRef<TimelineControls | null>(null);
  const segScrollRef = useRef<HTMLDivElement>(null);

  const rosterLabel = useMemo(() => {
    const map = new Map<string, string>();
    for (const sp of data?.speakers ?? []) {
      map.set(sp.diarLabel, sp.displayName ? `${sp.displayName} (${sp.diarLabel})` : sp.diarLabel);
    }
    return map;
  }, [data?.speakers]);

  // Identity used for the timeline's speaker colours — displayName when
  // mapped, else the raw diar label — so colours match the public panel.
  const identityFor = useMemo(() => {
    const map = new Map<string, string>();
    for (const sp of data?.speakers ?? []) {
      map.set(sp.diarLabel, sp.displayName ?? sp.diarLabel);
    }
    return (speaker: string | null): string | null =>
      speaker ? map.get(speaker) ?? speaker : null;
  }, [data?.speakers]);

  // Keep the segment row under the playhead visible as the audio plays.
  useEffect(() => {
    if (activeIndex < 0) return;
    const container = segScrollRef.current;
    const row = container?.querySelector(`[data-seg="${activeIndex}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (error) {
    const code = (error as { status?: number }).status ?? 0;
    // 401 = expired admin session (common on this page): tell them to re-login,
    // not that the transcript is broken. Everything else shows the HTTP code.
    if (code === 401) {
      return <p className="text-danger small mb-0">{t('editSessionExpired')}</p>;
    }
    return <p className="text-danger small mb-0">{t('editLoadError', { code })}</p>;
  }
  if (isLoading || !data) {
    return <SkeletonLines lines={6} loadingLabel={t('editLoading')} />;
  }
  if (!data.hasTranscript) {
    // No transcript artifact yet — distinguish "still processing" from "never
    // run" so the operator knows whether to wait or press «Genera AI».
    const processing = status === 'POSTPROD_QUEUED' || status === 'POSTPROD_RUNNING';
    return (
      <p className="text-secondary small mb-0">
        {processing ? t('editProcessing') : t('editNotReady')}
      </p>
    );
  }
  if (data.segments.length === 0) {
    return <p className="text-secondary small mb-0">{t('editEmpty')}</p>;
  }

  function draftFor(seg: EditableSegment): Draft {
    return drafts[seg.index] ?? { text: seg.text, speaker: seg.speaker };
  }
  function isDirty(seg: EditableSegment): boolean {
    const d = drafts[seg.index];
    if (!d) return false;
    return d.text !== seg.text || (d.speaker ?? null) !== (seg.speaker ?? null);
  }

  function setDraft(seg: EditableSegment, patch: Partial<Draft>): void {
    setSavedMsg(null);
    setSaveError(null);
    setDrafts((prev) => {
      const base = prev[seg.index] ?? { text: seg.text, speaker: seg.speaker };
      return { ...prev, [seg.index]: { ...base, ...patch } };
    });
  }

  const dirtySegments = data.segments.filter(isDirty);

  async function save(): Promise<void> {
    if (dirtySegments.length === 0) return;
    // Il valore spedito decide come va letta la risposta: si legge una volta
    // sola, all'inizio. Il cambio in corsa lo impedisce `disabled={saving}`
    // sulla casella; questa è la lettura unica del contratto.
    const cancellazione = redazione;
    setSaving(true);
    setSavedMsg(null);
    setSaveError(null);
    try {
      const edits = dirtySegments.map((seg) => {
        const d = draftFor(seg);
        return { index: seg.index, text: d.text, speaker: d.speaker };
      });
      const r = await fetch(
        `/api/admin/postprod/recordings/${recordingId}/transcript`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ edits, redactOriginal: cancellazione }),
        },
      );
      if (!r.ok) {
        // Surface the backend's specific reason (e.g. "Unknown speaker label")
        // instead of a bare HTTP code, and render it as an error (not green).
        const body = (await r.json().catch(() => null)) as { error?: string } | null;
        setSaveError(
          body?.error
            ? t('editFailedDetail', { message: body.error })
            : t('editFailed', { code: r.status }),
        );
        return;
      }
      const res = (await r.json()) as {
        textChanges: number;
        speakerChanges: number;
        // Presenti solo in risposta a una cancellazione: la rotta li emette
        // con uno spread condizionato a `redactOriginal`.
        redazioniApplicate?: number;
        archivioAggiornato?: boolean;
      };
      // Le modifiche si azzerano solo se sono state applicate davvero. Con la
      // riscrittura dell'archivio fallita si chiede di ripetere la
      // cancellazione: azzerandole, il pulsante da ripremere resterebbe
      // disabilitato, perche' si abilita solo con modifiche in sospeso.
      if (!(cancellazione && res.archivioAggiornato === false)) setDrafts({});
      if (!cancellazione) {
        setSavedMsg(
          t('editSaved', {
            text: res.textChanges,
            speaker: res.speakerChanges,
          }),
        );
      } else if (res.archivioAggiornato === false) {
        // La banca dati è già riscritta, il file archiviato no: la frase
        // rimossa resta scaricabile. La casella NON si spegne — il nuovo
        // tentativo deve restare una cancellazione — e non si mostra nessun
        // messaggio di successo accanto all'errore.
        setSavedMsg(null);
        setSaveError(t('redactArchiveFailed'));
      } else if (!res.redazioniApplicate) {
        // Le correzioni sono state scritte; nel testo conservato non c'era
        // nulla da togliere per le righe toccate. Si dichiara e basta: non ha
        // senso chiedere di ripetere un'operazione dall'esito identico.
        setRedazione(false);
        setSavedMsg(null);
        setSaveError(t('redactNothingRemoved'));
      } else {
        // Una cancellazione vale per il salvataggio in cui è stata chiesta, e
        // per quello soltanto. Lasciata accesa, la correzione successiva
        // riscriverebbe di nascosto il testo della macchina delle righe
        // toccate: esattamente ciò che questo comando esiste per non fare.
        setRedazione(false);
        setSavedMsg(t('redactSaved', { n: res.redazioniApplicate }));
      }
      await mutate();
      onSaved?.();
    } catch {
      setSaveError(t('editFailed', { code: 0 }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="d-flex align-items-center gap-2 mb-2">
        <strong className="small">{t('editTranscriptTitle')}</strong>
        <span className="badge bg-light text-dark">{data.sourceLanguage}</span>
        {data.revisedAt ? (
          <span className="badge bg-warning text-dark" title={t('revisedHint')}>
            {t('revisedBadge')}
          </span>
        ) : null}
        {data.original && !data.original.certainMachineOrigin ? (
          <span className="badge bg-light text-dark" title={t('originalUncertainHint')}>
            {t('originalUncertain')}
          </span>
        ) : null}
        {data.original ? (
          <button
            type="button"
            className={`btn btn-sm ${mostraOriginale ? 'btn-secondary' : 'btn-outline-secondary'}`}
            aria-pressed={mostraOriginale}
            onClick={() => setMostraOriginale((v) => !v)}
            title={
              data.original.comparable
                ? t('originalToggleHint')
                : t('originalNotComparable')
            }
            disabled={!data.original.comparable}
          >
            {t('originalToggle')}
          </button>
        ) : null}
        <div className="ms-auto d-flex align-items-center gap-2">
          {savedMsg && <span className="small text-success">{savedMsg}</span>}
          {saveError && <span className="small text-danger">{saveError}</span>}
          {dirtySegments.length > 0 && (
            <span className="small text-secondary">
              {t('editDirty', { n: dirtySegments.length })}
            </span>
          )}
          {data.original ? (
            <div className="form-check form-check-inline mb-0">
              <input
                className="form-check-input"
                type="checkbox"
                id="redazione-originale"
                checked={redazione}
                disabled={saving}
                onChange={(e) => setRedazione(e.target.checked)}
              />
              <label
                className="form-check-label small"
                htmlFor="redazione-originale"
                title={t('redactHint')}
              >
                {t('redactLabel')}
              </label>
            </div>
          ) : null}
          <button
            type="button"
            className={`btn btn-sm ${redazione ? 'btn-danger' : 'btn-primary'}`}
            disabled={dirtySegments.length === 0 || saving}
            onClick={() => void save()}
          >
            {saving ? t('editSaving') : redazione ? t('redactSave') : t('editSave')}
          </button>
        </div>
      </div>

      <p className="small text-secondary mb-2">{t('editHint')}</p>

      <TranscriptTimeline
        mediaUrl={data.mediaUrl}
        waveform={data.waveform}
        durationSec={data.durationSec}
        segments={data.segments.map((s) => ({
          index: s.index,
          start: s.start,
          end: s.end,
          speaker: s.speaker,
        }))}
        identityFor={identityFor}
        controlsRef={playerRef}
        onActiveIndexChange={setActiveIndex}
      />

      <div
        ref={segScrollRef}
        className="border rounded"
        style={{ maxHeight: 420, overflowY: 'auto', background: '#fff' }}
      >
        <table className="table table-sm align-middle mb-0">
          <tbody>
            {data.segments.map((seg) => {
              const d = draftFor(seg);
              const dirty = isDirty(seg);
              const active = seg.index === activeIndex;
              const rowClass = dirty
                ? 'table-warning'
                : active
                  ? 'table-info'
                  : undefined;
              return (
                <tr key={seg.index} data-seg={seg.index} className={rowClass}>
                  <td className="text-nowrap small" style={{ width: 64 }}>
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 text-decoration-none"
                      onClick={() => playerRef.current?.seekTo(seg.start)}
                      title={t('editSeek')}
                    >
                      {fmtTs(seg.start)}
                    </button>
                  </td>
                  <td style={{ width: 200 }}>
                    <select
                      className="form-select form-select-sm"
                      value={d.speaker ?? ''}
                      onChange={(e) =>
                        setDraft(seg, { speaker: e.target.value === '' ? null : e.target.value })
                      }
                    >
                      <option value="">{t('editSpeakerNone')}</option>
                      {data.speakers.map((sp) => (
                        <option key={sp.diarLabel} value={sp.diarLabel}>
                          {rosterLabel.get(sp.diarLabel) ?? sp.diarLabel}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <textarea
                      className="form-control form-control-sm"
                      rows={Math.min(4, Math.max(1, Math.ceil(d.text.length / 80)))}
                      value={d.text}
                      onChange={(e) => setDraft(seg, { text: e.target.value })}
                    />
                    {mostraOriginale && seg.originalText ? (
                      <p
                        className="mt-1 mb-0 small text-muted"
                        style={{ borderLeft: '3px solid #c5c7c9', paddingLeft: '.5rem' }}
                      >
                        <span className="fw-semibold">{t('originalLabel')}</span>{' '}
                        {seg.originalText}
                      </p>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
