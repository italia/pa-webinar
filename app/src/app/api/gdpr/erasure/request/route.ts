// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * POST /api/gdpr/erasure/request
 *
 * Step 1 of the GDPR Art. 17 (right to erasure) flow. The caller
 * submits an email; we email a signed, short-lived (1h) token to that
 * address. Only the mailbox holder can complete the erasure by clicking
 * the link.
 *
 * Always responds 200 to avoid leaking which addresses are registered.
 */

import { withErrorHandling } from '@/lib/api-handler';
import { escapeHtml } from '@/lib/email/templates';
import { handleGdprLinkRequest } from '@/lib/gdpr/link-request';

export const dynamic = 'force-dynamic';

const SUBJECTS: Record<string, string> = {
  it: 'Cancellazione dei tuoi dati personali',
  en: 'Erasure of your personal data',
  fr: 'Effacement de vos données personnelles',
  de: 'Löschung Ihrer personenbezogenen Daten',
  es: 'Supresión de sus datos personales',
};

const BODIES: Record<string, (link: string) => { html: string; text: string }> = {
  it: (link) => ({
    html:
      `<p>Hai richiesto la cancellazione dei tuoi dati personali ` +
      `(GDPR Art. 17). Conferma l'operazione cliccando entro un'ora ` +
      `il link qui sotto:</p>` +
      `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` +
      `<p>L'operazione è irreversibile. Se non hai effettuato tu la ` +
      `richiesta, puoi ignorare questa email.</p>`,
    text:
      `Hai richiesto la cancellazione dei tuoi dati personali ` +
      `(GDPR Art. 17). Conferma cliccando entro un'ora il link qui ` +
      `sotto:\n\n${link}\n\n` +
      `L'operazione è irreversibile. Se non hai effettuato tu la ` +
      `richiesta, puoi ignorare questa email.`,
  }),
  en: (link) => ({
    html:
      `<p>You requested the erasure of your personal data ` +
      `(GDPR Art. 17). Confirm by opening the link below within one ` +
      `hour:</p>` +
      `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` +
      `<p>This action is irreversible. If you did not make this ` +
      `request, you can ignore this email.</p>`,
    text:
      `You requested the erasure of your personal data ` +
      `(GDPR Art. 17). Confirm by opening this link within one ` +
      `hour:\n\n${link}\n\n` +
      `This action is irreversible. If you did not make this ` +
      `request, you can ignore this email.`,
  }),
  fr: (link) => ({
    html:
      `<p>Vous avez demandé l’effacement de vos données personnelles ` +
      `(RGPD, art. 17). Confirmez l’opération en cliquant dans un délai ` +
      `d’une heure sur le lien ci-dessous :</p>` +
      `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` +
      `<p>Cette opération est irréversible. Si vous n’êtes pas à l’origine ` +
      `de cette demande, vous pouvez ignorer cet e-mail.</p>`,
    text:
      `Vous avez demandé l’effacement de vos données personnelles ` +
      `(RGPD, art. 17). Confirmez en ouvrant dans un délai d’une heure ` +
      `le lien ci-dessous :\n\n${link}\n\n` +
      `Cette opération est irréversible. Si vous n’êtes pas à l’origine ` +
      `de cette demande, vous pouvez ignorer cet e-mail.`,
  }),
  de: (link) => ({
    html:
      `<p>Sie haben die Löschung Ihrer personenbezogenen Daten beantragt ` +
      `(DSGVO, Art. 17). Bestätigen Sie den Vorgang, indem Sie innerhalb ` +
      `einer Stunde auf den folgenden Link klicken:</p>` +
      `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` +
      `<p>Der Vorgang kann nicht rückgängig gemacht werden. Falls Sie diese ` +
      `Anfrage nicht gestellt haben, können Sie diese E-Mail ignorieren.</p>`,
    text:
      `Sie haben die Löschung Ihrer personenbezogenen Daten beantragt ` +
      `(DSGVO, Art. 17). Bestätigen Sie, indem Sie innerhalb einer Stunde ` +
      `den folgenden Link öffnen:\n\n${link}\n\n` +
      `Der Vorgang kann nicht rückgängig gemacht werden. Falls Sie diese ` +
      `Anfrage nicht gestellt haben, können Sie diese E-Mail ignorieren.`,
  }),
  es: (link) => ({
    html:
      `<p>Ha solicitado la supresión de sus datos personales ` +
      `(RGPD, art. 17). Confirme la operación haciendo clic en el plazo ` +
      `de una hora en el enlace que figura a continuación:</p>` +
      `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` +
      `<p>La operación es irreversible. Si no ha realizado usted esta ` +
      `solicitud, puede ignorar este correo electrónico.</p>`,
    text:
      `Ha solicitado la supresión de sus datos personales ` +
      `(RGPD, art. 17). Confirme abriendo en el plazo de una hora el ` +
      `enlace que figura a continuación:\n\n${link}\n\n` +
      `La operación es irreversible. Si no ha realizado usted esta ` +
      `solicitud, puede ignorar este correo electrónico.`,
  }),
};

export const POST = withErrorHandling((request) =>
  handleGdprLinkRequest(request, {
    action: 'erasure',
    page: '/privacy/my-data/erasure',
    subjects: SUBJECTS,
    bodies: BODIES,
  }),
);
