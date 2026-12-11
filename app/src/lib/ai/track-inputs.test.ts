// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stanza = vi.hoisted(() => ({
  ritirati: vi.fn(async () => new Set<string>()),
  conConsenso: vi.fn(
    async (_e: string, endpoint: readonly string[]) => new Set(endpoint)
  ),
  conPubblicazione: vi.fn(async () => new Set<string>(['ep-host', 'ep-con'])),
}));
vi.mock('@/lib/captions/room', () => ({
  endpointRitirati: stanza.ritirati,
  endpointConConsenso: stanza.conConsenso,
  endpointConPubblicazione: stanza.conPubblicazione,
}));
const capacita = vi.hoisted(() => ({ partecipanti: 'solo-voce' as string }));
vi.mock('@/lib/recording/availability', () => ({
  partecipantiNelVideo: () => capacita.partecipanti,
}));

import { tracceUtilizzabili } from './track-inputs';

const TRACCE = ['ep-host', 'ep-con', 'ep-senza'].map((participantId, i) => ({
  participantId,
  displayName: null,
  blobKey: `t/${participantId}.ogg`,
  startOffsetMs: i,
}));

function db(recordingDestination: 'PUBLIC' | 'REGISTRANTS' | null) {
  return {
    recordingTrack: { findMany: vi.fn(async () => TRACCE) },
    event: { findUnique: vi.fn(async () => ({ recordingDestination })) },
  } as unknown as PrismaClient;
}

const REGISTRAZIONE = { id: 'rec-1', eventId: 'ev-1', transcriptConsentRule: true };
const usate = async (d: PrismaClient, r = REGISTRAZIONE) =>
  (await tracceUtilizzabili(d, r, { daTrascrivere: true })).map((t) => t.participantId);

beforeEach(() => {
  capacita.partecipanti = 'solo-voce';
  stanza.conPubblicazione.mockClear();
});

describe('tracceUtilizzabili: the publication on a public video', () => {
  it('a public video keeps only who holds the publication (hosts count as holding it)', async () => {
    expect(await usate(db('PUBLIC'))).toEqual(['ep-host', 'ep-con']);
    expect(stanza.conPubblicazione).toHaveBeenCalledWith('ev-1', [
      'ep-host',
      'ep-con',
      'ep-senza',
    ]);
  });

  it('a reserved video asks no publication', async () => {
    expect(await usate(db('REGISTRANTS'))).toEqual(['ep-host', 'ep-con', 'ep-senza']);
    expect(stanza.conPubblicazione).not.toHaveBeenCalled();
  });

  it('a recording made before the consent rule asked nothing of anyone', async () => {
    expect(
      await usate(db('PUBLIC'), { ...REGISTRAZIONE, transcriptConsentRule: false })
    ).toEqual(['ep-host', 'ep-con', 'ep-senza']);
    expect(stanza.conPubblicazione).not.toHaveBeenCalled();
  });

  it('without a video of the room the text declares no destination, and asks no publication', async () => {
    capacita.partecipanti = 'assente';
    expect(await usate(db('PUBLIC'))).toEqual(['ep-host', 'ep-con', 'ep-senza']);
    expect(stanza.conPubblicazione).not.toHaveBeenCalled();
  });
});
