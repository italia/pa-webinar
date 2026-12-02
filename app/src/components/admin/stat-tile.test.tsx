// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import StatTile from './stat-tile';

describe('StatTile', () => {
  it('shows the label, the value and the note under it', () => {
    render(
      <StatTile label="Registrations" value={42}>
        <small>12 shown</small>
      </StatTile>
    );
    expect(screen.getByText('Registrations')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('12 shown')).toBeTruthy();
  });

  it('colors the value, with the text color as default', () => {
    const { rerender } = render(<StatTile label="Joined" value="7" color="#008758" />);
    expect(screen.getByText('7').style.color).toBe('rgb(0, 135, 88)');
    rerender(<StatTile label="Joined" value="7" />);
    expect(screen.getByText('7').style.color).toBe('var(--app-text)');
  });
});
