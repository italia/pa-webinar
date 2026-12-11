// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * La struttura dell'area di amministrazione, in un posto solo: la leggono il
 * menu, le briciole e i titoli delle pagine. Una pagina ha cosi' lo stesso
 * nome nel menu, nelle briciole, nel titolo della scheda del browser e
 * nell'intestazione.
 *
 * Ogni sezione raccoglie le pagine di un'attivita' (gli eventi, chi partecipa,
 * i video...), anche quando i loro indirizzi non condividono la radice: e' la
 * sezione, non l'indirizzo, a dire dove ci si trova. Le etichette sono chiavi
 * dello spazio `admin.nav`.
 */
import type { PercorsoInterno, PercorsoStatico } from '@/i18n/percorsi';

export type StaffRole = 'admin' | 'organizer';

export interface NavItem {
  href: PercorsoStatico;
  /** I parametri dell'indirizzo (una creazione che apre un modulo preciso). */
  query?: Record<string, string>;
  labelKey: string;
  /** Attiva solo sul proprio indirizzo, non sulle pagine sotto. */
  exact?: boolean;
  /** Un'azione (crea qualcosa), non una pagina da consultare: il menu la
   *  mostra come call to action in fondo, distinta dai collegamenti. */
  azione?: boolean;
  /** Fuori dal menu: la pagina c'e' (briciole, titolo) ma ci si arriva da
   *  un'altra, non dalla navigazione. */
  menu?: false;
}

export interface NavSection {
  href: PercorsoStatico;
  labelKey: string;
  /** Gli indirizzi che appartengono alla sezione, con le pagine sotto. */
  radici: readonly PercorsoStatico[];
  voci: readonly NavItem[];
}

/**
 * Le voci che l'organizzatore vede (ADR-014). Un elenco di ammessi, non di
 * esclusi: una pagina aggiunta domani nasce riservata all'amministrazione
 * finche' qualcuno non decide il contrario — com'e' per le pagine, che senza
 * guardia esplicita mostrano «accesso non consentito».
 */
export const VOCI_ORGANIZZATORE: ReadonlySet<PercorsoStatico> = new Set<PercorsoStatico>([
  '/admin/events',
  '/admin/events/new',
  '/admin/events/calls',
  '/admin/recordings',
  '/admin/postprod',
  // Il glossario comune della post-produzione: chi organizza lo arricchisce.
  '/admin/glossary',
]);

/** Le sezioni, nell'ordine del menu. */
export const SEZIONI: readonly NavSection[] = [
  {
    href: '/admin/events',
   
    labelKey: 'events',
    radici: ['/admin/events'],
    // Un punto d'accesso solo per gli appuntamenti: il calendario e' una vista
    // di «Tutti gli eventi», le chiamate rapide un suo filtro (che porta anche
    // al loro elenco completo).
    voci: [
      { href: '/admin/events', labelKey: 'eventsList', exact: true },
      { href: '/admin/events/calls', labelKey: 'instantCalls', menu: false },
      { href: '/admin/events/template', labelKey: 'templates' },
      { href: '/admin/events/statistics', labelKey: 'analytics' },
      { href: '/admin/events/new', labelKey: 'newEvent', azione: true },
      {
        href: '/admin/events/new',
        query: { instant: '1' },
        labelKey: 'newInstantCall',
        azione: true,
      },
    ],
  },
  {
    // Chi partecipa: iscrizioni, rubrica, registro GDPR.
    href: '/admin/registrations',
   
    labelKey: 'people',
    radici: ['/admin/registrations', '/admin/rubrica', '/admin/gdpr-audit', '/admin/recording-removals'],
    voci: [
      { href: '/admin/registrations', labelKey: 'registrationsList', exact: true },
      { href: '/admin/rubrica', labelKey: 'rubrica' },
      { href: '/admin/gdpr-audit', labelKey: 'gdprAudit' },
      // Le richieste di non comparire in una registrazione: vanno al titolare.
      { href: '/admin/recording-removals', labelKey: 'recordingRemovals' },
    ],
  },
  {
    href: '/admin/questionnaires',
   
    labelKey: 'questionnaires',
    radici: ['/admin/questionnaires'],
    voci: [
      { href: '/admin/questionnaires', labelKey: 'questionnairesLibrary', exact: true },
      { href: '/admin/questionnaires/responses', labelKey: 'questionnairesResponses' },
      { href: '/admin/questionnaires/feedback', labelKey: 'feedbackDashboard' },
    ],
  },
  {
    // Tutto cio' che esce da un evento in video: registrazioni, la loro
    // post-produzione, il glossario che la guida, le pubblicazioni in libreria.
    href: '/admin/recordings',
   
    labelKey: 'video',
    radici: ['/admin/recordings', '/admin/postprod', '/admin/glossary', '/admin/publications'],
    voci: [
      { href: '/admin/recordings', labelKey: 'recordingsList', exact: true },
      { href: '/admin/postprod', labelKey: 'recordingsPostprod' },
      { href: '/admin/postprod/quality', labelKey: 'aiQuality' },
      { href: '/admin/glossary', labelKey: 'glossary' },
      { href: '/admin/publications', labelKey: 'publicationsList', exact: true },
      { href: '/admin/publications/new', labelKey: 'publicationsNew', azione: true },
    ],
  },
  {
    // Chi lavora sulla piattaforma e con quali chiavi.
    href: '/admin/organizers',
   
    labelKey: 'staffAccess',
    radici: ['/admin/organizers', '/admin/moderators'],
    voci: [
      { href: '/admin/organizers', labelKey: 'staffAccounts', exact: true },
      { href: '/admin/moderators', labelKey: 'moderatorLinks' },
    ],
  },
  {
    // Viste operative, non configurazione.
    href: '/admin/monitoring',
   
    labelKey: 'monitoring',
    radici: ['/admin/monitoring', '/admin/infrastructure'],
    voci: [
      { href: '/admin/monitoring', labelKey: 'monitoringDashboard', exact: true },
      { href: '/admin/infrastructure', labelKey: 'infrastructure' },
    ],
  },
  {
    href: '/admin/settings',
   
    labelKey: 'settings',
    radici: ['/admin/settings'],
    voci: [
      { href: '/admin/settings', labelKey: 'settingsGeneral', exact: true },
      { href: '/admin/settings/languages', labelKey: 'settingsLanguages' },
      { href: '/admin/settings/gdpr-templates', labelKey: 'settingsGdprTemplates' },
      { href: '/admin/settings/email-templates', labelKey: 'settingsEmailTemplates' },
      { href: '/admin/settings/tags', labelKey: 'settingsTags' },
    ],
  },
];

/** Le pagine di dettaglio sotto una voce, con il loro nome. */
const DETTAGLI: Partial<Record<PercorsoInterno, string>> = {
  '/admin/events/[id]': 'eventDetail',
  '/admin/events/[id]/edit': 'eventEdit',
  '/admin/events/[id]/materials': 'eventMaterials',
  '/admin/events/[id]/questionnaires': 'eventQuestionnaires',
  '/admin/rubrica/[id]': 'rubricaDetail',
  '/admin/postprod/[recordingId]': 'postprodDetail',
  '/admin/recording-removals/[id]': 'recordingRemovalDetail',
};

function vocePerRuolo(role: StaffRole) {
  return (item: NavItem) => role === 'admin' || VOCI_ORGANIZZATORE.has(item.href);
}

/** Le sezioni che un ruolo vede, ciascuna con le sole voci che puo' aprire. */
export function sezioniPerRuolo(role: StaffRole): NavSection[] {
  const visibile = vocePerRuolo(role);
  return SEZIONI.map((s) => ({ ...s, voci: s.voci.filter(visibile) })).filter(
    (s) => s.voci.length > 0,
  );
}

function sotto(pathname: string, radice: string): boolean {
  return pathname === radice || pathname.startsWith(`${radice}/`);
}

/** La sezione di un percorso interno (`usePathname`: senza lingua). */
export function sezioneDi(pathname: string, role: StaffRole = 'admin'): NavSection | null {
  return sezioniPerRuolo(role).find((s) => s.radici.some((r) => sotto(pathname, r))) ?? null;
}

/** La voce di una sezione che contiene il percorso: la piu' specifica. */
export function voceDi(pathname: string, sezione: NavSection): NavItem | null {
  let migliore: NavItem | null = null;
  for (const v of sezione.voci) {
    if (!sotto(pathname, v.href)) continue;
    if (!migliore || v.href.length > migliore.href.length) migliore = v;
  }
  return migliore;
}

/** Whether an entry contains the path, by itself, regardless of the others. */
function contiene(pathname: string, item: NavItem): boolean {
  return item.exact ? pathname === item.href : sotto(pathname, item.href);
}

/**
 * The menu entry of the current page: the one that contains the path, unless a
 * more specific entry contains it too (Post-production does not light up on
 * AI quality, which sits under its path).
 */
export function voceAttiva(pathname: string, item: NavItem): boolean {
  if (!contiene(pathname, item)) return false;
  return !SEZIONI.some((s) =>
    s.voci.some((v) => v.href.length > item.href.length && contiene(pathname, v)),
  );
}

export interface Anello {
  labelKey: string;
  /** Il percorso interno, anche con segnaposto (si riempie coi parametri). */
  href: PercorsoInterno;
}

/**
 * Le briciole di una pagina: sezione, voce (se diversa dalla pagina d'ingresso
 * della sezione), dettagli. Una pagina d'ingresso di sezione ne ha una sola,
 * e le briciole non servono.
 */
export function catena(pathname: string, role: StaffRole = 'admin'): Anello[] {
  const sezione = sezioneDi(pathname, role);
  if (!sezione) return [];
  const anelli: Anello[] = [{ labelKey: sezione.labelKey, href: sezione.href }];
  const voce = voceDi(pathname, sezione);
  if (voce && voce.href !== sezione.href) anelli.push({ labelKey: voce.labelKey, href: voce.href });
  const segmenti = pathname.split('/').filter(Boolean);
  for (let i = 1; i <= segmenti.length; i += 1) {
    const prefisso = `/${segmenti.slice(0, i).join('/')}` as PercorsoInterno;
    const labelKey = DETTAGLI[prefisso];
    if (labelKey) anelli.push({ labelKey, href: prefisso });
  }
  return anelli;
}

/**
 * Il nome della pagina: il dettaglio, o la voce del menu (anche quando e' la
 * pagina d'ingresso della sezione: «Tutti gli eventi», non «Eventi»).
 */
export function nomePagina(pathname: string, role: StaffRole = 'admin'): string | null {
  const c = catena(pathname, role);
  if (c.length === 0) return null;
  if (c.length > 1) return c[c.length - 1]!.labelKey;
  const sezione = sezioneDi(pathname, role);
  const voce = sezione ? voceDi(pathname, sezione) : null;
  return voce?.labelKey ?? c[0]!.labelKey;
}
