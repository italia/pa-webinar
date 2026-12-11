// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useTranslations } from 'next-intl';

import {
  NESSUNA_CANCELLAZIONE,
  retentionChoices,
} from '@/lib/recording/retention-options';
import { useOptionalSettings } from '@/lib/settings-context';

/**
 * La scelta della durata della registrazione (`recordingDeleteAfterDays`), nel
 * wizard e nei modelli: le stesse voci del pannello della registrazione. Null =
 * nessuna cancellazione automatica, offered only where the instance allows it
 * or when it is the value already there (`retentionChoices`).
 */
export default function RecordingRetentionSelect({
  id,
  value,
  onChange,
  describedBy,
}: {
  id: string;
  value: number | null;
  onChange: (giorni: number | null) => void;
  describedBy?: string;
}) {
  const t = useTranslations('recording');
  const keepForeverAllowed = useOptionalSettings()?.recordingKeepForeverAllowed ?? false;
  return (
    <select
      id={id}
      className="form-select"
      value={value ?? NESSUNA_CANCELLAZIONE}
      onChange={(e) => {
        const giorni = Number(e.target.value);
        onChange(giorni === NESSUNA_CANCELLAZIONE ? null : giorni);
      }}
      aria-describedby={describedBy}
    >
      {retentionChoices(keepForeverAllowed, value).map((opzione) => (
        <option key={opzione.value} value={opzione.value}>
          {t(opzione.labelKey)}
        </option>
      ))}
    </select>
  );
}
