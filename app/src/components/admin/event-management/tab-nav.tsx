// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import { useRef } from 'react';

import { C_PRIMARY, C_MUTED, type IconName, Svg, type TabId } from './shared';

export default function TabNav({
  active,
  onChange,
  t,
}: {
  active: TabId;
  onChange: (tab: TabId) => void;
  t: (key: string) => string;
}) {
  const tabs: { id: TabId; icon: IconName; key: string }[] = [
    { id: 'panoramica', icon: 'info', key: 'tabs.overview' },
    { id: 'persone', icon: 'user-group', key: 'tabs.people' },
    { id: 'contenuti', icon: 'folder', key: 'tabs.content' },
    { id: 'dopo', icon: 'video', key: 'tabs.afterEvent' },
    { id: 'statistiche', icon: 'chart', key: 'tabs.analytics' },
  ];
  // Da tastiera, come le schede del sistema: Tab entra sulla scheda attiva
  // ed esce verso il pannello, le frecce (e Inizio, Fine) spostano il fuoco
  // da una scheda all'altra, Invio o Spazio la aprono. Aprire a ogni freccia
  // caricherebbe (con le sue richieste) ogni scheda attraversata.
  const pulsanti = useRef(new Map<TabId, HTMLButtonElement>());
  const vaiA = (indice: number) => {
    const scheda = tabs[(indice + tabs.length) % tabs.length]!;
    pulsanti.current.get(scheda.id)?.focus();
  };
  return (
    // Su uno schermo stretto le schede scorrono invece di uscire dalla pagina.
    <ul
      className="nav nav-tabs mb-0 flex-nowrap event-tabs"
      role="tablist"
      aria-label={t('tabs.label')}
      style={{ borderBottom: 'none' }}
    >
      {tabs.map((tab, indice) => {
        const isActive = active === tab.id;
        return (
          <li key={tab.id} className="nav-item" role="presentation">
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              id={`event-tab-${tab.id}`}
              aria-controls="event-tabpanel"
              tabIndex={isActive ? 0 : -1}
              ref={(el) => {
                if (el) pulsanti.current.set(tab.id, el);
                else pulsanti.current.delete(tab.id);
              }}
              className="nav-link d-inline-flex align-items-center gap-2"
              onClick={() => onChange(tab.id)}
              onKeyDown={(e) => {
                // Con un modificatore e' una scorciatoia del browser
                // (Alt+freccia torna indietro): non la si tocca.
                if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
                const passo: Record<string, number> = {
                  ArrowRight: indice + 1,
                  ArrowLeft: indice - 1,
                  Home: 0,
                  End: tabs.length - 1,
                };
                if (!(e.key in passo)) return;
                e.preventDefault();
                vaiA(passo[e.key]!);
              }}
              style={{
                background: isActive ? '#fff' : 'transparent',
                color: isActive ? C_PRIMARY : C_MUTED,
                border: '1px solid #e8e8e8',
                borderBottom: isActive ? '1px solid #fff' : '1px solid #e8e8e8',
                borderTopLeftRadius: 6,
                borderTopRightRadius: 6,
                marginBottom: -1,
                fontWeight: isActive ? 600 : 500,
                fontSize: '0.88rem',
                padding: '10px 14px',
              }}
            >
              <Svg name={tab.icon} size={14} /> {t(tab.key)}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
