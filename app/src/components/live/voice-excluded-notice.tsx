// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import ConsentNotice, { type ConsentNoticeProps } from '@/components/live/consent-notice';

/**
 * Chi e' entrato senza consenso alla registrazione lo sa, anche se ha soltanto
 * dimenticato la casella: in sala partecipa come tutti, e nella registrazione
 * non c'e'. Acconsentire qui lo fa rientrare nella conferenza con un token nuovo.
 * Il clic e' un consenso: sopra il pulsante c'e' il testo della casella, che dice
 * dove va il video.
 */
export default function VoiceExcludedNotice(props: ConsentNoticeProps) {
  return <ConsentNotice variante="voiceExcluded" {...props} />;
}
