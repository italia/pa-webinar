// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * HTML emails sent after an event: the thank-you to participants, the notice
 * that the recording is published, and the summary for moderators. They are
 * built from the shared blocks of `./templates`.
 */

import type { EmailLocale } from './lingua';
import {
  addressBookOptOutHtml,
  addressBookOptOutText,
  copy,
  ctaButton,
  escapeHtml,
  layout,
} from './templates';

type Locale = EmailLocale;

interface PostEventParticipantInput {
  locale: Locale;
  eventTitle: string;
  /** The concluded event page — recap + feedback form live here. */
  eventPageUrl: string;
  siteName?: string;
  organizationFooter?: string;
  /** Vedi EmailTemplateInput.addressBookOptOutUrl. */
  addressBookOptOutUrl?: string | null;
  /** Invita a valutare (chi e' entrato in sala). Falso: solo il riepilogo. */
  inviteRating?: boolean;
}

interface PostEventModeratorInput extends PostEventParticipantInput {
  /** Plain-text recap summary (see formatRecapSummary). May be empty. */
  recapSummary: string;
  /** Public recording URL, when available. */
  recordingUrl?: string | null;
}

const postEventCopy: Record<
  Locale,
  {
    participantSubject: (title: string) => string;
    participantHeading: string;
    participantIntro: (title: string) => string;
    participantCta: string;
    /** Per chi non e' entrato in sala: il riepilogo, senza promettere una
     *  valutazione che non potrebbe dare. */
    participantIntroRecapOnly: (title: string) => string;
    participantCtaRecapOnly: string;
    moderatorSubject: (title: string) => string;
    moderatorHeading: string;
    moderatorIntro: (title: string) => string;
    recapLabel: string;
    moderatorCta: string;
    recordingCta: string;
  }
> = {
  it: {
    participantSubject: (t) => `Grazie per aver partecipato: ${t}`,
    participantHeading: 'Grazie per la partecipazione',
    participantIntro: (t) =>
      `Grazie per aver partecipato a "${t}". Sulla pagina dell'evento trovi il riepilogo e puoi lasciare un feedback.`,
    participantCta: 'Vedi il riepilogo e lascia un feedback',
    participantIntroRecapOnly: (t) =>
      `L'evento "${t}" è concluso. Sulla pagina dell'evento trovi il riepilogo.`,
    participantCtaRecapOnly: 'Vedi il riepilogo',
    moderatorSubject: (t) => `Evento concluso: ${t}`,
    moderatorHeading: 'Il tuo evento è concluso',
    moderatorIntro: (t) => `L'evento "${t}" è concluso. Ecco un riepilogo sintetico.`,
    recapLabel: 'Riepilogo',
    moderatorCta: 'Apri la pagina evento',
    recordingCta: 'Guarda la registrazione',
  },
  en: {
    participantSubject: (t) => `Thanks for attending: ${t}`,
    participantHeading: 'Thanks for attending',
    participantIntro: (t) =>
      `Thanks for attending "${t}". You'll find the recap and a feedback form on the event page.`,
    participantCta: 'See the recap and leave feedback',
    participantIntroRecapOnly: (t) =>
      `The event "${t}" has ended. You'll find the recap on the event page.`,
    participantCtaRecapOnly: 'See the recap',
    moderatorSubject: (t) => `Event concluded: ${t}`,
    moderatorHeading: 'Your event has ended',
    moderatorIntro: (t) => `The event "${t}" has ended. Here's a short recap.`,
    recapLabel: 'Recap',
    moderatorCta: 'Open the event page',
    recordingCta: 'Watch the recording',
  },
  fr: {
    participantSubject: (t) => `Merci de votre participation : ${t}`,
    participantHeading: 'Merci de votre participation',
    participantIntro: (t) =>
      `Merci d’avoir participé à « ${t} ». Sur la page de l’événement, vous trouverez le récapitulatif et pourrez laisser votre avis.`,
    participantCta: 'Voir le récapitulatif et donner votre avis',
    participantIntroRecapOnly: (t) =>
      `L’événement « ${t} » est terminé. Vous trouverez le récapitulatif sur la page de l’événement.`,
    participantCtaRecapOnly: 'Voir le récapitulatif',
    moderatorSubject: (t) => `Événement terminé : ${t}`,
    moderatorHeading: 'Votre événement est terminé',
    moderatorIntro: (t) =>
      `L’événement « ${t} » est terminé. Voici un bref récapitulatif.`,
    recapLabel: 'Récapitulatif',
    moderatorCta: 'Ouvrir la page de l’événement',
    recordingCta: 'Voir l’enregistrement',
  },
  de: {
    participantSubject: (t) => `Vielen Dank für Ihre Teilnahme: ${t}`,
    participantHeading: 'Vielen Dank für Ihre Teilnahme',
    participantIntro: (t) =>
      `Vielen Dank für Ihre Teilnahme an „${t}“. Auf der Seite der Veranstaltung finden Sie die Zusammenfassung und können eine Rückmeldung geben.`,
    participantCta: 'Zusammenfassung ansehen und Rückmeldung geben',
    participantIntroRecapOnly: (t) =>
      `Die Veranstaltung „${t}“ ist beendet. Die Zusammenfassung finden Sie auf der Seite der Veranstaltung.`,
    participantCtaRecapOnly: 'Zusammenfassung ansehen',
    moderatorSubject: (t) => `Veranstaltung beendet: ${t}`,
    moderatorHeading: 'Ihre Veranstaltung ist beendet',
    moderatorIntro: (t) =>
      `Die Veranstaltung „${t}“ ist beendet. Hier eine kurze Zusammenfassung.`,
    recapLabel: 'Zusammenfassung',
    moderatorCta: 'Seite der Veranstaltung öffnen',
    recordingCta: 'Aufzeichnung ansehen',
  },
  es: {
    participantSubject: (t) => `Gracias por su participación: ${t}`,
    participantHeading: 'Gracias por su participación',
    participantIntro: (t) =>
      `Gracias por participar en «${t}». En la página del evento encontrará el resumen y podrá dejar su opinión.`,
    participantCta: 'Ver el resumen y dejar su opinión',
    participantIntroRecapOnly: (t) =>
      `El evento «${t}» ha finalizado. En la página del evento encontrará el resumen.`,
    participantCtaRecapOnly: 'Ver el resumen',
    moderatorSubject: (t) => `Evento finalizado: ${t}`,
    moderatorHeading: 'Su evento ha finalizado',
    moderatorIntro: (t) =>
      `El evento «${t}» ha finalizado. A continuación, un breve resumen.`,
    recapLabel: 'Resumen',
    moderatorCta: 'Abrir la página del evento',
    recordingCta: 'Ver la grabación',
  },
};

export function postEventParticipantEmail(input: PostEventParticipantInput): {
  subject: string;
  html: string;
  text: string;
} {
  const c = postEventCopy[input.locale];
  const base = copy[input.locale];
  const footer = input.organizationFooter || base.footer;
  const subject = c.participantSubject(input.eventTitle);
  const valuta = input.inviteRating !== false;
  const intro = valuta
    ? c.participantIntro(input.eventTitle)
    : c.participantIntroRecapOnly(input.eventTitle);
  const cta = valuta ? c.participantCta : c.participantCtaRecapOnly;
  const body = `
<p style="margin:0 0 16px;">${escapeHtml(intro)}</p>
${ctaButton(cta, input.eventPageUrl)}`;
  // Solo per chi e' in rubrica: la nota su come uscirne e il link firmato.
  const optOutHtml = input.addressBookOptOutUrl
    ? `${footer ? '<br>' : ''}${escapeHtml(base.unsubscribeAddressBook)}${addressBookOptOutHtml(base, input.addressBookOptOutUrl)}`
    : '';
  const html = layout(
    escapeHtml(c.participantHeading),
    body,
    `${footer}${optOutHtml}`,
    input.locale,
    input.siteName
  );
  const text = [
    c.participantHeading,
    '',
    intro,
    '',
    `${cta}: ${input.eventPageUrl}`,
    '',
    footer,
    ...(input.addressBookOptOutUrl
      ? [
          base.unsubscribeAddressBook,
          ...addressBookOptOutText(base, input.addressBookOptOutUrl),
        ]
      : []),
  ].join('\n');
  return { subject, html, text };
}

// ── Registrazione pubblicata ──
// L'avviso a chi si era iscritto quando la registrazione diventa visibile sulla
// pagina pubblica dell'evento (lib/events/recording-notify). Una volta sola.

const recordingCopy: Record<
  Locale,
  {
    subject: (t: string) => string;
    heading: string;
    intro: (t: string) => string;
    cta: string;
  }
> = {
  it: {
    subject: (t) => `È disponibile la registrazione: ${t}`,
    heading: 'La registrazione è disponibile',
    intro: (t) =>
      `La registrazione di "${t}" è pubblicata sulla pagina dell'evento: puoi rivederla quando vuoi, insieme ai materiali condivisi.`,
    cta: 'Guarda la registrazione',
  },
  en: {
    subject: (t) => `The recording is available: ${t}`,
    heading: 'The recording is available',
    intro: (t) =>
      `The recording of "${t}" is published on the event page: you can watch it whenever you like, together with the shared materials.`,
    cta: 'Watch the recording',
  },
  fr: {
    subject: (t) => `L'enregistrement est disponible : ${t}`,
    heading: "L'enregistrement est disponible",
    intro: (t) =>
      `L'enregistrement de « ${t} » est publié sur la page de l'événement : vous pouvez le revoir quand vous voulez, avec les documents partagés.`,
    cta: "Voir l'enregistrement",
  },
  de: {
    subject: (t) => `Die Aufzeichnung ist verfügbar: ${t}`,
    heading: 'Die Aufzeichnung ist verfügbar',
    intro: (t) =>
      `Die Aufzeichnung von „${t}“ ist auf der Veranstaltungsseite veröffentlicht: Du kannst sie jederzeit ansehen, zusammen mit den geteilten Materialien.`,
    cta: 'Aufzeichnung ansehen',
  },
  es: {
    subject: (t) => `La grabación está disponible: ${t}`,
    heading: 'La grabación está disponible',
    intro: (t) =>
      `La grabación de «${t}» está publicada en la página del evento: puedes verla cuando quieras, junto con los materiales compartidos.`,
    cta: 'Ver la grabación',
  },
};

export function recordingPublishedEmail(input: PostEventParticipantInput): {
  subject: string;
  html: string;
  text: string;
} {
  const c = recordingCopy[input.locale];
  const base = copy[input.locale];
  const footer = input.organizationFooter || base.footer;
  const subject = c.subject(input.eventTitle);
  const body = `
<p style="margin:0 0 16px;">${escapeHtml(c.intro(input.eventTitle))}</p>
${ctaButton(c.cta, input.eventPageUrl)}`;
  const optOutHtml = input.addressBookOptOutUrl
    ? `${footer ? '<br>' : ''}${escapeHtml(base.unsubscribeAddressBook)}${addressBookOptOutHtml(base, input.addressBookOptOutUrl)}`
    : '';
  const html = layout(
    escapeHtml(c.heading),
    body,
    `${footer}${optOutHtml}`,
    input.locale,
    input.siteName
  );
  const text = [
    c.heading,
    '',
    c.intro(input.eventTitle),
    '',
    `${c.cta}: ${input.eventPageUrl}`,
    '',
    footer,
    ...(input.addressBookOptOutUrl
      ? [
          base.unsubscribeAddressBook,
          ...addressBookOptOutText(base, input.addressBookOptOutUrl),
        ]
      : []),
  ].join('\n');
  return { subject, html, text };
}

export function postEventModeratorEmail(input: PostEventModeratorInput): {
  subject: string;
  html: string;
  text: string;
} {
  const c = postEventCopy[input.locale];
  const footer = input.organizationFooter || copy[input.locale].footer;
  const subject = c.moderatorSubject(input.eventTitle);
  const recapHtml = input.recapSummary
    ? `<pre style="margin:0 0 16px;padding:12px 16px;background:#f5f7fb;border:1px solid #dee5ec;border-radius:4px;font-family:inherit;font-size:14px;white-space:pre-wrap;color:#17324d;">${escapeHtml(input.recapSummary)}</pre>`
    : '';
  const recordingHtml = input.recordingUrl
    ? `<p style="margin:16px 0 0;font-size:14px;"><a href="${escapeHtml(input.recordingUrl)}" style="color:#06c;">${escapeHtml(c.recordingCta)}</a></p>`
    : '';
  const body = `
<p style="margin:0 0 16px;">${escapeHtml(c.moderatorIntro(input.eventTitle))}</p>
${recapHtml}
${ctaButton(c.moderatorCta, input.eventPageUrl)}
${recordingHtml}`;
  const html = layout(
    escapeHtml(c.moderatorHeading),
    body,
    footer,
    input.locale,
    input.siteName
  );
  const textLines = [c.moderatorHeading, '', c.moderatorIntro(input.eventTitle), ''];
  if (input.recapSummary) {
    textLines.push(`${c.recapLabel}:`, input.recapSummary, '');
  }
  textLines.push(`${c.moderatorCta}: ${input.eventPageUrl}`);
  if (input.recordingUrl) {
    textLines.push(`${c.recordingCta}: ${input.recordingUrl}`);
  }
  textLines.push('', footer);
  return { subject, html, text: textLines.join('\n') };
}
