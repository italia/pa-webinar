// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useState } from 'react';
import { Button } from 'design-react-kit';
import { useTranslations } from 'next-intl';

import { useConfirm } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { DEFAULT_RECORDING_RETENTION_DAYS } from '@/lib/recording/retention-options';

/**
 * Gives the recordings with no deletion date the default period, counted from
 * now (`POST /api/admin/settings/recording-retention`), after a confirmation.
 * Nothing does it by itself.
 */
export default function ApplyRecordingRetention() {
  const t = useTranslations('admin.settings.features');
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function apply() {
    const ok = await confirm({
      title: t('applyRetentionConfirmTitle'),
      message: t('applyRetentionConfirm', { days: DEFAULT_RECORDING_RETENTION_DAYS }),
      confirmLabel: t('applyRetention', { days: DEFAULT_RECORDING_RETENTION_DAYS }),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/settings/recording-retention', {
        method: 'POST',
      });
      if (!res.ok) {
        toast.error(t('applyRetentionFailed'));
        return;
      }
      const { events } = (await res.json()) as { events: number };
      toast.success(t('applyRetentionDone', { count: events }));
    } catch {
      toast.error(t('applyRetentionFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <Button color="primary" outline size="sm" disabled={busy} onClick={apply}>
        {t('applyRetention', { days: DEFAULT_RECORDING_RETENTION_DAYS })}
      </Button>
      <small className="text-muted d-block mt-1">
        {t('applyRetentionHelp', { days: DEFAULT_RECORDING_RETENTION_DAYS })}
      </small>
    </div>
  );
}
