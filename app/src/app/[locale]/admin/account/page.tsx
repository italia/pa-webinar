// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { getLocale, getTranslations } from 'next-intl/server';

import { staffOLogin } from '@/lib/auth/staff-page';
import AccountSecurity from '@/components/admin/account-security';
import AdminPageHeader from '@/components/admin/admin-page-header';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations('admin.mfa');
  return { title: t('accountTitle') };
}

/** The signed-in account's own security: the second sign-in step (ADR-024). */
export default async function AccountPage() {
  await staffOLogin(await getLocale());
  const t = await getTranslations('admin.mfa');
  return (
    <div className="container py-5">
      <AdminPageHeader title={t('accountTitle')} />
      <AccountSecurity />
    </div>
  );
}
