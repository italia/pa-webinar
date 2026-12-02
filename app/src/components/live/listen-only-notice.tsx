// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import ConsentNotice, { type ConsentNoticeProps } from '@/components/live/consent-notice';

/**
 * Chi e' entrato in solo ascolto (senza consenso alla registrazione) lo sa, e
 * sa come cambiare idea: acconsentire qui lo fa rientrare nella conferenza
 * con microfono e videocamera che l'evento concede (un token nuovo). Finche'
 * non acconsente, nemmeno un moderatore che gli da' la parola puo' aprirglieli
 * (mod_pa_media_lock): la richiesta di parlare passa da qui. Il clic e' un
 * consenso: sopra il pulsante c'e' il testo della casella, che dice dove va il
 * video.
 */
export default function ListenOnlyNotice(props: ConsentNoticeProps) {
  return <ConsentNotice variante="listenOnly" {...props} />;
}
