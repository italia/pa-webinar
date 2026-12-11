// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { getLocale, getTranslations } from 'next-intl/server';

import AdminPageHeader from '@/components/admin/admin-page-header';
import { adminPageMetadata, adminPageTitle } from '@/components/admin/admin-page-title';
import { Link } from '@/i18n/navigation';
import { qualityIndicators, type Ratio } from '@/lib/ai/quality';
import { soloAdmin } from '@/lib/auth/staff-page';

export const dynamic = 'force-dynamic';

const PERIODS = [30, 90, 365] as const;

export function generateMetadata() {
  return adminPageMetadata('/admin/postprod/quality');
}

/**
 * Quality indicators of the AI post-production, for the whole installation:
 * numbers only, no event, no text (lib/ai/quality). For administrators.
 */
export default async function AiQualityPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const locale = await getLocale();
  const denied = await soloAdmin(locale);
  if (denied) return denied;

  const t = await getTranslations('admin.aiQuality');
  const requested = Number((await searchParams).days);
  const days = (PERIODS as readonly number[]).includes(requested) ? requested : 90;
  const to = new Date();
  const q = await qualityIndicators(new Date(to.getTime() - days * 86_400_000), to);

  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const hours = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'hour',
    maximumFractionDigits: 1,
  });
  const share = (r: Ratio) => (r.value === null ? t('noData') : percent.format(r.value));

  const rows: { label: string; value: string; basis: string }[] = [
    {
      label: t('transcriptsWer'),
      value: share(q.transcripts.wordErrorRate),
      basis: t('basisOf', {
        part: q.transcripts.corrected,
        total: q.transcripts.produced,
      }),
    },
    {
      label: t('speakerReassigned'),
      value: share(q.transcripts.speakerReassigned),
      basis: t('basisOf', {
        part: q.transcripts.corrected,
        total: q.transcripts.produced,
      }),
    },
    {
      label: t('summariesChanged'),
      value: share(q.summaries.wordsChanged),
      basis: t('basisOf', { part: q.summaries.corrected, total: q.summaries.produced }),
    },
    {
      label: t('approved'),
      value: share(q.review.approved),
      basis: t('basisOf', { part: q.review.approvedCount, total: q.review.produced }),
    },
    {
      label: t('medianApproval'),
      value:
        q.review.medianHoursToApproval === null
          ? t('noData')
          : hours.format(q.review.medianHoursToApproval),
      basis: '',
    },
  ];

  return (
    <div className="container py-5">
      <AdminPageHeader
        title={await adminPageTitle('/admin/postprod/quality')}
        subtitle={t('subtitle')}
      />

      <nav aria-label={t('periodLabel')} className="mb-4">
        <ul className="nav nav-pills">
          {PERIODS.map((p) => (
            <li className="nav-item" key={p}>
              <Link
                href={{ pathname: '/admin/postprod/quality', query: { days: String(p) } }}
                className={`nav-link${p === days ? ' active' : ''}`}
                aria-current={p === days ? 'page' : undefined}
              >
                {t('periodDays', { days: p })}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="table-responsive">
        <table className="table">
          <caption className="visually-hidden">{t('periodDays', { days })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('colIndicator')}</th>
              <th scope="col" className="text-end">
                {t('colValue')}
              </th>
              <th scope="col" className="text-end">
                {t('colBasis')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row" className="fw-normal">
                  {r.label}
                </th>
                <td className="text-end">{r.value}</td>
                <td className="text-end">{r.basis}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-muted small mt-3">{t('note')}</p>
    </div>
  );
}
