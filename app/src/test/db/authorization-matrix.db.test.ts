// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Who passes which staff guard, on a real database: every role against a
 * sample of each kind of route (docs/architecture/identity-and-access.md,
 * ADR-014, ADR-015, ADR-021).
 *
 * - Routes for the whole installation: administrators and the instance key;
 *   never an organizer, never a guest.
 * - Routes of one event: its organizers, administrators and the instance
 *   key; not the organizer of another event.
 * - Recording content: only the event's organizers
 *   (`accesso-contenuto.db.test.ts` covers the rest of that rule).
 *
 * "Passes" means the guard let the request through: the answer is neither
 * 401 nor 403, whatever the route then says about the body.
 *
 * The site settings are read by every page: everyone gets their public
 * projection, and only an administrator or the instance key the whole row.
 */
import { SignJWT } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/storage/postprod', () => ({
  isPostprodStorageConfigured: () => true,
  presignArtifactDownload: vi.fn(
    async ({ blobKey }: { blobKey: string }) => `https://storage.test/${blobKey}`
  ),
  listPostprodBlobs: vi.fn(async () => []),
  rewritePostprodBlob: vi.fn(),
}));

import { GET as eventAnalytics } from '@/app/api/admin/events/[id]/analytics/route';
import { GET as eventConsents } from '@/app/api/admin/events/[id]/consents/route';
import { GET as eventFeedback } from '@/app/api/admin/events/[id]/feedback/route';
import { GET as eventMaterials } from '@/app/api/admin/events/[id]/materials/route';
import { GET as emailTemplates } from '@/app/api/admin/email-templates/route';
import { GET as gdprAudit } from '@/app/api/admin/gdpr-audit/route';
import { GET as languages } from '@/app/api/admin/languages/route';
import { GET as organizers } from '@/app/api/admin/organizers/route';
import { GET as summary } from '@/app/api/admin/postprod/recordings/[id]/summary/route';
import { GET as transcript } from '@/app/api/admin/postprod/recordings/[id]/transcript/route';
import { POST as questionTemplatesCreate } from '@/app/api/admin/question-templates/route';
import {
  GET as addressBook,
  POST as addressBookCreate,
} from '@/app/api/admin/rubrica/route';
import { GET as settings, PUT as settingsSave } from '@/app/api/admin/settings/route';
import { POST as tagsCreate } from '@/app/api/admin/tags/route';
import { GET as templates } from '@/app/api/admin/templates/route';
import { prisma } from '@/lib/db';
import { NON_PUBLIC_SETTING_FIELDS } from '@/lib/settings/public-projection';
import { withSessionFactors } from '@/test/staff-session';

import { biscotti } from './biscotti';
import {
  creaEvento,
  creaRegistrazione,
  entraCome,
  esci,
  richiesta,
  svuotaDatabase,
} from './fixtures';

beforeEach(svuotaDatabase);

type Handler = (req: never, ctx: never) => Promise<Response>;
type Call = () => Promise<Response>;

const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

const call =
  (
    handler: Handler,
    url: string,
    method = 'GET',
    body?: unknown,
    ctx: unknown = noParams
  ): Call =>
  () =>
    handler(richiesta(url, method, body) as never, ctx as never);

/** The instance-key session: no account behind it. */
async function signInWithInstanceKey(): Promise<void> {
  biscotti.set(
    'admin_session',
    await new SignJWT(withSessionFactors({ role: 'admin' }))
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(process.env.APP_SECRET!))
  );
}

type Role =
  | 'guest'
  | 'organizer of the event'
  | 'organizer of another event'
  | 'administrator'
  | 'instance key';
const ROLES: Role[] = [
  'guest',
  'organizer of the event',
  'organizer of another event',
  'administrator',
  'instance key',
];

/** Signs in as `role`, on an event created by the organizer of the event. */
async function signInAs(role: Role): Promise<{ eventId: string; recordingId: string }> {
  esci();
  let ownerId: string | null = null;
  if (role === 'organizer of the event') ownerId = (await entraCome('ORGANIZER')).id;
  if (role === 'organizer of another event') await entraCome('ORGANIZER');
  if (role === 'administrator') await entraCome('ADMIN');
  if (role === 'instance key') await signInWithInstanceKey();
  const event = await creaEvento({ status: 'ENDED', createdById: ownerId });
  const recording = await creaRegistrazione(event.id);
  return { eventId: event.id, recordingId: recording.id };
}

function adminOnly(): Record<string, Call> {
  return {
    'PUT settings': call(settingsSave, '/api/admin/settings', 'PUT', {}),
    'GET languages': call(languages, '/api/admin/languages'),
    'GET event templates': call(templates, '/api/admin/templates'),
    'GET email templates': call(emailTemplates, '/api/admin/email-templates'),
    'GET GDPR log': call(gdprAudit, '/api/admin/gdpr-audit'),
    'GET organizers': call(organizers, '/api/admin/organizers'),
    'GET address book': call(addressBook, '/api/admin/rubrica'),
    'POST address book': call(addressBookCreate, '/api/admin/rubrica', 'POST', {}),
    // Organizers read tags and question templates; only administrators add them.
    'POST tag': call(tagsCreate, '/api/admin/tags', 'POST', {}),
    'POST question template': call(
      questionTemplatesCreate,
      '/api/admin/question-templates',
      'POST',
      {}
    ),
  };
}

function ofTheEvent(eventId: string): Record<string, Call> {
  const at = (path: string) => `/api/admin/events/${eventId}/${path}`;
  return {
    'GET consents': call(
      eventConsents,
      at('consents'),
      'GET',
      undefined,
      withId(eventId)
    ),
    'GET analytics': call(
      eventAnalytics,
      at('analytics'),
      'GET',
      undefined,
      withId(eventId)
    ),
    'GET materials': call(
      eventMaterials,
      at('materials'),
      'GET',
      undefined,
      withId(eventId)
    ),
    'GET feedback': call(
      eventFeedback,
      at('feedback'),
      'GET',
      undefined,
      withId(eventId)
    ),
  };
}

function content(recordingId: string): Record<string, Call> {
  const at = (path: string) => `/api/admin/postprod/recordings/${recordingId}/${path}`;
  return {
    'GET transcript': call(
      transcript,
      at('transcript'),
      'GET',
      undefined,
      withId(recordingId)
    ),
    'GET summary': call(summary, at('summary'), 'GET', undefined, withId(recordingId)),
  };
}

/**
 * What each role gets. A guard that lets the role through answers neither 401
 * nor 403; a refusal is one of them (the installation-wide guards answer 401
 * to a signed-in organizer on some routes and 403 on others), and a guest
 * always gets 401.
 */
type Outcome = 'passes' | 'refused';
const EXPECTED: Record<'adminOnly' | 'ofTheEvent' | 'content', Record<Role, Outcome>> = {
  adminOnly: {
    guest: 'refused',
    'organizer of the event': 'refused',
    'organizer of another event': 'refused',
    administrator: 'passes',
    'instance key': 'passes',
  },
  ofTheEvent: {
    guest: 'refused',
    'organizer of the event': 'passes',
    'organizer of another event': 'refused',
    administrator: 'passes',
    'instance key': 'passes',
  },
  content: {
    guest: 'refused',
    'organizer of the event': 'passes',
    'organizer of another event': 'refused',
    administrator: 'refused',
    'instance key': 'refused',
  },
};

async function outcome(c: Call, role?: Role): Promise<Outcome> {
  const r = await c();
  if (role === 'guest' && r.status !== 401) return 'passes';
  return r.status === 401 || r.status === 403 ? 'refused' : 'passes';
}

describe('staff guards, role by role', () => {
  it.each(ROLES)('routes for the whole installation: %s', async (role) => {
    await signInAs(role);
    for (const [name, c] of Object.entries(adminOnly())) {
      expect(await outcome(c, role), `${role}: ${name}`).toBe(EXPECTED.adminOnly[role]);
    }
  });

  it.each(ROLES)('routes of one event: %s', async (role) => {
    const { eventId } = await signInAs(role);
    for (const [name, c] of Object.entries(ofTheEvent(eventId))) {
      expect(await outcome(c, role), `${role}: ${name}`).toBe(EXPECTED.ofTheEvent[role]);
    }
  });

  it.each(ROLES)('recording content: %s', async (role) => {
    const { recordingId } = await signInAs(role);
    for (const [name, c] of Object.entries(content(recordingId))) {
      expect(await outcome(c, role), `${role}: ${name}`).toBe(EXPECTED.content[role]);
    }
  });

  it('an organizer named on the event by a grant counts as its organizer', async () => {
    const account = await entraCome('ORGANIZER');
    const { emailHash } = await prisma.staffAccount.findUniqueOrThrow({
      where: { id: account.id },
    });
    const event = await creaEvento({ status: 'ENDED' });
    const recording = await creaRegistrazione(event.id);
    await prisma.eventModerator.create({
      data: {
        eventId: event.id,
        name: 'Co-organizer',
        emailHash,
        organizer: true,
        token: crypto.randomUUID(),
      },
    });
    for (const [name, c] of Object.entries({
      ...ofTheEvent(event.id),
      ...content(recording.id),
    })) {
      expect(await outcome(c), name).toBe('passes');
    }
    // A grant as moderator only, not as organizer, opens nothing.
    await prisma.eventModerator.updateMany({
      where: { eventId: event.id },
      data: { organizer: false },
    });
    for (const [name, c] of Object.entries(ofTheEvent(event.id))) {
      expect(await outcome(c), name).toBe('refused');
    }
  });

  it.each(ROLES)('site settings: %s reads only what the role may', async (role) => {
    await signInAs(role);
    await prisma.siteSetting.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton' },
      update: {},
    });
    const r = await settings(
      richiesta('/api/admin/settings') as never,
      noParams as never
    );
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    const full = role === 'administrator' || role === 'instance key';
    for (const field of Object.keys(NON_PUBLIC_SETTING_FIELDS)) {
      expect(field in body, `${role}: ${field}`).toBe(full);
    }
  });

  it('a deactivated account is refused at once, with its session still valid', async () => {
    const account = await entraCome('ADMIN');
    const gdprLog = adminOnly()['GET GDPR log']!;
    expect(await outcome(gdprLog)).toBe('passes');
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: { active: false },
    });
    expect(await outcome(gdprLog)).toBe('refused');
  });

  it('a change of role ends the session: the next request is refused', async () => {
    const account = await entraCome('ADMIN');
    await prisma.staffAccount.update({
      where: { id: account.id },
      data: { role: 'ORGANIZER' },
    });
    const r = await adminOnly()['GET GDPR log']!();
    expect(r.status).toBe(401);
  });
});
