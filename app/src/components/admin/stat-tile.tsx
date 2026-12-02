// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { ReactNode } from 'react';
import { Card, CardBody } from 'design-react-kit';

/**
 * The tile with one highlighted figure on the administration summary pages:
 * a label, a value and, under it, an optional note.
 */
export default function StatTile({
  label,
  value,
  color = 'var(--app-text)',
  children,
}: {
  label: ReactNode;
  value: ReactNode;
  /** Color of the value: an `--app-*` token or a design system color. */
  color?: string;
  /** The note under the value. */
  children?: ReactNode;
}) {
  return (
    <Card className="border-0 shadow-sm h-100">
      <CardBody className="p-3">
        <div
          className="text-muted"
          style={{ fontSize: '0.72rem', textTransform: 'uppercase' }}
        >
          {label}
        </div>
        <div className="fw-bold" style={{ fontSize: '1.6rem', color }}>
          {value}
        </div>
        {children}
      </CardBody>
    </Card>
  );
}
