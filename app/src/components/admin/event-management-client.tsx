// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

/**
 * Admin event detail page.
 *
 * Hero (title + status + tags + CTAs) on top; tabbed body on the left
 * (Panoramica / Persone / Contenuti / Dopo l'evento / Statistiche) and a
 * sticky sidebar on the right with sign-ups, reminders and the actions.
 * The tabs follow the life of an event: what it is, who is in it, what it
 * carries, what is left of it afterwards.
 *
 * Feature-flag toggles are intentionally read-only here: editing lives
 * in /admin/events/[id]/edit. Having two sources of truth caused
 * confusion where the wizard and the detail page could disagree.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';

import { Link, useRouter, percorso } from '@/i18n/navigation';
import { useDurataTesto } from '@/hooks/use-durata-testo';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import EventTitle from '@/components/events/event-title';
import { csvText } from '@/lib/utils/csv';
import { eventAdminPath, eventAdminTab } from '@/lib/events/admin-links';
import type { WizardAdvancedSection, WizardStep } from '@/lib/events/wizard-steps';
import { getLocalized } from '@/lib/utils/locale';
import { duplicaComeProssima, impostaStatoEvento } from '@/lib/events/event-actions';
import { callInviteOpen, moderatorRoomOpen, participantEntry, shareLink } from '@/lib/events/participant-entry';
import { isEventPageVisible } from '@/lib/events/visibility';
import { reminderPresetKey } from '@/lib/events/reminder-presets';
import { reminderTriggerAt } from '@/lib/email/reminder-plan';
import { unsentReminderState } from '@/lib/email/reminder-status';
import { localizedPath, localizedUrl } from '@/lib/utils/localized-url';

import { forgetCreation, readCreation, type CreationOutcome } from './event-wizard/created-event';
import DeleteEventModal from './delete-event-modal';
import EventAnalyticsPanel from './event-analytics-panel';
import EventRemindersEditor from './event-reminders-editor';
import EventPeopleSummary from './event-people-summary';
import { type PostEventVisibility } from './post-event-config';
import CopyButton from './copy-button';
import StatusBadge from './status-badge';
import { C_PRIMARY, C_SUCCESS, C_INK, C_MUTED, CARD, EYEBROW, CAPTION, Svg, type EventData, type TabId, useOrgTypeLabel, tagChipStyle } from './event-management/shared';
import TabNav from './event-management/tab-nav';
import OverviewTab from './event-management/overview-tab';
import PeopleTab from './event-management/people-tab';
import ContentTab from './event-management/content-tab';
import PostEventTab from './event-management/post-event-tab';

interface EventManagementClientProps {
  event: EventData; baseUrl: string; locale: string; kickerEnabled: boolean;
  /** L'evento ammette chi entra senza iscrizione (lib/events/guest-window):
   *  senza, l'invito diretto porterebbe all'iscrizione e non va offerto. */
  guestEntryOpen?: boolean;
  /** Il token con cui si e' entrati, se non c'e' una sessione dello staff:
   *  solo allora i link interni all'area riservata lo portano con se'. */
  viaToken?: string | null;
  /** L'istante del rendering sul server (ms): vedi `istante` qui sotto. */
  renderedAt: number;
  /** La traduzione automatica di titolo e descrizione c'e' nell'installazione:
   *  la panoramica ne mostra lo stato (solo allo staff). */
  textTranslationAvailable?: boolean;
  /** Chi guarda e' l'admin dell'istanza e non organizza l'evento: lo governa
   *  (stato, metadati, consensi, archivio) ma non lo conduce. Niente link di
   *  conduzione, e niente contenuto delle registrazioni
   *  (lib/recording/content-access). */
  governo?: boolean;
}

// Le schede sono cinque e stanno in una riga sola anche su un telefono: oltre,
// la striscia scorre in orizzontale e quelle in coda non si sa che esistano.
// Le impostazioni dell'evento non sono fra queste — si cambiano dal wizard,
// da «Modifica evento».
// ── Main component ──
export default function EventManagementClient({
  event, baseUrl, locale, kickerEnabled, guestEntryOpen = true, renderedAt, viaToken = null,
  textTranslationAvailable = false, governo = false,
}: EventManagementClientProps) {
  const t = useTranslations('admin');
  const td = useTranslations('admin.eventDetail');
  const tReg = useTranslations('admin.registrations');
  const orgTypeLabel = useOrgTypeLabel();
  const durata = useDurataTesto();
  const tr = useTranslations('reminders');
  const format = useFormatter();
  const tc = useTranslations('common');
  const confirm = useConfirm();
  const toast = useToast();
  // Null finche' non siamo nel browser: il server e il client valutano
  // «adesso» in due istanti diversi, e un promemoria proprio sul confine
  // renderebbe due testi diversi. Finche' e' null si dice il minimo vero.
  const [adesso, setAdesso] = useState<number | null>(null);
  useEffect(() => {
    setAdesso(Date.now());
    const t = setInterval(() => setAdesso(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  // I promemoria come li modifica la scheda delle notifiche (si salvano
  // uno per uno, senza ricaricare la pagina). Se la pagina si aggiorna dal
  // server (router.refresh), l'elenco segue.
  const [elencoPromemoria, setElencoPromemoria] = useState(event.reminders);
  useEffect(() => {
    setElencoPromemoria(event.reminders);
  }, [event.reminders]);
  const [modificaPromemoria, setModificaPromemoria] = useState(false);
  // Promemoria e iscrizioni nella forma che usa il cron, per dire di ogni
  // promemoria non spedito se partira' (lib/email/reminder-status).
  const promemoria = elencoPromemoria.map((r) => ({ ...r, createdAt: new Date(r.createdAt) }));
  const iscrittiIl = event.registrations.map((r) => new Date(r.createdAt));
  const router = useRouter();

  // La scheda chiesta dall'indirizzo (`?tab=dopo`), per esempio dalla sala a
  // fine evento: si apre quella invece della panoramica, gia' dal primo
  // rendering, e anche quando l'indirizzo cambia restando sulla pagina.
  const tabRichiesta = eventAdminTab(useSearchParams().get('tab'));
  // A evento concluso (o archiviato) si apre «Dopo l'evento»: e' li' che
  // c'e' da fare.
  const [activeTab, setActiveTab] = useState<TabId>(
    tabRichiesta ?? (event.status === 'ENDED' || event.status === 'ARCHIVED' ? 'dopo' : 'panoramica'),
  );
  useEffect(() => {
    if (tabRichiesta) setActiveTab(tabRichiesta);
  }, [tabRichiesta]);
  // La scheda scelta resta nell'indirizzo (`?tab=`): un ricaricamento o un
  // link copiato riaprono quella. Si sostituisce la voce della cronologia,
  // senza aggiungerne una per scheda.
  const scegliScheda = useCallback((tab: TabId) => {
    setActiveTab(tab);
    aggiornaQuery((params) => params.set('tab', tab));
  }, []);
  const tabsRef = useRef<HTMLDivElement>(null);
  const apriPersone = useCallback(() => {
    scegliScheda('persone');
    tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [scegliScheda]);

  // Appena creato dal wizard (`?created=1`): un riepilogo in cima che dice se
  // l'evento e' pubblicato o in bozza, da' il link per i partecipanti e
  // elenca le risorse che il wizard non e' riuscito a salvare. Resta finche'
  // non lo si chiude; il parametro sparisce subito dall'indirizzo, cosi' un
  // ricaricamento o un segnalibro non lo ripropongono.
  const [appenaCreato, setAppenaCreato] = useState<CreationOutcome | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('created') !== '1') return;
    setAppenaCreato(readCreation(event.id));
    aggiornaQuery((p) => p.delete('created'));
  }, [event.id]);
  const chiudiRiepilogo = () => {
    forgetCreation(event.id);
    setAppenaCreato(null);
  };
  const [status, setStatus] = useState(event.status);
  // La pagina post-evento si accende e si spegne dalla scheda «Dopo l'evento»
  // senza ricaricare. Come lo stato, i due campi che la governano vivono qui:
  // i pulsanti che aprono o condividono la pagina ne dipendono, e con i valori
  // del caricamento offrirebbero una pagina spenta o nasconderebbero una accesa.
  const [paginaPostEvento, setPaginaPostEvento] = useState<PostEventVisibility>({
    postEventPublic: event.postEventPublic,
    postEventPublicUntil: event.postEventPublicUntil,
  });
  const [updating, setUpdating] = useState(false);
  const [feedback, setFeedback] = useState('');

  const title = getLocalized(event.title, locale);
  const description = getLocalized(event.description, locale);
  const startsAt = new Date(event.startsAt);
  const endsAt = new Date(event.endsAt);
  const durataTesto = durata(startsAt, endsAt);

  // Gli indirizzi che si copiano e si condividono: nella forma che il router
  // riconosce direttamente, senza passare da una redirezione.
  const publicUrl = localizedUrl(baseUrl, `/events/${event.slug}`, locale);
  const guestLiveUrl = localizedUrl(baseUrl, `/events/${event.slug}/live`, locale);
  const moderatorUrl = governo
    ? null
    : localizedUrl(baseUrl, `/admin/events/${event.id}?token=${event.moderatorToken}`, locale);
  const liveModeratorUrl = `/events/${event.slug}/live?token=${event.moderatorToken}`;
  const editUrl = eventAdminPath(event.id, { edit: true, viaToken });
  // La modifica aperta sul passo che riguarda cio' che si sta guardando.
  const editUrlAt = (step: WizardStep, section?: WizardAdvancedSection) =>
    eventAdminPath(event.id, { edit: true, viaToken, step, section });

  // I due ruoli con cui si entra, detti per nome: da moderatore, col link di
  // conduzione, e da partecipante, dalla stessa porta del pubblico — per
  // vedere l'evento come lo vede chi ci partecipa. L'ingresso da partecipante
  // segue lo stato corrente (pubblicare o ritirare da questa pagina lo cambia)
  // e le regole della sala: vedi lib/events/participant-entry.
  // Le finestre a tempo si valutano sull'istante del rendering sul server
  // finche' il browser non ha il suo orologio: server e prima passata del
  // client devono disegnare gli stessi pulsanti.
  const istante = adesso ?? renderedAt;
  const isInstant = event.eventType === 'INSTANT';
  const promemoriaModificabili = !isInstant && (status === 'DRAFT' || status === 'PUBLISHED');
  const eventoOra = { ...event, status, ...paginaPostEvento };
  const ingressoPartecipante = participantEntry(eventoOra, guestEntryOpen, istante);
  // Si entra da moderatore con il link di conduzione: chi governa soltanto non
  // lo ha.
  const entraModeratore = !governo && moderatorRoomOpen(eventoOra, istante);
  const publicPageVisible = isEventPageVisible(eventoOra, istante);
  // Il link in cima: la pagina pubblica o, per una chiamata rapida, l'invito
  // alla sala finche' funziona (lo stesso dell'elenco delle chiamate). Una
  // chiamata chiusa senza pagina post-evento non ha niente da condividere.
  const condivisione = shareLink(eventoOra, istante);
  const invitoChiamata = callInviteOpen(eventoOra, istante);

  // Ritirare toglie l'evento dalle pagine pubbliche: si chiede conferma, come
  // dal menu della scheda nell'elenco, e un errore si vede.
  const togglePublish = useCallback(async () => {
    const newStatus = status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
    if (newStatus === 'DRAFT') {
      const ok = await confirm({
        title: t('eventsList.menu.unpublishTitle'),
        message: t('eventsList.menu.unpublishMessage', { title }),
        confirmLabel: t('eventsList.menu.unpublish'),
        cancelLabel: tc('cancel'),
      });
      if (!ok) return;
    }
    setUpdating(true); setFeedback('');
    try {
      await impostaStatoEvento(event.id, event.moderatorToken, newStatus);
      setStatus(newStatus);
      setFeedback(newStatus === 'PUBLISHED' ? t('publishSuccess') : t('unpublishSuccess'));
    } catch {
      // Lo stato mostrato resta quello vero; l'errore lo si dice.
      toast.error(t('eventsList.menu.failed'));
    } finally { setUpdating(false); }
  }, [status, event.id, event.moderatorToken, t, tc, confirm, toast, title]);

  // «Termina evento» da qui: la stessa fine di «Termina per tutti» in sala.
  // Chi e' in sala vede la chiusura; la pagina dopo l'evento segue le scelte
  // di «Dopo l'evento», dove si va subito.
  const endEvent = useCallback(async () => {
    // La pagina dopo l'evento segue la scelta gia' fatta in «Dopo l'evento»:
    // la conferma dice quale, prima, non dopo.
    const ok = await confirm({
      title: t('endEventConfirmTitle'),
      message: `${t('endEventConfirmMessage')} ${
        paginaPostEvento.postEventPublic ? t('endEventPagePublic') : t('endEventPagePrivate')
      }`,
      confirmLabel: t('endEvent'),
      cancelLabel: tc('cancel'),
      danger: true,
    });
    if (!ok) return;
    setUpdating(true); setFeedback('');
    try {
      await impostaStatoEvento(event.id, event.moderatorToken, 'ENDED');
      setStatus('ENDED');
      scegliScheda('dopo');
      setFeedback(t('endEventSuccess'));
    } catch {
      toast.error(t('endEventFailed'));
    } finally { setUpdating(false); }
  }, [event.id, event.moderatorToken, paginaPostEvento.postEventPublic, t, tc, confirm, toast, scegliScheda]);

  // «Archivia» a evento concluso (solo lo staff: e' la stessa azione
  // dell'elenco): la pagina pubblica sparisce, i dati restano fino alla
  // scadenza della conservazione.
  const archiveEvent = useCallback(async () => {
    const ok = await confirm({
      title: t('archiveConfirmTitle'),
      message: t('archiveConfirmMessage'),
      confirmLabel: t('archive'),
      cancelLabel: tc('cancel'),
    });
    if (!ok) return;
    setUpdating(true); setFeedback('');
    try {
      const res = await fetch('/api/admin/events/bulk-archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [event.id] }),
      });
      // La rotta risponde 200 anche quando non archivia niente (l'evento non
      // e' piu' nel perimetro di chi chiede): conta il numero, non lo stato.
      const esito = res.ok ? ((await res.json().catch(() => ({}))) as { archived?: number }) : null;
      if (esito && (esito.archived ?? 0) > 0) {
        setStatus('ARCHIVED');
        setFeedback(t('archiveSuccess'));
      } else {
        toast.error(t('archiveFailed'));
      }
    } catch {
      toast.error(t('archiveFailed'));
    } finally { setUpdating(false); }
  }, [event.id, t, tc, confirm, toast]);

  // Dall'archivio si torna a evento concluso: la pagina pubblica torna a
  // seguire le scelte di «Dopo l'evento».
  const unarchiveEvent = useCallback(async () => {
    setUpdating(true); setFeedback('');
    try {
      await impostaStatoEvento(event.id, event.moderatorToken, 'ENDED');
      setStatus('ENDED');
      setFeedback(t('unarchiveSuccess'));
    } catch {
      toast.error(t('unarchiveFailed'));
    } finally { setUpdating(false); }
  }, [event.id, event.moderatorToken, t, toast]);

  // Dopo l'eliminazione: lo staff torna all'elenco; chi ha solo il link del
  // moderatore non ha un'area admin, e va alla home del portale.
  const handleDeleted = useCallback(() => {
    router.push(viaToken ? '/' : '/admin/events');
  }, [router, viaToken]);

  // «Duplica» (docs/architecture/event-journey.md,
  // "Duplicating as the next occurrence"):
  // le call ricorrenti si ricreano a mano ogni volta, e la copia manuale è
  // proprio dove si perdono i flag di cattura. Qui l'endpoint eredita l'intera
  // configurazione e, se l'evento ha una cadenza, proietta la data della
  // prossima occorrenza; la copia nasce in BOZZA, quindi resta comunque da
  // confermare (nella pratica le date di una serie slittano spesso).
  const [duplicating, setDuplicating] = useState(false);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const duplicateAsNext = useCallback(async () => {
    setDuplicating(true);
    setDuplicateError(null);
    try {
      // Solo lo staff duplica (la rotta chiede la sessione): la copia si apre
      // con la propria sessione.
      const created = await duplicaComeProssima(event.id);
      router.push(
        percorso(eventAdminPath(created.id, { edit: true, copia: created.dataProssima ? 'prossima' : 'stesse' })),
      );
    } catch {
      setDuplicateError(td('duplicateNextError'));
      setDuplicating(false);
    }
  }, [event.id, router, td]);

  const exportCsv = useCallback(() => {
    const headers = [
      tReg('colName'),
      tReg('colNickname'),
      tReg('colOrg'),
      tReg('colRole'),
      tReg('colOrgType'),
      tReg('colCreatedAt'),
      tReg('colJoined'),
    ];
    const rows = event.registrations.map((r) => [
      r.displayName,
      r.nickname ?? '',
      r.organization ?? '',
      r.organizationRole ?? '',
      r.organizationType ? orgTypeLabel(r.organizationType) : '',
      new Date(r.createdAt).toISOString(),
      r.joinedAt ? tReg('yes') : tReg('no'),
    ]);
    // Celle neutralizzate contro le formule e separatore «;», come gli altri
    // CSV dell'amministrazione (lib/utils/csv).
    const csv = csvText([headers, ...rows.map((row) => row.map(String))]);
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `registrazioni-${event.slug}.csv`; a.click();
    URL.revokeObjectURL(url);
  }, [event.registrations, event.slug, tReg, orgTypeLabel]);

  // Live peak-count poll when LIVE.
  const [liveCount, setLiveCount] = useState<number | null>(null);
  useEffect(() => {
    if (status !== 'LIVE' || governo) { setLiveCount(null); return; }
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/events/${event.slug}/analytics/peak`, {
          headers: { Authorization: `Bearer ${event.moderatorToken}` },
        });
        if (res.ok && !cancelled) {
          const data = await res.json();
          setLiveCount(data.peakParticipants ?? null);
        }
      } catch { /* ignore */ }
    };
    poll();
    const i = setInterval(poll, 15_000);
    return () => { cancelled = true; clearInterval(i); };
  }, [status, event.slug, event.moderatorToken, governo]);

  const coverBg = event.coverImageUrl ?? event.imageUrl ?? null;
  const firstLetter = (title || '?').trim().charAt(0).toUpperCase();

  return (
    <>
      {appenaCreato && (
        <CreatedSummary
          published={status === 'PUBLISHED' || status === 'LIVE'}
          publishFailed={appenaCreato.publishFailed}
          unsaved={appenaCreato.unsaved}
          onPublish={status === 'DRAFT' ? togglePublish : undefined}
          publishing={updating}
          onPeople={apriPersone}
          onClose={chiudiRiepilogo}
        />
      )}

      {/* ═══ Hero ═══ */}
      <div className="p-4 mb-4" style={CARD}>
        <div className="d-flex flex-wrap gap-3 align-items-start">
          {/* Cover thumbnail */}
          <div className="flex-shrink-0 d-flex align-items-center justify-content-center"
               aria-hidden={!!coverBg}
               style={{
                 width: 120, height: 80, borderRadius: 8, overflow: 'hidden',
                 background: coverBg
                   ? `url(${coverBg}) center/cover no-repeat`
                   : `linear-gradient(135deg, ${C_PRIMARY} 0%, ${C_SUCCESS} 100%)`,
                 color: '#fff', fontSize: '2rem', fontWeight: 700,
               }}>
            {!coverBg && firstLetter}
          </div>

          {/* Middle */}
          <div className="flex-grow-1" style={{ minWidth: 0 }}>
            <EventTitle title={title} kickerEnabled={kickerEnabled} as="h1"
                        className="fw-bold mb-2"
                        style={{ color: C_INK, fontSize: '1.5rem', lineHeight: 1.2 }} />
            <div className="d-flex align-items-center gap-2 flex-wrap mb-2">
              <StatusBadge status={status} />
              {event.tags.map((tag) => (
                <span key={tag.id} style={tagChipStyle(tag.color)}>
                  {getLocalized(tag.name, locale) || tag.slug}
                </span>
              ))}
            </div>
            <div className="d-flex align-items-center gap-3 flex-wrap" style={{ ...CAPTION, fontSize: '0.88rem' }}>
              <span>
                {format.dateTime(startsAt, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                {' · '}
                {format.dateTime(startsAt, { hour: '2-digit', minute: '2-digit' })}
                {' – '}
                {format.dateTime(endsAt, { hour: '2-digit', minute: '2-digit' })}
              </span>
              <span>·</span>
              <span>{durataTesto}</span>
              <span>·</span>
              <span>{event.timezone}</span>
            </div>
            {event.organizers.length > 0 && (
              <div className="mt-2 d-flex flex-wrap gap-2 align-items-center"
                   style={{ ...CAPTION, fontSize: '0.82rem' }}>
                <span className="fw-semibold">{td('organizers')}:</span>
                {event.organizers.map((o, i) => (
                  <span key={o.id}>
                    {o.websiteUrl
                      ? <a href={o.websiteUrl} target="_blank" rel="noopener noreferrer"
                           style={{ color: C_PRIMARY, textDecoration: 'none' }}>{o.name}</a>
                      : o.name}
                    {i < event.organizers.length - 1 && ','}
                  </span>
                ))}
              </div>
            )}
            <EventPeopleSummary
              moderatorName={event.moderatorName}
              eventModerators={event.eventModerators}
              invitationCount={event.invitationCount}
              onPeople={apriPersone}
              style={{ ...CAPTION, fontSize: '0.82rem' }}
            />
          </div>

          {/* Right CTAs — senza nessuna (chiamata rapida chiusa e senza
              pagina post-evento) la colonna non c'e'. */}
          {(condivisione || entraModeratore || ingressoPartecipante) && (
          <div className="d-flex flex-column gap-2 flex-shrink-0" style={{ minWidth: 220 }}>
            {/* Un solo link in cima: la pagina pubblica e' quella che si
                condivide quasi sempre (per una chiamata rapida, che non ne
                ha una, l'invito alla sala). Gli altri — invito diretto e
                amministrazione — stanno nella sezione «Link dell'evento»,
                dove c'e' scritto a chi vanno dati. Tre pulsanti «copia»
                identici qui sopra si distinguevano solo per abitudine, e
                sbagliare significa consegnare l'evento a chi riceve il link
                sbagliato. */}
            {condivisione && (
              <CopyButton text={localizedUrl(baseUrl, condivisione.path, locale)}
                          label={condivisione.kind === 'invite' ? td('copyInviteUrl') : td('copyPublicUrl')} />
            )}
            {/* Un pulsante, non un link: l'indirizzo porta il token del
                moderatore, che passandoci sopra comparirebbe nella barra di
                stato del browser, anche mentre si condivide lo schermo. Con
                Ctrl/Cmd o la rotella si apre in una scheda nuova, come un
                link: la sala accanto alla gestione e' l'uso piu' comune. */}
            {entraModeratore && (
              <button type="button"
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey || e.shiftKey) {
                        window.open(localizedPath(liveModeratorUrl, locale), '_blank', 'noopener');
                      } else {
                        router.push(percorso(liveModeratorUrl));
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button !== 1) return;
                      e.preventDefault();
                      window.open(localizedPath(liveModeratorUrl, locale), '_blank', 'noopener');
                    }}
                    className="btn btn-primary d-inline-flex align-items-center justify-content-center gap-2"
                    style={{ fontSize: '0.88rem' }}>
                <Svg name="video" size={14} /> {t('joinAsModeratorBtn')}
              </button>
            )}
            {/* In una scheda nuova: chi organizza tiene aperta la gestione, e
                spesso anche la sala da moderatore accanto. Il link non porta
                token: si entra come chiunque altro, da ospite o dalla pagina
                pubblica. La riga sotto dice che cosa si apre, perche' le due
                porte non si somigliano. */}
            {ingressoPartecipante && (
              <>
                <Link href={percorso(ingressoPartecipante.path)} target="_blank"
                      aria-describedby="ingresso-partecipante-nota"
                      className="btn btn-outline-primary d-inline-flex align-items-center justify-content-center gap-2"
                      style={{ fontSize: '0.88rem' }}>
                  <Svg name="external" size={14} />
                  {ingressoPartecipante.kind === 'room'
                    ? td('enterAsParticipant')
                    : td('openPublicPage')}
                </Link>
                <div id="ingresso-partecipante-nota" style={{ ...CAPTION, fontSize: '0.78rem', maxWidth: 260 }}>
                  {ingressoPartecipante.kind === 'page'
                    ? td('participantHintPage')
                    : event.hasJoinPassword
                      ? td('participantHintPassword')
                      : td('participantHintRoom')}
                </div>
              </>
            )}
          </div>
          )}
        </div>
      </div>

      {governo && (
        <div className="alert alert-info mb-3" role="note">
          <strong className="d-block mb-1">{td('governance.title')}</strong>
          {td('governance.body')}
        </div>
      )}

      {feedback && (
        <div className="mb-3 p-3 rounded d-flex align-items-center gap-2"
             style={{ background: '#e6f4ea', color: '#0c5a2a', border: '1px solid #c2e3cc' }}>
          <Svg name="check" /> {feedback}
        </div>
      )}

      {status === 'LIVE' && (
        <div className="mb-3 p-3 rounded"
             style={{ background: '#e8f0fe', color: C_INK, border: `1px solid ${C_PRIMARY}40` }}>
          <div className="d-flex align-items-center gap-2">
            <span style={{ color: C_PRIMARY }}><Svg name="video" /></span>
            <strong>{t('eventIsLive')}</strong>
            {liveCount !== null && (
              <span className="px-2 py-1 rounded-pill"
                    style={{ background: `${C_PRIMARY}18`, color: C_PRIMARY,
                             fontSize: '0.78rem', fontWeight: 600 }}>
                {t('liveParticipants', { count: liveCount, max: event.maxParticipants })}
              </span>
            )}
          </div>
        </div>
      )}

      {/* ═══ Body ═══ */}
      {/* Su schermo largo le schede a sinistra e, a destra, le azioni e il
          riepilogo, che restano in vista. Su telefono prima le azioni dello
          stato (le cose per cui si apre questa pagina), poi le schede, in fondo
          il riepilogo: la colonna intera in cima spingeva le schede mille pixel
          piu' giu'. La griglia e' in globals.scss (.event-manage). */}
      <div className="event-manage">
        <div className="event-manage__main">
          <div ref={tabsRef}>
            <TabNav active={activeTab} onChange={scegliScheda} t={td} />
          </div>
          {/* Un pannello solo, che cambia contenuto con la scheda: tutte le
              schede lo controllano, e porta il nome di quella attiva. */}
          <div className="p-4" style={CARD} role="tabpanel" id="event-tabpanel"
               aria-labelledby={`event-tab-${activeTab}`} tabIndex={0}>
            {activeTab === 'panoramica' && (
              <OverviewTab
                event={event}
                description={description}
                editUrlAt={editUrlAt}
                // Di un evento a calendario la pagina pubblica si offre anche
                // in bozza, da preparare per quando esce; una chiamata rapida
                // ne ha una solo a chiamata conclusa, se il post-evento e'
                // pubblico.
                publicUrl={!isInstant || publicPageVisible ? publicUrl : null}
                // L'invito di una chiamata rapida solo finche' apre la sala:
                // dopo risponde «non trovato».
                guestLiveUrl={(isInstant ? invitoChiamata : guestEntryOpen) ? guestLiveUrl : null}
                moderatorUrl={moderatorUrl}
                instant={isInstant}
                textTranslation={textTranslationAvailable && !viaToken}
              />
            )}
            {activeTab === 'persone' && (
              <PeopleTab event={event} baseUrl={baseUrl} locale={locale} onExportCsv={exportCsv}
                         canEditRegistrations={!viaToken} isDraft={status === 'DRAFT'}
                         governo={governo}
                         linksMailable={!['DRAFT', 'ENDED', 'ARCHIVED'].includes(status)}
                         editPeopleHref={editUrlAt('invites')} />
            )}
            {activeTab === 'contenuti' && <ContentTab event={event} staffTools={!viaToken} />}
            {activeTab === 'dopo' && (
              <PostEventTab event={event} status={status} viaToken={viaToken} governo={governo}
                            onMateriali={() => scegliScheda('contenuti')}
                            paginaPostEvento={paginaPostEvento}
                            onPaginaPostEvento={(patch) =>
                              setPaginaPostEvento((prima) => ({ ...prima, ...patch }))} />
            )}
            {activeTab === 'statistiche' && <EventAnalyticsPanel eventId={event.id} status={status} />}
          </div>
        </div>

        {/* ═══ Sidebar ═══ */}
        <div className="event-manage__side">
          <div className="event-manage__actions">
            {/* Actions */}
            <div className="p-4 mb-0 mb-lg-3" style={CARD}>
              <div className="d-grid gap-2">
                {/* L'avvio non sta qui: l'evento parte da solo all'ora d'inizio,
                    e chi modera lo anticipa dalla sala d'attesa («Avvia
                    evento»), dove vede chi aspetta. */}
                {/* Un'azione principale per stato: in bozza pubblicare, in
                    diretta terminare, a evento concluso archiviare. Le altre
                    restano, in secondo piano. */}
                {status === 'DRAFT' && !governo && (
                  <button type="button"
                          className="btn btn-primary d-flex align-items-center justify-content-center gap-2"
                          onClick={togglePublish} disabled={updating}>
                    {t('publish')}
                  </button>
                )}
                {status === 'LIVE' && !governo && (
                  <button type="button"
                          className="btn btn-outline-danger d-flex align-items-center justify-content-center gap-2"
                          onClick={endEvent} disabled={updating}>
                    {t('endEvent')}
                  </button>
                )}
                {status === 'ENDED' && !viaToken && (
                  <button type="button"
                          className="btn btn-outline-secondary d-flex align-items-center justify-content-center gap-2"
                          onClick={archiveEvent} disabled={updating}>
                    {t('archive')}
                  </button>
                )}
                {status === 'ARCHIVED' && !governo && (
                  <button type="button"
                          className="btn btn-outline-primary d-flex align-items-center justify-content-center gap-2"
                          onClick={unarchiveEvent} disabled={updating}>
                    {t('unarchive')}
                  </button>
                )}
                {/* Pubblicato, l'azione principale e' modificare: le altre
                    (ritirare, duplicare) restano in secondo piano. */}
                {!governo && (
                <Link href={percorso(editUrl)}
                      className={`btn ${status === 'PUBLISHED' ? 'btn-primary' : 'btn-outline-primary'} d-flex align-items-center justify-content-center gap-2`}>
                  <Svg name="pencil" size={14} /> {td('editEvent')}
                </Link>
                )}
                {status === 'PUBLISHED' && !governo && (
                  <button type="button" className="btn btn-outline-warning"
                          onClick={togglePublish} disabled={updating}>
                    {t('unpublish')}
                  </button>
                )}
                {/* Solo quando la pagina esiste (in bozza, archiviato o per una
                    chiamata rapida in corso l'indirizzo risponde «non
                    trovato») e quando in cima non c'e' gia' il pulsante che
                    la apre («Apri la pagina pubblica»). */}
                {publicPageVisible && ingressoPartecipante?.kind !== 'page' && (
                  <a href={publicUrl} target="_blank" rel="noopener noreferrer"
                     className="btn btn-outline-secondary d-flex align-items-center justify-content-center gap-2">
                    <Svg name="external" size={14} /> {t('openPublicPage')}
                  </a>
                )}
                {/* Duplicare crea un evento dello staff: con il solo link del
                    moderatore la rotta risponde 401. Una chiamata rapida non
                    ha una «prossima occorrenza». */}
                {!viaToken && !isInstant && (
                  <button type="button"
                          className="btn btn-outline-primary d-flex align-items-center justify-content-center gap-2"
                          onClick={duplicateAsNext}
                          disabled={duplicating}
                          title={td('duplicateNextHint')}
                          aria-describedby="duplica-nota">
                    <Svg name="copy" size={14} />
                    {duplicating ? td('duplicateNextBusy') : td('duplicateNext')}
                  </button>
                )}
                {/* In diretta ci sono persone in sala: prima si termina. */}
                {status !== 'LIVE' && (
                  <DeleteEventModal eventId={event.id} moderatorToken={event.moderatorToken}
                                    onDeleted={handleDeleted} />
                )}
              </div>
              {!viaToken && !isInstant && (
                <p id="duplica-nota" className="visually-hidden">{td('duplicateNextHint')}</p>
              )}
              {duplicateError && (
                <div className="alert alert-danger mt-2 mb-0 py-2" role="alert">
                  {duplicateError}
                </div>
              )}
            </div>
          </div>
          <div className="event-manage__summary">
            {/* KPI */}
            <div className="p-4 mb-3" style={CARD}>
              <div className="mb-1" style={EYEBROW}>{td('sidebar.registrations')}</div>
              <div className="fw-bold mb-1" style={{ fontSize: '2rem', color: C_INK, lineHeight: 1 }}>
                {event.registrationCount}
              </div>
              {status === 'ENDED' && event.peakParticipants > 0 ? (
                <div style={CAPTION}>
                  {td('sidebar.postEventSummary', {
                    connected: event.peakParticipants,
                    registered: event.registrationCount,
                    estimated: event.maxParticipants,
                  })}
                </div>
              ) : (
                <div style={CAPTION}>
                  {td('sidebar.estimatedAttendance', { estimated: event.maxParticipants })}
                </div>
              )}
            </div>

            {/* Reminders */}
            <div className="p-4 mb-3" style={CARD}>
              <div className="d-flex justify-content-between align-items-center mb-2">
                <div style={EYEBROW}>{tr('title')}</div>
                {/* Si scelgono prima dell'evento: in diretta o dopo non
                    partirebbero; una chiamata rapida non ne manda. */}
                {promemoriaModificabili && !governo && (
                  <button type="button" className="btn btn-link btn-sm p-0"
                          aria-expanded={modificaPromemoria} aria-controls="modifica-promemoria"
                          onClick={() => setModificaPromemoria((v) => !v)}>
                    {modificaPromemoria ? tr('editDone') : tr('edit')}
                  </button>
                )}
              </div>
              {elencoPromemoria.length === 0 ? (
                <div style={CAPTION}>{td('sidebar.noReminders')}</div>
              ) : (
                <ul className="list-unstyled mb-0 d-flex flex-column gap-2">
                  {elencoPromemoria.map((r) => {
                    const sent = r.sentCount > 0;
                    // «Non inviata» da solo non distingue «deve ancora partire»
                    // da «non partira' piu'»: lo stato viene dalle stesse
                    // regole del cron (lib/email/reminder-status). Parte solo
                    // il promemoria corrente, a chi era iscritto quando e'
                    // scattato; uno superato da un promemoria piu' vicino
                    // all'inizio, o scaduto gia' alla creazione, non parte piu'.
                    const inizio = new Date(event.startsAt);
                    const quando = reminderTriggerAt(inizio, r.offsetMinutes);
                    const stato =
                      adesso === null
                        ? null
                        : unsentReminderState(
                            { ...r, createdAt: new Date(r.createdAt) },
                            promemoria,
                            inizio,
                            new Date(adesso),
                            iscrittiIl,
                          );
                    return (
                      <li key={r.id} className="d-flex align-items-center gap-2"
                          style={{ fontSize: '0.85rem', color: C_INK }}>
                        <span aria-hidden="true"
                              style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                                       background: sent ? C_SUCCESS : '#CED4DA' }} />
                        {/* Il nome nella lingua di chi guarda: l'etichetta
                            del database e' quella scritta alla creazione. */}
                        <span className="flex-grow-1">
                          {(() => {
                            const chiave = reminderPresetKey(r.offsetMinutes);
                            return chiave ? tr(`presets.${chiave}`) : r.label;
                          })()}
                        </span>
                        <span style={{ color: C_MUTED, fontSize: '0.75rem' }}>
                          {sent
                            ? tr('sentStatus', { count: r.sentCount })
                            : stato === null
                              ? tr('notSent')
                              : stato === 'missed'
                                ? td('sidebar.reminderMissed')
                                : stato === 'soon'
                                  ? td('sidebar.reminderSoon')
                                  : td('sidebar.reminderScheduled', {
                                      when: format.dateTime(quando, {
                                        day: 'numeric',
                                        month: 'short',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      }),
                                    })}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {/* Sempre nella pagina finche' si puo' modificare (il pulsante lo
                  controlla), nascosto quando e' chiuso: un salvataggio in
                  corso finisce anche se lo si chiude. Cambiato lo stato
                  (avviato, archiviato) sparisce con il pulsante. */}
              {promemoriaModificabili && (
                <div id="modifica-promemoria" hidden={!modificaPromemoria}>
                  <EventRemindersEditor eventSlug={event.slug} moderatorToken={event.moderatorToken}
                                        startsAt={event.startsAt} reminders={elencoPromemoria}
                                        aperto={modificaPromemoria}
                                        onChange={setElencoPromemoria} />
                </div>
              )}
            </div>

            {/* Tags recap */}
            {event.tags.length > 0 && (
              <div className="p-4 mb-3" style={CARD}>
                <div className="mb-2" style={EYEBROW}>{td('sidebar.tags')}</div>
                <div className="d-flex flex-wrap gap-2">
                  {event.tags.map((tag) => (
                    <span key={tag.id} style={tagChipStyle(tag.color)}>
                      {getLocalized(tag.name, locale) || tag.slug}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Cambia i parametri dell'indirizzo senza ricaricare e senza una voce nuova
 * nella cronologia. Lo stato passato e' `null`: con quello corrente (che
 * porta il segno interno di Next) il router salterebbe la sincronizzazione,
 * `useSearchParams` resterebbe indietro e il primo `router.refresh()`
 * rimetterebbe l'indirizzo vecchio. Safari lancia un errore oltre cento
 * sostituzioni ravvicinate: l'indirizzo e' un di piu', la pagina va avanti.
 */
function aggiornaQuery(cambia: (params: URLSearchParams) => void) {
  const params = new URLSearchParams(window.location.search);
  cambia(params);
  const query = params.toString();
  try {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  } catch {
    // Limite del browser alle sostituzioni: resta l'indirizzo di prima.
  }
}

/** The summary of the event the wizard has just created. */
function CreatedSummary({
  published,
  publishFailed,
  unsaved,
  onPublish,
  publishing = false,
  onPeople,
  onClose,
}: {
  published: boolean;
  publishFailed: boolean;
  unsaved: CreationOutcome['unsaved'];
  /** In bozza: pubblicare da qui, senza cercare il pulsante. */
  onPublish?: () => void;
  publishing?: boolean;
  onPeople: () => void;
  onClose: () => void;
}) {
  const tc = useTranslations('admin.eventDetail.created');
  const tw = useTranslations('admin.wizard.resources');
  const mancanti = unsaved.map((k) => tw(k)).join(', ');
  // Una pubblicazione chiesta e fallita non e' una bozza voluta.
  const titolo = published ? tc('publishedTitle') : publishFailed ? tc('publishFailedTitle') : tc('draftTitle');
  const testo = published ? tc('publishedBody') : publishFailed ? tc('publishFailedBody') : tc('draftBody');
  return (
    <div
      className={`alert ${mancanti || (publishFailed && !published) ? 'alert-warning' : 'alert-success'} mb-4`}
      role="status"
    >
      <div className="d-flex align-items-start gap-3">
        <div className="flex-grow-1">
          <p className="fw-semibold mb-1">{titolo}</p>
          <p className="mb-2">{testo}</p>
          {mancanti && <p className="mb-2">{tc('unsaved', { items: mancanti })}</p>}
          <div className="d-flex flex-wrap gap-2 align-items-center">
            {onPublish && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onPublish} disabled={publishing}>
                {tc('publishNow')}
              </button>
            )}
            {/* Il link per chi partecipa si copia dal pulsante in cima alla
                pagina, subito sopra: qui sarebbe un doppione. */}
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={onPeople}>
              {tc('sendToSpeakers')}
            </button>
          </div>
        </div>
        <button type="button" className="btn-close" aria-label={tc('close')} onClick={onClose} />
      </div>
    </div>
  );
}
