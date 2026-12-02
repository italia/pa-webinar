// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

/**
 * What the event detail page and its tabs share: the palette, the inline
 * icons, the shape of the event data and two small layout pieces.
 */

import { useCallback, type CSSProperties, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { type EventAdminTab } from '@/lib/events/admin-links';
import type { CapacitaIstanza, InputCapacita } from '@/lib/capacity/model';
import { hexWithAlpha, inchiostroEtichetta } from '@/lib/utils/tag-color';

// ── Palette ──
export const C_PRIMARY = 'var(--app-primary)';
export const C_SUCCESS = '#008758';
export const C_INK = 'var(--app-text)';
export const C_MUTED = 'var(--app-muted)';
export const C_DANGER = '#CC334D';

// ── Shared styles ──
export const CARD: CSSProperties = {
  borderRadius: 8,
  border: '1px solid #e8e8e8',
  background: '#fff',
};
export const EYEBROW: CSSProperties = {
  fontSize: '0.72rem',
  letterSpacing: '0.04em',
  color: C_MUTED,
  fontWeight: 600,
  textTransform: 'uppercase',
};
export const CAPTION: CSSProperties = { fontSize: '0.85rem', color: C_MUTED };
export const PILL_MUTED: CSSProperties = {
  background: '#E9ECEF',
  color: C_INK,
  fontSize: '0.78rem',
  fontWeight: 500,
};

// ── Inline SVGs (currentColor, 24×24 viewBox) ──
// Using SVG instead of design-react-kit <Icon> avoids the hydration
// mismatch the kit's dynamic icon loader triggers on SSR pages.
export type IconName =
  | 'arrow-left'
  | 'link'
  | 'user-group'
  | 'video'
  | 'folder'
  | 'shield'
  | 'pencil'
  | 'check'
  | 'x'
  | 'info'
  | 'external'
  | 'settings'
  | 'chart'
  | 'copy';

export const ICONS: Record<IconName, ReactNode> = {
  'arrow-left': <path d="M19 12H5M12 19l-7-7 7-7" />,
  chart: (
    <>
      <path d="M3 20h18" />
      <path d="M6 20V11" />
      <path d="M12 20V5" />
      <path d="M18 20V14" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.41 4.59" />
      <path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.41-1.41" />
    </>
  ),
  'user-group': (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2 20v-1a6 6 0 0 1 12 0v1" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M16 14a5 5 0 0 1 6 4.9V20" />
    </>
  ),
  video: (
    <>
      <rect x="2" y="6" width="14" height="12" rx="2" />
      <path d="M22 8l-6 4 6 4V8z" />
    </>
  ),
  folder: (
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
  ),
  shield: <path d="M12 2l9 4v6c0 5-4 9-9 10-5-1-9-5-9-10V6l9-4z" />,
  pencil: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </>
  ),
  check: <path d="M20 6L9 17l-5-5" />,
  x: <path d="M18 6L6 18M6 6l12 12" />,
  info: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4M12 8h.01" />
    </>
  ),
  external: (
    <>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <path d="M15 3h6v6M10 14L21 3" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9 2 2 0 1 1-2.8 2.8 1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2 2 2 0 1 1-2.8-2.8A1.7 1.7 0 0 0 4.6 14H3a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.6-2.9 2 2 0 1 1 2.8-2.8A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.1 2 2 0 1 1 2.8 2.8A1.7 1.7 0 0 0 20.9 10H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
};

export function Svg({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

// ── Types ──
export interface Registration {
  id: string;
  displayName: string;
  nickname?: string | null;
  organization: string | null;
  organizationRole: string | null;
  organizationType: string | null;
  joinedAt: string | null;
  createdAt: string;
}
export interface MaterialData {
  id: string;
  title: string;
  url: string;
  description: string | null;
  addedBy: string;
  createdAt: string;
}
export interface ReminderData {
  id: string;
  offsetMinutes: number;
  label: string;
  sentCount: number;
  createdAt: string;
}
export interface GdprAuditLogData {
  id: string;
  action: string;
  recordCount: number;
  details: string | null;
  createdAt: string;
}
export interface TagData {
  id: string;
  slug: string;
  name: Record<string, string>;
  color: string | null;
}
export interface OrganizerData {
  id: string;
  name: string;
  logoUrl: string | null;
  websiteUrl: string | null;
}
export interface EventModeratorData {
  id: string;
  name: string;
  email: string | null;
  role: 'MODERATOR' | 'SPEAKER';
  organizer: boolean;
  revokedAt: string | null;
}

export interface EventData {
  id: string;
  slug: string;
  title: Record<string, string>;
  description: Record<string, string>;
  startsAt: string;
  endsAt: string;
  timezone: string;
  maxParticipants: number;
  registrationCount: number;
  peakParticipants: number;
  qaEnabled: boolean;
  chatEnabled: boolean;
  recordingEnabled: boolean;
  participantsCanUnmute: boolean;
  participantsCanStartVideo: boolean;
  participantsCanShareScreen: boolean;
  status: string;
  eventType: string;
  hasJoinPassword: boolean;
  coverImageUrl: string | null;
  imageUrl: string | null;
  parseTitleKicker: boolean | null;
  expectedSenderRatioPct: number | null;
  recordingUrl: string | null;
  tempRecordingUrl: string | null;
  tempRecordingStartedAt: string | null;
  /** Chi guarda apre il video dalla rotta dell'app (lib/recording/audience). */
  recordingPlayable?: boolean;
  recordingPublished: boolean;
  recordingPublishedAt: string | null;
  recordingAudience: 'PUBLIC' | 'REGISTRANTS';
  recordingDestination: 'PUBLIC' | 'REGISTRANTS' | null;
  recordingFileSize: number | null;
  recordingDuration: number | null;
  recordingDeleteAfterDays: number | null;
  /** Evento nato prima che la registrazione si separasse dai dati (lib/recording/legacy-retention). */
  legacyRecordingRetention?: boolean;
  youtubeUrl: string | null;
  libraryListed: boolean;
  hasRecordingRow: boolean;
  /** La registrazione del video dell'evento, quando in sala si è presentato un
   *  PDF: le sue slide sincronizzate si regolano dalla post-produzione. */
  slidesRecordingId?: string | null;
  /** L'evento salva le frasi dei sottotitoli per la trascrizione. */
  captionsTranscriptEnabled: boolean;
  postEventPublic: boolean;
  postEventPublicUntil: string | null;
  postEventShowQA: boolean;
  postEventShowMaterials: boolean;
  postEventShowPolls: boolean;
  postEventShowFeedback: boolean;
  postEventShowRecap: boolean;
  postEventShowWordCloud: boolean;
  postEventEmailEnabled: boolean;
  recordingNotifyEnabled: boolean;
  recordingNotifiedAt: string | null;
  feedbackEnabled: boolean;
  recordingConsentText: string | null;
  accessMode: 'OPEN' | 'INVITATION' | null;
  /** Si iscrive chiunque (scelta dell'evento, o del sito). */
  registrationOpen: boolean;
  requireOrganization: boolean;
  requireOrganizationRole: boolean;
  requireOrganizationType: boolean;
  moderatorToken: string;
  moderatorName: string | null;
  moderatorEmail: string | null;
  jitsiRoomName: string;
  dataRetentionDays: number;
  privacyPolicyUrl: string | null;
  privacyPolicyText: string | null;
  createdAt: string;
  tags: TagData[];
  organizers: OrganizerData[];
  eventModerators: EventModeratorData[];
  /** Gli inviti dell'evento (gli ospiti non rifiutati), per la panoramica;
   *  0 per chi entra con il link di conduzione, che non vede la loro sezione. */
  invitationCount: number;
  questionnaireCount: number;
  registrations: Registration[];
  materials: MaterialData[];
  reminders: ReminderData[];
  gdprAuditLogs: GdprAuditLogData[];
  /** La stima della capacita': l'istanza e le scelte salvate dell'evento. */
  capacita: { istanza: CapacitaIstanza; evento: InputCapacita };
}

export type TabId = EventAdminTab;

/** Il nome tradotto di un tipo di ente (admin.registrations.orgTypes). */
export function useOrgTypeLabel(): (code: string) => string {
  const t = useTranslations('admin.registrations.orgTypes');
  return useCallback((code: string) => (t.has(code) ? t(code) : code), [t]);
}

export function tagChipStyle(color: string | null): CSSProperties {
  // Esadecimale anche il ripiego: la tinta si calcola dal colore, e una
  // variabile CSS (C_PRIMARY) non si scompone.
  const base = color ?? '#0066CC';
  return {
    background: hexWithAlpha(base, 0x18 / 255),
    color: inchiostroEtichetta(base, 0x18 / 255),
    border: `1px solid ${hexWithAlpha(base, 0x40 / 255)}`,
    borderRadius: 999,
    fontSize: '0.75rem',
    fontWeight: 600,
    padding: '2px 10px',
    lineHeight: 1.6,
    whiteSpace: 'nowrap',
  };
}

export function H({ children }: { children: ReactNode }) {
  return (
    <h2 className="fw-semibold mb-3" style={{ color: C_INK, fontSize: '1rem' }}>
      {children}
    </h2>
  );
}

export function KV({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="py-3" style={{ borderBottom: '1px solid #f0f0f0' }}>
      <dt className="mb-1" style={EYEBROW}>
        {label}
      </dt>
      <dd className="mb-0" style={{ color: C_INK, fontSize: '0.9rem' }}>
        {value}
      </dd>
    </div>
  );
}

/** Il riepilogo dell'evento appena creato dal wizard. */
