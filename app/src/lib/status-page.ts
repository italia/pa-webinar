// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Who sees the data of the status page.
 *
 * The `/status` page and the routes behind it publish the state of the
 * services and the shape of the installation (public hostnames, replicas).
 * In-cluster details (the Kubernetes namespace, the in-cluster ports, the
 * runtime version) are only in the infrastructure map an administrator
 * receives (`statusDataViewer`). Publishing the page is the administration's
 * choice (`SiteSetting.statusPageEnabled`): with it off, the page does not
 * exist and only the administrator sees its data, in the infrastructure map of
 * the administration area.
 *
 * `/api/status` is a partial exception: the live room asks it whether the
 * video bridge is ready, so with the page off it still answers, but only with
 * those values (see the route).
 */

import { cookies } from 'next/headers';

import { isAdminAuthenticated } from '@/lib/auth/admin-session';
import { getSettings } from '@/lib/settings';

/**
 * `public`: pagina accesa, la risposta è uguale per chiunque e una cache
 * condivisa può tenerla. `admin`: pagina spenta, la vede solo l'amministratore
 * — la risposta dipende dal suo cookie e non deve finire in una cache
 * condivisa, che la servirebbe a chi riceverebbe 404. `none`: 404.
 */
export type StatusDataAccess = 'public' | 'admin' | 'none';

export async function statusDataAccess(): Promise<StatusDataAccess> {
  if ((await getSettings()).statusPageEnabled) return 'public';
  return (await isAdminAuthenticated(await cookies())) ? 'admin' : 'none';
}

export async function statusDataVisible(): Promise<boolean> {
  return (await statusDataAccess()) !== 'none';
}

/**
 * Who reads a route whose answer has two levels of detail
 * (`/api/status/infrastructure`). `admin`: every detail, in an answer kept out
 * of shared caches. `public`: the view published on the status page. `none`:
 * 404. Unlike `statusDataAccess`, it reads the session even while the page is
 * public, because the administrator's answer is not the visitor's.
 */
export type StatusDataViewer = 'admin' | 'public' | 'none';

export async function statusDataViewer(): Promise<StatusDataViewer> {
  if (await isAdminAuthenticated(await cookies())) return 'admin';
  return (await getSettings()).statusPageEnabled ? 'public' : 'none';
}

/** L'intestazione di cache di una risposta vista solo dall'amministratore. */
export const ADMIN_ONLY_CACHE_CONTROL = 'private, no-store';
