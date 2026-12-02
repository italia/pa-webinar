// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { SiteSetting } from '@prisma/client';

import messages from '@/i18n/messages/it.json';

import ScalingTab from './scaling-tab';

function setup() {
  const updateField = vi.fn();
  const { container } = render(
    <NextIntlClientProvider locale="it" messages={messages} timeZone="Europe/Rome">
      <ScalingTab
        settings={
          { id: 'x', eventGracePeriodMinutes: 30, jvbMaxReplicas: 6 } as SiteSetting
        }
        updateField={updateField}
      />
    </NextIntlClientProvider>
  );
  const type = (id: string, value: string) =>
    fireEvent.change(container.querySelector<HTMLInputElement>(`#${id}`)!, {
      target: { value },
    });
  return { updateField, type };
}

describe('ScalingTab number fields', () => {
  it('accepts -1 and 0 for the overtime cap', () => {
    const { updateField, type } = setup();
    type('eventGracePeriodMinutes', '-1');
    expect(updateField).toHaveBeenLastCalledWith('eventGracePeriodMinutes', -1);
    type('eventGracePeriodMinutes', '0');
    expect(updateField).toHaveBeenLastCalledWith('eventGracePeriodMinutes', 0);
  });

  it('keeps the stored value while a field is empty or out of range', () => {
    const { updateField, type } = setup();
    type('eventGracePeriodMinutes', '');
    type('eventGracePeriodMinutes', '-2');
    type('jvbMaxReplicas', '');
    type('jvbMaxReplicas', '0');
    expect(updateField).not.toHaveBeenCalled();
  });

  it('stores a sizing figure once it is a positive number', () => {
    const { updateField, type } = setup();
    type('jvbMaxReplicas', '3');
    expect(updateField).toHaveBeenCalledWith('jvbMaxReplicas', 3);
  });
});
