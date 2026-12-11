// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

'use client';

import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  type FormEvent,
} from 'react';
import { useFormatter, useTranslations, useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import {
  Button,
  Alert,
  Input,
  FormGroup,
  Card,
  CardBody,
} from 'design-react-kit';

import RecordingRemoval, { type RimozioneVista } from '@/components/privacy/recording-removal';
import RegistrationCancel from '@/components/privacy/registration-cancel';
import RegistrationEdit, { type DatiCorretti } from '@/components/privacy/registration-edit';
import RegistrationNickname from '@/components/privacy/registration-nickname';
import RegistrationConsents, {
  type ConsensiVista,
  type OffertaVista,
} from '@/components/privacy/registration-consents';
import RetainedConsentProofs, {
  type ProvaConservataVista,
} from '@/components/privacy/retained-consent-proofs';
import { Icon } from '@/components/ui/icon';
import { Link, percorso } from '@/i18n/navigation';
import type { PartecipantiNelVideo } from '@/lib/live/consent-rule';
import { localizedPath } from '@/lib/utils/localized-url';
import { getLocalized, type LocalizedField } from '@/lib/utils/locale';

interface ExportEventData {
  title: Record<string, string>;
  startsAt: string;
  endsAt: string;
  status: string;
}

interface ExportRegistration {
  id: string;
  consents: ConsensiVista;
  /** I consensi che si possono dare di nuovo da qui, con il loro testo. */
  consentOffer?: OffertaVista;
  displayName: string;
  /** Il nickname scelto per l'evento, se c'e'. */
  nickname?: string | null;
  /** L'evento accetta nickname nuovi: la pagina lo fa scegliere o cambiare. */
  nicknameEditable?: boolean;
  email: string | null;
  organization: string | null;
  organizationRole: string | null;
  organizationType: string | null;
  consentGiven: boolean;
  consentTimestamp: string;
  consentRecording: boolean | null;
  consentFutureCommunications: boolean;
  registeredAt: string;
  joinedAt: string | null;
  /** Se si puo' chiedere di non comparire nella registrazione dell'evento, e le richieste fatte. */
  recordingRemoval?: RimozioneVista;
}

interface ExportQuestion {
  text: string;
  status: string;
  createdAt: string;
}

interface ExportPollVote {
  question: string;
  optionIndex: number;
  createdAt: string;
}

interface ExportEntry {
  registration: ExportRegistration;
  event: ExportEventData;
  questions: ExportQuestion[];
  pollVotes: ExportPollVote[];
}

/** Un ruolo nominale in un evento (organizzatore, moderatore, relatore). */
interface ExportGrant {
  name: string;
  role: 'organizer' | 'moderator' | 'speaker';
  organization: string | null;
  shownOnPublicPage: boolean;
  /** La foto caricata dallo staff dell'evento, come data URL. */
  photo?: string | null;
  createdAt: string;
  revokedAt: string | null;
  event: { title: Record<string, string>; startsAt: string };
}

/** Un consenso dato entrando in sala con un ruolo nell'evento. */
interface ExportRoomProof {
  eventId: string;
  kind: 'recording' | 'transcription' | 'publication';
  role: 'registrant' | 'guest' | 'host';
  name: string | null;
  /** Present on the rows in force: withdrawn with it from here. */
  roomProofId?: string;
  givenAt: string;
  withdrawnAt: string | null;
  superseded: boolean;
  event: { title: Record<string, string>; startsAt: string };
}

/** La voce di rubrica: dura oltre le iscrizioni, e arriva a parte. */
interface ExportAddressBook {
  name: string | null;
  email: string | null;
  organization: string | null;
  optedIn: boolean;
  optedOutAt: string | null;
  expiresAt: string | null;
  /** Vale per la pagina di uscita dalla rubrica. */
  optOutToken: string | null;
}

const GRANT_ROLE_KEY = {
  organizer: 'grantRoleOrganizer',
  moderator: 'grantRoleModerator',
  speaker: 'grantRoleSpeaker',
} as const;

export default function MyDataPage() {
  const t = useTranslations('gdpr.export');
  const tCancellazione = useTranslations('gdpr.erasure');
  const tConsensi = useTranslations('live.consents');
  const locale = useLocale();
  const searchParams = useSearchParams();

  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [results, setResults] = useState<ExportEntry[] | null>(null);
  // La foto profilo e' dell'indirizzo, non di un'iscrizione: arriva a parte.
  const [photo, setPhoto] = useState<{ uploadedAt: string; dataUrl: string } | null>(null);
  // I ruoli negli eventi: anche chi non si è mai iscritto può averne.
  const [grants, setGrants] = useState<ExportGrant[]>([]);
  const [proveInSala, setProveInSala] = useState<ExportRoomProof[]>([]);
  // Asking to be taken out of a recording, for the events of those proofs.
  const [rimozioniSala, setRimozioniSala] = useState<Array<RimozioneVista & { eventId: string }>>(
    []
  );
  const [rubrica, setRubrica] = useState<ExportAddressBook | null>(null);
  // Le prove restate dopo la cancellazione delle iscrizioni.
  const [prove, setProve] = useState<ProvaConservataVista[]>([]);
  // Il token per ritirare un consenso: lo consegna la lettura dei dati.
  const [tokenConsensi, setTokenConsensi] = useState<string | null>(null);
  const [partecipanti, setPartecipanti] = useState<PartecipantiNelVideo>('solo-voce');
  const [comunicazioniRitirateIl, setComunicazioniRitirateIl] = useState<string | null>(null);
  const [rubricaConfermata, setRubricaConfermata] = useState(false);
  // Le iscrizioni cancellate da qui, con le prove rimaste senza nome: la scheda
  // resta per dirlo, senza piu' dati.
  const [cancellate, setCancellate] = useState<Map<string, number>>(new Map());
  const format = useFormatter();

  // When the user lands here via the signed link emailed to them, the
  // URL carries ?t=<token>. We then fetch the data directly.
  const token = searchParams.get('t');
  // Read again after a room proof is withdrawn: what it ended is the server's.
  const [lettura, setLettura] = useState(0);
  const rileggi = useCallback(() => setLettura((n) => n + 1), []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    // A re-read after a withdrawal that fails (the export's rate limit, the
    // network) keeps what the page shows: the withdrawal itself succeeded.
    const prima = lettura === 0;
    (async () => {
      if (prima) {
        setLoading(true);
        setError('');
        setComunicazioniRitirateIl(null);
        setRubricaConfermata(false);
      }
      try {
        const res = await fetch(
          `/api/gdpr/export?t=${encodeURIComponent(token)}`,
          { cache: 'no-store' },
        );
        if (cancelled) return;
        if (!res.ok && !prima) return;
        if (res.status === 429) {
          setError(t('rateLimited'));
          return;
        }
        if (res.status === 400 || res.status === 401) {
          setError(t('linkInvalid'));
          return;
        }
        if (!res.ok) {
          setError(t('error'));
          return;
        }
        const json = await res.json();
        setResults(json.data);
        setPhoto(json.profilePhoto ?? null);
        setGrants(Array.isArray(json.grants) ? json.grants : []);
        setProveInSala(Array.isArray(json.roomConsentProofs) ? json.roomConsentProofs : []);
        setRimozioniSala(Array.isArray(json.roomRecordingRemoval) ? json.roomRecordingRemoval : []);
        setRubrica(json.addressBook ?? null);
        setProve(Array.isArray(json.retainedConsentProofs) ? json.retainedConsentProofs : []);
        setTokenConsensi(typeof json.consentsToken === 'string' ? json.consentsToken : null);
        if (json.participantsInVideo) setPartecipanti(json.participantsInVideo);
      } catch {
        if (!cancelled && prima) setError(t('error'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, t, lettura]);
  // One array per reading: the component keeps a withdrawal it marked until
  // the next reading.
  const proveInSalaViste = useMemo(
    () =>
      proveInSala.map((p) => ({
        id: p.roomProofId ?? null,
        eventId: p.eventId,
        kind: p.kind,
        role: p.role,
        name: p.name,
        superseded: p.superseded,
        givenAt: p.givenAt,
        withdrawnAt: p.withdrawnAt,
        event: p.event,
      })),
    [proveInSala],
  );

  // Una correzione si vede subito: sull'iscrizione, o su tutte quelle
  // dell'indirizzo e sulla voce di rubrica.
  const corretta = useCallback((registrationId: string, dati: DatiCorretti) => {
    const nuovi = { displayName: dati.displayName, organization: dati.organization };
    setResults((prima) =>
      prima
        ? prima.map((e) =>
            dati.scope === 'address' || e.registration.id === registrationId
              ? { ...e, registration: { ...e.registration, ...nuovi } }
              : e
          )
        : prima
    );
    if (dati.scope === 'address') {
      setRubrica((prima) =>
        prima?.optedIn ? { ...prima, name: dati.displayName, organization: dati.organization } : prima
      );
    }
  }, []);

  // Il nickname cambiato o tolto si vede subito nei dati dell'iscrizione.
  const nicknameCambiato = useCallback((registrationId: string, nickname: string | null) => {
    setResults((prima) =>
      prima
        ? prima.map((e) =>
            e.registration.id === registrationId
              ? { ...e, registration: { ...e.registration, nickname } }
              : e
          )
        : prima
    );
  }, []);

  // La conferma di una spunta in attesa, o le comunicazioni ridate, riportano
  // l'indirizzo in rubrica: la voce mostrata sopra non dice piu' che ne e' uscito.
  const rientroInRubrica = useCallback(() => {
    setRubricaConfermata(true);
    setRubrica((prima) => (prima ? { ...prima, optedIn: true, optedOutAt: null } : prima));
  }, []);

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setError('');
      setSubmitted(false);

      if (!email.trim() || !email.includes('@')) {
        setError(t('emailInvalid'));
        return;
      }

      setLoading(true);
      try {
        const res = await fetch('/api/gdpr/export/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim(), locale }),
        });
        if (res.status === 429) {
          setError(t('rateLimited'));
          return;
        }
        if (!res.ok) {
          setError(t('error'));
          return;
        }
        setSubmitted(true);
      } catch {
        setError(t('error'));
      } finally {
        setLoading(false);
      }
    },
    [email, locale, t],
  );

  return (
    <div className="container py-5">
      <div className="row justify-content-center">
        <div className="col-lg-8">
          <h1 className="mb-2">{t('title')}</h1>
          <p className="lead text-muted mb-4">{t('subtitle')}</p>

          {/* ── Step 1 form (only when no token in URL) ── */}
          {!token && (
            <>
            <Card className="shadow-sm border-0 mb-4" style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}>
              <CardBody className="p-4">
                {submitted ? (
                  <Alert color="success" className="mb-0">
                    <h2 className="h5 mb-2">{t('requestSubmittedTitle')}</h2>
                    <p className="mb-0">{t('requestSubmittedBody')}</p>
                  </Alert>
                ) : (
                  <form onSubmit={handleSubmit}>
                    {error && (
                      <Alert color="danger" className="mb-3">
                        {error}
                      </Alert>
                    )}
                    <FormGroup className="mb-3">
                      <Input
                        type="email"
                        id="gdpr-email"
                        label={t('emailLabel')}
                        placeholder={t('emailPlaceholder')}
                        value={email}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setEmail(e.target.value)
                        }
                        required
                      />
                    </FormGroup>
                    <Button color="primary" type="submit" disabled={loading}>
                      {loading ? t('loading') : t('submit')}
                    </Button>
                  </form>
                )}
              </CardBody>
            </Card>

            {/* GDPR Art. 17 — erasure CTA. Routes to the dedicated
                request page; the email link then lands on
                /privacy/my-data/erasure to confirm. */}
            <Card className="shadow-sm border-0 mb-4" style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}>
              <CardBody className="p-4">
                <h2 className="h5 mb-2">{t('erasureCtaTitle')}</h2>
                <p className="text-muted mb-3" style={{ fontSize: '0.95rem' }}>
                  {t('erasureCtaBody')}
                </p>
                <Link
                  className="btn btn-outline-danger"
                  href={percorso('/privacy/my-data/erasure')}
                >
                  {t('erasureCtaButton')}
                </Link>
              </CardBody>
            </Card>
            </>
          )}

          {/* ── Step 2 results (signed link landing) ── */}
          {token && loading && (
            <Alert color="info">
              <Icon icon="it-info-circle" className="me-2" />
              {t('loading')}
            </Alert>
          )}
          {token && error && (
            <Alert color="danger">
              {error}
              <div className="mt-3">
                <Button color="primary" outline href={localizedPath('/privacy/my-data', locale)}>
                  {t('requestNew')}
                </Button>
              </div>
            </Alert>
          )}

          {photo && (
            <Card className="shadow-sm border-0 mb-3" style={{ borderRadius: 8 }}>
              <CardBody className="p-4 d-flex gap-3 align-items-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.dataUrl}
                  alt={t('photoTitle')}
                  width={72}
                  height={72}
                  style={{ borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                />
                <div>
                  <h2 className="h5 mb-1">{t('photoTitle')}</h2>
                  <p className="mb-0 text-muted" style={{ fontSize: '0.9rem' }}>
                    {t('photoBody', {
                      date: format.dateTime(new Date(photo.uploadedAt), { dateStyle: 'long' }),
                    })}
                  </p>
                </div>
              </CardBody>
            </Card>
          )}

          {grants.length > 0 && (
            <Card className="shadow-sm border-0 mb-4" style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}>
              <CardBody className="p-4">
                <h2 className="h5 mb-1">{t('grantsTitle')}</h2>
                <p className="text-muted mb-3" style={{ fontSize: '0.9rem' }}>
                  {t('grantsIntro')}
                </p>
                <ul className="list-unstyled mb-0">
                  {grants.map((g, i) => (
                    <li key={i} className="mb-3 d-flex gap-3" style={{ fontSize: '0.9rem' }}>
                      {g.photo && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={g.photo}
                          alt={t('grantPhoto')}
                          width={48}
                          height={48}
                          style={{ borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                        />
                      )}
                      <div>
                        <div className="fw-semibold">
                          {getLocalized(g.event.title as LocalizedField, locale)}
                        </div>
                        <div>
                          {t(GRANT_ROLE_KEY[g.role])} · {g.name}
                          {g.organization ? ` · ${g.organization}` : ''}
                        </div>
                        <div className="text-muted">
                          {t('grantSince', {
                            date: format.dateTime(new Date(g.createdAt), { dateStyle: 'long' }),
                          })}
                          {g.shownOnPublicPage && <> · {t('grantPublic')}</>}
                          {g.revokedAt && (
                            <>
                              {' · '}
                              {t('grantRevoked', {
                                date: format.dateTime(new Date(g.revokedAt), { dateStyle: 'long' }),
                              })}
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}

          {proveInSala.length > 0 && tokenConsensi && (
            <RetainedConsentProofs
              variante="sala"
              token={tokenConsensi}
              onRitirata={rileggi}
              prove={proveInSalaViste}
            />
          )}
          {tokenConsensi &&
            rimozioniSala
              .filter((r) => r.available || r.requests.length > 0)
              .map((r) => {
                const evento = proveInSala.find((p) => p.eventId === r.eventId)?.event;
                // A new reading with other requests starts the section again.
                return (
                  <Card
                    key={`${r.eventId}:${r.requests.map((q) => q.status).join(',')}`}
                    className="shadow-sm border-0 mb-4"
                    style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}
                  >
                    <CardBody className="p-4">
                      {evento && (
                        <h2 className="h5 mb-2">
                          {getLocalized(evento.title as LocalizedField, locale)}
                        </h2>
                      )}
                      <RecordingRemoval token={tokenConsensi} eventId={r.eventId} rimozione={r} />
                    </CardBody>
                  </Card>
                );
              })}
          {proveInSala.length > 0 && !tokenConsensi && (
            <Card className="shadow-sm border-0 mb-4" style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}>
              <CardBody className="p-4">
                <h2 className="h5 mb-1">{t('roomProofsTitle')}</h2>
                <p className="text-muted mb-3" style={{ fontSize: '0.9rem' }}>
                  {t('roomProofsIntro')}
                </p>
                <ul className="list-unstyled mb-0" style={{ fontSize: '0.9rem' }}>
                  {proveInSala.map((p, i) => (
                    <li key={i} className="mb-3">
                      <div className="fw-semibold">
                        {getLocalized(p.event.title as LocalizedField, locale)}
                      </div>
                      <div>{tConsensi(`${p.kind}.title`)}</div>
                      <div className="text-muted">
                        {t('proofGivenOn', {
                          date: format.dateTime(new Date(p.givenAt), { dateStyle: 'long' }),
                        })}
                        {p.withdrawnAt && (
                          <>
                            {' · '}
                            {t('consentWithdrawnOn', {
                              date: format.dateTime(new Date(p.withdrawnAt), { dateStyle: 'long' }),
                            })}
                          </>
                        )}
                        {p.superseded && <> · {t('proofSuperseded')}</>}
                      </div>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}

          {rubrica && (
            <Card className="shadow-sm border-0 mb-4" style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}>
              <CardBody className="p-4">
                <h2 className="h5 mb-1">{t('addressBookTitle')}</h2>
                {rubrica.expiresAt && (
                  <p className="text-muted mb-3" style={{ fontSize: '0.9rem' }}>
                    {t('addressBookIntro', {
                      date: format.dateTime(new Date(rubrica.expiresAt), { dateStyle: 'long' }),
                    })}
                  </p>
                )}
                <dl className="row mb-3" style={{ fontSize: '0.9rem' }}>
                  <dt className="col-sm-4">{t('fieldName')}</dt>
                  <dd className="col-sm-8">{rubrica.name ?? '—'}</dd>
                  <dt className="col-sm-4">{t('fieldEmail')}</dt>
                  <dd className="col-sm-8">{rubrica.email ?? '—'}</dd>
                  {rubrica.organization && (
                    <>
                      <dt className="col-sm-4">{t('fieldOrganization')}</dt>
                      <dd className="col-sm-8">{rubrica.organization}</dd>
                    </>
                  )}
                </dl>
                {!rubrica.optedIn && rubrica.optedOutAt && (
                  <p className="text-muted mb-0" style={{ fontSize: '0.9rem' }}>
                    {t('consentWithdrawnOn', {
                      date: format.dateTime(new Date(rubrica.optedOutAt), { dateStyle: 'long' }),
                    })}
                  </p>
                )}
                {rubrica.optOutToken && (
                  <Link
                    className="btn btn-outline-primary btn-sm"
                    href={percorso(
                      `/rubrica/opt-out?token=${encodeURIComponent(rubrica.optOutToken)}`,
                    )}
                  >
                    {t('addressBookOptOut')}
                  </Link>
                )}
              </CardBody>
            </Card>
          )}

          {prove.length > 0 && tokenConsensi && (
            <RetainedConsentProofs token={tokenConsensi} prove={prove} />
          )}

          {results !== null &&
            results.length === 0 &&
            !photo &&
            grants.length === 0 &&
            proveInSala.length === 0 &&
            !rubrica &&
            prove.length === 0 && (
              <Alert color="info">
                <Icon icon="it-info-circle" className="me-2" />
                {t('noData')}
              </Alert>
            )}

          {results !== null && results.length > 0 && (
            <div>
              <h2 className="h4 mb-3">{t('results')}</h2>
              <p className="text-muted mb-4" style={{ fontSize: '0.9rem' }}>
                {t('resultsDescription', { count: results.length })}
              </p>

              {results.map((entry) =>
                cancellate.has(entry.registration.id) ? (
                  <Card
                    key={entry.registration.id}
                    className="shadow-sm border-0 mb-3"
                    style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}
                  >
                    <CardBody className="p-4">
                      <h3 className="h5 mb-3">
                        {getLocalized(entry.event.title as LocalizedField, locale)}
                      </h3>
                      <Alert color="success" className="mb-0" role="status">
                        <p className="mb-0">{t('cancelDone')}</p>
                        {(cancellate.get(entry.registration.id) ?? 0) > 0 && (
                          <p className="mb-0 mt-2">
                            {tCancellazione('doneProofs', {
                              count: cancellate.get(entry.registration.id) ?? 0,
                            })}
                          </p>
                        )}
                      </Alert>
                    </CardBody>
                  </Card>
                ) : (
                <Card
                  key={entry.registration.id}
                  className="shadow-sm border-0 mb-3"
                  style={{ borderRadius: 8, border: '1px solid #e8e8e8' }}
                >
                  <CardBody className="p-4">
                    <h3 className="h5 mb-3">
                      {getLocalized(entry.event.title as LocalizedField, locale)}
                    </h3>

                    {/* Registration data */}
                    <h4 className="h6 text-secondary mb-2">{t('registrationData')}</h4>
                    <dl className="row mb-3" style={{ fontSize: '0.9rem' }}>
                      <dt className="col-sm-4">{t('fieldName')}</dt>
                      <dd className="col-sm-8">{entry.registration.displayName}</dd>
                      {entry.registration.nickname && (
                        <>
                          <dt className="col-sm-4">{t('fieldNickname')}</dt>
                          <dd className="col-sm-8">{entry.registration.nickname}</dd>
                        </>
                      )}
                      <dt className="col-sm-4">{t('fieldEmail')}</dt>
                      <dd className="col-sm-8">{entry.registration.email ?? '—'}</dd>
                      {entry.registration.organization && (
                        <>
                          <dt className="col-sm-4">{t('fieldOrganization')}</dt>
                          <dd className="col-sm-8">{entry.registration.organization}</dd>
                        </>
                      )}
                      <dt className="col-sm-4">{t('fieldRegisteredAt')}</dt>
                      <dd className="col-sm-8">
                        {new Date(entry.registration.registeredAt).toLocaleString()}
                      </dd>
                      <dt className="col-sm-4">{t('fieldConsent')}</dt>
                      <dd className="col-sm-8">
                        {entry.registration.consentGiven ? '✓' : '✗'}
                        {' — '}
                        {new Date(entry.registration.consentTimestamp).toLocaleString()}
                      </dd>
                    </dl>

                    {tokenConsensi && (
                      <RegistrationEdit
                        token={tokenConsensi}
                        registrationId={entry.registration.id}
                        displayName={entry.registration.displayName}
                        organization={entry.registration.organization}
                        quanteIscrizioni={results.length - cancellate.size}
                        locale={locale}
                        onCorretta={(dati) => corretta(entry.registration.id, dati)}
                      />
                    )}

                    {tokenConsensi && (
                      <RegistrationNickname
                        token={tokenConsensi}
                        registrationId={entry.registration.id}
                        nickname={entry.registration.nickname ?? null}
                        modificabile={!!entry.registration.nicknameEditable}
                        locale={locale}
                        onCambiato={(n) => nicknameCambiato(entry.registration.id, n)}
                      />
                    )}

                    {tokenConsensi && (
                      <RegistrationConsents
                        token={tokenConsensi}
                        registrationId={entry.registration.id}
                        consensi={entry.registration.consents}
                        partecipanti={partecipanti}
                        comunicazioniRitirateIl={comunicazioniRitirateIl}
                        onComunicazioniRitirate={setComunicazioniRitirateIl}
                        rubricaConfermata={rubricaConfermata}
                        onRubricaConfermata={rientroInRubrica}
                        offerta={entry.registration.consentOffer ?? null}
                        locale={locale}
                      />
                    )}

                    {tokenConsensi && entry.registration.recordingRemoval && (
                      <RecordingRemoval
                        token={tokenConsensi}
                        registrationId={entry.registration.id}
                        rimozione={entry.registration.recordingRemoval}
                      />
                    )}

                    {/* Questions */}
                    {entry.questions.length > 0 && (
                      <>
                        <h4 className="h6 text-secondary mb-2">
                          {t('questionsTitle')} ({entry.questions.length})
                        </h4>
                        <ul className="list-unstyled mb-3" style={{ fontSize: '0.9rem' }}>
                          {entry.questions.map((q, qi) => (
                            <li key={qi} className="mb-1 ps-2 border-start border-2">
                              <span>{q.text}</span>
                              <span className="text-muted ms-2">({q.status})</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}

                    {/* Poll votes */}
                    {entry.pollVotes.length > 0 && (
                      <>
                        <h4 className="h6 text-secondary mb-2">
                          {t('pollVotesTitle')} ({entry.pollVotes.length})
                        </h4>
                        <ul className="list-unstyled mb-0" style={{ fontSize: '0.9rem' }}>
                          {entry.pollVotes.map((v, vi) => (
                            <li key={vi} className="mb-1 ps-2 border-start border-2">
                              <span className="fw-semibold">{v.question}</span>
                              <span className="text-muted ms-2">
                                — {t('optionLabel')} {v.optionIndex + 1}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}

                    {tokenConsensi && (
                      <div className="mt-3">
                        <RegistrationCancel
                          token={tokenConsensi}
                          registrationId={entry.registration.id}
                          locale={locale}
                          onCancellata={(prove) =>
                            setCancellate((prima) =>
                              new Map(prima).set(entry.registration.id, prove)
                            )
                          }
                        />
                      </div>
                    )}
                  </CardBody>
                </Card>
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
