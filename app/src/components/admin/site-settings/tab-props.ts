// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { SiteSetting } from '@prisma/client';

/** What every tab of the site settings form receives. */
export interface TabProps {
  settings: SiteSetting;
  updateField: <K extends keyof SiteSetting>(key: K, value: SiteSetting[K]) => void;
}
