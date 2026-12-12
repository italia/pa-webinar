// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { NextResponse } from 'next/server';

import { withErrorHandling } from '@/lib/api-handler';
import { NotFoundError } from '@/lib/errors';
import { ADMIN_ONLY_CACHE_CONTROL, statusDataAccess } from '@/lib/status-page';
import {
  isPrometheusConfigured,
  queryPrometheusRange,
} from '@/lib/prometheus';
import { METRICS_APP_LABEL } from '@/lib/metrics';
import { cachedProbe } from '@/lib/status/probes';
import { upSelector } from '@/lib/status/prometheus-selectors';

export const dynamic = 'force-dynamic';

const ALLOWED_QUERIES: Record<string, string> = {
  // `up` si seleziona per job e namespace, come le regole di allerta del
  // chart (lib/status/prometheus-selectors).
  uptime: `avg_over_time(${upSelector()}[24h]) * 100`,
  responseTime: `histogram_quantile(0.95, rate(http_request_duration_seconds_bucket{app="${METRICS_APP_LABEL}"}[5m]))`,
  participants: `eventi_jvb_participants{app="${METRICS_APP_LABEL}"}`,
  conferences: `eventi_jvb_conferences{app="${METRICS_APP_LABEL}"}`,
  stress: `eventi_jvb_stress_level{app="${METRICS_APP_LABEL}"}`,
};

export const GET = withErrorHandling(async (request) => {
  // Pagina di stato spenta dall'amministrazione: questi dati servono solo a
  // lei e alla mappa dell'infrastruttura dell'area admin (lib/status-page).
  const access = await statusDataAccess();
  if (access === 'none') throw new NotFoundError('Status page');

  if (!isPrometheusConfigured()) {
    return NextResponse.json({ available: false });
  }

  const url = new URL(request.url);
  const metric = url.searchParams.get('metric');
  // Bounded, because it is part of the cache key below: a range a caller
  // invents must not grow the cache.
  const requestedHours = parseInt(url.searchParams.get('hours') || '4', 10);
  const hours = Number.isFinite(requestedHours) ? Math.min(Math.max(requestedHours, 1), 24) : 4;

  // Own keys only: `constructor` or `toString` are not series.
  const promql = metric && Object.hasOwn(ALLOWED_QUERIES, metric) ? ALLOWED_QUERIES[metric] : undefined;
  if (!metric || !promql) {
    return NextResponse.json({ error: 'Invalid metric' }, { status: 400 });
  }

  const now = Math.floor(Date.now() / 1000);
  const start = String(now - hours * 3600);
  const end = String(now);
  const step = hours <= 1 ? '15' : hours <= 4 ? '60' : '300';

  try {
    // The same series for every reader: one query serves them all for a few seconds.
    const result = await cachedProbe(`status-metrics:${metric}:${hours}`, () =>
      queryPrometheusRange(promql, start, end, step),
    );
    return NextResponse.json({
      available: true,
      metric,
      data: result.data,
    }, {
      // Pubblica solo se lo è la pagina: altrimenti la risposta è quella
      // dell'amministratore, e una cache condivisa la girerebbe a tutti.
      headers: {
        'Cache-Control': access === 'public' ? 'public, max-age=30' : ADMIN_ONLY_CACHE_CONTROL,
      },
    });
  } catch {
    return NextResponse.json({ available: false });
  }
});
