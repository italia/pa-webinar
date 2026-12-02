// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import type { ReactNode } from 'react';
import { Card, CardBody } from 'design-react-kit';

/**
 * Il riquadro con un numero in evidenza delle pagine di riepilogo
 * dell'amministrazione: etichetta, valore e, sotto, un'eventuale nota.
 */
export default function StatTile({
  label,
  value,
  color = 'var(--app-text)',
  children,
}: {
  label: ReactNode;
  value: ReactNode;
  /** Colore del valore: un token `--app-*` o un colore del design system. */
  color?: string;
  /** La nota sotto il valore. */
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
