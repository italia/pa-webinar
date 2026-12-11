{{- /* SPDX-License-Identifier: EUPL-1.2 */ -}}
{{- /* SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale */ -}}

{{/*
Chart name, truncated to 63 chars (Kubernetes label limit).
*/}}
{{- define "pa-webinar.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Fully qualified app name.
If a fullnameOverride is set, use it. Otherwise compose from release + chart name.
Truncated to 63 chars.
*/}}
{{- define "pa-webinar.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Chart label value: "name-version"
*/}}
{{- define "pa-webinar.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels applied to every resource.
*/}}
{{- define "pa-webinar.labels" -}}
helm.sh/chart: {{ include "pa-webinar.chart" . }}
{{ include "pa-webinar.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels — used by Deployment matchLabels and Service selector.
*/}}
{{- define "pa-webinar.selectorLabels" -}}
app.kubernetes.io/name: {{ include "pa-webinar.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Etichette dei pod della copia del database (CronJob backup e backup-tools):
diverse da selectorLabels, cosi' il PodDisruptionBudget, lo spread e la
NetworkPolicy del portale non li contano fra i pod dell'applicazione.
*/}}
{{- define "pa-webinar.backupSelectorLabels" -}}
app.kubernetes.io/name: {{ include "pa-webinar.name" . }}-backup
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: backup
{{- end }}

{{/*
ServiceAccount name.
*/}}
{{- define "pa-webinar.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "pa-webinar.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
An image reference with its digest, when one is given: "reference@digest".
A digest of the wrong form stops the render rather than a pull at deploy.
Use: include "pa-webinar.withDigest" (list "<repository:tag>" "<digest>" "<values key>")
*/}}
{{- define "pa-webinar.withDigest" -}}
{{- $ref := index . 0 -}}
{{- $digest := index . 1 -}}
{{- if $digest -}}
{{- if not (regexMatch "^sha256:[a-f0-9]{64}$" $digest) -}}
{{- fail (printf "%s must be sha256: followed by 64 lowercase hex digits, not %q" (index . 2) $digest) -}}
{{- end -}}
{{- printf "%s@%s" $ref $digest -}}
{{- else -}}
{{- $ref -}}
{{- end -}}
{{- end }}

{{/*
Container image reference: "repository:tag", or "repository:tag@digest"
with app.image.digest. Defaults tag to Chart.appVersion if not set.
*/}}
{{- define "pa-webinar.image" -}}
{{- $tag := default .Chart.AppVersion .Values.app.image.tag -}}
{{- include "pa-webinar.withDigest" (list (printf "%s:%s" .Values.app.image.repository $tag) .Values.app.image.digest "app.image.digest") -}}
{{- end }}

{{/*
Immagine di un componente ausiliario (recorder, recorder-controller,
postprod-worker): il valore esplicito se c'è, altrimenti il repository
dell'app con il suffisso del componente e lo STESSO tag dell'app. Così una
release installa i componenti della stessa release, e chi usa `:dev` per
l'app (ambiente di test) prende i `:dev` anche per questi.
Uso: include "pa-webinar.auxImage" (list . .Values.recorder.image "recorder")
*/}}
{{- define "pa-webinar.auxImage" -}}
{{- $root := index . 0 -}}
{{- $value := index . 1 -}}
{{- $name := index . 2 -}}
{{- if $value -}}
{{- $value -}}
{{- else -}}
{{- printf "%s-%s:%s" $root.Values.app.image.repository $name (default $root.Chart.AppVersion $root.Values.app.image.tag) -}}
{{- end -}}
{{- end }}

{{/*
Migration container image reference: "repository:tag-migrate"
Uses the builder-stage image that includes npm/prisma CLI.
Defaults tag to Chart.appVersion + "-migrate" if not set.
*/}}
{{- define "pa-webinar.migrationImage" -}}
{{- $tag := .Values.app.migration.image.tag -}}
{{- if not $tag -}}
{{/*
  Stesso nome dell'immagine dell'applicazione con il suffisso: il rilascio
  pubblica il tag in questa forma. Storicamente pubblicava soltanto la forma
  con la `v` iniziale del tag git, e per quelle versioni il valore predefinito
  non si risolve: passa `app.migration.image.tag` esplicitamente, come fa la
  procedura di aggiornamento. Il nome calcolato qui non è mai cambiato, e non
  deve cambiare: c'è chi ha specchiato l'immagine nel proprio registro con
  questo nome.
*/}}
{{- $tag = printf "%s-migrate" (default .Chart.AppVersion .Values.app.image.tag) -}}
{{- end -}}
{{- include "pa-webinar.withDigest" (list (printf "%s:%s" .Values.app.migration.image.repository $tag) .Values.app.migration.image.digest "app.migration.image.digest") -}}
{{- end }}

{{/*
Nomi pubblici dell'installazione (site.portalHost, site.conferenceHost).

I valori di esempio di values.yaml contano come non scritti: chi valorizza
`site.*` non deve anche ripulire le chiavi che il chart porta con sé.
Restituisce "true" se il valore passato è uno di quei segnaposto.
*/}}
{{- define "pa-webinar.segnaposto" -}}
{{- if has (trimSuffix "/" (toString .)) (list "videocall.example.com" "jitsi.videocall.example.com" "https://videocall.example.com" "https://jitsi.videocall.example.com") -}}
true
{{- end -}}
{{- end }}

{{/* Il nome del portale da site.portalHost, o niente. */}}
{{- define "pa-webinar.sitePortalHost" -}}
{{- trim (toString (dig "portalHost" "" (.Values.site | default dict) | default "")) -}}
{{- end }}

{{/* Il nome della conferenza da site.conferenceHost, o niente. */}}
{{- define "pa-webinar.siteConferenceHost" -}}
{{- trim (toString (dig "conferenceHost" "" (.Values.site | default dict) | default "")) -}}
{{- end }}

{{/*
L'indirizzo del portale per l'applicazione (NEXT_PUBLIC_APP_URL): da
site.portalHost se valorizzato, altrimenti quello scritto in app.env.
*/}}
{{- define "pa-webinar.appUrl" -}}
{{- $sito := include "pa-webinar.sitePortalHost" . -}}
{{- if $sito -}}
{{- printf "https://%s" $sito -}}
{{- else -}}
{{- toString (index (.Values.app.env | default dict) "NEXT_PUBLIC_APP_URL" | default "") -}}
{{- end -}}
{{- end }}

{{/*
Il dominio della conferenza per l'applicazione (NEXT_PUBLIC_JITSI_DOMAIN): da
site.conferenceHost se valorizzato, altrimenti quello scritto in app.env.
*/}}
{{- define "pa-webinar.jitsiDomain" -}}
{{- $sito := include "pa-webinar.siteConferenceHost" . -}}
{{- if $sito -}}
{{- $sito -}}
{{- else -}}
{{- toString (index (.Values.app.env | default dict) "NEXT_PUBLIC_JITSI_DOMAIN" | default "") -}}
{{- end -}}
{{- end }}

{{/*
Il nome della conferenza per l'Ingress reso da questo chart: site.
conferenceHost, altrimenti NEXT_PUBLIC_JITSI_DOMAIN. Il valore di esempio
resta tale, come per le altre chiavi: le note dopo l'installazione lo
segnalano.
*/}}
{{- define "pa-webinar.conferenceHost" -}}
{{- include "pa-webinar.jitsiDomain" . -}}
{{- end }}

{{/*
Il nome del portale da mostrare nelle note: site.portalHost, altrimenti il
primo host dell'Ingress, altrimenti niente.
*/}}
{{- define "pa-webinar.portalHost" -}}
{{- $sito := include "pa-webinar.sitePortalHost" . -}}
{{- if $sito -}}
{{- $sito -}}
{{- else -}}
{{- $primo := first (.Values.ingress.hosts | default list) | default dict -}}
{{- toString (dig "host" "" $primo | default "") -}}
{{- end -}}
{{- end }}

{{/*
Le annotazioni di un Ingress reso da questo chart: le chiavi a null si
tolgono, e con una classe di un controller che non è ingress-nginx
(`ingress.nonNginxClassNames`) si tolgono anche quelle `nginx.ingress.
kubernetes.io/*`, che quel controller ignorerebbe senza avviso.
Argomenti: dict "annotazioni" (la mappa) "classe" (la classe) "root".
Restituisce la mappa in YAML, vuota se non resta niente.
*/}}
{{- define "pa-webinar.ingressAnnotations" -}}
{{- $altro := has (toString (.classe | default "")) (.root.Values.ingress.nonNginxClassNames | default list) -}}
{{- $esito := dict -}}
{{- range $chiave, $valore := (.annotazioni | default dict) -}}
{{- if not (or (kindIs "invalid" $valore) (and $altro (hasPrefix "nginx.ingress.kubernetes.io/" $chiave))) -}}
{{- $_ := set $esito $chiave $valore -}}
{{- end -}}
{{- end -}}
{{- if $esito -}}
{{- toYaml $esito -}}
{{- end -}}
{{- end }}

{{/*
App URL for CronJob curl commands.
Points to the in-cluster Service.
*/}}
{{- define "pa-webinar.internalUrl" -}}
{{- printf "http://%s:%v" (include "pa-webinar.fullname" .) .Values.service.port -}}
{{- end }}

{{/*
Secret name — resolves the name of the Kubernetes Secret used by all resources.
Uses secrets.existingSecretName (new) with fallback to app.existingSecret (legacy).
*/}}
{{- define "pa-webinar.secretName" -}}
{{- .Values.secrets.existingSecretName | default .Values.app.existingSecret | default "videocall-secrets" -}}
{{- end }}

{{/*
Nome del Secret con le password dei datastore in cluster.
Tenuto distinto da quello dell'applicazione perché il sottochart PostgreSQL
monta per intero, come file dentro il container del database, il Secret da cui
legge la propria password.

Vuoto = stesso Secret dell'applicazione, che è il comportamento delle
installazioni esistenti: cambiarlo d'ufficio le manderebbe a cercare un Secret
che nessuno ha creato. La separazione si sceglie, valorizzando il campo.
*/}}
{{- define "pa-webinar.datastoreSecretName" -}}
{{- .Values.secrets.datastoreSecretName | default (include "pa-webinar.secretName" .) -}}
{{- end }}

{{/*
Nome del Service di un sottochart Bitnami, riprodotto come lo calcola lui
(`common.names.fullname`), override compresi.

Serve perche' l'indirizzo con cui l'applicazione raggiunge banca dati e Redis
lo compone questo chart: scriverlo a mano funziona solo finche' nessuno usa
`nameOverride` o `fullnameOverride`, e un host sbagliato non e' un errore di
resa ne' di apply — e' un pod che non parte, senza che niente dica quale
valore e' stato calcolato.

Attenzione ai default: i sottocharts dichiarano `nameOverride` con valore
vuoto, quindi la chiave ESISTE e il terzo argomento di `dig` non scatta mai.
Va usato `default`.

Argomenti: dict "nome" (il nome del chart) "valori" (i suoi valori) "release"
(il nome della release).
*/}}
{{- define "pa-webinar.subchartFullname" -}}
{{- $valori := .valori | default dict -}}
{{- $override := dig "fullnameOverride" "" $valori -}}
{{- if $override -}}
{{- $override | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $nome := default .nome (dig "nameOverride" "" $valori) -}}
{{- $rel := regexReplaceAll "(-?[^a-z\\d\\-])+-?" (lower .release) "-" -}}
{{- ternary $rel (printf "%s-%s" $rel $nome) (contains $nome $rel) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end }}

{{/*
Un pod ucciso da una disruption volontaria (drain di un nodo, eviction,
prelazione di una VM spot) non e` un fallimento del job: il lavoro non e`
stato svolto male, e` stato interrotto dall'infrastruttura. Senza questa
regola quel pod consuma il backoffLimit, il Job viene marcato Failed e
KubeJobFailed resta acceso per tutto il ttlSecondsAfterFinished.
L'aggiornamento automatico dell'immagine dei nodi ne produce una raffica a
ogni giro. I fallimenti veri (exit code non zero, deadline superata)
continuano a contare come prima.
Richiede restartPolicy: Never sul pod template.

`status` e` obbligatorio dentro `onPodConditions`: senza, il server API
rifiuta il CronJob ("Required value: valid values: [False True Unknown]"). La
resa e la validazione lato client non se ne accorgono — e` una regola che
conosce solo il server, ed e` il motivo per cui il gate del chart fa anche
`kubectl apply --dry-run=server`.
*/}}
{{- define "pa-webinar.disruptionTolerantFailurePolicy" -}}
podFailurePolicy:
  rules:
    - action: Ignore
      onPodConditions:
        - type: DisruptionTarget
          status: "True"
{{- end }}

{{/*
Versione dell'API di External Secrets Operator per SecretStore ed ExternalSecret.

`secrets.external.apiVersion` la impone. Vuoto = quella che il cluster serve:
`v1` dove c'e' (l'operatore la introduce con la 0.16 e le versioni successive
smettono di servire `v1beta1`), `v1beta1` solo dove il cluster serve soltanto
quella. Senza un cluster da interrogare (`helm template`) vale `v1`.
*/}}
{{- define "pa-webinar.externalSecretsApiVersion" -}}
{{- $scelta := dig "apiVersion" "" (.Values.secrets.external | default dict) -}}
{{- if $scelta -}}
{{- $scelta -}}
{{- else if .Capabilities.APIVersions.Has "external-secrets.io/v1/ExternalSecret" -}}
external-secrets.io/v1
{{- else if .Capabilities.APIVersions.Has "external-secrets.io/v1beta1/ExternalSecret" -}}
external-secrets.io/v1beta1
{{- else -}}
external-secrets.io/v1
{{- end -}}
{{- end }}

{{/*
Il Service del sottochart espone l'API REST del bridge (porta 8080, dove
risponde /colibri/stats)?

Il sottochart rende un Service per il bridge solo senza hostPort e senza
hostNetwork, e la porta 8080 solo se la si aggiunge in `jvb.service.extraPorts`.
Restituisce "true" oppure niente.
*/}}
{{- define "pa-webinar.jvbRestFromSubchart" -}}
{{- $jvb := dig "jvb" dict (index .Values "jitsi-meet" | default dict) | default dict -}}
{{- $svc := dig "service" dict $jvb | default dict -}}
{{- $porta := false -}}
{{- range (dig "extraPorts" list $svc | default list) -}}
{{- if and (kindIs "map" .) (eq (toString (index . "port" | default "")) "8080") -}}
{{- $porta = true -}}
{{- end -}}
{{- end -}}
{{- if and (dig "enabled" false $svc) (not (dig "useHostPort" false $jvb)) (not (dig "useHostNetwork" false $jvb)) $porta -}}
true
{{- end -}}
{{- end }}

{{/*
Indirizzo con cui l'applicazione legge le statistiche del bridge
(JVB_HEALTH_URL): `jitsi.jvbHealthUrl` se indicato, altrimenti il Service del
sottochart quando espone la porta 8080, altrimenti il Service che questo chart
rende apposta (templates/jvb-rest-service.yaml).
*/}}
{{- define "pa-webinar.jvbHealthUrl" -}}
{{- if .Values.jitsi.jvbHealthUrl -}}
{{- .Values.jitsi.jvbHealthUrl -}}
{{- else if include "pa-webinar.jvbRestFromSubchart" . -}}
{{- printf "http://%s:8080" (include "pa-webinar.inClusterHost" (dict "nome" (printf "%s-jvb" (include "pa-webinar.jitsiFullname" .)) "root" .)) -}}
{{- else -}}
{{- printf "http://%s:8080" (include "pa-webinar.inClusterHost" (dict "nome" (printf "%s-jvb-rest" (include "pa-webinar.fullname" .)) "root" .)) -}}
{{- end -}}
{{- end }}

{{/*
Lo scaler dei bridge viene reso? Stessa condizione di
templates/cronjob-jvb-scaler.yaml, che la usa. Restituisce "true" oppure niente.

Da qui dipendono JVB_SCALER_ENABLED, il tetto dei bridge scritto per un bridge
fisso e il CronJob del ciclo di vita, che gira solo quando lo scaler non c'è.
*/}}
{{- define "pa-webinar.jvbScalerRendered" -}}
{{- if and .Values.jitsi.enabled (eq (default "simple" .Values.jitsi.mode) "full") .Values.jvbScaler.enabled -}}
true
{{- end -}}
{{- end }}

{{/*
Quante voci il bridge inoltra a ogni partecipante, ricavato dalle opzioni
della JVM che il bridge riceve davvero
(jitsi-meet.jvb.extraEnvs.VIDEOBRIDGE_DEBUG_OPTIONS, valutate con `tpl` come
fa il sottochart): 0 quando l'instradamento delle sole voci più forti è
spento, altrimenti -Dvideobridge.loudest.num-loudest, o 3, il predefinito del
bridge, se manca. Ricavato e non letto da global.jvb.numLoudest: con un
aggiornamento --reuse-values da una versione precedente le opzioni non ci
sono, e il portale non deve contare su un instradamento che il bridge non fa.
Restituisce un intero.
*/}}
{{- define "pa-webinar.jvbNumLoudest" -}}
{{- $jm := index .Values "jitsi-meet" | default dict -}}
{{- $opzioni := tpl (toString (dig "jvb" "extraEnvs" "VIDEOBRIDGE_DEBUG_OPTIONS" "" $jm | default "")) . -}}
{{- $acceso := false -}}
{{- $voci := 3 -}}
{{- range (regexSplit "\\s+" (trim $opzioni) -1) -}}
{{- /* Il bridge legge i booleani come la sua libreria di configurazione: vero è true, yes oppure on, in minuscolo. */ -}}
{{- if hasPrefix "-Dvideobridge.loudest.route-loudest-only=" . -}}
{{- $acceso = has (trimPrefix "-Dvideobridge.loudest.route-loudest-only=" .) (list "true" "yes" "on") -}}
{{- else if regexMatch "^-Dvideobridge\\.loudest\\.num-loudest=[0-9]+$" . -}}
{{- $voci = int (trimPrefix "-Dvideobridge.loudest.num-loudest=" .) -}}
{{- end -}}
{{- end -}}
{{- if $acceso -}}{{ $voci }}{{- else -}}0{{- end -}}
{{- end }}

{{/*
Nome base delle risorse del sottochart jitsi-meet, calcolato come lo calcola
lui (`jitsi-meet.fullname`), override compresi. I Service si chiamano
`<nome base>-web`, `<nome base>-prosody`, `<nome base>-jvb` e così via.
*/}}
{{- define "pa-webinar.jitsiFullname" -}}
{{- $jm := index .Values "jitsi-meet" | default dict -}}
{{- $override := dig "fullnameOverride" "" $jm | default "" -}}
{{- if $override -}}
{{- $override | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $nome := dig "nameOverride" "" $jm | default "jitsi-meet" -}}
{{- if contains $nome .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $nome | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end }}

{{/*
Nome di un Service della release nella forma completa
`<nome>.<namespace>.svc.<dominio del cluster>`.

Un Service che esiste si risolve subito in entrambe le forme. Uno che non
esiste no: il nome breve passa per tutti i domini di ricerca, compresi quelli
aziendali che il nodo eredita, e dove rispondono lenti la risoluzione fallita
costa secondi invece di frazioni di secondo, abbastanza da mandare una sonda
dell'applicazione al proprio limite di tempo.

Il dominio è `global.clusterDomain`, come per il sottochart jitsi-meet:
assente vale `cluster.local`, vuoto torna al nome breve.

Argomenti: dict "nome" (il nome del Service) "root" (il contesto del chart).
*/}}
{{- define "pa-webinar.inClusterHost" -}}
{{- $globale := .root.Values.global | default dict -}}
{{- $dominio := "cluster.local" -}}
{{- if hasKey $globale "clusterDomain" -}}
{{- $dominio = toString (index $globale "clusterDomain" | default "") -}}
{{- end -}}
{{- if $dominio -}}
{{- printf "%s.%s.svc.%s" .nome .root.Release.Namespace $dominio -}}
{{- else -}}
{{- .nome -}}
{{- end -}}
{{- end }}

{{/*
Indirizzi interni dei componenti della conferenza, per le sonde della pagina
di stato. Ciascuno si può imporre con il valore corrispondente in `jitsi.*`.
  - la parte web (external_api.js): il Service web del sottochart;
  - Prosody (/http-bind): il Service di Prosody del sottochart, porta BOSH;
  - Jicofo (/about/version): il Service che questo chart rende apposta
    (templates/jicofo-rest-service.yaml), perché il sottochart non ne ha;
  - Jibri: solo se Jibri è acceso o l'indirizzo è indicato, altrimenti
    niente: una sonda verso un Service inesistente costa un'attesa a ogni
    richiesta della pagina.
*/}}
{{- define "pa-webinar.jitsiWebInternalUrl" -}}
{{- if .Values.jitsi.webInternalUrl -}}
{{- .Values.jitsi.webInternalUrl -}}
{{- else -}}
{{- $jm := index .Values "jitsi-meet" | default dict -}}
{{- $porta := toString (dig "web" "service" "port" 80 $jm | default 80) -}}
{{- $host := include "pa-webinar.inClusterHost" (dict "nome" (printf "%s-web" (include "pa-webinar.jitsiFullname" .)) "root" .) -}}
{{- if eq $porta "80" -}}
{{- printf "http://%s" $host -}}
{{- else -}}
{{- printf "http://%s:%s" $host $porta -}}
{{- end -}}
{{- end -}}
{{- end }}

{{- define "pa-webinar.prosodyInternalUrl" -}}
{{- if .Values.jitsi.prosodyInternalUrl -}}
{{- .Values.jitsi.prosodyInternalUrl -}}
{{- else -}}
{{- $jm := index .Values "jitsi-meet" | default dict -}}
{{- $porta := toString (dig "prosody" "service" "ports" "bosh-insecure" 5280 $jm | default 5280) -}}
{{- printf "http://%s:%s" (include "pa-webinar.inClusterHost" (dict "nome" (printf "%s-prosody" (include "pa-webinar.jitsiFullname" .)) "root" .)) $porta -}}
{{- end -}}
{{- end }}

{{- define "pa-webinar.jicofoHealthUrl" -}}
{{- if .Values.jitsi.jicofoHealthUrl -}}
{{- .Values.jitsi.jicofoHealthUrl -}}
{{- else -}}
{{- printf "http://%s:8888" (include "pa-webinar.inClusterHost" (dict "nome" (printf "%s-jicofo-rest" (include "pa-webinar.fullname" .)) "root" .)) -}}
{{- end -}}
{{- end }}

{{- define "pa-webinar.jibriHealthUrl" -}}
{{- if .Values.jitsi.jibriHealthUrl -}}
{{- .Values.jitsi.jibriHealthUrl -}}
{{- else if and (dig "jibri" "enabled" false (index .Values "jitsi-meet" | default dict)) (not (dig "jibri" "useExternalJibri" false (index .Values "jitsi-meet" | default dict))) -}}
{{- printf "http://%s:2222" (include "pa-webinar.inClusterHost" (dict "nome" (printf "%s-jibri" (include "pa-webinar.jitsiFullname" .)) "root" .)) -}}
{{- end -}}
{{- end }}

{{/*
Sottotitoli live (global.captions): il servizio si rende solo con la
conferenza del chart, perché è Jicofo del sottochart a mandargli l'audio.
`dig`, perché con un aggiornamento --reuse-values da una versione
precedente `global.captions` non c'è: i sottotitoli restano spenti.
Restituisce "true" oppure niente.
*/}}
{{- define "pa-webinar.captionsEnabled" -}}
{{- if and .Values.jitsi.enabled (dig "captions" "enabled" false (.Values.global | default dict)) -}}
true
{{- end -}}
{{- end }}

{{/*
Nome del Service dei sottotitoli. Lo scrive anche il sottochart della
conferenza, nell'indirizzo che Jicofo dà al bridge (values.yaml,
jitsi-meet.jicofo.extraEnvs.JAVA_TOOL_OPTIONS): da lì si vede solo il nome
della release, quindi il nome non dipende da fullnameOverride.
*/}}
{{- define "pa-webinar.captionsServiceName" -}}
{{- printf "%s-captions" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end }}

{{/*
Etichette dei pod dei sottotitoli: diverse da selectorLabels, come per la
copia del database, così il Service, il PodDisruptionBudget e lo spread
dell'applicazione non li contano fra i suoi pod. La NetworkPolicy del
portale li ammette con una regola propria.
*/}}
{{- define "pa-webinar.captionsSelectorLabels" -}}
app.kubernetes.io/name: {{ printf "%s-captions" (include "pa-webinar.name" .) | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: captions
{{- end }}

{{/*
Indirizzo della pagina di stato del servizio dei sottotitoli, per il portale
(CAPTIONS_STATUS_URL): nome completo del Service, come per le altre sonde.
*/}}
{{- define "pa-webinar.captionsStatusUrl" -}}
{{- printf "http://%s:8080/status" (include "pa-webinar.inClusterHost" (dict "nome" (include "pa-webinar.captionsServiceName" .) "root" .)) -}}
{{- end }}

{{/*
Il motore di traduzione su CPU (postprod.mt, templates/postprod-mt.yaml) è
reso: con la post-produzione accesa e il motore acceso. `dig`, perché con un
aggiornamento --reuse-values da una versione precedente `postprod.mt` non
c'è: il motore resta spento. Restituisce "true" oppure niente.
*/}}
{{- define "pa-webinar.mtEnabled" -}}
{{- $p := .Values.postprod | default dict -}}
{{- if and (dig "enabled" false $p) (dig "mt" "enabled" false $p) -}}
true
{{- end -}}
{{- end }}

{{/*
Il motore di traduzione su CPU si accende e si spegne con il lavoro: lo scala
l'orchestratore della post-produzione (postprod.mt.scaleToZero). Stessa
condizione per il Deployment, che allora non scrive le repliche, e per lo
script e i permessi dell'orchestratore. Restituisce "true" oppure niente.
*/}}
{{- define "pa-webinar.mtScaled" -}}
{{- $p := .Values.postprod | default dict -}}
{{- if and (include "pa-webinar.mtEnabled" .) (dig "orchestrator" "enabled" true $p) (dig "mt" "scaleToZero" "enabled" true $p) -}}
true
{{- end -}}
{{- end }}

{{/*
Nome del Deployment e del Service del motore di traduzione su CPU: lo scala
l'orchestratore della post-produzione e lo chiama il worker senza GPU.
*/}}
{{- define "pa-webinar.mtName" -}}
{{- printf "%s-mt" (include "pa-webinar.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end }}

{{/*
Etichette dei pod del motore: diverse da selectorLabels, come per i
sottotitoli, così il Service, il PodDisruptionBudget e lo spread
dell'applicazione non li contano fra i suoi pod.
*/}}
{{- define "pa-webinar.mtSelectorLabels" -}}
app.kubernetes.io/name: {{ printf "%s-mt" (include "pa-webinar.name" .) | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: postprod-mt
{{- end }}

{{/*
Indirizzo OpenAI-compatibile del motore (AI_MT_BASE_URL del portale, che lo
passa al worker nel claim): nome completo del Service, come per le sonde.
*/}}
{{- define "pa-webinar.mtBaseUrl" -}}
{{- printf "http://%s:8080/v1" (include "pa-webinar.inClusterHost" (dict "nome" (include "pa-webinar.mtName" .) "root" .)) -}}
{{- end }}

{{/*
Autorità di certificazione in più per l'applicazione (app.extraCaCerts): un
Secret o un ConfigMap già presente nel namespace, di cui si monta una sola
chiave in sola lettura, indicata a Node con NODE_EXTRA_CA_CERTS. Serve a chi ha
SMTP, object storage o gli indirizzi pubblici del portale e della conferenza
dietro un'autorità interna. Node la legge all'avvio: dopo un cambio del file
serve un riavvio del pod.

Restituisce "true" se configurato, niente altrimenti; con Secret e ConfigMap
insieme la resa si ferma, perché non si saprebbe quale dei due vale.
*/}}
{{- define "pa-webinar.extraCaCerts" -}}
{{- $ca := dig "extraCaCerts" dict (.Values.app | default dict) | default dict -}}
{{- $secret := dig "secretName" "" $ca | default "" -}}
{{- $cm := dig "configMapName" "" $ca | default "" -}}
{{- if and $secret $cm -}}
{{- fail (printf "app.extraCaCerts indica sia secretName (%q) sia configMapName (%q): ne serve uno solo, quello che contiene il certificato dell'autorità (formato PEM, anche più certificati concatenati)." $secret $cm) -}}
{{- end -}}
{{- if or $secret $cm -}}
true
{{- end -}}
{{- end }}

{{- define "pa-webinar.extraCaCertsDir" -}}
/etc/pa-webinar/extra-ca
{{- end }}

{{- define "pa-webinar.extraCaCertsFile" -}}
ca-bundle.pem
{{- end }}

{{/*
ConfigMap con i moduli Prosody del progetto (templates/configmap-prosody-plugins.yaml).
Il nome è fisso perché lo nomina `jitsi-meet.prosody.extraVolumes` in
values.yaml, e i valori di un sottochart non possono calcolarlo.
*/}}
{{- define "pa-webinar.prosodyPluginsConfigMap" -}}
pa-webinar-prosody-plugins
{{- end }}

{{- /*
Lo script di fine registrazione di Jibri: nome fisso (una sola release per
namespace), perche' il sottochart non applica i modelli ai volumi extra.
*/}}
{{- define "pa-webinar.jibriFinalizeConfigMap" -}}
pa-webinar-jibri-finalize
{{- end }}

{{- /*
"true" se un volume extra di Jibri nomina il ConfigMap dello script ed e'
montato in /config/finalize.sh, dove Jibri lo cerca.
*/}}
{{- define "pa-webinar.jibriFinalizeMounted" -}}
{{- $jibri := dig "jibri" dict (index .Values "jitsi-meet" | default dict) | default dict -}}
{{- $cm := include "pa-webinar.jibriFinalizeConfigMap" . -}}
{{- $volumi := list -}}
{{- range (dig "extraVolumes" list $jibri | default list) -}}
{{- if and (kindIs "map" .) (eq (toString (dig "configMap" "name" "" .)) $cm) -}}
{{- $volumi = append $volumi (toString (index . "name")) -}}
{{- end -}}
{{- end -}}
{{- $montato := false -}}
{{- range (dig "extraVolumeMounts" list $jibri | default list) -}}
{{- if and (kindIs "map" .) (has (toString (index . "name" | default "")) $volumi) (eq (toString (index . "mountPath" | default "")) "/config/finalize.sh") -}}
{{- $montato = true -}}
{{- end -}}
{{- end -}}
{{- if $montato -}}true{{- end -}}
{{- end }}

{{- /*
"true" se una voce di `jitsi-meet.jibri.extraVolumeMounts` occupa
/config/finalize.sh, qualunque sia il volume: con `_finalize_sh` del
sottochart sarebbero due montaggi nello stesso punto.
*/}}
{{- define "pa-webinar.jibriFinalizePathMounted" -}}
{{- $jibri := dig "jibri" dict (index .Values "jitsi-meet" | default dict) | default dict -}}
{{- $occupato := false -}}
{{- range (dig "extraVolumeMounts" list $jibri | default list) -}}
{{- if and (kindIs "map" .) (eq (toString (index . "mountPath" | default "")) "/config/finalize.sh") -}}
{{- $occupato = true -}}
{{- end -}}
{{- end -}}
{{- if $occupato -}}true{{- end -}}
{{- end }}

{{/*
Un volume di Prosody monta quel ConfigMap in /prosody-plugins-custom?
Restituisce "true" oppure niente.
*/}}
{{- define "pa-webinar.prosodyPluginsMounted" -}}
{{- $prosody := dig "prosody" dict (index .Values "jitsi-meet" | default dict) | default dict -}}
{{- $cm := include "pa-webinar.prosodyPluginsConfigMap" . -}}
{{- $volumi := list -}}
{{- range (dig "extraVolumes" list $prosody | default list) -}}
{{- if and (kindIs "map" .) (eq (toString (dig "configMap" "name" "" .)) $cm) -}}
{{- $volumi = append $volumi (toString (index . "name")) -}}
{{- end -}}
{{- end -}}
{{- $montato := false -}}
{{- range (dig "extraVolumeMounts" list $prosody | default list) -}}
{{- if and (kindIs "map" .) (has (toString (index . "name" | default "")) $volumi) (hasPrefix "/prosody-plugins-custom" (toString (index . "mountPath" | default ""))) -}}
{{- $montato = true -}}
{{- end -}}
{{- end -}}
{{- if $montato -}}
true
{{- end -}}
{{- end }}
