// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

// @vitest-environment node
/**
 * Questa route decide CHI entra nella sala e con quali poteri: è l'unico punto
 * in cui la piattaforma firma un'identità che Jitsi poi crede sulla parola.
 * I test qui sotto fissano le decisioni (moderatore/relatore/ospite, evento
 * attivo o no, identità legata al browser che ha registrato), non la forma
 * della risposta.
 */
import { createHash } from 'crypto';

import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { SignJWT, jwtVerify } from 'jose';
import type { NextRequest } from 'next/server';

import { decryptPII, encryptPII, hashEmail } from '@/lib/crypto/pii';
import { eventAccessCookieName, signEventAccess } from '@/lib/event-session';
import { readGravatarRef } from '@/lib/gravatar-ref';
import { invalidateSettingsCache } from '@/lib/settings';
import { prisma } from '@/lib/db';
import type * as Pseudonimo from '@/lib/live/pseudonym';
import { codicePseudonimo } from '@/lib/live/pseudonym';
import { guestSenderId } from '@/lib/chat/sender-key';
import { resetNicknameCachesForTests } from '@/lib/live/nickname';
import { ricevutaAlTitolare } from '@/lib/email/consent-receipt';

import { POST } from './route';

// Il cookie `event_access` è letto via next/headers: qui lo serviamo da una
// mappa che ogni test riempie (vi.hoisted perché vi.mock viene issato in cima).
const { cookieJar } = vi.hoisted(() => ({ cookieJar: new Map<string, string>() }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

vi.mock('@/lib/live/pseudonym', async (orig) => {
  const vero = await orig<typeof Pseudonimo>();
  return { ...vero, pseudonimo: async (e: string, p: string) => `Partecipante-${vero.codicePseudonimo(e, p)}` };
});
// Le parole riservate dei nickname dai cataloghi veri, come le darebbe next-intl.
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale: string }) => {
    const m = (await import(`@/i18n/messages/${locale}.json`)).default as {
      live: { pseudonym: string; nickname: { reserved: string } };
    };
    return (k: string, v?: { code: string }) =>
      k === 'nickname.reserved' ? m.live.nickname.reserved : m.live.pseudonym.replace('{code}', v?.code ?? '');
  },
}));
const staffSeat = vi.hoisted(() => ({ valore: null as { accountId: string; nome: string } | null }));
vi.mock('@/lib/auth/staff-seat', () => ({ staffDietroIlPrimario: vi.fn(async () => staffSeat.valore) }));
vi.mock('@/lib/email/consent-receipt', () => ({ ricevutaAlTitolare: vi.fn(async () => true) }));

vi.mock('@/lib/db', () => ({
  prisma: {
    event: { findUnique: vi.fn() },
    registration: {
      findUnique: vi.fn(),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      update: vi.fn(),
    },
    eventModerator: { findUnique: vi.fn() },
    staffAccount: { findUnique: vi.fn() },
    siteSetting: { findUnique: vi.fn() },
    multitrackConsent: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(async () => []),
      update: vi.fn(),
    },
    recordingConsent: {
      createMany: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 0 })),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
    },
    gdprAuditLog: { create: vi.fn() },
    profilePhoto: { findUnique: vi.fn(async () => null) },
    entryAcknowledgement: { createMany: vi.fn(async () => ({ count: 1 })) },
  },
}));

const JWT_SECRET = 'test-secret-for-jitsi-token-route';
const JWT_ISSUER = 'pa-webinar-test';
const JWT_AUDIENCE = 'jitsi';
const APP_URL = 'https://webinar.example.gov.it';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const SLUG = 'evento-di-prova';
const ROOM = 'evt-evento-di-prova';
const PRIMARY_TOKEN = '22222222-2222-4222-8222-222222222222';
const GRANT_TOKEN = '33333333-3333-4333-8333-333333333333';
const REGISTRATION_ID = '44444444-4444-4444-8444-444444444444';
const ACCESS_TOKEN = 'accessToken-del-registrato';
const REGISTRANT_EMAIL = 'mario.rossi@example.com';
const REGISTRANT_MD5 = createHash('md5').update(REGISTRANT_EMAIL).digest('hex');

let encryptedName: string;
let encryptedEmail: string;

beforeAll(() => {
  // Importare la route tira dentro Next, che carica `app/.env`: fissiamo qui
  // tutto ciò che ci serve, altrimenti i valori di sviluppo (secret, issuer,
  // APP_SECRET troppo corto) deciderebbero l'esito dei test.
  process.env.JITSI_JWT_SECRET = JWT_SECRET;
  process.env.JITSI_JWT_ISSUER = JWT_ISSUER;
  process.env.JITSI_JWT_AUDIENCE = JWT_AUDIENCE;
  process.env.PII_ENCRYPTION_KEY = 'a'.repeat(64);
  // ≥32 byte, altrimenti tryGetAppSecret() torna null e il cookie firmato non
  // verrebbe MAI verificato: il ramo "proprietario del token" sparirebbe.
  process.env.APP_SECRET = 'test-app-secret-per-la-route-del-token-jitsi';
  process.env.NEXT_PUBLIC_APP_URL = APP_URL;

  encryptedName = encryptPII('Mario Rossi');
  encryptedEmail = encryptPII(REGISTRANT_EMAIL);
});

type EventOverrides = Partial<{
  hostsAlwaysRecorded: boolean;
  status: string;
  eventType: string;
  joinPasswordHash: string | null;
  recordingEnabled: boolean;
  multitrackRecordingEnabled: boolean;
  participantsCanUnmute: boolean;
  participantsCanStartVideo: boolean;
  participantsCanShareScreen: boolean;
  accessMode: 'OPEN' | 'INVITATION' | null;
  audienceAnonymous: boolean;
  recordingDestination: 'PUBLIC' | 'REGISTRANTS' | null;
  aiTranscriptEnabled: boolean;
  captionsTranscriptEnabled: boolean;
  nicknamesEnabled: boolean;
}>;

function eventRow(overrides: EventOverrides = {}) {
  return {
    id: EVENT_ID,
    slug: SLUG,
    jitsiRoomName: ROOM,
    status: 'LIVE',
    eventType: 'SCHEDULED',
    joinPasswordHash: null,
    moderatorToken: PRIMARY_TOKEN,
    moderatorName: 'Moderatore',
    recordingEnabled: false,
    multitrackRecordingEnabled: false,
    participantsCanUnmute: false,
    participantsCanStartVideo: false,
    participantsCanShareScreen: false,
    accessMode: null,
    audienceAnonymous: false,
    hostsAlwaysRecorded: false,
    recordingDestination: null,
    aiTranscriptEnabled: false,
    captionsTranscriptEnabled: false,
    nicknamesEnabled: false,
    // Chi conduce, per il controllo dei nickname (lib/live/nickname).
    speakersInfo: {},
    createdBy: null,
    additionalMods: [{ name: encryptPII('Anna Bianchi') }],
    ...overrides,
  };
}

function registrationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: REGISTRATION_ID,
    eventId: EVENT_ID,
    accessToken: ACCESS_TOKEN,
    displayName: encryptedName,
    email: encryptedEmail,
    joinedAt: null,
    ...overrides,
  };
}

const DEFAULT_SETTINGS = {
  gravatarEnabled: false,
  guestAccessEnabled: true,
  publicRegistrationEnabled: true,
  aiPipelineEnabled: false,
  privacyPolicyVersion: 0,
  termsVersion: 0,
};
/** The entry box ticked on the documents in force (DEFAULT_SETTINGS). */
const ACK = { privacyPolicyVersion: 0, termsVersion: 0 };
// The address a guest gives with a consent (lib/live/consent-email): sent with
// every consent clicked, unless a test sets `consentEmail` itself.
const GUEST_EMAIL = 'ospite@example.org';
const cliccato = (b: Record<string, unknown>) =>
  b.recordingConsent === true || b.multitrackConsent === true || b.publicationConsent === true;
let siteSettings = { ...DEFAULT_SETTINGS };

function applySettings(overrides: Partial<typeof DEFAULT_SETTINGS>) {
  siteSettings = { ...siteSettings, ...overrides };
  vi.mocked(prisma.siteSetting.findUnique).mockResolvedValue({
    id: 'singleton',
    ...siteSettings,
  } as never);
  // La cache dei settings vive 60s a livello di modulo: senza questo il primo
  // valore letto varrebbe per tutto il file.
  invalidateSettingsCache();
}

function setGravatarEnabled(enabled: boolean) {
  applySettings({ gravatarEnabled: enabled });
}

function setGuestAccessEnabled(enabled: boolean) {
  applySettings({ guestAccessEnabled: enabled });
}

/** Il cookie che `verify-password` posa dopo la password giusta. */
async function grantJoinPassword() {
  const grant = await new SignJWT({ eventId: EVENT_ID, role: 'guest' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(process.env.APP_SECRET));
  cookieJar.set(`join_granted_${EVENT_ID}`, grant);
}

// I rami ospite passano da un rate limit per-IP in-memory che sopravvive fra
// test: un IP diverso per chiamata tiene i test indipendenti dall'ordine.
let ipCounter = 0;

/** Every request ticks the entry box unless the test sets
 *  `entryAcknowledgement` itself (undefined = not ticked). */
async function post(body: Record<string, unknown>): Promise<Response> {
  ipCounter += 1;
  const request = new Request(`http://localhost:3000/api/events/${SLUG}/jitsi/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': `10.0.0.${ipCounter}`,
    },
    body: JSON.stringify({
      ...('entryAcknowledgement' in body ? {} : { entryAcknowledgement: ACK }),
      ...(!('consentEmail' in body) && cliccato(body) ? { consentEmail: GUEST_EMAIL } : {}),
      ...body,
    }),
  });
  return POST(request as unknown as NextRequest, {
    params: Promise.resolve({ param: SLUG }),
  });
}

interface JitsiUser {
  name: string;
  displayName: string;
  id: string;
  avatar: string;
  affiliation: string;
  moderator: string;
  mediaLock?: { audio: boolean; video: boolean; desktop: boolean };
  mediaExempt?: boolean;
  mediaAdmit?: { audio: boolean; video: boolean; desktop: boolean };
  listenOnly?: boolean;
  voiceExcluded?: boolean;
  consentLock?: boolean;
  paInVideo?: boolean;
}

async function minted(res: Response) {
  const body = (await res.json()) as {
    jwt: string;
    displayName: string;
    role: string;
    consentsRecorded?: { recording: boolean; multitrack: boolean };
    consentsInForce?: { recording: boolean; transcription: boolean };
    recordingDestination?: string | null;
    voiceExcluded?: boolean;
    nickname?: string | null;
  };
  // Firma verificata davvero: un JWT che Prosody rifiuterebbe non fa entrare
  // nessuno, per quanto corretto sia il resto del payload.
  const { payload } = await jwtVerify(
    body.jwt,
    new TextEncoder().encode(JWT_SECRET),
    { issuer: JWT_ISSUER, audience: JWT_AUDIENCE },
  );
  return {
    body,
    payload,
    user: (payload.context as { user: JitsiUser }).user,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  cookieJar.clear();
  vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow() as never);
  vi.mocked(prisma.registration.update).mockResolvedValue({} as never);
  vi.mocked(prisma.profilePhoto.findUnique).mockResolvedValue(null as never);
  siteSettings = { ...DEFAULT_SETTINGS };
  applySettings({});
});

// ── Grant da magic link (moderatore primario, co-moderatore, relatore) ──

describe('POST jitsi/token — grant da magic link', () => {
  it('un co-moderatore per-riga riceve i poteri di moderazione', async () => {
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue({
      id: 'grant-1',
      eventId: EVENT_ID,
      revokedAt: null,
      role: 'MODERATOR',
      name: encryptPII('Anna Bianchi'),
      email: null,
    } as never);

    const res = await post({ moderatorToken: GRANT_TOKEN });
    expect(res.status).toBe(200);

    const { body, payload, user } = await minted(res);
    expect(body.role).toBe('moderator');
    // Il nome della riga è cifrato a riposo: se arrivasse così com'è nel JWT,
    // in sala si vedrebbe il ciphertext.
    expect(body.displayName).toBe('Anna Bianchi');
    expect(payload.moderator).toBe(true);
    expect(payload.affiliation).toBe('owner');
    expect(user.moderator).toBe('true');
    expect(user.id.startsWith('mod-')).toBe(true);
  });

  it('un relatore (SPEAKER) entra SENZA poteri di moderazione', async () => {
    // I relatori parlano, non moderano: un JWT con moderator=true darebbe loro
    // mute-all, espulsioni e registrazione su Jitsi.
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue({
      id: 'grant-2',
      eventId: EVENT_ID,
      revokedAt: null,
      role: 'SPEAKER',
      name: encryptPII('Luca Neri'),
      email: null,
    } as never);

    const res = await post({ moderatorToken: GRANT_TOKEN });
    expect(res.status).toBe(200);

    const { body, payload, user } = await minted(res);
    expect(body.role).toBe('speaker');
    expect(body.displayName).toBe('Luca Neri');
    expect(payload.moderator).toBe(false);
    expect(payload.affiliation).toBe('member');
    expect(user.moderator).toBe('false');
  });

  it('il link primario CONDIVISO senza nome digitato non conia nulla', async () => {
    // Il token primario è uno solo per tutto il team: senza il nome digitato
    // ogni moderatore entrerebbe come "Moderatore" e in chat, lista
    // partecipanti e analytics collasserebbero in una sola identità.
    const res = await post({ moderatorToken: PRIMARY_TOKEN });

    // ValidationError → 422 (non 400: vedi lib/errors).
    expect(res.status).toBe(422);
    const body = (await res.json()) as { code: string; jwt?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.jwt).toBeUndefined();
    // Nessun fallback silenzioso su event.moderatorName.
    expect(prisma.eventModerator.findUnique).not.toHaveBeenCalled();
  });

  it('il link primario aperto da chi gestisce l\'evento con la sessione dello staff: il suo nome', async () => {
    staffSeat.valore = { accountId: 'acc-1', nome: 'Ada Rossi' };
    try {
      const res = await post({ moderatorToken: PRIMARY_TOKEN });
      expect(res.status).toBe(200);
      const { body, payload } = await minted(res);
      expect(body.displayName).toBe('Ada Rossi');
      expect(payload.moderator).toBe(true);
    } finally {
      staffSeat.valore = null;
    }
  });

  it('il link primario con nome digitato conia sotto quel nome', async () => {
    const res = await post({
      moderatorToken: PRIMARY_TOKEN,
      displayNameOverride: '  Giulia Verdi  ',
    });
    expect(res.status).toBe(200);

    const { body, payload } = await minted(res);
    expect(body.displayName).toBe('Giulia Verdi');
    expect(body.role).toBe('moderator');
    expect(payload.moderator).toBe(true);
  });

  it('uno spazio non è un nome: il link condiviso lo rifiuta', async () => {
    // `"   ".trim()` è vuoto: senza il trim il client aggirerebbe il vincolo
    // con due spazi e tornerebbe l'identità unica.
    const res = await post({
      moderatorToken: PRIMARY_TOKEN,
      displayNameOverride: '    ',
    });
    expect(res.status).toBe(422);
  });

  it('un token grant non risolto non conia nulla', async () => {
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue(null as never);

    const res = await post({ moderatorToken: GRANT_TOKEN });
    expect(res.status).toBe(403);
  });
});

// ── accessToken di registrazione ──

describe('POST jitsi/token — accessToken di registrazione', () => {
  it("rifiuta un accessToken valido ma di un ALTRO evento", async () => {
    // Il token esiste (registrazione legittima altrove): senza il confronto
    // eventId, un iscritto a un evento entrerebbe in tutti gli altri.
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow({ eventId: '99999999-9999-4999-8999-999999999999' }) as never,
    );

    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string; jwt?: string };
    expect(body.code).toBe('FORBIDDEN');
    expect(body.jwt).toBeUndefined();
    expect(prisma.registration.update).not.toHaveBeenCalled();
  });

  it('rifiuta un accessToken inesistente', async () => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(null as never);

    const res = await post({ accessToken: 'token-inventato' });
    expect(res.status).toBe(403);
  });

  it('il browser che ha registrato entra come il registrato e segna joinedAt', async () => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow() as never,
    );
    cookieJar.set(
      eventAccessCookieName(EVENT_ID),
      await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600),
    );

    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(200);

    const { body, payload, user } = await minted(res);
    expect(body.role).toBe('participant');
    expect(body.displayName).toBe('Mario Rossi');
    expect(payload.moderator).toBe(false);
    expect(user.id.startsWith(`reg-${REGISTRATION_ID}`)).toBe(true);
    expect(prisma.registration.update).toHaveBeenCalledTimes(1);
  });

  it('al rientro non riscrive joinedAt (la riconnessione non deve dipendere da una write)', async () => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow({ joinedAt: new Date('2026-07-22T09:00:00Z') }) as never,
    );
    cookieJar.set(
      eventAccessCookieName(EVENT_ID),
      await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600),
    );

    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(200);
    expect(prisma.registration.update).not.toHaveBeenCalled();
  });

  it('un link INOLTRATO non presta l\'identità del registrato', async () => {
    // Chi apre il link di qualcun altro entra — il token condiviso autorizza
    // l'accesso — ma sotto il proprio nome e con un'identità ospite fresca:
    // mai nome, posto o consenso alla registrazione dell'iscritto.
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow() as never,
    );
    // Nessun cookie: il browser non è quello che ha registrato.

    const res = await post({
      accessToken: ACCESS_TOKEN,
      displayNameOverride: 'Passante Curioso',
    });
    expect(res.status).toBe(200);

    const { body, user } = await minted(res);
    expect(body.displayName).toBe('Passante Curioso');
    expect(user.name).toBe('Passante Curioso');
    expect(user.id.startsWith('guest-')).toBe(true);
    expect(JSON.stringify(user)).not.toContain('Mario Rossi');
    expect(JSON.stringify(user)).not.toContain(REGISTRATION_ID);
    // L'identità del registrato non viene toccata: nessun joinedAt.
    expect(prisma.registration.update).not.toHaveBeenCalled();
  });

  it('un link inoltrato senza nome digitato non conia nulla', async () => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow() as never,
    );

    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(422);
  });

  it('il cookie di un ALTRO evento non prova il possesso del token', async () => {
    // Il cookie è firmato ma legato a un altro eventId: se passasse, basterebbe
    // un evento qualsiasi per rivendicare l'identità altrove.
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow() as never,
    );
    const otherEventId = '55555555-5555-4555-8555-555555555555';
    cookieJar.set(
      eventAccessCookieName(EVENT_ID),
      await signEventAccess(otherEventId, ACCESS_TOKEN, 3600),
    );

    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(422); // cade nel ramo ospite: serve un nome digitato
  });
});

describe('POST jitsi/token — iscritto prima dell\'inizio', () => {
  it('PUBLISHED: 409 senza token, anche col link inoltrato', async () => {
    // La sala d'attesa fa aspettare chi partecipa fino all'avvio: il token
    // non apre la conferenza prima, né al titolare né a chi ha il link.
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ status: 'PUBLISHED' }) as never);
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);

    for (const corpo of [
      { accessToken: ACCESS_TOKEN },
      { accessToken: ACCESS_TOKEN, displayNameOverride: 'Dal link inoltrato' },
    ]) {
      const res = await post(corpo);
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string; jwt?: string };
      expect(body.code).toBe('CONFLICT');
      expect(body.jwt).toBeUndefined();
    }
    expect(prisma.registration.update).not.toHaveBeenCalled();
  });
});

// ── Stato dell'evento ──

describe('POST jitsi/token — stato dell\'evento', () => {
  beforeEach(() => {
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue({
      id: 'grant-1',
      eventId: EVENT_ID,
      revokedAt: null,
      role: 'MODERATOR',
      name: encryptPII('Anna Bianchi'),
      email: null,
    } as never);
  });

  it.each(['PUBLISHED', 'LIVE'])('%s conia il token', async (status) => {
    // PUBLISHED è la finestra pre-avvio: il moderatore deve poter entrare
    // prima che l'evento passi LIVE, altrimenti nessuno lo apre mai.
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ status }) as never);

    const res = await post({ moderatorToken: GRANT_TOKEN });
    expect(res.status).toBe(200);
  });

  it.each(['DRAFT', 'PROVISIONING', 'IDLE', 'ENDED', 'ARCHIVED'])(
    '%s risponde 409 senza coniare',
    async (status) => {
      // Su PROVISIONING/IDLE il bridge non è pronto: un JWT qui scaricherebbe
      // l'utente su un JVB freddo invece di passare dalla schermata di attesa.
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ status }) as never);

      const res = await post({ moderatorToken: GRANT_TOKEN });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string; jwt?: string };
      expect(body.code).toBe('CONFLICT');
      expect(body.jwt).toBeUndefined();
      // Il controllo precede ogni risoluzione di identità.
      expect(prisma.eventModerator.findUnique).not.toHaveBeenCalled();
    },
  );

  it('evento inesistente: 404', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(null as never);

    const res = await post({ moderatorToken: GRANT_TOKEN });
    expect(res.status).toBe(404);
  });
});

// ── Ramo ospite ──

describe('POST jitsi/token — ramo ospite', () => {
  it('su LIVE conia un JWT da ospite, senza poteri', async () => {
    const res = await post({ guestName: 'Ospite Anonimo' });
    expect(res.status).toBe(200);

    const { body, payload, user } = await minted(res);
    expect(body.role).toBe('guest');
    expect(payload.moderator).toBe(false);
    expect(user.id.startsWith('guest-')).toBe(true);
    // 2h fisse: l'ospite non ha una registrazione da cui rigenerare il token.
    expect((payload.exp as number) - (payload.iat as number)).toBe(7200);
  });

  it('su PUBLISHED è chiuso (409): il ramo ospite esiste solo su LIVE', async () => {
    // Prima dell'avvio si passa dalla registrazione; l'ingresso senza nome né
    // consenso è concesso solo a evento in corso.
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ status: 'PUBLISHED' }) as never,
    );

    const res = await post({ guestName: 'Ospite Anonimo' });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { jwt?: string };
    expect(body.jwt).toBeUndefined();
  });

  it("con l'accesso ospiti spento un evento a calendario non conia nulla (403)", async () => {
    setGuestAccessEnabled(false);

    const res = await post({ guestName: 'Ospite Anonimo' });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string; jwt?: string };
    // Codice dedicato: la sala mostra un messaggio tradotto, non il testo del server.
    expect(body.code).toBe('GUEST_ACCESS_DISABLED');
    expect(body.jwt).toBeUndefined();
  });

  it("con l'accesso ospiti spento una chiamata rapida resta aperta a chi ha il link", async () => {
    // La chiamata rapida non ha iscrizione: chiuderla agli ospiti vorrebbe
    // dire che non ci entra nessuno oltre a chi l'ha creata.
    setGuestAccessEnabled(false);
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ eventType: 'INSTANT' }) as never,
    );

    const res = await post({ guestName: 'Ospite Anonimo' });
    expect(res.status).toBe(200);
    const { body } = await minted(res);
    expect(body.role).toBe('guest');
  });

  it('evento con password: senza il cookie di accesso non conia nulla', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ joinPasswordHash: 'hash-della-password' }) as never,
    );

    const res = await post({ guestName: 'Ospite Anonimo' });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string; jwt?: string };
    expect(body.code).toBe('JOIN_PASSWORD_REQUIRED');
    expect(body.jwt).toBeUndefined();
  });

  it('evento con password: col cookie di accesso conia il JWT da ospite', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ joinPasswordHash: 'hash-della-password' }) as never,
    );
    await grantJoinPassword();

    const res = await post({ guestName: 'Ospite Anonimo' });
    expect(res.status).toBe(200);
    const { body } = await minted(res);
    expect(body.role).toBe('guest');
  });
});

// ── Accesso ospiti spento: chi ha un token entra come prima ──

describe('POST jitsi/token — limiti di microfono e video nel token', () => {
  // mod_pa_media_lock accende la moderazione al primo ingresso: i limiti
  // devono stare in OGNI token dell'evento, chiunque entri per primo.
  const bloccato = { audio: true, video: true, desktop: true };

  it('l\'ospite porta i limiti dell\'evento e non è esente', async () => {
    const { user } = await minted(await post({ guestName: 'Ospite' }));
    expect(user.mediaLock).toEqual(bloccato);
    expect(user.mediaExempt).toBeUndefined();
  });

  it('il relatore porta i limiti ed è esente', async () => {
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue({
      id: 'grant-2',
      eventId: EVENT_ID,
      revokedAt: null,
      role: 'SPEAKER',
      name: encryptPII('Luca Neri'),
      email: null,
    } as never);
    const { user } = await minted(await post({ moderatorToken: GRANT_TOKEN }));
    expect(user.mediaLock).toEqual(bloccato);
    expect(user.mediaExempt).toBe(true);
  });

  it('un evento che concede microfono e schermo li toglie dal blocco', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ participantsCanUnmute: true, participantsCanShareScreen: true }) as never,
    );
    const { user } = await minted(await post({ guestName: 'Ospite' }));
    expect(user.mediaLock).toEqual({ audio: false, video: true, desktop: false });
  });
});

describe('POST jitsi/token — accesso ospiti spento', () => {
  beforeEach(() => {
    setGuestAccessEnabled(false);
  });

  it('il moderatore entra', async () => {
    const res = await post({
      moderatorToken: PRIMARY_TOKEN,
      displayNameOverride: 'Giulia Verdi',
    });
    expect(res.status).toBe(200);
    const { body } = await minted(res);
    expect(body.role).toBe('moderator');
  });

  it('il relatore entra', async () => {
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue({
      id: 'grant-2',
      eventId: EVENT_ID,
      revokedAt: null,
      role: 'SPEAKER',
      name: encryptPII('Luca Neri'),
      email: null,
    } as never);

    const res = await post({ moderatorToken: GRANT_TOKEN });
    expect(res.status).toBe(200);
    const { body } = await minted(res);
    expect(body.role).toBe('speaker');
  });

  it("l'iscritto entra dal browser con cui si è registrato", async () => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow() as never,
    );
    cookieJar.set(
      eventAccessCookieName(EVENT_ID),
      await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600),
    );

    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(200);
    const { body } = await minted(res);
    expect(body.role).toBe('participant');
  });

  it("l'iscritto entra anche da un altro dispositivo: il token è il suo posto", async () => {
    // Senza il cookie il ramo conia un'identità da ospite, ma chi lo percorre
    // ha il link personale di un'iscrizione: non è l'ingresso senza
    // iscrizione che l'impostazione chiude.
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow() as never,
    );

    const res = await post({
      accessToken: ACCESS_TOKEN,
      displayNameOverride: 'Mario dal telefono',
    });
    expect(res.status).toBe(200);
  });
});

describe('POST jitsi/token — evento solo su invito', () => {
  beforeEach(() => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ accessMode: 'INVITATION' }) as never,
    );
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
  });

  it('un link personale aperto altrove e un posto dell iscrizione: si entra col nome scritto', async () => {
    // Il token identifica un posto, non una persona: chi inoltra il proprio
    // link cede il suo posto, come da un altro dispositivo.
    const res = await post({ accessToken: ACCESS_TOKEN, displayNameOverride: 'Dal telefono' });
    expect(res.status).toBe(200);
  });

  it('dal browser legato all iscrizione (link dell email) si entra', async () => {
    cookieJar.set(
      eventAccessCookieName(EVENT_ID),
      await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600),
    );
    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(200);
  });

  it('nessuno entra da ospite, anche con gli ospiti accesi dal sito', async () => {
    const res = await post({ guestName: 'Ospite' });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('GUEST_ACCESS_DISABLED');
  });
});

// ── Gravatar (opt-in dell'amministratore) ──

describe('POST jitsi/token — Gravatar', () => {
  async function participantAvatar(opts: { emailVerified?: boolean } = {}): Promise<string> {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow() as never,
    );
    cookieJar.set(
      eventAccessCookieName(EVENT_ID),
      await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600, opts),
    );
    const res = await post({ accessToken: ACCESS_TOKEN });
    const { user } = await minted(res);
    return user.avatar;
  }

  it("una foto caricata vince su Gravatar e sulle iniziali, se l'email e' provata", async () => {
    setGravatarEnabled(true);
    vi.mocked(prisma.profilePhoto.findUnique).mockResolvedValue({ id: 'foto-1' } as never);
    expect(await participantAvatar({ emailVerified: true })).toBe(`${APP_URL}/api/avatar/photo/foto-1`);
  });

  it("iscritto dal modulo, senza aver aperto l'email: la foto dell'indirizzo non si indossa", async () => {
    setGravatarEnabled(false);
    vi.mocked(prisma.profilePhoto.findUnique).mockResolvedValue({ id: 'foto-1' } as never);
    expect(await participantAvatar()).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(prisma.profilePhoto.findUnique).not.toHaveBeenCalled();
  });

  it('spento: l\'avatar resta l\'SVG con le iniziali', async () => {
    setGravatarEnabled(false);
    expect(await participantAvatar()).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it('acceso: l\'avatar passa dal NOSTRO proxy, senza email né hash in chiaro', async () => {
    // Jitsi diffonde context.user.avatar in presenza a tutta la sala: quello
    // che finisce nell'URL è pubblico verso il pubblico dell'evento (ADR-004).
    setGravatarEnabled(true);
    const avatar = await participantAvatar();

    expect(avatar.startsWith(`${APP_URL}/api/avatar?`)).toBe(true);
    expect(avatar).not.toContain('gravatar.com');
    expect(avatar).not.toContain('mario.rossi');
    expect(avatar).not.toContain('example.com');
    expect(avatar).not.toContain(REGISTRANT_MD5);

    const ref = new URL(avatar).searchParams.get('g');
    expect(ref).toBeTruthy();
    expect(readGravatarRef(ref!)).toBe(REGISTRANT_MD5);
  });

  it('acceso: vale anche per un co-moderatore con email', async () => {
    // Chi sta sullo schermo è soprattutto chi modera: se l'avatar valesse solo
    // per il pubblico, la funzione si vedrebbe dove conta meno.
    setGravatarEnabled(true);
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue({
      id: 'grant-1',
      eventId: EVENT_ID,
      revokedAt: null,
      role: 'MODERATOR',
      name: encryptPII('Anna Bianchi'),
      email: encryptPII('anna.bianchi@example.com'),
    } as never);

    vi.mocked(prisma.profilePhoto.findUnique).mockResolvedValue({ id: 'foto-anna' } as never);
    const res = await post({ moderatorToken: GRANT_TOKEN });
    const { user } = await minted(res);
    expect(user.avatar.startsWith(`${APP_URL}/api/avatar?`)).toBe(true);
    expect(user.avatar).not.toContain('anna.bianchi');
    // L'indirizzo di una concessione lo sceglie lo staff: non ne prova il
    // possesso, quindi niente foto caricata per quell'indirizzo.
    expect(prisma.profilePhoto.findUnique).not.toHaveBeenCalled();
  });

  it('acceso: il link primario condiviso resta senza Gravatar', async () => {
    // Nessuna persona dietro un token di team: niente email, niente avatar
    // di qualcun altro addosso a chiunque lo apra.
    setGravatarEnabled(true);

    const res = await post({
      moderatorToken: PRIMARY_TOKEN,
      displayNameOverride: 'Giulia Verdi',
    });
    const { user } = await minted(res);
    expect(user.avatar).toMatch(/^data:image\/svg\+xml;base64,/);
  });
});

describe('POST jitsi/token — consenso alla registrazione per partecipante', () => {
  beforeEach(() => {
    applySettings({ guestAccessEnabled: true, gravatarEnabled: false });
    vi.mocked(prisma.multitrackConsent.create).mockResolvedValue({} as never);
  });

  it('records the waiting-room consent of a guest with the seat and the language', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ multitrackRecordingEnabled: true }) as never,
    );
    const res = await post({ guestName: 'Ospite Anonimo', multitrackConsent: true, locale: 'it' });
    expect(res.status).toBe(200);
    const { user } = await minted(res);
    const call = vi.mocked(prisma.multitrackConsent.create).mock.calls[0]![0] as {
      data: { eventId: string; jitsiUserId: string; displayName: string; locale: string };
    };
    expect(call.data.eventId).toBe(EVENT_ID);
    expect(call.data.jitsiUserId).toBe(user.id);
    expect(call.data.locale).toBe('it');
    expect(call.data.displayName).not.toBe('Ospite Anonimo');
  });

  it('records the moderator seat that the conference token carries', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ multitrackRecordingEnabled: true }) as never,
    );
    const res = await post({
      moderatorToken: PRIMARY_TOKEN,
      displayNameOverride: 'Relatrice',
      multitrackConsent: true,
    });
    expect(res.status).toBe(200);
    const { user } = await minted(res);
    const call = vi.mocked(prisma.multitrackConsent.create).mock.calls[0]![0] as {
      data: { jitsiUserId: string };
    };
    expect(call.data.jitsiUserId).toBe(user.id);
  });

  it('still issues the token when the consent cannot be written', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ multitrackRecordingEnabled: true }) as never,
    );
    vi.mocked(prisma.multitrackConsent.create).mockRejectedValueOnce(new Error('db down'));
    const errore = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post({ guestName: 'Ospite Anonimo', multitrackConsent: true });
    expect(res.status).toBe(200);
    errore.mockRestore();
  });

  it('records nothing when the event does not record per participant', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow() as never);
    await post({ guestName: 'Ospite Anonimo', multitrackConsent: true });
    expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
  });

  it('records nothing without the consent', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ multitrackRecordingEnabled: true }) as never,
    );
    await post({ guestName: 'Ospite Anonimo' });
    expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
  });
});

describe('POST jitsi/token — consenso alla registrazione dato in sala d\'attesa', () => {
  beforeEach(() => {
    applySettings({ guestAccessEnabled: true, gravatarEnabled: false });
    vi.mocked(prisma.recordingConsent.createMany).mockResolvedValue({ count: 1 } as never);
  });

  it('records the consent of a guest from the room link, with the seat and the language', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ recordingEnabled: true }) as never,
    );
    const res = await post({ guestName: 'Ospite Anonimo', recordingConsent: true, locale: 'it' });
    expect(res.status).toBe(200);
    const { body, user } = await minted(res);
    // La sala sa quali prove sono state salvate.
    expect(body.consentsRecorded).toEqual({ recording: true, multitrack: false });
    const call = vi.mocked(prisma.recordingConsent.createMany).mock.calls[0]![0] as {
      data: { eventId: string; jitsiUserId: string; displayName: string; locale: string; registrationId: string | null }[];
      skipDuplicates: boolean;
    };
    const [riga] = call.data;
    expect(riga!.eventId).toBe(EVENT_ID);
    expect(riga!.jitsiUserId).toBe(user.id);
    expect(riga!.locale).toBe('it');
    expect(riga!.registrationId).toBeNull();
    // Il nome e' cifrato a riposo.
    expect(riga!.displayName).not.toBe('Ospite Anonimo');
    expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
  });

  describe('a guest gives a consent with an address', () => {
    it('stores only its fingerprint, and sends the receipt there', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ recordingEnabled: true }) as never,
      );
      const res = await post({
        guestName: 'Ospite Anonimo',
        recordingConsent: true,
        consentEmail: 'Ospite@Example.org',
        locale: 'it',
      });
      expect(res.status).toBe(200);
      // The page asks the address on this seat, also from a later token.
      expect((await res.clone().json()).consentEmailRequired).toBe(true);
      const { user } = await minted(res);
      const call = vi.mocked(prisma.recordingConsent.createMany).mock.calls[0]![0] as {
        data: Array<Record<string, unknown>>;
      };
      expect(call.data[0]!.emailHash).toBe(hashEmail('Ospite@Example.org'));
      expect(JSON.stringify(call.data)).not.toContain('Example.org');
      expect(ricevutaAlTitolare).toHaveBeenCalledWith(
        expect.objectContaining({ jitsiUserId: user.id, email: 'Ospite@Example.org' }),
        expect.objectContaining({
          locale: 'it',
          changes: [{ consent: 'recording', given: true }],
        }),
      );
    });

    it('without an address the click is not a consent: the seat enters as one who refused', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ recordingEnabled: true, multitrackRecordingEnabled: true }) as never,
      );
      const res = await post({
        guestName: 'Ospite Anonimo',
        recordingConsent: true,
        multitrackConsent: true,
        consentEmail: undefined,
      });
      expect(res.status).toBe(200);
      const { body } = await minted(res);
      expect(body.consentsRecorded).toEqual({ recording: false, multitrack: false });
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
      expect(ricevutaAlTitolare).not.toHaveBeenCalled();
    });

    it('a consent already on the seat sends no second receipt', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ recordingEnabled: true }) as never,
      );
      vi.mocked(prisma.recordingConsent.createMany).mockResolvedValue({ count: 0 } as never);
      const res = await post({ guestName: 'Ospite Anonimo', recordingConsent: true });
      expect(res.status).toBe(200);
      expect(ricevutaAlTitolare).not.toHaveBeenCalled();
    });

    it('a registrant needs no address: the receipt goes to the registration', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ recordingEnabled: true }) as never,
      );
      vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
      vi.mocked(prisma.recordingConsent.createMany).mockResolvedValue({ count: 1 } as never);
      cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
      const res = await post({ accessToken: ACCESS_TOKEN, recordingConsent: true, consentEmail: undefined });
      expect(res.status).toBe(200);
      expect(prisma.recordingConsent.createMany).toHaveBeenCalled();
      expect(ricevutaAlTitolare).toHaveBeenCalledWith(
        expect.objectContaining({ registrationId: registrationRow().id, email: null }),
        expect.objectContaining({ changes: [{ consent: 'recording', given: true }] }),
      );
    });
  });

  it('ties the consent of a registrant to the registration, once even with concurrent requests', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ recordingEnabled: true }) as never,
    );
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));

    const res = await post({ accessToken: ACCESS_TOKEN, recordingConsent: true });
    expect(res.status).toBe(200);
    const call = vi.mocked(prisma.recordingConsent.createMany).mock.calls[0]![0] as {
      data: { registrationId: string | null }[];
      skipDuplicates: boolean;
    };
    expect(call.data[0]!.registrationId).toBe(REGISTRATION_ID);
    // Il vincolo unico (evento, iscrizione) scarta la seconda prova.
    expect(call.skipDuplicates).toBe(true);
  });

  it('records both consents when the event also records per participant', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ recordingEnabled: true, multitrackRecordingEnabled: true }) as never,
    );
    vi.mocked(prisma.multitrackConsent.create).mockResolvedValue({} as never);
    await post({ guestName: 'Ospite Anonimo', recordingConsent: true, multitrackConsent: true });
    expect(prisma.recordingConsent.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.multitrackConsent.create).toHaveBeenCalledTimes(1);
  });

  it('a failed write of one consent neither blocks the token nor the other consent', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ recordingEnabled: true, multitrackRecordingEnabled: true }) as never,
    );
    vi.mocked(prisma.recordingConsent.createMany).mockRejectedValueOnce(new Error('db down'));
    vi.mocked(prisma.multitrackConsent.create).mockResolvedValue({} as never);
    const errore = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post({ guestName: 'Ospite Anonimo', recordingConsent: true, multitrackConsent: true });
    expect(res.status).toBe(200);
    expect(prisma.multitrackConsent.create).toHaveBeenCalledTimes(1);
    // La prova non salvata non si da' per salvata: la sala la richiedera'.
    const { body } = await minted(res);
    expect(body.consentsRecorded).toEqual({ recording: false, multitrack: true });
    errore.mockRestore();
  });

  it('records nothing when the event is not recorded, or without the consent', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow() as never);
    await post({ guestName: 'Ospite Anonimo', recordingConsent: true });
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ recordingEnabled: true }) as never,
    );
    await post({ guestName: 'Ospite Anonimo' });
    expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
  });
});

describe('POST jitsi/token — chi conduce o interviene e\' sempre nel video', () => {
  // Una funzione: la chiave PII la fissa beforeAll, dopo la raccolta dei test.
  const concessione = () => ({
    id: 'grant-1',
    eventId: EVENT_ID,
    revokedAt: null,
    role: 'SPEAKER',
    name: encryptPII('Relatore 1'),
    email: null,
  });
  const tracce = () =>
    vi.mocked(prisma.multitrackConsent.create).mock.calls[0]![0].data as Record<string, unknown>;

  beforeEach(() => {
    vi.mocked(prisma.recordingConsent.createMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(prisma.multitrackConsent.create).mockResolvedValue({} as never);
    vi.mocked(prisma.multitrackConsent.findFirst).mockResolvedValue(null as never);
  });

  it('il token porta il segno «nel video», e nessuna prova della registrazione nasce', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ recordingEnabled: true }) as never);
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue(concessione() as never);
    // Una pagina aperta da prima puo' mandare lo stesso il consenso: non conta.
    const res = await post({ moderatorToken: GRANT_TOKEN, recordingConsent: true });
    expect(res.status).toBe(200);
    const { body, user } = await minted(res);
    expect(user.paInVideo).toBe(true);
    expect(user.voiceExcluded).toBeUndefined();
    expect(body.voiceExcluded).toBe(false);
    expect(body.consentsRecorded?.recording).toBe(false);
    expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
  });

  it('il segno c\'e\' anche dove l\'evento non registra: lo porta il ruolo', async () => {
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue(concessione() as never);
    const { user } = await minted(await post({ moderatorToken: GRANT_TOKEN }));
    expect(user.paInVideo).toBe(true);
  });

  it('la prova della trascrizione porta i legami della concessione e l\'impronta', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ recordingEnabled: true, multitrackRecordingEnabled: true }) as never,
    );
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue(
      { ...concessione(), email: encryptPII('Relatrice@Example.org') } as never,
    );
    const res = await post({ moderatorToken: GRANT_TOKEN, multitrackConsent: true });
    expect(res.status).toBe(200);
    expect(tracce()).toMatchObject({
      eventModeratorId: 'grant-1',
      emailHash: hashEmail('relatrice@example.org'),
    });
  });

  it("la prova della trascrizione dietro il link primario va all'account dello staff", async () => {
    staffSeat.valore = { accountId: 'acc-1', nome: 'Ada Rossi' };
    vi.mocked(prisma.staffAccount.findUnique).mockResolvedValue({ emailHash: 'd'.repeat(64) } as never);
    try {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ recordingEnabled: true, multitrackRecordingEnabled: true }) as never,
      );
      const res = await post({ moderatorToken: PRIMARY_TOKEN, multitrackConsent: true });
      expect(res.status).toBe(200);
      expect(tracce()).toMatchObject({
        eventModeratorId: null,
        staffAccountId: 'acc-1',
        emailHash: 'd'.repeat(64),
      });
    } finally {
      staffSeat.valore = null;
    }
  });

  it('la trascrizione vale senza altri consensi: la sua voce e\' gia\' nel video', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ recordingEnabled: true, multitrackRecordingEnabled: true }) as never,
    );
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue(concessione() as never);
    const { body } = await minted(await post({ moderatorToken: GRANT_TOKEN, multitrackConsent: true }));
    expect(body.consentsRecorded).toEqual({ recording: false, multitrack: true });
    expect(prisma.multitrackConsent.create).toHaveBeenCalledTimes(1);
    // Nessun consenso ereditato: quello dato da un altro con lo stesso link non conta.
    expect(prisma.recordingConsent.findFirst).not.toHaveBeenCalled();
  });

  it('chi partecipa non ha mai il segno, con o senza consenso', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ recordingEnabled: true, participantsCanUnmute: true }) as never,
    );
    for (const corpo of [{ guestName: 'Ospite' }, { guestName: 'Ospite', recordingConsent: true }]) {
      const { user } = await minted(await post(corpo));
      expect(user.paInVideo).toBeUndefined();
    }
  });
});

describe('POST jitsi/token — consenso alla registrazione verificato dal server', () => {
  // L'evento registra e chi partecipa puo' parlare: il consenso si chiede.
  const interattivo = { recordingEnabled: true, participantsCanUnmute: true };
  beforeEach(() => {
    applySettings({ guestAccessEnabled: true, gravatarEnabled: false });
    vi.mocked(prisma.recordingConsent.createMany).mockResolvedValue({ count: 1 } as never);
  });

  describe('con la voce che il registratore non riproduce', () => {
    beforeEach(() => {
      vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
      vi.stubEnv('RECORDING_PARTICIPANT_VOICE', 'true');
    });
    afterEach(() => vi.unstubAllEnvs());

    it('chi non acconsente entra con i limiti di tutti, segnato per la registrazione', async () => {
      const aperto = { ...interattivo, participantsCanStartVideo: true, participantsCanShareScreen: true };
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(aperto) as never);
      const res = await post({ guestName: 'Ospite' });
      expect(res.status).toBe(200);
      const { body, user } = await minted(res);
      expect((body as { voiceExcluded?: boolean }).voiceExcluded).toBe(true);
      expect((body as { listenOnly?: boolean }).listenOnly).toBe(false);
      expect(user.voiceExcluded).toBe(true);
      expect(user.mediaLock).toEqual({ audio: false, video: false, desktop: false });
      expect(user.mediaAdmit).toBeUndefined();
      expect(user.consentLock).toBeUndefined();
    });

    it('il segno non finisce mai nel token come hidden-from-recorder: Jitsi spegnerebbe i mezzi', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
      const { user } = await minted(await post({ guestName: 'Ospite' }));
      expect(user).not.toHaveProperty('hidden-from-recorder');
    });

    it('senza consenso alla registrazione non salva la prova della trascrizione', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ ...interattivo, multitrackRecordingEnabled: true }) as never,
      );
      const res = await post({ guestName: 'Ospite', multitrackConsent: true });
      expect(res.status).toBe(200);
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
    });

    it('il microfono segue le regole dell\'evento: chiuso, si apre con la parola', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ recordingEnabled: true, participantsCanStartVideo: true }) as never,
      );
      const { user } = await minted(await post({ guestName: 'Ospite' }));
      expect(user.voiceExcluded).toBe(true);
      expect(user.mediaLock).toEqual({ audio: true, video: false, desktop: true });
    });

    it('vale anche dove l\'evento si limita ad avvisare: chi non ha consenso non ha la voce nel video', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ recordingEnabled: true }) as never);
      const { user } = await minted(await post({ guestName: 'Ospite' }));
      expect(user.voiceExcluded).toBe(true);
    });

    it('non vale per chi conduce: e\' nel video, con il segno, e modera come sempre', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
      const res = await post({ moderatorToken: PRIMARY_TOKEN, displayNameOverride: 'Moderatrice' });
      expect(res.status).toBe(200);
      const { body, user } = await minted(res);
      expect((body as { voiceExcluded?: boolean }).voiceExcluded).toBe(false);
      expect(user.voiceExcluded).toBeUndefined();
      expect(user.paInVideo).toBe(true);
      expect(user.consentLock).toBeUndefined();
    });

    it('dove chi conduce e\' sempre nella registrazione non viene segnato, e non c\'e\' prova', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ ...interattivo, hostsAlwaysRecorded: true }) as never,
      );
      const res = await post({ moderatorToken: PRIMARY_TOKEN, displayNameOverride: 'Moderatrice' });
      const { body, user } = await minted(res);
      expect((body as { voiceExcluded?: boolean }).voiceExcluded).toBe(false);
      expect(user.voiceExcluded).toBeUndefined();
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('l\'opzione per chi conduce non vale per il pubblico', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ ...interattivo, hostsAlwaysRecorded: true }) as never,
      );
      const { user } = await minted(await post({ guestName: 'Ospite' }));
      expect(user.voiceExcluded).toBe(true);
    });

    it('chi acconsente non ha limiti in piu\'', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
      const { body, user } = await minted(await post({ guestName: 'Ospite', recordingConsent: true }));
      expect((body as { voiceExcluded?: boolean }).voiceExcluded).toBe(false);
      expect(user.voiceExcluded).toBeUndefined();
    });
  });

  it('dove la voce resta nel video chi conduce da\' la trascrizione senza altri consensi', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ ...interattivo, multitrackRecordingEnabled: true }) as never,
    );
    const { user } = await minted(
      await post({
        moderatorToken: PRIMARY_TOKEN,
        displayNameOverride: 'Moderatrice',
        multitrackConsent: true,
      }),
    );
    expect(user.paInVideo).toBe(true);
    expect(prisma.multitrackConsent.create).toHaveBeenCalledTimes(1);
  });

  it("l'iscritto che l'ha dato all'iscrizione entra senza ridarlo", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow({ consentRecording: true, consentRecordingVersion: 1 }) as never,
    );
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(200);
    expect(((await minted(res)).body as { listenOnly?: boolean }).listenOnly).toBe(false);
  });

  it("dove chi partecipa puo' comparire, un consenso sul testo per la sola voce non copre: si entra in solo ascolto", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow({ consentRecording: true, consentRecordingVersion: 2 }) as never,
    );
    vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({
      destination: null,
      textVersion: 2,
    } as never);
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
    const { body, user } = await minted(await post({ accessToken: ACCESS_TOKEN }));
    expect((body as { listenOnly?: boolean }).listenOnly).toBe(true);
    expect(user.listenOnly).toBe(true);
  });

  it("dove chi partecipa puo' comparire, un consenso senza versione copre: e' di quando ogni testo diceva audio e video", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow({ consentRecording: true, consentRecordingVersion: null }) as never,
    );
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
    const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
    expect((body as { listenOnly?: boolean }).listenOnly).toBe(false);
  });

  it('dove la voce non si puo\' togliere, chi non acconsente entra con i mezzi chiusi per lui', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow(interattivo) as never,
    );
    const res = await post({ guestName: 'Ospite' });
    expect(res.status).toBe(200);
    const { body, user } = await minted(res);
    expect((body as { listenOnly?: boolean }).listenOnly).toBe(true);
    expect(user.listenOnly).toBe(true);
    expect(user.mediaLock).toEqual({ audio: true, video: true, desktop: true });
    expect(user.mediaAdmit).toBeUndefined();
  });

  it('dove la voce non si puo\' togliere, chi acconsente e\' ammesso per cio\' che l\'evento concede', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow(interattivo) as never,
    );
    const res = await post({ guestName: 'Ospite', recordingConsent: true });
    const { body, user } = await minted(res);
    expect((body as { listenOnly?: boolean }).listenOnly).toBe(false);
    expect(user.listenOnly).toBeUndefined();
    expect(user.mediaLock).toEqual({ audio: true, video: true, desktop: true });
    expect(user.mediaAdmit).toEqual({ audio: true, video: false, desktop: false });
  });

  it("il consenso dell'iscrizione ritirato dalla sala non vale piu': si entra in solo ascolto", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow(interattivo) as never,
    );
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow({ consentRecording: true, consentRecordingWithdrawnAt: new Date() }) as never,
    );
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
    const res = await post({ accessToken: ACCESS_TOKEN });
    expect(res.status).toBe(200);
    expect(((await minted(res)).body as { listenOnly?: boolean }).listenOnly).toBe(true);
    // La prova in sala si cerca solo tra quelle non ritirate.
    expect(prisma.recordingConsent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId: EVENT_ID, registrationId: REGISTRATION_ID, withdrawnAt: null },
      }),
    );
  });

  it("ridato dopo un ritiro, la prova dell'iscrizione torna valida con l'ora nuova", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow(interattivo) as never,
    );
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow({ consentRecording: true, consentRecordingWithdrawnAt: new Date() }) as never,
    );
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
    const prima = new Date('2026-11-01T10:00:00Z');
    const ritiro = new Date('2026-11-01T10:30:00Z');
    vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({ consentedAt: prima, withdrawnAt: ritiro } as never);
    vi.mocked(prisma.recordingConsent.updateMany).mockResolvedValueOnce({ count: 1 } as never);
    const res = await post({ accessToken: ACCESS_TOKEN, recordingConsent: true, locale: 'it' });
    expect(((await minted(res)).body as { listenOnly?: boolean }).listenOnly).toBe(false);
    // Il periodo di prima resta nella prova, e nel registro GDPR.
    const dati = vi.mocked(prisma.recordingConsent.updateMany).mock.calls[0]![0].data as { earlierPeriods: unknown };
    expect(dati.earlierPeriods).toEqual([{ consentedAt: prima.toISOString(), withdrawnAt: ritiro.toISOString() }]);
    expect(prisma.gdprAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'CONSENT_RECORDED',
        details: expect.stringContaining(prima.toISOString()),
      }),
    });
    const call = vi.mocked(prisma.recordingConsent.updateMany).mock.calls[0]![0] as {
      where: Record<string, unknown>;
      data: { withdrawnAt: null; consentedAt: Date };
    };
    expect(call.where).toEqual({
      eventId: EVENT_ID,
      registrationId: REGISTRATION_ID,
      withdrawnAt: { not: null },
    });
    expect(call.data.withdrawnAt).toBeNull();
    expect(call.data.consentedAt).toBeInstanceOf(Date);
    // Un ospite non ha una prova d'iscrizione da far rivivere.
    vi.mocked(prisma.recordingConsent.updateMany).mockClear();
    await post({ guestName: 'Ospite', recordingConsent: true });
    expect(prisma.recordingConsent.updateMany).not.toHaveBeenCalled();
  });
});

describe('POST jitsi/token — pubblico anonimo', () => {
  beforeEach(() => {
    applySettings({ guestAccessEnabled: true, gravatarEnabled: true });
  });

  it("l'ospite entra con lo pseudonimo del suo posto in chat, non con il nome", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ audienceAnonymous: true }) as never);
    const res = await post({ guestName: 'Mario Rossi' });
    expect(res.status).toBe(200);
    const { body, user } = await minted(res);
    const atteso = codicePseudonimo(EVENT_ID, guestSenderId(`10.0.0.${ipCounter}`, 'Mario Rossi'));
    expect(user.name).toBe(`Partecipante-${atteso}`);
    expect(body.displayName).toBe(user.name);
    expect(JSON.stringify(user)).not.toContain('Mario');
  });

  it("l'iscritto entra con lo pseudonimo, senza indirizzo ne' avatar", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ audienceAnonymous: true }) as never);
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
    const res = await post({ accessToken: ACCESS_TOKEN });
    const { user } = await minted(res);
    expect(user.name).toBe(`Partecipante-${codicePseudonimo(EVENT_ID, `reg-${REGISTRATION_ID}`)}`);
    expect(JSON.stringify(user)).not.toContain('Mario');
    expect(JSON.stringify(user)).not.toContain(REGISTRANT_MD5);
    expect(user.avatar).not.toContain('/api/avatar');
  });
});

describe("POST jitsi/token — cio' che il video tiene di chi partecipa (partecipantiNelVideo)", () => {
  const interattivo = { recordingEnabled: true, participantsCanUnmute: true };
  const rigaRegistrazione = () =>
    (vi.mocked(prisma.recordingConsent.createMany).mock.calls[0]![0] as {
      data: { destination: string | null; textVersion: number | null }[];
    }).data[0]!;
  beforeEach(() => {
    applySettings({ guestAccessEnabled: true, gravatarEnabled: false });
    vi.mocked(prisma.recordingConsent.createMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(prisma.multitrackConsent.create).mockResolvedValue({} as never);
    vi.mocked(prisma.multitrackConsent.findFirst).mockResolvedValue(null as never);
  });
  afterEach(() => vi.unstubAllEnvs());

  describe("'esclusi': nel video solo chi conduce, nemmeno la voce di chi partecipa", () => {
    beforeEach(() => {
      vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
      vi.stubEnv('RECORDING_PARTICIPANT_VOICE', '');
    });

    it('chi partecipa entra con i limiti dell\'evento, mai in solo ascolto, fuori dalla registrazione', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
      const { body, user } = await minted(await post({ guestName: 'Ospite' }));
      expect((body as { listenOnly?: boolean }).listenOnly).toBe(false);
      expect(body.voiceExcluded).toBe(true);
      expect(user.voiceExcluded).toBe(true);
      expect(user.listenOnly).toBeUndefined();
      expect(user.consentLock).toBeUndefined();
      expect(user.paInVideo).toBeUndefined();
    });

    it("un consenso alla registrazione che arriva lo stesso non conta e non lascia una prova", async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
      const { body, user } = await minted(await post({ guestName: 'Ospite', recordingConsent: true }));
      expect(body.voiceExcluded).toBe(true);
      expect(user.voiceExcluded).toBe(true);
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('la voce di chi da\' il consenso alla trascrizione resta per le tracce e la trascrizione', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ ...interattivo, multitrackRecordingEnabled: true }) as never,
      );
      const { body, user } = await minted(await post({ guestName: 'Ospite', multitrackConsent: true }));
      expect(body.voiceExcluded).toBe(false);
      expect(user.voiceExcluded).toBeUndefined();
      expect(user.paInVideo).toBeUndefined();
      expect(prisma.multitrackConsent.create).toHaveBeenCalledTimes(1);
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it("senza nulla da trascrivere il consenso alla trascrizione non toglie il segno", async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
      const { user } = await minted(await post({ guestName: 'Ospite', multitrackConsent: true }));
      expect(user.voiceExcluded).toBe(true);
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
    });

    it('chi conduce e\' nel video, con il segno', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
      const { body, user } = await minted(
        await post({ moderatorToken: PRIMARY_TOKEN, displayNameOverride: 'Moderatrice' }),
      );
      expect(body.voiceExcluded).toBe(false);
      expect(user.paInVideo).toBe(true);
      expect(user.voiceExcluded).toBeUndefined();
    });

    it('in una chiamata rapida chi partecipa resta fuori: si registra chi conduce', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ ...interattivo, eventType: 'INSTANT' }) as never,
      );
      const { body, user } = await minted(await post({ guestName: 'Ospite' }));
      expect(body.voiceExcluded).toBe(true);
      expect(user.voiceExcluded).toBe(true);
      expect(user.listenOnly).toBeUndefined();
    });
  });

  describe("'visibili': chi partecipa puo' comparire nel video", () => {
    it('chi non acconsente segue in solo ascolto, chi acconsente e\' ammesso', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(interattivo) as never);
      const senza = await minted(await post({ guestName: 'Ospite' }));
      expect((senza.body as { listenOnly?: boolean }).listenOnly).toBe(true);
      expect(senza.user.listenOnly).toBe(true);
      expect(senza.user.voiceExcluded).toBeUndefined();
    });

    it('la prova salva la versione del testo che non promette di tenere fuori volto e nome', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ ...interattivo, recordingDestination: 'REGISTRANTS' }) as never,
      );
      const { user } = await minted(
        await post({
          guestName: 'Ospite',
          recordingConsent: true,
          recordingConsentDestination: 'REGISTRANTS',
        }),
      );
      expect(user.listenOnly).toBeUndefined();
      expect(rigaRegistrazione()).toMatchObject({ destination: 'REGISTRANTS', textVersion: 1 });
    });

    it('un consenso dato su una pagina che mostrava il testo per la sola voce non vale', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ ...interattivo, recordingDestination: 'REGISTRANTS' }) as never,
      );
      const { user } = await minted(
        await post({
          guestName: 'Ospite',
          recordingConsent: true,
          recordingConsentDestination: 'REGISTRANTS',
          recordingConsentVersion: 2,
        }),
      );
      expect(user.listenOnly).toBe(true);
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('in una chiamata rapida non si registra: nessun segno, nessun blocco', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(
        eventRow({ ...interattivo, eventType: 'INSTANT' }) as never,
      );
      const { user } = await minted(await post({ guestName: 'Ospite' }));
      expect(user.voiceExcluded).toBeUndefined();
      expect(user.listenOnly).toBeUndefined();
      expect(user.consentLock).toBeUndefined();
    });
  });

  it("'solo-voce': la prova salva il testo per la sola voce", async () => {
    vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
    vi.stubEnv('RECORDING_PARTICIPANT_VOICE', 'true');
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ ...interattivo, recordingDestination: 'REGISTRANTS' }) as never,
    );
    const senza = await minted(await post({ guestName: 'Ospite' }));
    expect(senza.user.voiceExcluded).toBe(true);
    expect(senza.user.listenOnly).toBeUndefined();
    await post({ guestName: 'Ospite', recordingConsent: true, recordingConsentDestination: 'REGISTRANTS' });
    expect(rigaRegistrazione()).toMatchObject({ destination: 'REGISTRANTS', textVersion: 2 });
  });
});

describe('POST jitsi/token — il testo del consenso e la destinazione del video', () => {
  // L'evento registra, chi partecipa puo' parlare, e chi non acconsente resta
  // fuori dal video.
  const interattivo = { recordingEnabled: true, participantsCanUnmute: true };
  const riga = () =>
    (vi.mocked(prisma.recordingConsent.createMany).mock.calls[0]![0] as {
      data: { destination: string | null; textVersion: number | null }[];
    }).data[0]!;
  const conEvento = (campi: EventOverrides) =>
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ ...interattivo, ...campi }) as never);
  const iscritto = async (campi: Record<string, unknown> = {}) => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow(campi) as never);
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
  };
  const concessione = () => ({
    id: 'grant-1',
    eventId: EVENT_ID,
    revokedAt: null,
    role: 'SPEAKER',
    name: encryptPII('Relatore 1'),
    email: null,
  });

  beforeEach(() => {
    vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
    vi.stubEnv('RECORDING_PARTICIPANT_VOICE', 'true');
    vi.mocked(prisma.recordingConsent.createMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(prisma.multitrackConsent.create).mockResolvedValue({} as never);
    vi.mocked(prisma.multitrackConsent.findFirst).mockResolvedValue(null as never);
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue(concessione() as never);
  });
  afterEach(() => vi.unstubAllEnvs());

  describe('ogni risposta dice la destinazione in vigore', () => {
    beforeEach(() => conEvento({ recordingDestination: 'REGISTRANTS' }));

    it('a chi conduce', async () => {
      const { body } = await minted(await post({ moderatorToken: GRANT_TOKEN }));
      expect(body.recordingDestination).toBe('REGISTRANTS');
    });

    it('all iscritto', async () => {
      await iscritto();
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.recordingDestination).toBe('REGISTRANTS');
    });

    it('a chi apre un link inoltrato', async () => {
      vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
      const { body } = await minted(
        await post({ accessToken: ACCESS_TOKEN, displayNameOverride: 'Chi ha ricevuto il link' }),
      );
      expect(body.recordingDestination).toBe('REGISTRANTS');
    });

    it('all ospite', async () => {
      const { body } = await minted(await post({ guestName: 'Ospite' }));
      expect(body.recordingDestination).toBe('REGISTRANTS');
    });

    it('e vale null su un evento che non l ha dichiarata', async () => {
      conEvento({ recordingDestination: null });
      const { body } = await minted(await post({ guestName: 'Ospite' }));
      expect(body.recordingDestination).toBeNull();
    });
  });

  describe('dove non c e un video', () => {
    beforeEach(() => {
      vi.stubEnv('JITSI_WEB_INTERNAL_URL', 'http://jitsi-web');
      vi.stubEnv('RECORDER_CONTROLLER_URL', 'http://recorder');
      conEvento({
        recordingDestination: 'REGISTRANTS',
        multitrackRecordingEnabled: true,
        aiTranscriptEnabled: true,
      });
    });

    it('il testo non dichiara una destinazione, mai la colonna dell evento', async () => {
      const { body } = await minted(
        await post({ guestName: 'Ospite', recordingConsent: true, recordingConsentDestination: null }),
      );
      expect(body.recordingDestination).toBeNull();
      expect(body.consentsRecorded?.recording).toBe(true);
      expect(riga()).toMatchObject({ destination: null, textVersion: 3 });
    });

    it('chi conduce: con le tracce la trascrizione vale da sola', async () => {
      const { body } = await minted(
        await post({
          moderatorToken: PRIMARY_TOKEN,
          displayNameOverride: 'Relatore 1',
          multitrackConsent: true,
        }),
      );
      expect(body.consentsRecorded?.multitrack).toBe(true);
      expect(body.consentsRecorded?.recording).toBe(false);
    });

    it('il consenso dato all iscrizione senza destinazione copre', async () => {
      await iscritto({ consentRecording: true, consentRecordingDestination: null });
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.voiceExcluded).toBe(false);
    });

    describe('e nemmeno le tracce: non si registra niente', () => {
      const senzaTracce = { recordingDestination: 'REGISTRANTS', multitrackRecordingEnabled: true } as const;
      const nessunaProva = () => {
        expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
        expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
      };
      afterEach(() => {
        staffSeat.valore = null;
      });

      it('un clic da una pagina aperta da prima non lascia prove', async () => {
        conEvento(senzaTracce);
        const { body } = await minted(
          await post({
            guestName: 'Ospite',
            recordingConsent: true,
            recordingConsentDestination: null,
            multitrackConsent: true,
          }),
        );
        expect(body.consentsRecorded).toEqual({ recording: false, multitrack: false });
        expect(body.consentsInForce?.recording).toBe(false);
        nessunaProva();
      });

      it('nemmeno quello di chi conduce', async () => {
        conEvento(senzaTracce);
        const { body } = await minted(
          await post({
            moderatorToken: PRIMARY_TOKEN,
            displayNameOverride: 'Relatore 1',
            recordingConsent: true,
            recordingConsentDestination: null,
            multitrackConsent: true,
          }),
        );
        expect(body.consentsRecorded).toEqual({ recording: false, multitrack: false });
        nessunaProva();
      });

      it('una replica non porta la prova della registrazione sul posto nuovo', async () => {
        conEvento(senzaTracce);
        staffSeat.valore = { accountId: 'acc-1', nome: 'Ada Rossi' };
        vi.mocked(prisma.recordingConsent.findMany).mockResolvedValueOnce([
          { consentedAt: new Date(), locale: 'it', destination: null, textVersion: null },
        ] as never);
        const { body } = await minted(
          await post({ moderatorToken: PRIMARY_TOKEN, consentReplay: { recording: true } }),
        );
        expect(body.consentsRecorded?.recording).toBe(false);
        nessunaProva();
      });

      it('chi conduce: con i sottotitoli conservati la trascrizione non aspetta la registrazione', async () => {
        vi.stubEnv('CAPTIONS_STATUS_URL', 'http://captions');
        conEvento({ recordingDestination: 'REGISTRANTS', captionsTranscriptEnabled: true });
        const { body } = await minted(
          await post({
            moderatorToken: PRIMARY_TOKEN,
            displayNameOverride: 'Relatore 1',
            multitrackConsent: true,
          }),
        );
        expect(body.consentsRecorded?.multitrack).toBe(true);
      });
    });
  });

  describe('il consenso dato con questa richiesta', () => {
    it('un testo vecchio dopo un allargamento non vale: entra fuori dal video, senza prova', async () => {
      conEvento({ recordingDestination: 'PUBLIC', multitrackRecordingEnabled: true });
      const res = await post({
        guestName: 'Ospite',
        recordingConsent: true,
        recordingConsentDestination: 'REGISTRANTS',
        multitrackConsent: true,
      });
      expect(res.status).toBe(200);
      const { body, user } = await minted(res);
      expect(body.voiceExcluded).toBe(true);
      expect(user.voiceExcluded).toBe(true);
      expect(body.recordingDestination).toBe('PUBLIC');
      expect(body.consentsRecorded).toEqual({ recording: false, multitrack: false });
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
    });

    it('vale per l iscritto: quello di prima non basta, e nemmeno il testo vecchio', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      await iscritto({ consentRecording: true, consentRecordingDestination: 'REGISTRANTS' });
      const { body } = await minted(
        await post({
          accessToken: ACCESS_TOKEN,
          recordingConsent: true,
          recordingConsentDestination: 'REGISTRANTS',
        }),
      );
      expect(body.voiceExcluded).toBe(true);
      expect(body.consentsRecorded?.recording).toBe(false);
    });

    it('vale per chi apre un link inoltrato', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
      const { body } = await minted(
        await post({
          accessToken: ACCESS_TOKEN,
          displayNameOverride: 'Chi ha ricevuto il link',
          recordingConsent: true,
          recordingConsentDestination: 'REGISTRANTS',
        }),
      );
      expect(body.voiceExcluded).toBe(true);
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('un testo che non dichiarava dove va il video non copre un evento che lo dichiara', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      const { body } = await minted(
        await post({ guestName: 'Ospite', recordingConsent: true, recordingConsentDestination: null }),
      );
      expect(body.voiceExcluded).toBe(true);
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('al rientro dopo una restrizione resta nel video, e la prova dice il testo letto', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      const { body } = await minted(
        await post({
          guestName: 'Ospite',
          recordingConsent: true,
          recordingConsentDestination: 'PUBLIC',
        }),
      );
      expect(body.voiceExcluded).toBe(false);
      expect(body.recordingDestination).toBe('REGISTRANTS');
      expect(riga()).toMatchObject({ destination: 'PUBLIC', textVersion: 2 });
    });

    it('una pagina che non manda il campo vale per il testo in vigore', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      const { body } = await minted(await post({ guestName: 'Ospite', recordingConsent: true }));
      expect(body.voiceExcluded).toBe(false);
      expect(riga()).toMatchObject({ destination: 'REGISTRANTS', textVersion: 2 });
    });

    it('su un evento senza destinazione la prova non ne dichiara una, ma dice il testo', async () => {
      conEvento({ recordingDestination: null });
      const { body } = await minted(
        await post({ guestName: 'Ospite', recordingConsent: true, recordingConsentDestination: null }),
      );
      expect(body.voiceExcluded).toBe(false);
      expect(riga()).toMatchObject({ destination: null, textVersion: 2 });
    });

    it('la prova della trascrizione non ha il campo della destinazione', async () => {
      conEvento({ recordingDestination: 'PUBLIC', multitrackRecordingEnabled: true });
      await post({ guestName: 'Ospite', recordingConsent: true, multitrackConsent: true });
      const dati = vi.mocked(prisma.multitrackConsent.create).mock.calls[0]![0].data;
      expect(dati).not.toHaveProperty('destination');
      expect(dati).toMatchObject({ textVersion: 2 });
    });
  });

  describe('i consensi gia dati', () => {
    it('quello dell iscrizione copre dopo una restrizione', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      await iscritto({ consentRecording: true, consentRecordingDestination: 'PUBLIC' });
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.voiceExcluded).toBe(false);
    });

    it('quello dell iscrizione non copre dopo un allargamento: fuori dal video', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      await iscritto({ consentRecording: true, consentRecordingDestination: 'REGISTRANTS' });
      const { body, user } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.voiceExcluded).toBe(true);
      expect(user.voiceExcluded).toBe(true);
    });

    it('quello dell iscrizione senza destinazione non copre un evento che la dichiara', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      await iscritto({ consentRecording: true, consentRecordingDestination: null });
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.voiceExcluded).toBe(true);
    });

    it('la prova data in sala copre dopo una restrizione', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      await iscritto();
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({ destination: 'PUBLIC' } as never);
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.voiceExcluded).toBe(false);
    });

    it('la prova data in sala non copre dopo un allargamento', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      await iscritto();
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({ destination: 'REGISTRANTS' } as never);
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.voiceExcluded).toBe(true);
    });

    it('il consenso dell iscrizione non passa a chi apre il link inoltrato', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      vi.mocked(prisma.registration.findUnique).mockResolvedValue(
        registrationRow({ consentRecording: true, consentRecordingDestination: 'PUBLIC' }) as never,
      );
      const { body } = await minted(
        await post({ accessToken: ACCESS_TOKEN, displayNameOverride: 'Chi ha ricevuto il link' }),
      );
      expect(body.voiceExcluded).toBe(true);
    });
  });

  describe('la prova che non copre piu', () => {
    const prima = new Date('2026-11-01T10:00:00Z');
    const aggiornamento = () =>
      vi.mocked(prisma.recordingConsent.updateMany).mock.calls[0]![0] as {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      };

    it('si aggiorna sul testo nuovo, con il periodo vecchio nella prova', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      await iscritto();
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({
        consentedAt: prima,
        withdrawnAt: null,
        earlierPeriods: null,
        destination: 'REGISTRANTS',
        textVersion: 1,
      } as never);
      vi.mocked(prisma.recordingConsent.updateMany).mockResolvedValueOnce({ count: 1 } as never);

      const { body } = await minted(
        await post({
          accessToken: ACCESS_TOKEN,
          recordingConsent: true,
          recordingConsentDestination: 'PUBLIC',
        }),
      );

      expect(body.voiceExcluded).toBe(false);
      expect(body.consentsRecorded?.recording).toBe(true);
      const { where, data } = aggiornamento();
      expect(where).toEqual({
        eventId: EVENT_ID,
        registrationId: REGISTRATION_ID,
        withdrawnAt: null,
        destination: 'REGISTRANTS',
        textVersion: 1,
      });
      expect(data.destination).toBe('PUBLIC');
      expect(data.textVersion).toBe(2);
      expect(data.withdrawnAt).toBeNull();
      expect(data.earlierPeriods).toEqual([
        {
          consentedAt: prima.toISOString(),
          withdrawnAt: null,
          destination: 'REGISTRANTS',
          textVersion: 1,
        },
      ]);
      const dettagli = JSON.parse(
        vi.mocked(prisma.gdprAuditLog.create).mock.calls[0]![0].data.details as string,
      ) as Record<string, unknown>;
      expect(dettagli).toMatchObject({
        givenAgain: true,
        previousDestination: 'REGISTRANTS',
        destination: 'PUBLIC',
      });
    });

    it('tiene i periodi gia nella prova, in ordine', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      await iscritto();
      const vecchio = { consentedAt: '2026-10-01T10:00:00.000Z', withdrawnAt: '2026-10-02T10:00:00.000Z' };
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({
        consentedAt: prima,
        withdrawnAt: null,
        earlierPeriods: [vecchio],
        destination: null,
        textVersion: null,
      } as never);
      vi.mocked(prisma.recordingConsent.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      await post({ accessToken: ACCESS_TOKEN, recordingConsent: true });
      const { where, data } = aggiornamento();
      expect(where).toMatchObject({ destination: null });
      expect(data.earlierPeriods).toEqual([
        vecchio,
        { consentedAt: prima.toISOString(), withdrawnAt: null, destination: null, textVersion: null },
      ]);
    });

    it('un ritiro ridato sul testo nuovo porta nel periodo vecchio il suo testo', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      await iscritto();
      const ritiro = new Date('2026-11-01T10:30:00Z');
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({
        consentedAt: prima,
        withdrawnAt: ritiro,
        earlierPeriods: null,
        destination: 'PUBLIC',
        textVersion: 1,
      } as never);
      vi.mocked(prisma.recordingConsent.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      await post({
        accessToken: ACCESS_TOKEN,
        recordingConsent: true,
        recordingConsentDestination: 'REGISTRANTS',
      });
      const { where, data } = aggiornamento();
      expect(where).toEqual({
        eventId: EVENT_ID,
        registrationId: REGISTRATION_ID,
        withdrawnAt: { not: null },
      });
      expect(data).toMatchObject({ destination: 'REGISTRANTS', textVersion: 2 });
      expect(data.earlierPeriods).toEqual([
        {
          consentedAt: prima.toISOString(),
          withdrawnAt: ritiro.toISOString(),
          destination: 'PUBLIC',
          textVersion: 1,
        },
      ]);
    });

    it('una prova che copre resta com e', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      await iscritto();
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({
        consentedAt: prima,
        withdrawnAt: null,
        earlierPeriods: null,
        destination: 'PUBLIC',
        textVersion: 1,
      } as never);
      await post({
        accessToken: ACCESS_TOKEN,
        recordingConsent: true,
        recordingConsentDestination: 'REGISTRANTS',
      });
      expect(prisma.recordingConsent.updateMany).not.toHaveBeenCalled();
      expect(prisma.gdprAuditLog.create).not.toHaveBeenCalled();
    });
  });

  describe('la replica di un consenso gia dato', () => {
    const DATA = new Date('2026-11-01T10:00:00Z');
    const provaViva = {
      consentedAt: DATA,
      locale: 'it',
      destination: 'REGISTRANTS',
      textVersion: 1,
    };
    afterEach(() => {
      staffSeat.valore = null;
      vi.mocked(prisma.recordingConsent.findMany).mockReset();
      vi.mocked(prisma.recordingConsent.findMany).mockResolvedValue([] as never);
    });

    it('l iscritto: la replica non vale come un clic, decide la prova che resta', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      await iscritto();
      const { body, user } = await minted(
        await post({
          accessToken: ACCESS_TOKEN,
          consentReplay: { recording: true, multitrack: true },
        }),
      );
      expect(body.voiceExcluded).toBe(true);
      expect(user.voiceExcluded).toBe(true);
      expect(body.consentsRecorded).toEqual({ recording: false, multitrack: false });
      expect(body.consentsInForce).toEqual({ recording: false, transcription: false });
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
      expect(prisma.recordingConsent.updateMany).not.toHaveBeenCalled();
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
    });

    it('l account: chi conduce non riporta un consenso alla registrazione, e\' nel video', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      staffSeat.valore = { accountId: 'acc-1', nome: 'Ada Rossi' };
      vi.mocked(prisma.recordingConsent.findMany).mockResolvedValue([provaViva] as never);
      const { body, user } = await minted(
        await post({ moderatorToken: PRIMARY_TOKEN, consentReplay: { recording: true } }),
      );
      expect(body.voiceExcluded).toBe(false);
      expect(user.paInVideo).toBe(true);
      expect(body.consentsInForce?.recording).toBe(false);
      expect(prisma.recordingConsent.findMany).not.toHaveBeenCalled();
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('l account: la trascrizione data a un ingresso precedente si riporta sul posto nuovo', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      staffSeat.valore = { accountId: 'acc-1', nome: 'Ada Rossi' };
      await minted(
        await post({ moderatorToken: PRIMARY_TOKEN, consentReplay: { multitrack: true } }),
      );
      expect(prisma.multitrackConsent.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { eventId: EVENT_ID, withdrawnAt: null, OR: [{ staffAccountId: 'acc-1' }] },
        }),
      );
    });

    it('l ospite senza un token della sala che provi il posto resta fuori', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      const { body } = await minted(
        await post({
          guestName: 'Ospite',
          consentReplay: { recording: true, multitrack: true, roomTokens: ['non-e-un-token'] },
        }),
      );
      expect(body.voiceExcluded).toBe(true);
      expect(prisma.recordingConsent.findMany).not.toHaveBeenCalled();
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('un clic vale anche dopo un ritiro: la replica non lo cambia', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      const { body } = await minted(
        await post({
          guestName: 'Ospite',
          recordingConsent: true,
          recordingConsentDestination: 'REGISTRANTS',
          consentReplay: { multitrack: true },
        }),
      );
      expect(body.voiceExcluded).toBe(false);
      expect(body.consentsRecorded?.recording).toBe(true);
    });
  });

  describe('lo stato che la sala riceve', () => {
    const tracceTrascritte = () => {
      conEvento({ multitrackRecordingEnabled: true, aiTranscriptEnabled: true });
      applySettings({ aiPipelineEnabled: true });
    };
    const allIscrizione = (consentMultitrackVersion: number | null) =>
      vi.mocked(prisma.registration.findFirst).mockResolvedValueOnce({
        displayName: encryptedName,
        consentMultitrack: true,
        consentMultitrackVersion,
        consentMultitrackWithdrawnAt: null,
      } as never);

    it('dove si trascrive, il consenso al testo precedente non vale', async () => {
      tracceTrascritte();
      await iscritto();
      allIscrizione(1);
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.consentsInForce?.transcription).toBe(false);
    });

    it('il consenso al testo in vigore vale', async () => {
      tracceTrascritte();
      await iscritto();
      allIscrizione(2);
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN }));
      expect(body.consentsInForce?.transcription).toBe(true);
    });

    it('un errore di lettura non toglie il token: la sala tiene l ultimo stato', async () => {
      await iscritto();
      vi.mocked(prisma.registration.findFirst).mockRejectedValueOnce(new Error('db'));
      const res = await post({ accessToken: ACCESS_TOKEN });
      expect(res.status).toBe(200);
      expect((await res.json()).consentsInForce).toBeUndefined();
    });
  });

  describe('chi conduce o interviene', () => {
    afterEach(() => {
      staffSeat.valore = null;
    });

    it.each([
      ['senza account', GRANT_TOKEN, null],
      ['con l account dello staff', PRIMARY_TOKEN, { accountId: 'acc-1', nome: 'Ada Rossi' }],
    ] as const)('%s: nessuna prova della registrazione, qualunque testo mandi la pagina', async (_, token, staff) => {
      staffSeat.valore = staff;
      conEvento({ recordingDestination: 'PUBLIC', multitrackRecordingEnabled: true });
      for (const letta of ['REGISTRANTS', 'PUBLIC'] as const) {
        const { body, user } = await minted(
          await post({
            moderatorToken: token,
            displayNameOverride: 'Moderatrice',
            recordingConsent: true,
            recordingConsentDestination: letta,
            multitrackConsent: true,
          }),
        );
        expect(body.voiceExcluded).toBe(false);
        expect(user.paInVideo).toBe(true);
        expect(body.recordingDestination).toBe('PUBLIC');
        expect(body.consentsRecorded).toEqual({ recording: false, multitrack: true });
      }
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
      expect(prisma.recordingConsent.updateMany).not.toHaveBeenCalled();
    });

    it('chi e sempre nella registrazione non lascia prove, qualunque sia la destinazione', async () => {
      conEvento({ recordingDestination: 'PUBLIC', hostsAlwaysRecorded: true });
      const { body, user } = await minted(await post({ moderatorToken: GRANT_TOKEN }));
      expect(body.voiceExcluded).toBe(false);
      expect(user.voiceExcluded).toBeUndefined();
      expect(body.recordingDestination).toBe('PUBLIC');
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('chi e sempre nella registrazione non salva un consenso dato su un testo vecchio', async () => {
      conEvento({ recordingDestination: 'PUBLIC', hostsAlwaysRecorded: true });
      const { body } = await minted(
        await post({
          moderatorToken: GRANT_TOKEN,
          recordingConsent: true,
          recordingConsentDestination: 'REGISTRANTS',
        }),
      );
      expect(body.voiceExcluded).toBe(false);
      expect(body.consentsRecorded?.recording).toBe(false);
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });
  });

  describe('la prova della trascrizione dal video', () => {
    it('si salva anche se la trascrizione nasce solo dalla pipeline AI', async () => {
      applySettings({ aiPipelineEnabled: true });
      conEvento({ aiTranscriptEnabled: true });
      const { body } = await minted(
        await post({ guestName: 'Ospite', recordingConsent: true, multitrackConsent: true }),
      );
      expect(body.consentsRecorded).toEqual({ recording: true, multitrack: true });
      expect(prisma.multitrackConsent.create).toHaveBeenCalledTimes(1);
    });

    it('con la pipeline spenta non si salva', async () => {
      conEvento({ aiTranscriptEnabled: true });
      await post({ guestName: 'Ospite', recordingConsent: true, multitrackConsent: true });
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
    });

    it('in una chiamata rapida non si salva', async () => {
      applySettings({ aiPipelineEnabled: true });
      conEvento({ aiTranscriptEnabled: true, eventType: 'INSTANT' });
      await post({ guestName: 'Ospite', multitrackConsent: true });
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
    });
  });

  describe('the publication box', () => {
    const prima = new Date('2026-11-01T10:00:00Z');
    const ritiro = new Date('2026-11-01T10:30:00Z');
    /** The joined recording and transcription box, read on a public video. */
    const casella = (publicationConsent?: boolean) => ({
      recordingConsent: true,
      recordingConsentDestination: 'PUBLIC' as const,
      recordingConsentVersion: 4,
      ...(publicationConsent !== undefined && { publicationConsent }),
    });
    const rigaCompleta = () =>
      (vi.mocked(prisma.recordingConsent.createMany).mock.calls[0]![0] as {
        data: Record<string, unknown>[];
      }).data[0]!;

    it('left empty on a public video: the proof is reserved and the voice stays out', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      const { body, user } = await minted(await post({ guestName: 'Ospite', ...casella(false) }));
      expect(rigaCompleta()).toMatchObject({
        destination: 'REGISTRANTS',
        textVersion: 4,
        publicationConsentedAt: null,
        publicationWithdrawnAt: null,
      });
      // The consent was written, but it does not cover the public video.
      expect(body.consentsRecorded?.recording).toBe(false);
      expect(body.voiceExcluded).toBe(true);
      expect(user.voiceExcluded).toBe(true);
    });

    it('ticked on a public video: the proof is public and carries the publication', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      const { body } = await minted(await post({ guestName: 'Ospite', ...casella(true) }));
      expect(rigaCompleta()).toMatchObject({
        destination: 'PUBLIC',
        textVersion: 4,
        publicationConsentedAt: expect.any(Date),
        publicationWithdrawnAt: null,
      });
      expect(body.consentsRecorded?.recording).toBe(true);
      expect(body.voiceExcluded).toBe(false);
    });

    it('a page opened before the box: the public text included it', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      const { body } = await minted(
        await post({ guestName: 'Ospite', ...casella(), recordingConsentVersion: 2 }),
      );
      expect(rigaCompleta()).toMatchObject({
        destination: 'PUBLIC',
        textVersion: 2,
        publicationConsentedAt: expect.any(Date),
      });
      expect(body.consentsRecorded?.recording).toBe(true);
    });

    it('on a reserved video the box is not asked and changes nothing', async () => {
      conEvento({ recordingDestination: 'REGISTRANTS' });
      const { body } = await minted(
        await post({
          guestName: 'Ospite',
          ...casella(false),
          recordingConsentDestination: 'REGISTRANTS',
        }),
      );
      expect(rigaCompleta()).toMatchObject({
        destination: 'REGISTRANTS',
        publicationConsentedAt: null,
      });
      expect(body.consentsRecorded?.recording).toBe(true);
      expect(body.voiceExcluded).toBe(false);
    });

    it('the transcription proof of the joined box has its own text and carries the publication', async () => {
      conEvento({ recordingDestination: 'PUBLIC', multitrackRecordingEnabled: true });
      await post({ guestName: 'Ospite', ...casella(true), multitrackConsent: true });
      expect(vi.mocked(prisma.multitrackConsent.create).mock.calls[0]![0].data).toMatchObject({
        textVersion: 3,
        publicationConsentedAt: expect.any(Date),
      });
      vi.mocked(prisma.multitrackConsent.create).mockClear();
      // Without the publication the voice stays out of a public video: there is
      // nothing of it to transcribe.
      const { body } = await minted(
        await post({ guestName: 'Ospite', ...casella(false), multitrackConsent: true }),
      );
      expect(body.voiceExcluded).toBe(true);
      expect(body.consentsRecorded).toEqual({ recording: false, multitrack: false });
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
    });

    it('a transcription already given gains the publication ticked now', async () => {
      conEvento({ recordingDestination: 'PUBLIC', multitrackRecordingEnabled: true });
      await iscritto();
      // Only the lookup of the proof to update has a text version.
      vi.mocked(prisma.multitrackConsent.findFirst).mockImplementation((async (args: {
        where: { textVersion?: unknown };
      }) =>
        args.where.textVersion
          ? { id: 'mt-1', publicationConsentedAt: null, publicationWithdrawnAt: null }
          : null) as never);
      vi.mocked(prisma.multitrackConsent.update).mockResolvedValue({} as never);
      await post({ accessToken: ACCESS_TOKEN, ...casella(true), multitrackConsent: true });
      expect(prisma.multitrackConsent.create).not.toHaveBeenCalled();
      expect(prisma.multitrackConsent.update).toHaveBeenCalledWith({
        where: { id: 'mt-1' },
        data: {
          publicationConsentedAt: expect.any(Date),
          publicationWithdrawnAt: null,
          publicationSource: 'room',
          publicationEarlierPeriods: undefined,
        },
      });
      vi.mocked(prisma.multitrackConsent.findFirst).mockReset();
    });

    it('given again on a transcription whose publication was withdrawn, the period stays', async () => {
      conEvento({ recordingDestination: 'PUBLIC', multitrackRecordingEnabled: true });
      await iscritto();
      vi.mocked(prisma.multitrackConsent.findFirst).mockImplementation((async (args: {
        where?: { textVersion?: unknown };
      }) =>
        args?.where?.textVersion
          ? {
              id: 'mt-1',
              publicationConsentedAt: prima,
              publicationWithdrawnAt: ritiro,
              publicationEarlierPeriods: null,
              publicationSource: 'self-service',
            }
          : null) as never);
      vi.mocked(prisma.multitrackConsent.update).mockResolvedValue({} as never);
      await post({ accessToken: ACCESS_TOKEN, ...casella(true), multitrackConsent: true });
      expect(prisma.multitrackConsent.update).toHaveBeenCalledWith({
        where: { id: 'mt-1' },
        data: expect.objectContaining({
          publicationSource: 'room',
          publicationEarlierPeriods: [
            {
              consentedAt: prima.toISOString(),
              withdrawnAt: ritiro.toISOString(),
              source: 'self-service',
            },
          ],
        }),
      });
      vi.mocked(prisma.multitrackConsent.findFirst).mockReset();
    });

    it('re-ticked after its withdrawal: the proof is given again, the withdrawal cleared', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      await iscritto();
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({
        jitsiUserId: `reg-${REGISTRATION_ID}-aaaa1111`,
        consentedAt: prima,
        withdrawnAt: null,
        earlierPeriods: null,
        destination: 'PUBLIC',
        textVersion: 4,
        publicationConsentedAt: prima,
        publicationWithdrawnAt: ritiro,
      } as never);
      vi.mocked(prisma.recordingConsent.updateMany).mockResolvedValueOnce({ count: 1 } as never);

      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN, ...casella(true) }));

      const { where, data } = vi.mocked(prisma.recordingConsent.updateMany).mock.calls[0]![0] as {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      };
      expect(where).toEqual({
        eventId: EVENT_ID,
        registrationId: REGISTRATION_ID,
        withdrawnAt: null,
        destination: 'PUBLIC',
        textVersion: 4,
      });
      expect(data).toMatchObject({
        withdrawnAt: null,
        destination: 'PUBLIC',
        textVersion: 4,
        publicationConsentedAt: expect.any(Date),
        publicationWithdrawnAt: null,
      });
      // The period replaced keeps its publication and the withdrawal of it.
      expect(data.earlierPeriods).toEqual([
        {
          consentedAt: prima.toISOString(),
          withdrawnAt: null,
          destination: 'PUBLIC',
          textVersion: 4,
          publicationConsentedAt: prima.toISOString(),
          publicationWithdrawnAt: ritiro.toISOString(),
        },
      ]);
      expect(body.consentsRecorded?.recording).toBe(true);
      expect(body.voiceExcluded).toBe(false);
    });

    it('a reserved consent ticked again on a public video leaves the proof as it is', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      await iscritto();
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({
        jitsiUserId: `reg-${REGISTRATION_ID}-aaaa1111`,
        consentedAt: prima,
        withdrawnAt: null,
        earlierPeriods: null,
        destination: 'REGISTRANTS',
        textVersion: 4,
        publicationConsentedAt: null,
        publicationWithdrawnAt: null,
      } as never);
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN, ...casella(false) }));
      expect(prisma.recordingConsent.updateMany).not.toHaveBeenCalled();
      expect(prisma.gdprAuditLog.create).not.toHaveBeenCalled();
      expect(body.consentsRecorded?.recording).toBe(false);
    });

    it('a reserved proof gains the publication ticked later', async () => {
      conEvento({ recordingDestination: 'PUBLIC' });
      await iscritto();
      vi.mocked(prisma.recordingConsent.findFirst).mockResolvedValueOnce({
        jitsiUserId: `reg-${REGISTRATION_ID}-aaaa1111`,
        consentedAt: prima,
        withdrawnAt: null,
        earlierPeriods: null,
        destination: 'REGISTRANTS',
        textVersion: 4,
        publicationConsentedAt: null,
        publicationWithdrawnAt: null,
      } as never);
      vi.mocked(prisma.recordingConsent.updateMany).mockResolvedValueOnce({ count: 1 } as never);
      const { body } = await minted(await post({ accessToken: ACCESS_TOKEN, ...casella(true) }));
      const { data } = vi.mocked(prisma.recordingConsent.updateMany).mock.calls[0]![0] as {
        data: Record<string, unknown>;
      };
      expect(data).toMatchObject({
        destination: 'PUBLIC',
        publicationConsentedAt: expect.any(Date),
        publicationWithdrawnAt: null,
      });
      // No publication was recorded with the period replaced.
      expect(data.earlierPeriods).toEqual([
        {
          consentedAt: prima.toISOString(),
          withdrawnAt: null,
          destination: 'REGISTRANTS',
          textVersion: 4,
        },
      ]);
      expect(body.consentsRecorded?.recording).toBe(true);
    });
  });
});

describe('POST jitsi/token — chiamata rapida', () => {
  // Nelle chiamate rapide tutti entrano fuori dalla registrazione: il consenso
  // si da' in sala, quando qualcuno la avvia, e porta un token nuovo.
  const rapida = {
    eventType: 'INSTANT',
    recordingEnabled: true,
    participantsCanUnmute: true,
    participantsCanStartVideo: true,
    participantsCanShareScreen: true,
  };
  const aperto = { audio: false, video: false, desktop: false };
  beforeEach(() => {
    vi.mocked(prisma.recordingConsent.createMany).mockResolvedValue({ count: 1 } as never);
  });
  afterEach(() => vi.unstubAllEnvs());

  describe('dove la voce si toglie dal video', () => {
    beforeEach(() => {
      vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
      vi.stubEnv('RECORDING_PARTICIPANT_VOICE', 'true');
    });

    it("l'ospite entra fuori dalla registrazione, con i mezzi della chiamata", async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(rapida) as never);
      const { body, user } = await minted(await post({ guestName: 'Ospite' }));
      expect(body.voiceExcluded).toBe(true);
      expect((body as { listenOnly?: boolean }).listenOnly).toBe(false);
      expect(user.voiceExcluded).toBe(true);
      expect(user.mediaLock).toEqual(aperto);
      expect(user.listenOnly).toBeUndefined();
      expect(user.consentLock).toBeUndefined();
      expect(prisma.recordingConsent.createMany).not.toHaveBeenCalled();
    });

    it('chi modera e\' nel video: nessuna domanda e nessun segno per la voce', async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(rapida) as never);
      const res = await post({ moderatorToken: PRIMARY_TOKEN, displayNameOverride: 'Persona che modera' });
      expect(res.status).toBe(200);
      const { body, user } = await minted(res);
      expect(body.role).toBe('moderator');
      expect(body.voiceExcluded).toBe(false);
      expect(user.voiceExcluded).toBeUndefined();
      expect(user.paInVideo).toBe(true);
      expect(user.mediaLock).toEqual(aperto);
    });

    it("il si' alla domanda riporta l'ospite nella registrazione, con la prova del suo posto", async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(rapida) as never);
      const { body, user } = await minted(
        await post({ guestName: 'Ospite', recordingConsent: true, recordingConsentDestination: null }),
      );
      expect(body.voiceExcluded).toBe(false);
      expect(user.voiceExcluded).toBeUndefined();
      expect(body.consentsRecorded?.recording).toBe(true);
      expect(body.recordingDestination).toBeNull();
      const [riga] = (
        vi.mocked(prisma.recordingConsent.createMany).mock.calls[0]![0] as {
          data: { jitsiUserId: string; destination: string | null }[];
        }
      ).data;
      expect(riga!.jitsiUserId).toBe(user.id);
      expect(riga!.destination).toBeNull();
    });

    it("l'ospite che risponde si' resta senza il segno «nel video»: solo la voce", async () => {
      vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(rapida) as never);
      const { user } = await minted(await post({ guestName: 'Ospite', recordingConsent: true }));
      expect(user.voiceExcluded).toBeUndefined();
      expect(user.paInVideo).toBeUndefined();
    });
  });

  it('dove la voce resterebbe nel video nessuno e\' escluso: la registrazione non si offre', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow(rapida) as never);
    for (const corpo of [
      { guestName: 'Ospite' },
      { moderatorToken: PRIMARY_TOKEN, displayNameOverride: 'Persona che modera' },
    ]) {
      const { body, user } = await minted(await post(corpo));
      expect(body.voiceExcluded).toBe(false);
      expect(user.voiceExcluded).toBeUndefined();
      expect(user.listenOnly).toBeUndefined();
      expect(user.consentLock).toBeUndefined();
      expect(user.mediaLock).toEqual(aperto);
    }
  });

  it("senza registrazione accesa non cambia niente per nessuno", async () => {
    vi.stubEnv('RECORDING_VOICE_EXCLUSION', 'true');
    vi.stubEnv('RECORDING_PARTICIPANT_VOICE', 'true');
    vi.mocked(prisma.event.findUnique).mockResolvedValue(
      eventRow({ ...rapida, recordingEnabled: false }) as never,
    );
    const { body, user } = await minted(await post({ guestName: 'Ospite' }));
    expect(body.voiceExcluded).toBe(false);
    expect(user.voiceExcluded).toBeUndefined();
  });
});

describe('POST jitsi/token — nickname di chi partecipa', () => {
  beforeEach(() => {
    applySettings({ guestAccessEnabled: true, gravatarEnabled: true });
    // I nickname presi dagli ospiti restano nella memoria del processo.
    resetNicknameCachesForTests();
    vi.mocked(prisma.registration.findMany).mockImplementation((async () => []) as never);
  });
  const conNickname = (campi: EventOverrides = {}) =>
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ nicknamesEnabled: true, ...campi }) as never);
  const iscrittoProprietario = async (campi: Record<string, unknown> = {}) => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow(campi) as never);
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
  };

  it("l'ospite entra con il nickname, e la prova del consenso lo porta", async () => {
    conNickname({ recordingEnabled: true, participantsCanUnmute: true });
    const res = await post({ guestName: 'Mario Rossi', nickname: ' Pippo ', recordingConsent: true });
    expect(res.status).toBe(200);
    const { body, user } = await minted(res);
    expect(user.name).toBe('Pippo');
    expect(body.displayName).toBe('Pippo');
    expect(body.nickname).toBe('Pippo');
    expect(JSON.stringify(user)).not.toContain('Mario');
    const prova = (vi.mocked(prisma.recordingConsent.createMany).mock.calls[0]![0] as {
      data: { displayName: string }[];
    }).data[0]!;
    expect(decryptPII(prova.displayName)).toBe('Pippo');
  });

  it("l'ospite che rientra da un'altra rete riprende il suo nickname con i token della visita", async () => {
    conNickname();
    const { body } = await minted(await post({ guestName: 'Mario Rossi', nickname: 'Pippo' }));
    // Un altro indirizzo, senza prova: per la sala e' un'altra persona.
    const senza = await post({ guestName: 'Mario Rossi', nickname: 'Pippo' });
    expect(senza.status).toBe(409);
    const con = await post({ guestName: 'Mario Rossi', nickname: 'Pippo', nicknameProof: [body.jwt] });
    expect(con.status).toBe(200);
    const ripreso = await minted(con);
    expect(ripreso.user.name).toBe('Pippo');
    // Da qui la prova e' il token nuovo: quello di prima non tiene piu' il nickname.
    const vecchio = await post({ guestName: 'Mario Rossi', nickname: 'Pippo', nicknameProof: [body.jwt] });
    expect(vecchio.status).toBe(409);
    const nuovo = await post({ guestName: 'Mario Rossi', nickname: 'Pippo', nicknameProof: [ripreso.body.jwt] });
    expect(nuovo.status).toBe(200);
  });

  it('un token con lo stesso nome non prova niente: conta il posto, non il nome', async () => {
    conNickname();
    await post({ guestName: 'Mario Rossi', nickname: 'Pippo' });
    // Un altro ospite entra scrivendo «Pippo» come nome, e prova a usarne il token.
    const furbo = await minted(await post({ guestName: 'Pippo' }));
    expect(furbo.user.name).toBe('Pippo');
    const furto = await post({ guestName: 'Pippo', nickname: 'Pippo', nicknameProof: [furbo.body.jwt] });
    expect(furto.status).toBe(409);
    // Ne' fa passare un nickname riservato o di chi conduce.
    const moderatore = await minted(await post({ guestName: 'Moderatore' }));
    const riservato = await post({
      guestName: 'Moderatore',
      nickname: 'Moderatore',
      nicknameProof: [moderatore.body.jwt],
    });
    expect(riservato.status).toBe(422);
  });

  it("col pubblico anonimo il nickname dell'ospite prende il posto dello pseudonimo", async () => {
    conNickname({ audienceAnonymous: true });
    const { user } = await minted(await post({ guestName: 'Mario Rossi', nickname: 'Pippo' }));
    expect(user.name).toBe('Pippo');
  });

  it("senza l'opzione il nickname non conta: resta il nome scritto, come prima", async () => {
    const { body, user } = await minted(await post({ guestName: 'Mario Rossi', nickname: 'Pippo' }));
    expect(user.name).toBe('Mario Rossi');
    expect(body.nickname).toBeNull();
  });

  it.each([
    ['reserved', 'Moderatore2'],
    ['host', 'AnnaBianchi'],
    ['format', 'Pippo Rossi'],
  ])('un nickname che non va (%s) non fa entrare, e la sala sa perche\'', async (motivo, nickname) => {
    conNickname();
    const res = await post({ guestName: 'Mario Rossi', nickname });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'NICKNAME_INVALID', reason: motivo });
  });

  it("un nickname gia' di un iscritto: 409 con un'alternativa", async () => {
    conNickname();
    vi.mocked(prisma.registration.findMany).mockImplementation((async (arg: {
      where: { nicknameKey: { in: string[] } };
    }) => arg.where.nicknameKey.in.slice(0, 1).map((k) => ({ id: 'altra', nicknameKey: k }))) as never);
    const res = await post({ guestName: 'Mario Rossi', nickname: 'Pippo' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'NICKNAME_TAKEN', reason: 'taken' });
  });

  it("l'iscritto entra con il nickname salvato, senza indirizzo ne' foto", async () => {
    conNickname();
    await iscrittoProprietario({ nickname: encryptPII('Pippo') });
    const { body, user } = await minted(await post({ accessToken: ACCESS_TOKEN, nickname: 'Altro' }));
    // Conta quello salvato: per l'iscritto il nickname passa dalla sua rotta.
    expect(user.name).toBe('Pippo');
    expect(body.nickname).toBe('Pippo');
    expect(JSON.stringify(user)).not.toContain('Mario');
    expect(JSON.stringify(user)).not.toContain(REGISTRANT_MD5);
    expect(user.avatar).not.toContain('/api/avatar');
    // La prova resta legata alla persona, con il suo nome.
  });

  it("un nickname salvato vale anche col pubblico anonimo, e anche se l'opzione si e' spenta dopo", async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ audienceAnonymous: true }) as never);
    await iscrittoProprietario({ nickname: encryptPII('Pippo') });
    const { user } = await minted(await post({ accessToken: ACCESS_TOKEN }));
    expect(user.name).toBe('Pippo');
  });

  it("l'iscritto senza nickname resta com'era: il suo nome", async () => {
    conNickname();
    await iscrittoProprietario();
    const { body, user } = await minted(await post({ accessToken: ACCESS_TOKEN }));
    expect(user.name).toBe('Mario Rossi');
    expect(body.nickname).toBeNull();
  });

  it('chi apre il link di un altro ha il nickname per la visita, mai quello salvato', async () => {
    conNickname();
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(
      registrationRow({ nickname: encryptPII('Pippo') }) as never,
    );
    const { user } = await minted(
      await post({ accessToken: ACCESS_TOKEN, displayNameOverride: 'Luigi Bianchi', nickname: 'Pluto' }),
    );
    expect(user.name).toBe('Pluto');
    const senza = await minted(await post({ accessToken: ACCESS_TOKEN, displayNameOverride: 'Luigi Bianchi' }));
    expect(senza.user.name).toBe('Luigi Bianchi');
  });

  it("chi apre il link di un altro col pubblico anonimo resta con lo pseudonimo del posto", async () => {
    conNickname({ audienceAnonymous: true });
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
    const { user } = await minted(
      await post({ accessToken: ACCESS_TOKEN, displayNameOverride: 'Luigi Bianchi', nickname: 'Pluto' }),
    );
    expect(user.name).toBe(`Partecipante-${codicePseudonimo(EVENT_ID, `reg-${REGISTRATION_ID}`)}`);
  });

  it('chi conduce resta con il suo nome anche se la pagina manda un nickname', async () => {
    conNickname();
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue({
      id: 'grant-1',
      eventId: EVENT_ID,
      revokedAt: null,
      role: 'SPEAKER',
      name: encryptPII('Luca Neri'),
      email: null,
    } as never);
    const { body, user } = await minted(await post({ moderatorToken: GRANT_TOKEN, nickname: 'Pippo' }));
    expect(user.name).toBe('Luca Neri');
    expect(body).not.toHaveProperty('nickname');
  });
});

// ── Entry box: privacy notice and terms (lib/live/entry-acknowledgement) ──

describe('POST jitsi/token — entry acknowledgement', () => {
  const grant = (role: 'MODERATOR' | 'SPEAKER', email: string | null = null) =>
    vi.mocked(prisma.eventModerator.findUnique).mockResolvedValue({
      id: `grant-${role}`,
      eventId: EVENT_ID,
      revokedAt: null,
      role,
      name: encryptPII('Anna Bianchi'),
      email: email ? encryptPII(email) : null,
    } as never);

  const seats: [string, () => Promise<Record<string, unknown>>][] = [
    ['guest', async () => ({ guestName: 'Ospite Anonimo' })],
    [
      'guest of an instant call',
      async () => {
        vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ eventType: 'INSTANT' }) as never);
        return { guestName: 'Ospite Anonimo' };
      },
    ],
    [
      'whoever opens someone else\'s registration link',
      async () => {
        vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
        return { accessToken: ACCESS_TOKEN, displayNameOverride: 'Chi ha il link' };
      },
    ],
    ['primary link', async () => ({ moderatorToken: PRIMARY_TOKEN, displayNameOverride: 'Chiara' })],
    [
      'named moderator',
      async () => {
        grant('MODERATOR');
        return { moderatorToken: GRANT_TOKEN };
      },
    ],
    [
      'speaker',
      async () => {
        grant('SPEAKER');
        return { moderatorToken: GRANT_TOKEN };
      },
    ],
  ];

  for (const [who, body] of seats) {
    it(`refuses the ${who} without the box, with the versions in force`, async () => {
      applySettings({ privacyPolicyVersion: 3, termsVersion: 2 });
      const res = await post({ ...(await body()), entryAcknowledgement: undefined });
      expect(res.status).toBe(428);
      expect(await res.json()).toMatchObject({
        code: 'ENTRY_ACKNOWLEDGEMENT_REQUIRED',
        privacyPolicyVersion: 3,
        termsVersion: 2,
      });
      expect(prisma.entryAcknowledgement.createMany).not.toHaveBeenCalled();
    });

    it(`refuses the ${who} on versions that are no longer in force`, async () => {
      applySettings({ privacyPolicyVersion: 3, termsVersion: 2 });
      const res = await post({
        ...(await body()),
        entryAcknowledgement: { privacyPolicyVersion: 3, termsVersion: 1 },
      });
      expect(res.status).toBe(428);
    });

    it(`lets the ${who} in with the box and keeps a proof for the seat`, async () => {
      applySettings({ privacyPolicyVersion: 3, termsVersion: 2 });
      const res = await post({
        ...(await body()),
        entryAcknowledgement: { privacyPolicyVersion: 3, termsVersion: 2 },
        locale: 'en',
      });
      expect(res.status).toBe(200);
      const { user } = await minted(res);
      const call = vi.mocked(prisma.entryAcknowledgement.createMany).mock.calls[0]![0] as {
        data: Record<string, unknown>[];
        skipDuplicates: boolean;
      };
      expect(call.skipDuplicates).toBe(true);
      expect(call.data[0]).toMatchObject({
        eventId: EVENT_ID,
        jitsiUserId: user.id,
        privacyPolicyVersion: 3,
        termsVersion: 2,
        locale: 'en',
      });
      // No name in the proof.
      expect(JSON.stringify(call.data[0])).not.toMatch(/Anna|Chiara|Ospite|Chi ha il link/);
    });
  }

  it('the registrant who opens their own link enters without the box', async () => {
    vi.mocked(prisma.registration.findUnique).mockResolvedValue(registrationRow() as never);
    cookieJar.set(eventAccessCookieName(EVENT_ID), await signEventAccess(EVENT_ID, ACCESS_TOKEN, 3600));
    applySettings({ privacyPolicyVersion: 3, termsVersion: 2 });
    const res = await post({ accessToken: ACCESS_TOKEN, entryAcknowledgement: undefined });
    expect(res.status).toBe(200);
    expect(prisma.entryAcknowledgement.createMany).not.toHaveBeenCalled();
  });

  it('ties the proof of a named grant to the grant and to the fingerprint of its address', async () => {
    grant('MODERATOR', 'anna.bianchi@example.org');
    const res = await post({ moderatorToken: GRANT_TOKEN });
    expect(res.status).toBe(200);
    const call = vi.mocked(prisma.entryAcknowledgement.createMany).mock.calls[0]![0] as {
      data: Record<string, unknown>[];
    };
    expect(call.data[0]).toMatchObject({
      eventModeratorId: 'grant-MODERATOR',
      emailHash: hashEmail('anna.bianchi@example.org'),
    });
  });

  it('ties the proof of the primary link opened with a staff session to the account', async () => {
    staffSeat.valore = { accountId: 'account-1', nome: 'Chiara Verdi' };
    vi.mocked(prisma.staffAccount.findUnique).mockResolvedValue({ emailHash: 'impronta-account' } as never);
    try {
      const res = await post({ moderatorToken: PRIMARY_TOKEN });
      expect(res.status).toBe(200);
      const call = vi.mocked(prisma.entryAcknowledgement.createMany).mock.calls[0]![0] as {
        data: Record<string, unknown>[];
      };
      expect(call.data[0]).toMatchObject({ staffAccountId: 'account-1', emailHash: 'impronta-account' });
    } finally {
      staffSeat.valore = null;
    }
  });

  it('a failed proof does not take the token away', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(prisma.entryAcknowledgement.createMany).mockRejectedValueOnce(new Error('db down'));
    const res = await post({ guestName: 'Ospite Anonimo' });
    expect(res.status).toBe(200);
  });

  it('keeps the earlier refusals first: a guest at an event that is not live is told so', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue(eventRow({ status: 'PUBLISHED' }) as never);
    const res = await post({ guestName: 'Ospite Anonimo', entryAcknowledgement: undefined });
    expect(res.status).toBe(409);
  });
});

describe('POST jitsi/token — entry acknowledgement after a change of text', () => {
  it('a replica with the settings still cached reads the row again before refusing a newer version', async () => {
    applySettings({ privacyPolicyVersion: 2, termsVersion: 1 });
    // Warms the per-process cache on version 2.
    expect((await post({ guestName: 'Ospite', entryAcknowledgement: { privacyPolicyVersion: 2, termsVersion: 1 } })).status).toBe(200);
    // Another replica saved a new text: the row says 3, this cache still 2.
    vi.mocked(prisma.siteSetting.findUnique).mockResolvedValue({
      id: 'singleton',
      ...siteSettings,
      privacyPolicyVersion: 3,
    } as never);
    vi.mocked(prisma.entryAcknowledgement.createMany).mockClear();

    const res = await post({ guestName: 'Ospite', entryAcknowledgement: { privacyPolicyVersion: 3, termsVersion: 1 } });
    expect(res.status).toBe(200);
    const call = vi.mocked(prisma.entryAcknowledgement.createMany).mock.calls[0]![0] as {
      data: Record<string, unknown>[];
    };
    expect(call.data[0]).toMatchObject({ privacyPolicyVersion: 3, termsVersion: 1 });

    // A version that does not exist is refused, with the versions of the row.
    const inventata = await post({ guestName: 'Ospite', entryAcknowledgement: { privacyPolicyVersion: 9, termsVersion: 1 } });
    expect(inventata.status).toBe(428);
    expect(await inventata.json()).toMatchObject({ privacyPolicyVersion: 3, termsVersion: 1 });
  });
});
