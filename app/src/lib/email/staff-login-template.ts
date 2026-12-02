// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The email that carries the one-time sign-in link of a staff account
 * (ADR-014), built from the shared blocks of `./templates`.
 */

import type { EmailLocale } from './lingua';
import { ctaButton, escapeHtml, layout } from './templates';

type Locale = EmailLocale;

export interface StaffLoginEmailInput {
  locale: Locale;
  name: string;
  url: string;
  minutes: number;
  siteName?: string;
}

const staffLoginCopy: Record<
  Locale,
  {
    subject: (site: string) => string;
    heading: string;
    intro: (name: string, site: string) => string;
    cta: string;
    expiry: (minutes: number) => string;
    ignore: string;
  }
> = {
  it: {
    subject: (site) => `Il tuo link di accesso a ${site}`,
    heading: 'Accedi all’area di amministrazione',
    intro: (name, site) =>
      `Ciao ${name}, ecco il tuo link per entrare nell’area di amministrazione di ${site}. Vale una sola volta.`,
    cta: 'Entra',
    expiry: (m) => `Il link scade tra ${m} minuti.`,
    ignore:
      'Se non aspettavi questo messaggio, ignoralo: senza il link non entra nessuno.',
  },
  en: {
    subject: (site) => `Your sign-in link for ${site}`,
    heading: 'Sign in to the administration area',
    intro: (name, site) =>
      `Hello ${name}, here is your link to sign in to the administration area of ${site}. It works only once.`,
    cta: 'Sign in',
    expiry: (m) => `The link expires in ${m} minutes.`,
    ignore:
      'If you were not expecting this message, ignore it: nobody can sign in without the link.',
  },
  fr: {
    subject: (site) => `Votre lien de connexion à ${site}`,
    heading: 'Connexion à l’espace d’administration',
    intro: (name, site) =>
      `Bonjour ${name}, voici votre lien pour accéder à l’espace d’administration de ${site}. Il n’est valable qu’une seule fois.`,
    cta: 'Se connecter',
    expiry: (m) => `Le lien expire dans ${m} minute${m === 1 ? '' : 's'}.`,
    ignore:
      'Si vous n’attendiez pas ce message, ignorez-le : personne ne peut se connecter sans le lien.',
  },
  de: {
    subject: (site) => `Ihr Anmeldelink für ${site}`,
    heading: 'Anmeldung im Verwaltungsbereich',
    intro: (name, site) =>
      `Guten Tag ${name}, hier ist Ihr Link zur Anmeldung im Verwaltungsbereich von ${site}. Er ist nur einmal gültig.`,
    cta: 'Anmelden',
    expiry: (m) => `Der Link läuft in ${m} Minute${m === 1 ? '' : 'n'} ab.`,
    ignore:
      'Falls Sie diese Nachricht nicht erwartet haben, ignorieren Sie sie: Ohne den Link kann sich niemand anmelden.',
  },
  es: {
    subject: (site) => `Su enlace de acceso a ${site}`,
    heading: 'Acceso al área de administración',
    intro: (name, site) =>
      `Hola, ${name}: este es su enlace para acceder al área de administración de ${site}. Solo es válido una vez.`,
    cta: 'Acceder',
    expiry: (m) => `El enlace caduca en ${m} minuto${m === 1 ? '' : 's'}.`,
    ignore: 'Si no esperaba este mensaje, ignórelo: nadie puede acceder sin el enlace.',
  },
};

export function staffLoginEmail(input: StaffLoginEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const c = staffLoginCopy[input.locale];
  const site = input.siteName ?? 'PA Webinar';
  const body = `
<p style="margin:0 0 16px;">${escapeHtml(c.intro(input.name, site))}</p>
${ctaButton(c.cta, input.url)}
<p style="margin:16px 0 0;color:#516B7E;font-size:14px;">${escapeHtml(c.expiry(input.minutes))}<br>${escapeHtml(c.ignore)}</p>`;
  const html = layout(escapeHtml(c.heading), body, '', input.locale, site);
  const text = [
    c.heading,
    '',
    c.intro(input.name, site),
    '',
    `${c.cta}: ${input.url}`,
    '',
    c.expiry(input.minutes),
    c.ignore,
  ].join('\n');
  return { subject: c.subject(site), html, text };
}
