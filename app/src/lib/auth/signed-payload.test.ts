// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { issueChatAttachmentToken } from '@/lib/chat/attachment-token';
import { issueGdprToken } from '@/lib/gdpr/request-token';
import { issueRubricaOptOutToken } from '@/lib/persons/opt-out-token';

import { openPayload, sealPayload } from './signed-payload';

const SECRET = 'a'.repeat(64);

describe('signed payload', () => {
  beforeEach(() => {
    vi.stubEnv('APP_SECRET', SECRET);
    vi.stubEnv('NODE_ENV', 'test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('round-trips a payload, non-ASCII included', () => {
    expect(openPayload(sealPayload('persona:è:1'))).toBe('persona:è:1');
  });

  it('produces URL-safe output without padding', () => {
    expect(sealPayload('a')).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it('rejects a changed payload', () => {
    const [, sig] = sealPayload('person-1:100').split('.');
    const forged = Buffer.from('person-2:100', 'utf8').toString('base64url');
    expect(openPayload(`${forged}.${sig}`)).toBeNull();
  });

  it('rejects a changed, truncated or missing signature', () => {
    const token = sealPayload('person-1:100');
    const [payload, sig] = token.split('.') as [string, string];
    const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    expect(openPayload(`${payload}.${flipped}`)).toBeNull();
    expect(openPayload(`${payload}.${sig.slice(0, -4)}`)).toBeNull();
    expect(openPayload(`${payload}.`)).toBeNull();
    expect(openPayload(payload)).toBeNull();
    expect(openPayload(`.${sig}`)).toBeNull();
    expect(openPayload('')).toBeNull();
  });

  it('rejects a token signed with another secret', () => {
    const token = sealPayload('person-1:100');
    vi.stubEnv('APP_SECRET', 'c'.repeat(64));
    expect(openPayload(token)).toBeNull();
  });

  it('returns null instead of throwing when the secret is unusable in production', () => {
    const token = sealPayload('person-1:100');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_SECRET', 'short');
    expect(openPayload(token)).toBeNull();
    expect(() => sealPayload('person-1:100')).toThrow();
  });

  // Un link gia' spedito per email deve restare valido dopo un aggiornamento:
  // questi valori fissano il formato sul filo dei tre token che usano la busta.
  describe('wire format', () => {
    const now = new Date('2026-01-01T00:00:00Z');

    it('keeps the data-subject request token stable', () => {
      expect(issueGdprToken('export', 'b'.repeat(64), now)).toBe(
        'ZXhwb3J0OmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmI6MTc2NzIyNTYwMA.8U6HrvMflUyTXxGmxyrG3auh836oErzbCJ4hBxPR2jg'
      );
    });

    it('keeps the address-book opt-out token stable', () => {
      expect(issueRubricaOptOutToken('person-1', now)).toBe(
        'cGVyc29uLTE6MTc2NzIyNTYwMA.-rxybl8kQpxTK9vwufIdrlkIoFq0OgoIHS8nTbcq0Bo'
      );
    });

    it('keeps the chat attachment token stable', () => {
      expect(
        issueChatAttachmentToken(
          {
            key: 'k/1',
            mime: 'image/png',
            size: 10,
            name: 'è.png',
            eventId: 'e1',
            senderId: 's1',
          },
          now
        )
      ).toBe(
        'eyJrIjoiay8xIiwibSI6ImltYWdlL3BuZyIsInMiOjEwLCJuIjoiw6gucG5nIiwiZSI6ImUxIiwidSI6InMxIiwieCI6MTc2NzIyNzQwMH0.neHN8sKpskhTqpf9nWanSwPXVvQ_2Dm2i3qEG9H-imA'
      );
    });
  });
});
