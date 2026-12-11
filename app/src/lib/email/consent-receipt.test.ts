// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  registration: { findUnique: vi.fn() },
  eventModerator: { findUnique: vi.fn() },
  staffAccount: { findUnique: vi.fn() },
  recordingConsent: { findMany: vi.fn() },
  multitrackConsent: { findMany: vi.fn() },
  emailOutbox: { findMany: vi.fn() },
}));
const coda = vi.hoisted(() => vi.fn(async () => true));

vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/email/outbox', () => ({
  enqueueEmailOnce: coda,
  PREFISSO_RICEVUTA_CONSENSO: 'consent-receipt:',
}));
// The real catalogs, with ICU placeholders filled in.
vi.mock('next-intl/server', () => ({
  getTranslations: async ({
    locale,
    namespace,
  }: {
    locale: string;
    namespace: string;
  }) => {
    const { default: messaggi } = await import(`@/i18n/messages/${locale}.json`);
    const radice = namespace
      .split('.')
      .reduce<Record<string, unknown>>(
        (o, k) => o[k] as Record<string, unknown>,
        messaggi
      );
    return (chiave: string, valori: Record<string, string> = {}) => {
      const testo = chiave
        .split('.')
        .reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], radice) as string;
      return testo.replace(/\{(\w+)\}/g, (_, k: string) => valori[k] ?? `{${k}}`);
    };
  },
}));
vi.mock('@/lib/settings', () => ({
  getSettings: vi.fn(async () => ({ siteName: 'PA Webinar', defaultLocale: 'it' })),
}));

import { encryptPII, hashEmail } from '@/lib/crypto/pii';
import de from '@/i18n/messages/de.json';
import italiano from '@/i18n/messages/it.json';

import {
  cambiDelRitiro,
  chiaveRicevuta,
  chiaviDelGiorno,
  RICEVUTE_SENZA_CONFERMA_AL_GIORNO,
  enqueueConsentReceipt,
  ricevutaAlTitolare,
  titolareDeiPosti,
} from './consent-receipt';

const EVENTO = {
  id: 'e1',
  title: { it: 'Riunione', de: 'Sitzung' },
  timezone: 'Europe/Rome',
};
const ORA = new Date('2026-12-11T10:30:00Z');
const inviata = () =>
  (
    coda.mock.calls[0] as unknown as [
      {
        to: string;
        subject: string;
        text: string;
        html: string;
        dedupKey: string;
        metadata: Record<string, unknown>;
      },
    ]
  )[0];

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_APP_URL = 'https://webinar.example.org';
  process.env.PII_ENCRYPTION_KEY = 'a'.repeat(64);
  db.recordingConsent.findMany.mockResolvedValue([]);
  db.multitrackConsent.findMany.mockResolvedValue([]);
  db.emailOutbox.findMany.mockResolvedValue([]);
});

describe('enqueueConsentReceipt', () => {
  it("says the event, what changed and when, and links the page of one's own data", async () => {
    await enqueueConsentReceipt({
      to: 'anna@example.org',
      locale: 'it',
      event: EVENTO,
      at: ORA,
      holder: 'reg:r1',
      registrationId: 'r1',
      changes: [
        { consent: 'publication', given: true },
        { consent: 'recording', given: true },
      ],
    });
    const e = inviata();
    expect(e.to).toBe('anna@example.org');
    expect(e.subject).toBe('I tuoi consensi per «Riunione»');
    expect(e.text).toContain(
      "Per l'evento «Riunione», venerdì 11 dicembre 2026 alle 11:30 CET:"
    );
    // In a fixed order: the recording before what rides on it.
    expect(e.text.indexOf(italiano.email.consentReceipt.kinds.recording)).toBeLessThan(
      e.text.indexOf(italiano.email.consentReceipt.kinds.publication)
    );
    expect(e.text).toContain('https://webinar.example.org/it/privacy/i-miei-dati');
    // The address's fingerprint, never the address: erasure finds the row by it.
    expect(e.metadata).toEqual({
      kind: 'consent-receipt',
      eventId: 'e1',
      registrationId: 'r1',
      emailHash: hashEmail('anna@example.org'),
    });
    expect(e.dedupKey).toMatch(/^consent-receipt:[0-9a-f]{40}$/);
    expect(e.dedupKey).not.toContain('anna');
  });

  it("texts in the email language, title and link in the page's", async () => {
    await enqueueConsentReceipt({
      to: 'a@example.org',
      locale: 'de',
      event: EVENTO,
      at: ORA,
      holder: 'seat:s1',
      changes: [{ consent: 'transcription', given: false }],
    });
    const e = inviata();
    expect(e.subject).toBe('Ihre Einwilligungen für „Sitzung“');
    expect(e.text).toContain(
      de.email.consentReceipt.withdrawn.replace(
        '{consent}',
        de.email.consentReceipt.kinds.transcription
      )
    );
  });

  it('nothing changed, nothing queued', async () => {
    expect(
      await enqueueConsentReceipt({
        to: 'a@example.org',
        locale: 'it',
        event: EVENTO,
        at: ORA,
        holder: 'seat:s1',
        changes: [],
      })
    ).toBe(false);
    expect(coda).not.toHaveBeenCalled();
  });
});

describe('chiaveRicevuta', () => {
  const base = { event: EVENTO, at: ORA, holder: 'reg:r1' };
  it('the same change twice is one receipt, whatever the order', () => {
    expect(
      chiaveRicevuta({
        ...base,
        changes: [
          { consent: 'recording', given: true },
          { consent: 'publication', given: true },
        ],
      })
    ).toBe(
      chiaveRicevuta({
        ...base,
        changes: [
          { consent: 'publication', given: true },
          { consent: 'recording', given: true },
        ],
      })
    );
  });

  it('another holder, time or change is another receipt', () => {
    const una = chiaveRicevuta({
      ...base,
      changes: [{ consent: 'recording', given: true }],
    });
    expect(
      chiaveRicevuta({
        ...base,
        holder: 'reg:r2',
        changes: [{ consent: 'recording', given: true }],
      })
    ).not.toBe(una);
    expect(
      chiaveRicevuta({
        ...base,
        at: new Date(ORA.getTime() + 1),
        changes: [{ consent: 'recording', given: true }],
      })
    ).not.toBe(una);
    expect(
      chiaveRicevuta({ ...base, changes: [{ consent: 'recording', given: false }] })
    ).not.toBe(una);
  });
});

describe('ricevutaAlTitolare', () => {
  const r = {
    locale: 'it',
    event: EVENTO,
    at: ORA,
    changes: [{ consent: 'recording' as const, given: true }],
  };

  it("the registration's address, decrypted", async () => {
    db.registration.findUnique.mockResolvedValue({
      email: encryptPII('anna@example.org'),
    });
    await ricevutaAlTitolare({ registrationId: 'r1' }, r);
    expect(inviata().to).toBe('anna@example.org');
    expect(inviata().metadata.registrationId).toBe('r1');
  });

  it("the grant's, then the staff account's", async () => {
    db.eventModerator.findUnique.mockResolvedValue({ email: 'relatrice@example.org' });
    await ricevutaAlTitolare({ eventModeratorId: 'g1' }, r);
    expect(inviata().to).toBe('relatrice@example.org');
    coda.mockClear();
    db.staffAccount.findUnique.mockResolvedValue({
      email: encryptPII('staff@example.org'),
    });
    await ricevutaAlTitolare({ staffAccountId: 'a1' }, r);
    expect(inviata().to).toBe('staff@example.org');
  });

  it("a guest's is the one given with the change; a seat alone has none", async () => {
    await ricevutaAlTitolare({ jitsiUserId: 's1', email: 'ospite@example.org' }, r);
    expect(inviata().to).toBe('ospite@example.org');
    coda.mockClear();
    expect(await ricevutaAlTitolare({ jitsiUserId: 's1' }, r)).toBe(false);
    expect(coda).not.toHaveBeenCalled();
  });

  it('the stored address comes before one given with the request', async () => {
    db.registration.findUnique.mockResolvedValue({
      email: encryptPII('anna@example.org'),
    });
    await ricevutaAlTitolare({ registrationId: 'r1', email: 'altro@example.org' }, r);
    expect(inviata().to).toBe('anna@example.org');
    expect(inviata().dedupKey).toBe(chiaveRicevuta({ ...r, holder: 'reg:r1' }));
  });

  it('an address that nothing confirms gets a few receipts a day, then none', async () => {
    const chiavi = chiaviDelGiorno(hashEmail('ospite@example.org'), ORA);
    expect(chiavi).toHaveLength(RICEVUTE_SENZA_CONFERMA_AL_GIORNO);
    // The first keys of the day are taken: the receipt takes a free one.
    db.emailOutbox.findMany.mockResolvedValue(
      chiavi.slice(0, 2).map((dedupKey) => ({ dedupKey }))
    );
    expect(
      await ricevutaAlTitolare({ jitsiUserId: 's1', email: 'ospite@example.org' }, r)
    ).toBe(true);
    expect(inviata().dedupKey).toBe(chiavi[2]);
    // All taken: nothing is queued, and the log has no address.
    coda.mockClear();
    db.emailOutbox.findMany.mockResolvedValue(chiavi.map((dedupKey) => ({ dedupKey })));
    const avviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      await ricevutaAlTitolare({ jitsiUserId: 's1', email: 'ospite@example.org' }, r)
    ).toBe(false);
    expect(coda).not.toHaveBeenCalled();
    expect(JSON.stringify(avviso.mock.calls)).not.toContain('ospite');
    avviso.mockRestore();
  });

  it('a day key taken by a concurrent request: the next one', async () => {
    const chiavi = chiaviDelGiorno(hashEmail('ospite@example.org'), ORA);
    coda.mockResolvedValueOnce(false);
    expect(
      await ricevutaAlTitolare({ jitsiUserId: 's1', email: 'ospite@example.org' }, r)
    ).toBe(true);
    expect(
      coda.mock.calls.map((c) => (c as unknown as [{ dedupKey: string }])[0].dedupKey)
    ).toEqual([chiavi[0], chiavi[1]]);
  });

  it('a receipt that cannot be queued does not undo the change, and logs no address', async () => {
    coda.mockRejectedValueOnce(new Error('db down'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await ricevutaAlTitolare({ jitsiUserId: 's1', email: 'ospite@example.org' }, r)
    ).toBe(false);
    expect(JSON.stringify(log.mock.calls)).not.toContain('ospite@example.org');
    log.mockRestore();
  });
});

describe('titolareDeiPosti', () => {
  it('the registration, grant or account a proof of the seats carries, with its language', async () => {
    db.recordingConsent.findMany.mockResolvedValue([
      {
        jitsiUserId: 's1',
        registrationId: null,
        eventModeratorId: 'g1',
        staffAccountId: null,
        emailHash: 'h',
        locale: 'fr',
      },
    ]);
    expect(await titolareDeiPosti('e1', ['s1'])).toEqual({
      registrationId: null,
      eventModeratorId: 'g1',
      staffAccountId: null,
      locale: 'fr',
    });
  });

  it("a registration's seat without a proof: the registration", async () => {
    db.registration.findUnique.mockResolvedValue({ locale: 'es' });
    expect(
      await titolareDeiPosti('e1', ['reg-11111111-2222-4333-8444-555555555555-ab12cd34'])
    ).toEqual({
      registrationId: '11111111-2222-4333-8444-555555555555',
      locale: 'es',
    });
  });

  it('a guest only with the address whose fingerprint the proof has', async () => {
    db.multitrackConsent.findMany.mockResolvedValue([
      {
        jitsiUserId: 'g-1',
        registrationId: null,
        eventModeratorId: null,
        staffAccountId: null,
        emailHash: hashEmail('ospite@example.org'),
        locale: 'it',
      },
    ]);
    expect(await titolareDeiPosti('e1', ['g-1'], 'altro@example.org')).toBeNull();
    expect(await titolareDeiPosti('e1', ['g-1'])).toBeNull();
    expect(await titolareDeiPosti('e1', ['g-1'], 'ospite@example.org')).toEqual({
      jitsiUserId: 'g-1',
      email: 'ospite@example.org',
      locale: 'it',
    });
  });
});

describe('titolareDeiPosti when the database fails', () => {
  it('answers null, so that the withdrawal goes on without a receipt', async () => {
    db.recordingConsent.findMany.mockRejectedValueOnce(new Error('db down'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await titolareDeiPosti('e1', ['s1'])).toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('cambiDelRitiro', () => {
  it('lists what a withdrawal ended', () => {
    expect(cambiDelRitiro({ registrazione: false, trascrizione: true })).toEqual([
      { consent: 'transcription', given: false },
    ]);
    expect(
      cambiDelRitiro({ registrazione: false, trascrizione: false, pubblicazione: true })
    ).toEqual([{ consent: 'publication', given: false }]);
  });
});
