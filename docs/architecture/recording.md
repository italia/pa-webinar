# Recording: composite video and per-speaker audio

PA Webinar can capture an event in two independent ways. **Jibri** records the
conference as one composite MP4 with mixed audio: it is the only path that
produces video, and it feeds the published recording, the video library and
AI post-production. The **multitrack recorder** records one audio track per
participant so that the transcript can say who said what with certainty. Both
are optional and off by default. An event can use either path, both, or
neither.

This page owns the mechanisms: how each path is triggered and orchestrated,
the ingest contracts, the hidden-domain mechanism, the runners, and the
lifecycle states up to the hand-off to post-production. Other topics live on
their owner pages:

| Topic | Owner |
|---|---|
| Retention durations, legal bases, data-subject rights | [GDPR](../GDPR.md), [Recordings, voice data and AI outputs](../privacy/recordings-and-ai.md) |
| Storage providers, credentials, key layout of other producers | [Object storage](../configuration/storage.md) |
| Helm values that turn each path on | [Setting up recording](../operations/recording-setup.md) |
| Transcription, summaries, translation, dubbing, the archive | [AI post-production](../POSTPROD.md) |
| Node pools, sizing, kernel modules on nodes | [Node pools](../INFRASTRUCTURE.md#node-pools), [Installing PA Webinar](../install/README.md) |
| The decision records | [ADR-006](../adr/006-recording-and-storage.md), [ADR-013](../adr/013-multitrack-speaker-attribution.md) |

## Two paths, two purposes

| | Composite video (Jibri) | Per-participant audio (multitrack recorder) |
|---|---|---|
| Output | One MP4 per recording session, mixed audio and video | One Opus track per participant session, plus a `tracks.json` manifest |
| Purpose | Playback, publication, video library, AI transcript from the mix | Exact speaker attribution in the AI transcript; optionally a downloadable archive |
| Who is in it | The hosts, with image, name and voice; participants who consented to the recording, voice only | The voice of each person whose recording and transcription consents allow it |
| Who starts it | A moderator (**Start recording**), or automatically when a moderator's room loads with `Event.autoStartRecording` on | The recorder controller, when an eligible event is `LIVE` |
| Event flags | `recordingEnabled` (+ optional `autoStartRecording`) | `recordingEnabled` + `aiTranscriptEnabled` + `multitrackRecordingEnabled` |
| Default | Off: `jitsi-meet.jibri.enabled: false`, every event flag `false` | Off: `recorder.enabled: false`, every event flag `false` |
| Runs as | The Jitsi Jibri pod (headless Chrome capturing a virtual display) | A headless Chrome Job (Kubernetes) or container (Docker), one per recording |
| Needs | The ALSA loopback kernel module on its node and elevated container privileges (the bundled subchart adds `SYS_ADMIN`) | An ordinary node, no special privileges |
| Hands off with | An HMAC-signable webhook, `POST /api/webhooks/recording` | A manifest, `POST /api/internal/multitrack-manifest` |
| Post-production root job | `TRANSCRIBE` (diarization on the mix) | `TRANSCRIBE_MULTITRACK` (one known speaker per track) |

```mermaid
flowchart LR
  P(["Participants"]):::actor --> G{{"Consent gates"}}:::risk
  G --> CONF["Jitsi conference"]:::media

  subgraph VID["Composite video path"]
    direction TB
    M(["Moderator: Start recording, or<br/>autoStartRecording in the moderator's room"]):::actor --> J["Jibri<br/>optional, off by default"]:::media
    J --> MP4["Composite MP4<br/>mixed audio + video"]:::data
  end

  subgraph AUD["Per-participant audio path"]
    direction TB
    L(["Event LIVE with recording,<br/>AI transcript, multitrack"]):::actor --> C["Recorder controller"]:::job
    C --> B["Recorder bot<br/>optional, off by default"]:::job
    B --> TR["One Opus track per<br/>consenting participant<br/>+ tracks.json"]:::data
  end

  CONF --> J
  CONF --> B

  MP4 -->|"upload"| S[("Object storage")]:::data
  TR -->|"upload"| S
  J -->|"webhook (HMAC when configured)"| W["Portal ingest"]:::portal
  B -->|"manifest"| W
  W --> Q["Post-production queue"]:::job

  classDef actor fill:#E6F0FA,stroke:#0066CC,color:#17324D
  classDef portal fill:#E6F0FA,stroke:#17324D,color:#17324D,stroke-width:2px
  classDef media fill:#E0F5F5,stroke:#00A3A3,color:#17324D
  classDef job fill:#FFF4E5,stroke:#CC7A00,color:#17324D
  classDef data fill:#E6F4EC,stroke:#008055,color:#17324D
  classDef risk fill:#FBE9EC,stroke:#D1344C,color:#17324D
  style VID fill:#F7F9FB,stroke:#5C6F82,color:#17324D
  style AUD fill:#F7F9FB,stroke:#5C6F82,color:#17324D
```

Why two paths: a mixed track destroys the information Jitsi already has about
whose voice is whose. Diarizing the mix guesses speakers acoustically and
assigns one speaker per segment, so overlaps are lost and every speaker label
must be mapped to a name by hand. A separate track per participant carries its
identity from the portal-issued JWT and keeps overlapping speech on separate
tracks. [ADR-013](../adr/013-multitrack-speaker-attribution.md) records the
options that were weighed.

## Consent gates

The two capture paths treat consent differently.

- **Composite video.** `Event.recordingEnabled` adds an optional recording
  consent to registration and, when something can record the event (Jibri is
  expected, or `RECORDER_CONTROLLER_URL` is set and the event keeps per-person
  tracks: `recordingAvailableFor` in `app/src/lib/recording/availability.ts`),
  a notice in the waiting room and,
  for whoever has not consented, a box there. Nobody is kept out, and whoever
  speaks without the consent is not recorded: `mod_pa_media_lock` marks their
  presence from the token, and Jitsi's `hidden-from-recorder` feature keeps that
  person out of Jibri's session: no name, voice, image or shared screen reaches
  the video ([Jitsi integration](jitsi-integration.md)). The session needs `hiddenFromRecorderFeatureEnabled`
  (`jitsi-meet.web.custom.configs._custom_config_js` in the chart,
  `infra/jitsi/web/custom-config.js` for Docker Compose). A values file that sets
  `_custom_config_js` replaces that text and has to carry it over. With Jibri
  on, the chart refuses to render a replaced text without the line
  `config.hiddenFromRecorderFeatureEnabled = true`, unless the operator declares
  `jitsi.participantsMayAppearInVideo: true` ([A replaced conference
  text](../operations/upgrades.md#a-replaced-conference-text)). With that
  declaration, or without Jibri, `RECORDING_VOICE_EXCLUSION` is unset and a
  person without the consent listens only. The same fallback holds with a Jitsi
  other than the chart's. There
  participants can appear with face and name, so the box shows the text that
  covers name, voice and image (version 1), and the form, the waiting room and
  the listen-only notice add that the name a person takes part with can appear
  even if they do not speak.
  Moderators and speakers are always in the video, with name and image, and
  read a notice instead of the box; participants never appear in it, and the
  box asks only for the recording of their voice
  ([Who is in the video](../GDPR.md#who-is-in-the-video)). The conference token
  of a host carries `context.user.paInVideo = true`, and no other token does:
  Prosody hides everyone without it from Jibri's session, which plays only the
  voice of participants who consented
  ([Only hosts in the video](jitsi-integration.md#per-event-participant-policies)).
  Where the conference text does not play those voices
  (`RECORDING_PARTICIPANT_VOICE` unset, `partecipantiNelVideo` answers
  `esclusi`), the video holds the hosts only: the recording box is not shown,
  the form and the waiting room say that only the hosts are seen and heard, and
  the token marks `voiceExcluded` whoever has no transcription consent, so the
  per-participant recorder and the captions transcript keep their own rule
  ([Who is in the video](../GDPR.md#who-is-in-the-video) has the table of the
  four cases). `Event.hostsAlwaysRecorded` stays in the database and is no
  longer read. A consent counts only while the text the person read covers the
  event's [destination](#recording-destination).
- **Per-participant audio.** `Event.multitrackRecordingEnabled` adds the
  optional consent to the transcription of one's own contributions
  (`consentMultitrack` at registration, a box in the waiting room for everyone
  who has not given it, moderators and speakers included, stored as
  `MultitrackConsent` for the conference seat). It never blocks entry. The
  recorder applies it to each track: before recording one, it asks the portal
  (`GET /api/internal/recorder/consent?eventId=…&endpoint=…`), which maps the
  track's bridge endpoint to the token seat that Prosody reported
  (`mod_pa_occupants`, [Jitsi integration](jitsi-integration.md#who-is-in-the-room))
  and the seat to the consent. A track without consent is not recorded. The
  portal asks for the version of the consent text that the event needs
  (`versioneConsensoTrascrizione` in `app/src/lib/ai/voice-consent.ts`). Where
  the event transcribes speech, from these tracks with the AI pipeline, from
  live captions or from the full video, only a consent to the text that
  includes the transcription counts, and whoever leaves the box empty when it
  is offered again is not recorded. Elsewhere a consent given with any version
  of the text covers the audio track (`MultitrackConsent.textVersion`,
  `Registration.consentMultitrackVersion`).

The same consent is asked on an event that keeps a transcript from live
captions, where it decides what the transcript keeps
([Live captions](live-captions.md#transcript-from-captions)), and on an event
whose full video the AI pipeline transcribes, where it decides whose name
appears ([AI post-production](../POSTPROD.md#how-work-enters-the-queue)). Its
box has a variant that does not promise to delete the tracks, shown when
**Keep per-participant tracks** is on and when the AI pipeline is off, because
then no transcription deletes them (`traccePerPersonaConservate` and
`chiaveConsensoTrascrizione` in `app/src/lib/registration/consents.ts`). The
consent
model and exact texts are in [GDPR](../GDPR.md#consent-model), the waiting
room's boxes in
[The waiting room](waiting-room.md#consent-and-transparency-notices), and the
gaps under [Known limitations](#known-limitations).

### Recording destination

`Event.recordingDestination` declares, before the room opens, where the video
goes: it is what a person consents to by ticking the recording box. The rules
are in `app/src/lib/recording/destination.ts`.

| Value | Meaning |
|---|---|
| `PUBLIC` | The video can be published for anyone. |
| `REGISTRANTS` | The video stays reserved to registrants and staff. `Event.recordingAudience` stays `REGISTRANTS`, and no external video can be added. |
| Null | The event never declared one: nothing is blocked, and the recording panel warns whoever publishes it, except on a historical event. |

- **Starting value.** The event format or template proposes a value, and the
  wizard asks for one when a staff member turns recording on. Whoever does not
  choose gets the narrowest: an event that starts recording, by being created
  or copied, by an edit or by a file uploaded before its room has ever opened,
  starts `REGISTRANTS`, with the audience aligned, even with an explicit `null`
  on `POST /api/events`. A copy inherits a declared destination. An
  event that does not record declares nothing, because the destination also
  decides on the questions after the event. Null stays on instant calls and on
  historical events, copies included, on events that were already recording
  without one, and on any event that receives a file after its room has opened:
  a destination set then could never widen, so the event publishes with the
  warning instead. A moderator link cannot choose: its save goes through, and
  the destination starts reserved.
- **Changing it.** `recordingDestination` changes only with a staff session
  that manages the event (`403` otherwise), and a declared destination can
  never be removed. Until the room has opened for the first time
  (`salaGiaAperta` in `app/src/lib/live/room-open.ts`), every other change is
  allowed. From then on it can only narrow to `REGISTRANTS`: widening answers
  `409 RECORDING_DESTINATION_NOT_COVERED`. While the room may be open, a
  narrowing is not applied either: the field is dropped and listed in
  `ignoredCreationOnlyFields`, like the other settings that change what the
  room shows.
- **Publishing guard.** On a reserved event, `POST /api/events`,
  `PUT /api/events/{id}` and `PATCH /api/admin/publications/{id}` answer `409`
  to a change that exposes more: showing or publishing the recording for
  everyone, or a new external video or catch-up URL. `PUT` and `PATCH` also
  answer `409` to a new recording address outside the recordings storage, which
  no access rule protects (`assertVideoNelloStorage` in
  `app/src/lib/storage/recordings.ts`); without recordings storage configured
  the address is accepted as it is. Narrowing is never refused, a video that was
  already published or linked stays as it is, and a new file in the recordings
  storage is not refused. Attaching a new `recordingUrl` with `PUT` takes a
  staff session that manages the event (`403` otherwise): a moderator link can
  only send back the address already there. The guard looks at the event, not
  at the single proofs: whoever
  has no consent that covers the destination is asked again in the room, and
  stays out of the video otherwise, so a consent refused touches only the
  person who refused it.
- **Which consent covers which destination** (`consensoCopre`). On an event
  without a destination every consent counts. Otherwise a consent to `PUBLIC`
  covers both destinations, a consent to `REGISTRANTS` covers only
  `REGISTRANTS`, and a consent whose text named no destination covers neither.
  Narrowing therefore asks nobody again, and widening asks those affected.
- **The text is stored with the consent.** The box text follows the destination
  (`recordingReserved`, or `recording` on a public event and on an event
  without one, with the publication in a box of its own on a public event,
  [Recording destination](../privacy/recordings-and-ai.md#recording-destination)), and the form and the waiting room send the destination
  and the version of the text they showed. It is saved with that version, with
  or without a destination, on the registration
  (`consentRecordingDestination`, `consentRecordingVersion`) and on the room
  proof (`RecordingConsent.destination`, `textVersion`): 1 for the text that
  covers name, voice and image, 2 for the voice-only text, 3 for the text
  without a video, and 4, 5 and 6 for the same three given in the box that
  also gives the transcription (`versioneDellaProva`). A consent replaced
  on a new text keeps the earlier period in `earlierPeriods`. A registration
  form left open across a change answers `422` if the box is ticked. The token
  route does not save a consent on a text that does not cover the destination
  in force, or, where participants can appear in the video, on a version other
  than 1 (`versioneCopre`), and every answer carries `recordingDestination`, so
  that an open page shows the current destination and asks again; a room opened
  before the installation changed what the video holds needs a reload to show
  the current text.
- **Without a video.** Where the installation records no composite video
  (`partecipantiNelVideo` is `assente`), the box says so
  (`gdpr.consent.recordingNoVideo`) and the consent declares no destination; its
  version (3) is its own, because it covers no video.
  An event without per-person tracks records nothing there: no box, no notice
  and no recording command. The event can still hold a destination, for a file
  uploaded later. If the installation
  adds the video afterwards, those consents no longer cover, and the person is
  asked again in the room.
- **What else follows.** With a recording reserved by its destination, or by
  the audience `REGISTRANTS` on an event whose destination is `PUBLIC` or null
  (`registrazioneRiservata`), the questions are not published after the event
  (`domandePubbliche`) and the catch-up URL is not offered (`recuperoAperto`).
  With the audience `REGISTRANTS` on an event with a declared
  destination, the external video link and the AI report reach only those who
  see the recording.

## Composite video with Jibri

### Starting and stopping

The **Control** panel of the live room shows a recording button when the event has
recording enabled. The room enables it only while `GET /api/status`, polled
every few seconds while the event is `LIVE`, reports `jibriStatus: 'ready'`.
That takes recordings storage configured (`RECORDING_STORAGE_TYPE` set and not
`local`) and a Jibri health check that answers `HEALTHY` at
`JIBRI_HEALTH_URL`, which the chart sets whenever `jitsi.enabled` is true.
Jibri images from `stable-11031` open that API on `127.0.0.1` only, so the
chart sets `JAVA_TOOL_OPTIONS=-Djibri.api.http.external-api-host=0.0.0.0` on
the Jibri container (`jitsi-meet.jibri.extraEnvs`): without it the portal's
probe is refused, Jibri stays "starting" and the room reports the recording
unavailable once the wait runs out. A values file that sets its own
`jitsi-meet.jibri.extraEnvs.JAVA_TOOL_OPTIONS` must keep that option and the
call checks described below. The same
API starts and stops recordings without authentication; with
`networkPolicy.enabled` the chart admits only the app pods to it (see
[Network policies](../INFRASTRUCTURE.md#network-policies)).
Outside Kubernetes, with no `JIBRI_HEALTH_URL`, Jibri is assumed ready. Until
then the button is disabled and shows **Recording starting…**; with no
recordings storage it stays that way. Once enabled it toggles between **Start
recording** and **Stop recording**. The toast **Recording unavailable — Jibri
not configured** appears when a start command still fails after its retries.

When a moderator's room is ready on a `LIVE` event with recording enabled, and
`/api/status` reports Jibri ready, the room either:

- asks **Start recording?** (**Start now** / **Later**), or
- starts recording without asking when `Event.autoStartRecording` is on (admin
  toggle **Start recording automatically**, default off). Instant calls are
  created with recording enabled and automatic start off.

Both run in the moderator's browser: with no moderator in the room, nothing
starts.

Starting sends the IFrame API command `startRecording` with `mode: 'file'`,
retried a few times with a growing delay while Jibri joins. Stopping sends
`stopRecording('file')` and disables the button for a short cooldown. Each
start/stop pair produces its own MP4 and its own webhook.

Jibri also stops a recording by itself, through its call checks. They count
only the people its session sees, and since only hosts are in the video
([Only hosts in the video](jitsi-integration.md#per-event-participant-policies))
that means only hosts. With Jibri's own values a recording would end 30 seconds
after the last host left, or after 10 minutes in which every host kept the
microphone and the camera off, even while participants speak. The chart passes
other values in Jibri's JVM options, from `global.jibri.callStatusChecks`:

| Jibri check | Jibri's value | Chart's value | When it ends the recording |
|---|---|---|---|
| `default-call-empty-timeout` (`defaultCallEmptyTimeout`) | 30 s | `5m` | No host has been in the room for 5 minutes: time to come back after a dropped line |
| `all-muted-timeout` (`allMutedTimeout`) | 10 min | `30d` | Never in practice: every host with microphone and camera off is a normal phase of an event, such as questions from the audience |
| `no-media-timeout` (`noMediaTimeout`) | 3 min | `30d` | Never in practice. It counts only while some host has the microphone or the camera on and nothing at all arrives |

The voice of a participant counts as incoming media for Jibri even though its
session never shows that person: a call where only participants speak, with
every host silent, is never cut. With every host muted Jibri skips the
no-media check, and otherwise the participant's voice is received data. What
`no-media-timeout` would catch is a silent pause with no camera on and some
host's microphone open, when the bridge, which forwards only the loudest
voices, may send nothing; the chart does not end a recording for that. A
broken media connection is still caught by Jibri's ICE check
(`ice-connection-timeout`, 30 seconds), and the recording also ends when a
moderator stops it or the conference ends. How to change the values:
[Setting up recording](../operations/recording-setup.md#when-jibri-stops-by-itself).

Jibri capacity comes from the JVB scaler: it asks for one Jibri replica while
any `LIVE` or `PROVISIONING` event has recording enabled, and zero otherwise
(see [Scaling the media plane](scaling.md)). With the chart's scaler, one
composite recording runs at a time.

### From MP4 to recording: the finalize contract

When a recording stops, Jibri runs its finalize script with the recording
directory as argument. The script shipped with the chart,
`infra/helm/pa-webinar/files/jibri-finalize.sh`:

1. reads duration and size with `ffprobe`;
2. re-muxes the file with `-movflags +faststart` (no re-encode), so the index
   sits at the front and the file streams from object storage;
3. derives the room name from the file name (`<room>_<yyyy-mm-dd-HH-MM-SS>.mp4`)
   and calls `POST /api/internal/recording-upload-url` with `x-api-key:
   CRON_API_KEY` and `{roomName, filename}`. The portal rejects file names
   containing `/` or `..`, and returns a write URL for the single object
   `recordings/<filename>`, valid for 30 minutes, plus the object's URL. The
   storage credentials never reach the Jibri pod;
4. `PUT`s the file to that URL;
5. posts `{roomName, recordingUrl, filename, duration, fileSize}` to
   `POST /api/webhooks/recording`;
6. deletes the local recording directory.

The webhook finds the event by `jitsiRoomName` and, in one transaction:

- sets `Event.recordingUrl`, `recordingDuration` and `recordingFileSize`, so the
  event always points at its latest MP4. It leaves `recordingPublished`
  unchanged (see [States of the event's video](#states-of-the-events-video));
- creates a `CallSession` (ended now) and its `Recording`, whose `blobKey` is
  the MP4's storage key. An optional `participants` array in the payload is
  capped and stored encrypted on the `CallSession`;
- enqueues post-production with a `TRANSCRIBE` root job when the event has
  `aiTranscriptEnabled` (the enqueue is a no-op while the site-wide AI pipeline
  switch is off).

If the event has a multitrack `Recording` that still carries its placeholder
key (see [below](#when-a-recorder-is-wanted)), the webhook attaches the MP4 to
that row instead of creating a second one, and does not enqueue anything: the
multitrack pipeline starts from the track manifest. The attach replaces the
placeholder key, so a later MP4 of the same event attaches only to a new
placeholder, if one has been created since (see
[When a recorder is wanted](#when-a-recorder-is-wanted)); otherwise it gets
its own `Recording`, like any Jibri-only event.

### Webhook authentication

| Portal has `RECORDING_WEBHOOK_SECRET` | The request must carry |
|---|---|
| Yes | `Authorization: Bearer <CRON_API_KEY>` **and** `X-Webhook-Signature: sha256=<hex>`, an HMAC-SHA256 of the raw body with the secret |
| No | The bearer only; the portal logs a one-time warning |

The script adds the signature only when `RECORDING_WEBHOOK_SECRET` is set in
the Jibri container and `openssl` is available, so the secret must be set on
both sides.

If the upload succeeds but the webhook fails, the object exists but nothing
links it to the event. The recordings reconcile job lists it as an orphan; it
does not re-link it (see [Background jobs that touch
recordings](#background-jobs-that-touch-recordings)).

### Where the finalize script comes from

The chart renders the script as the ConfigMap `pa-webinar-jibri-finalize` when
`jitsi.enabled` and `jitsi-meet.jibri.enabled` are both true, and mounts it at
`/config/finalize.sh` in the Jibri pod. The variables it reads are an operator
step, described in
[Setting up recording](../operations/recording-setup.md#mount-the-finalize-script).
`infra/jitsi/jibri-finalize.sh` is an older standalone variant that the chart
does not use (see [`infra/jitsi/README.md`](../../infra/jitsi/README.md)).

## Per-participant audio with the multitrack recorder

The multitrack path has three parts: the portal decides which recordings are
wanted and mints every credential; a small **recorder controller** keeps one
recorder unit running per wanted recording; the **recorder bot** captures,
uploads and reports. Component details are in
[`infra/recorder/README.md`](../../infra/recorder/README.md) and
[`infra/recorder-controller/README.md`](../../infra/recorder-controller/README.md).

### When a recorder is wanted

`GET /api/internal/recorder-desired` (authenticated with `x-api-key:
CRON_API_KEY`) returns one entry per event that is:

- `LIVE`, and
- `recordingEnabled`, `aiTranscriptEnabled` and `multitrackRecordingEnabled`.

For each, the portal makes sure a multitrack `Recording` exists and returns its
id. The row is created early, during the event, because the recorder needs a
`recordingId` long before any file exists: a dedicated `CallSession` (start =
the event's `startsAt`) and a `Recording` whose `blobKey` is the placeholder
`recordings/multitrack/<eventId>/`. The portal looks the row up by that
placeholder key (`ensureMultitrackRecording` in
`app/src/lib/recorder/lifecycle.ts`), so repeated calls, including after the
event goes `LIVE` again, reuse one multitrack `Recording` per event only while
the row still carries the placeholder. A Jibri webhook replaces the placeholder
with the MP4 key (see [above](#from-mp4-to-recording-the-finalize-contract)).
If the event is still `LIVE` at that point, the next call creates a second
`CallSession` and `Recording`, and the controller starts a second recorder for
it (see [Known limitations](#known-limitations)). The controller never touches
the database.

### Edge and level triggers

The controller runs one reconcile function from two triggers:

- **Level-triggered (the backbone).** Every `RECONCILE_INTERVAL_MS` (30 s by
  default; Helm `recorder.controller.reconcileIntervalMs`) it reads the desired
  list and compares it with the units that exist. This repairs lost triggers,
  restarts after crashes and removes duplicates.
- **Edge-triggered (latency).** When a call from the JVB scaler to
  `/api/internal/jvb-desired-replicas` moves at least one event from
  `PROVISIONING` to `LIVE`, and `RECORDER_CONTROLLER_URL` is set, the portal
  sends a fire-and-forget `POST /dispatch` (no body) to the controller, which
  answers `202` and reconciles at once. The chart sets
  `RECORDER_CONTROLLER_URL` on the app whenever `recorder.enabled` is true.

Events that become `LIVE` another way (an instant call, or **Start event** from
the room or the administration area, which sets `LIVE` directly; see
[Event lifecycle](event-lifecycle.md)) are picked up by the next tick. A woken
event (`POST /wake`) returns to `PROVISIONING` and reaches `LIVE` through the
scaler's step, which fires the edge trigger. Without the scaler, the lifecycle
cron fires the same trigger when it opens a room at its start time. Reconciles are serialized: a
trigger that arrives while one is running is dropped, and the next tick covers
it. The controller also serves `GET /healthz`.

### Reconcile rules

The decision logic is a pure, unit-tested function
(`infra/recorder-controller/src/reconcile.ts`); the runners only do I/O.

- One unit per `recordingId`, with a deterministic name
  (`recorder-` + the first 20 hex characters of the id) and the labels
  `app.kubernetes.io/component=recorder`, `pa-webinar.it/recording-id` and
  `pa-webinar.it/event-id`. A name conflict on create counts as success.
- A desired recording with no active or succeeded unit gets a new one; a
  failed unit is replaced once it is gone.
- When two active units exist for the same recording (a race between the edge
  and level triggers), the first is kept and the others are deleted.
- The controller does not stop a recorder when its event leaves `LIVE`. The
  recorder ends by itself (see [Capture inside the bot](#capture-inside-the-bot)).
  Finished units are garbage-collected by the runner: after
  `ttlSecondsAfterFinished` on Kubernetes, immediately on Docker, where
  containers are auto-removed. If the event is still `LIVE` at that point, a
  new run starts for the same recording.

### The claim model

The controller holds no Jitsi or storage credentials: it starts a unit with
only `RECORDING_ID` and `EVENT_ID` (plus the static settings of its runner).
Everything else is minted by the portal when the bot asks for it, scoped to
that one recording.

```mermaid
sequenceDiagram
  autonumber
  box rgba(0,102,204,0.10) Portal
    participant P as Portal (Next.js)
  end
  box rgba(204,122,0,0.12) Orchestration
    participant C as Recorder controller
    participant R as Kubernetes or Docker
  end
  box rgba(0,163,163,0.12) Media
    participant B as Recorder bot
  end
  box rgba(0,128,85,0.12) Data
    participant S as Object storage
  end

  P-)C: POST /dispatch (edge trigger, best effort)
  C->>P: GET /api/internal/recorder-desired
  P-->>C: recordingId + eventId per LIVE event
  C->>R: list units by label, create missing unit
  R->>B: start with RECORDING_ID and EVENT_ID
  B->>P: POST /api/internal/recorder-claim
  P-->>B: roomName + bot JWT
  Note over B: capture until the room stays empty
  loop each track, then tracks.json
    B->>P: POST /api/internal/recorder-upload-url
    P-->>B: single-object PUT URL
    B->>S: PUT object
  end
  B->>P: POST /api/internal/multitrack-manifest
  P->>P: upsert RecordingTrack rows, enqueue TRANSCRIBE_MULTITRACK
```

| Call | Request | Response and rules |
|---|---|---|
| `POST /api/internal/recorder-claim` | `{recordingId}` | `{recordingId, eventId, roomName, jwt}`. The JWT is a non-moderator Jitsi token for the event's room, with the reserved recorder display name and the stable user id `rec-bot-<recordingId>`. Its lifetime is the time left until the event's `endsAt` plus 30 minutes, at least 10 minutes and at most 6 hours. |
| `POST /api/internal/recorder-upload-url` | `{recordingId, blobKey, contentType}` | `{uploadUrl}`: a `PUT` URL for that single object in the recordings storage domain, valid 30 minutes. Refused with `409` when the recording is `ARCHIVED` (retention already ran), and with `422` unless the key is confined to `recordings/multitrack/<eventId>/<recordingId>/`: relative segments of letters, digits, `.`, `_` and `-`, none starting with a dot, at most four deep (`app/src/lib/recorder/blob-key.ts`). |
| `POST /api/internal/multitrack-manifest` | `{eventId, recordingId, tracks[]}` | Described in [Ingest contract](#ingest-contract). |

All three authenticate with `x-api-key: CRON_API_KEY`. The bot asks for one
upload URL per object because participants are not known at claim time; a URL
per object keeps each write permission as narrow as possible.

### Capture inside the bot

The bot is headless Chrome driven by Puppeteer, running the same
`lib-jitsi-meet` the Jitsi web client uses. It opens
`https://<JITSI_DOMAIN>/`, loads `libs/lib-jitsi-meet.min.js` and `config.js`
from the Jitsi web server, and joins with the deployment's own configuration,
so bridge-channel settings match those of real clients.

- **Receive-only.** It creates no local tracks, and asks the bridge for every
  participant (`lastN: -1`) with video at height 0.
- **Direct media path.** The bot keeps the served configuration but overrides
  ICE: it sets `iceTransportPolicy: 'all'` (also for peer-to-peer) and
  `useStunTurn: false` (`infra/recorder/src/capture.ts`). A relay-only policy
  or TURN server in `config.js` does not apply to it, so the bot needs direct
  reachability to the bridge's media port through its host candidates (in a
  cluster, the JVB pod or node address) rather than the public TURN relay.
  NetworkPolicies and single-VM setups must allow that path.
- **Consent per track.** When a remote audio track arrives, the bot asks the
  portal whether the person behind its endpoint consented
  (`infra/recorder/src/consent.ts`). A refusal is asked again after 3 and 10
  seconds, because Prosody may report the join a moment after the track
  arrives; a portal that does not answer counts as a refusal. When the portal
  still does not know the endpoint after the retries (it answers
  `{ record: false, reason: 'unknown' }`), the bot logs a warning that names
  `mod_pa_occupants`. A track without consent is skipped and logged as
  `TRACK_SKIPPED`, with the endpoint id only. After the wait, the bot checks
  again that the track was not removed and the capture has not finished
  before it starts recording.
- **One recorder per remote audio track.** For each remote audio track it
  records, it builds an audio-only stream, plays it through a hidden `<audio>` element,
  routes it through WebAudio, and records it with a `MediaRecorder`
  (`audio/webm;codecs=opus`, 32 kbps, 3-second chunks streamed to Node and
  appended to a file). The container starts a PulseAudio null sink so that
  Chrome has an output device; without the playing element and the sink,
  headless Chrome decodes remote audio as silence.
- **Track sessions.** Each track gets a `trackFileId` of
  `<participantId>-<sequence>`, where `participantId` is the Jitsi endpoint id.
  A rejoin or an unmute produces a new session and a new file instead of
  overwriting the previous one.
- **Timing.** A track's origin is the moment its `MediaRecorder` starts. The
  manifest's t0 is the earliest origin; each track carries `startOffsetMs`
  from t0 and `durationMs`. Tracks with no bytes are dropped.
- **Names.** Each track takes the participant's Jitsi display name, which comes
  from the portal-issued JWT. It travels in plain text in the manifest and the
  ingest body; the bot holds no PII key and the portal encrypts the name on
  ingest.
- **Ending.** The bot leaves when the room has been empty for
  `IDLE_TIMEOUT_SEC` after someone was seen (90 s by default), when nobody
  arrives within `INITIAL_GRACE_SEC` (900 s in the code, 300 s in the chart's
  `values.yaml`), after `MAX_DURATION_SEC` (4 h by default), or when the
  connection or conference fails. In every case it saves what it has.
- **Exit status.** If the bot never joined the conference it exits non-zero, so
  the unit fails and is retried. If it joined but captured nothing, it exits
  normally without uploading or reporting.

Uploads run four at a time, with three attempts per object. A track that still
fails is skipped; `tracks.json` is uploaded last and lists only the tracks that
made it, so the portal never references a missing object.

### Storage layout and manifest

```text
recordings/multitrack/<eventId>/<recordingId>/
  audio/<trackFileId>.opus    one file per participant track session
  tracks.json                 the manifest
```

The files are WebM containers carrying Opus; `.opus` is a storage label, and
the worker probes the content. Path segments are sanitized to letters, digits,
`_` and `-`. The manifest (`infra/recorder/src/manifest.ts`) looks like this:

```jsonc
{
  "version": 1,
  "eventId": "<eventId>",
  "recordingId": "<recordingId>",
  "roomName": "<room>",
  "recordingStartedAtMs": 1760000000000,
  "tracks": [
    {
      "participantId": "<endpointId>",
      "trackFileId": "<endpointId>-0",
      "displayName": "<participant name, plain text>",
      "trackKey": "recordings/multitrack/<eventId>/<recordingId>/audio/<endpointId>-0.opus",
      "startOffsetMs": 0,
      "durationMs": 5000
    }
  ]
}
```

The layout is shared by the recorder, the portal's confinement checks and the
post-production worker; changing it means changing all three.

### Ingest contract

`POST /api/internal/multitrack-manifest` takes `{eventId, recordingId,
tracks[]}`, where each track has `participantId`, `displayName`, `blobKey`,
`mimeType`, `sizeBytes`, `startOffsetMs` and `durationMs` (at least one and at
most 500 tracks), and an optional `recordingStartedAtMs`, the epoch time in
milliseconds of the first recorded frame. The portal:

1. checks that the recording exists and belongs to `eventId`, and that every
   `blobKey` starts with the string `recordings/multitrack/<eventId>/<recordingId>/`;
2. upserts one `RecordingTrack` per `(recordingId, blobKey)`, encrypting the
   display name, so a retried ingest updates rather than duplicates. In the
   same transaction it stores `recordingStartedAtMs` as
   `Recording.mediaStartedAt`, the time zero of the room timeline that the
   summary receives ([AI post-production](../POSTPROD.md#room-timeline)). A
   value that is not a plausible time (before 2020) is ignored rather than
   rejected, so it never costs the tracks;
3. if every track's byte rate is under the floor set in
   `app/src/lib/ai/track-silence.ts` and the event has AI transcription on,
   marks the recording `POSTPROD_FAILED` instead of enqueueing. The tracks
   stay stored; the failure is visible in the administration area and can be
   re-run. The guard fails open: a track without size or duration disables it;
4. otherwise enqueues post-production with a `TRANSCRIBE_MULTITRACK` root job,
   unless no track can be transcribed: then it enqueues nothing and logs a
   warning ([How work enters the queue](../POSTPROD.md#how-work-enters-the-queue)).
   The enqueue is idempotent per recording and pipeline run
   (`Recording.runCount`).

The manifest carries no HMAC. Its authenticity rests on the shared
`CRON_API_KEY` and on the recording-to-event match. Path confinement is
weaker here than for writes: the upload-URL route checks each key segment by
segment (`isConfinedBlobKey` in `app/src/lib/recorder/blob-key.ts`), but the
ingest compares only a string prefix. A manifest can therefore name keys such
as `…/<recordingId>/../../x`, which leave the folder wherever a client or
gateway normalizes the path, and the consumers of `RecordingTrack.blobKey`
(the worker's download, the purge jobs' deletes) act on them.

### Trust boundaries

- The controller holds `CRON_API_KEY`, which it uses only to read the desired
  list, and no Jitsi or storage credential. Its namespaced role can create
  Jobs, though, and a Job can mount any Secret in the release namespace: treat
  the controller's service account as being as sensitive as those Secrets.
- The bot holds `CRON_API_KEY`, which is the installation-wide machine
  credential for internal and scheduled endpoints (see
  [Identity, access and tokens](identity-and-access.md)). It receives its
  Jitsi JWT and each storage write permission from the portal, and the portal
  confines both to one room and one folder. The keys it reports in the
  manifest are checked less strictly (see [Ingest contract](#ingest-contract)).
- `/dispatch` is unauthenticated. It only triggers a reconcile, which reads the
  desired state from the portal, so a stray call cannot create a recorder the
  portal does not want.

## The invisible bot: hidden Prosody domain

By default the bot joins with the portal JWT and is a visible participant under
a reserved display name; the portal's own participant counts and analytics
exclude it by that name. Setting `recorder.hiddenDomain` makes it invisible
with Jitsi's native bot mechanism, the one Jibri uses.

Prosody serves a hidden virtual host (`XMPP_HIDDEN_DOMAIN`, which the bundled
subchart sets to `hidden.<xmpp domain>`, for example `hidden.meet.jitsi`). Each
Jitsi client compares the domain of a participant's real JID with
`config.hiddenDomain` and drops matching participants before they reach its
state: no tile, no list entry, no join notification, not counted. Hiding the
bot does not change what it records: every track still goes through the consent check.

With `recorder.hiddenDomain` set, the recorder Job receives `JITSI_XMPP_DOMAIN`,
`JITSI_XMPP_USER` and `JITSI_XMPP_PASSWORD` (from the Secret named in
`recorder.xmppSecretName`), and the bot logs in with SASL as
`<user>@<hiddenDomain>` instead of presenting the JWT. The chart refuses to
render when the domain is set without the Secret name.

```mermaid
flowchart TD
  A(["Recorder unit starts"]):::job --> B{"hiddenDomain set?"}:::neutral
  B -->|"no"| J["Join with the portal JWT"]:::media
  B -->|"yes"| H["SASL login as the recorder account<br/>on the hidden Prosody domain"]:::media
  H --> Q{"Joined?"}:::neutral
  Q -->|"yes"| I["Invisible: every client drops a JID<br/>on config.hiddenDomain"]:::ok
  Q -->|"no"| J
  J --> Q2{"Joined?"}:::neutral
  Q2 -->|"yes"| V["Records, visible under the reserved bot name"]:::warn
  Q2 -->|"no"| F["Exit non-zero:<br/>the unit fails and is retried"]:::risk

  classDef job fill:#FFF4E5,stroke:#CC7A00,color:#17324D
  classDef media fill:#E0F5F5,stroke:#00A3A3,color:#17324D
  classDef neutral fill:#EEF1F4,stroke:#5C6F82,color:#17324D
  classDef ok fill:#E6F4EC,stroke:#008055,color:#17324D
  classDef warn fill:#FFF4E5,stroke:#CC7A00,color:#17324D
  classDef risk fill:#FBE9EC,stroke:#D1344C,color:#17324D
```

For the login to work, the recorder account must exist on Prosody, be
allowlisted on the MUC so it can enter without a token (the single account,
never the whole domain), and have a pinned password. The values are in
[Setting up recording](../operations/recording-setup.md#make-the-bot-invisible);
the Prosody side is in [How PA Webinar extends Jitsi Meet](jitsi-integration.md).

### Fallback to a visible join

A rejected login (a regenerated password, a missing allowlist entry) must not
cost the event its audio. When the bot never joined the conference with the
hidden-domain login, it runs the whole capture again with the portal JWT and
is visible for the rest of the event. The condition is "never joined", checked
after the capture ends: a room that simply stayed empty is not retried, and a
disconnection in the middle of the event does not make the bot reappear as a
visible participant.

## Runners

The controller creates recorder units through a `RecorderRunner` interface
with two implementations, chosen with `RUNNER`. The reconcile logic, the labels
and the naming are the same in both.

| | Kubernetes (`RUNNER=kubernetes`, Helm) | Docker (`RUNNER=docker`, Compose) |
|---|---|---|
| Unit | A `Job` created from a suspended CronJob template | A container created through the Docker socket |
| Recorder settings | The CronJob's pod template, rendered from `recorder.*` | `RECORDER_IMAGE`, `DOCKER_NETWORK` and every `RECORDER_ENV_<NAME>` variable, passed as `<NAME>` |
| Clean-up | `ttlSecondsAfterFinished` | `AutoRemove` when the container exits |
| Privileges | Namespaced Role only | The Docker socket, which is root-equivalent on the host |

### Kubernetes

Both objects render only when `recorder.enabled` and
`recorder.controller.enabled` are true.

- **Controller:** a one-replica `Deployment` with the `Recreate` strategy (the
  reconcile is idempotent, so no leader election), non-root with a read-only
  root filesystem, a `ServiceAccount`, and a `Service` whose port is named
  `ctrl` so the pod never joins the app Service's endpoints. Its `Role` allows
  `get`/`list` on `batch/cronjobs`, `get`/`list`/`create`/`delete` on
  `batch/jobs`, and `get`/`list` on `pods` and `pods/log`. Nothing is
  cluster-wide.
- **Recorder template:** the CronJob `<fullname>-recorder`, with `suspend: true`
  and a yearly schedule, never runs by itself. The controller copies its
  `jobTemplate.spec` and injects `RECORDING_ID` and `EVENT_ID`. From
  `values.yaml`: `backoffLimit: 1`, `activeDeadlineSeconds: 21600` (6 hours),
  `ttlSecondsAfterFinished: 600`, an `emptyDir` work volume capped by
  `workSizeLimit`, and requests of 1 CPU and 2 GiB. Node disruptions do not
  count as failures (`podFailurePolicy`), the pod runs as non-root with all
  capabilities dropped and without a service-account token.
- **Placement:** the recorder runs on the ordinary application node pool.
  `recorder.nodeSelector` and `recorder.tolerations` are empty by default; it
  needs no GPU and no media node.

### Docker (single VM)

The Compose file defines `recorder-controller` under the `recorder` profile
(`docker compose --profile recorder up`), with `RUNNER=docker` and
`/var/run/docker.sock` mounted. It is the way to run per-participant recording
on a single VM, where Jibri is impractical.

As shipped, the Compose file does not complete a recording; the missing
settings are listed in
[Setting up recording](../operations/recording-setup.md#docker-compose-the-recorder-profile).
Its `cron` loop calls `multitrack-purge` and `recordings-reconcile` among
the others, so track audio and `tracks.json` files go as in the chart, except
for tracks that an event keeps after an AI transcription, which need
`postprod-retention`. Without `jvb-desired-replicas` the edge trigger never
fires (the reconcile tick still runs).

### Images

The bot and controller images are `ghcr.io/italia/pa-webinar-recorder` and
`ghcr.io/italia/pa-webinar-recorder-controller`, published with each release
version and, from the development branch, with a moving `:dev` tag (see
[CI, images and releases](../development/ci-and-release.md)).
The chart's default `imagePullPolicy` is `IfNotPresent`, so a node can keep
serving an old image under the same tag; pin a digest or use `Always` when the
cluster can reach the registry.

## Recording lifecycle

### Data model

`schema.prisma` is the authority. The post-production models hanging off
`Recording` (jobs, artifacts, speakers) are drawn in
[AI post-production](../POSTPROD.md).

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#E6F0FA", "primaryBorderColor": "#0066CC", "primaryTextColor": "#17324D", "lineColor": "#5C6F82", "tertiaryColor": "#F7F9FB", "edgeLabelBackground": "#FFFFFF"}}}%%
erDiagram
  EVENT ||--o{ CALL_SESSION : "call sessions"
  EVENT ||--o{ RECORDING : "recordings"
  CALL_SESSION ||--o| RECORDING : "zero or one"
  RECORDING ||--o{ RECORDING_TRACK : "per-participant audio"
  RECORDING ||--o{ POSTPROD_JOB : "see POSTPROD"

  EVENT {
    boolean recordingEnabled
    boolean autoStartRecording
    boolean multitrackRecordingEnabled
    boolean retainParticipantTracks
    RecordingAudience recordingDestination "declared, nullable"
    RecordingAudience recordingAudience "who sees it published"
    string recordingUrl "latest composite MP4"
    boolean recordingPublished
  }
  CALL_SESSION {
    uuid id PK
    string recordingFilename "Jibri file name"
    jsonb participants "encrypted"
  }
  RECORDING {
    uuid id PK
    uuid callSessionId FK "unique"
    string blobKey "mix key or multitrack placeholder"
    RecordingStatus status
    datetime retentionUntil
    boolean slidesEnabled "synced slides shown"
    int slidesOffsetSec "slide alignment"
    boolean transcriptConsentRule "full video needs a confirmation"
  }
  RECORDING_TRACK {
    uuid id PK
    uuid recordingId FK
    string participantId "Jitsi endpoint id"
    string displayName "encrypted"
    string blobKey "unique per recording"
    int startOffsetMs
    datetime audioPurgedAt
  }
```

Three layers have their own states:

- **the event's video**, tracked on `Event` (below);
- **the `Recording` row**, whose `RecordingStatus` (`READY`, the
  `POSTPROD_*` states, `ARCHIVED`) follows the AI pipeline and its retention,
  owned by [AI post-production](../POSTPROD.md);
- **each `RecordingTrack`**: present, then audio purged (`audioPurgedAt` set),
  then the row deleted.

### States of the event's video

```mermaid
stateDiagram-v2
  direction LR
  state "Temporary (unpublished)" as Temporary
  state "Published" as Published
  state "Deleted" as Deleted

  [*] --> Temporary: Jibri webhook, event not yet published
  [*] --> Published: admin upload (auto-published)
  Temporary --> Published: publish toggle
  Published --> Temporary: unpublish toggle
  Temporary --> Deleted: manual delete or recordingDeleteAfterDays from the event's end
  Published --> Deleted: manual delete or recordingDeleteAfterDays from publication
  Deleted --> [*]

  classDef temp fill:#FFF4E5,stroke:#CC7A00,color:#17324D
  classDef pub fill:#E6F4EC,stroke:#008055,color:#17324D
  classDef gone fill:#FBE9EC,stroke:#D1344C,color:#17324D
  class Temporary temp
  class Published pub
  class Deleted gone
```

- **Temporary (unpublished).** The webhook replaces the event's video
  (`Event.recordingUrl`) and leaves `recordingPublished` as it is, so an MP4 on
  an unpublished event starts here, while one on an already published event
  replaces the public video at once. A temporary recording appears in the
  administration area; the public playback route refuses it. It does not go
  with the event's participant data: it stays until it is deleted by hand, or
  until `recordingDeleteAfterDays` have passed since the event's end.
- **Published by upload.** An administrator, or the organizer who owns the
  event, can upload a video to an event; an administrator can also create a
  publication. Attaching a video this way publishes it unless the caller opts
  out (see
  [The recording and the video library](event-journey.md#the-recording-and-the-video-library)).
  An event that starts recording with that file, not a historical one, starts
  reserved ([Recording destination](#recording-destination)).
- **Published.** The event's recording panel toggles `recordingPublished` (the
  portal stamps `recordingPublishedAt`). A published video lives until it is
  deleted by hand or until `recordingDeleteAfterDays` have passed since
  publication.
- **Period.** `recordingDeleteAfterDays` is the event's choice, from a fixed
  list (`lib/recording/retention-options.ts`), in the wizard, on the recording
  panel and on the event template; 365 days by default. Empty keeps the
  recording until someone deletes it, and is offered only where an
  administrator allows it (`SiteSetting.recordingKeepForeverAllowed`,
  `lib/recording/keep-forever.ts`). It counts from publication while the video
  is published and from the event's end otherwise, never before the period was
  chosen, the video unpublished or removed, or a new file attached
  (`Event.recordingRetentionFrom`); removing the video does not reset it. On
  an event created before this rule (`Event.legacyRecordingRetention`) a video
  that is not published goes at the latest with the participants' data,
  counted from the event's end or from a later unpublication or new file, and
  the period can only be shortened (`lib/recording/legacy-retention.ts`). At
  30 days before its end the people running the event get an email
  (`lib/recording/deletion-notice.ts`). At
  its end the cleanup deletes the files of every session and
  hands the outputs to `postprod-retention`
  ([Recording retention](../GDPR.md#recording-retention)). For as long as the
  recording exists, the proofs of its consents outlive the registrations
  ([Deleting data](data-model.md#deleting-data)).
- **Audience.** `Event.recordingAudience` says who sees a published recording
  and what comes from it (the video, the transcript, the summary, the
  translations, the dubbing, the slides beside the video): `PUBLIC`, anyone
  who opens the event page, or `REGISTRANTS`, people who registered for the
  event, including those who never joined the room. One rule decides it,
  `lib/recording/audience.ts`, and the event page, the player
  (`/api/events/<slug>/recording`), the slides and the post-production routes
  all apply it. A registrant proves the registration with the event access
  cookie, which lasts until a few hours after the event, or with the viewing
  cookie (`recording_access_<eventId>`): the "recording available" email sends
  each registrant a personal link, `/api/events/<slug>/recording/access?t=…`,
  that sets it. The link is signed for viewing only and does not open the
  room; it stops working when the registration is deleted. On an event with a
  declared destination, `REGISTRANTS` does not depend on `postEventPublic`: the
  page can stay private and a registrant still opens it, with its other
  sections, and `postEventPublicUntil` still applies. A registrant loses access
  when the registration is deleted, also by the data retention cleanup, and
  only the staff keep it. Someone who registered and also manages the event
  arrives from the personal link with `?anteprima=1`. The responses that
  shared caches keep (`/api/events`, `/api/events/<slug>`, the video library)
  carry a recording only when it is published with the audience `PUBLIC` and
  inside the post-event window, whatever the event's status (`videoPerTutti`),
  and the video library lists only those. The home page and the event list
  apply the same rule. The staff who manage the event see the recording before
  it is published: the recording panel links to the event page with
  `?anteprima=1`, which shows the page as it will be published, with a notice,
  and is not indexed.
- **Deleted.** `DELETE /api/events/<slug>/recording` (moderator link) removes
  the stored objects, clears the event's recording fields and the call sessions
  that point to the same file, and writes a `RECORDING_DELETED` entry to the
  GDPR audit log. Taking the video off with `recordingUrl: null` on
  `PUT /api/events/{id}` or `PATCH /api/admin/publications/{id}` clears the same
  fields and leaves the object in storage: nothing references it any more, so
  `recordings-reconcile` lists it as an orphan and deletes it after the grace
  period. The cleanup job deletes the video when either retention window ends.

A separate field, `Event.tempRecordingUrl`, holds an optional catch-up URL that
the waiting room plays while the event is `LIVE`, unless the recording is
reserved, by its destination or by its audience. No component of the platform
fills it automatically: it is set through the event update API, which refuses a
new URL on an event with a reserved destination. The cleanup
job's fixed-window deletion applies only when `Event.tempRecordingStartedAt`
is set, and the update API does not set it. A URL set through the API is
therefore removed by `DELETE /api/events/<slug>/recording`, or its object is
deleted when the event's data retention expires. The durations of every window
are in [GDPR](../GDPR.md).

### Per-participant tracks

Tracks are intermediate input. By default the `multitrack-purge` job deletes a
track's audio as soon as a `TRANSCRIBE_MULTITRACK` job for its recording is
`DONE` and no transcription or archive job that reads the tracks is still
pending or running, then stamps `audioPurgedAt`. With **Keep per-participant
tracks** (`Event.retainParticipantTracks`) on, `multitrack-purge` skips them,
which makes the downloadable archive and per-speaker playback possible. Its
branch for kept tracks waits on `Recording.retentionUntil`, which the platform
never sets, so kept tracks are deleted by `postprod-retention` once the event
is `ENDED` or `ARCHIVED` and its data retention (`endsAt` +
`dataRetentionDays`) has passed, whether or not the video is published. That
job exists in the chart only when `postprod.enabled` and
`postprod.retention.enabled` are both true. Without post-production no
transcription consumes the tracks, kept or not, and `multitrack-purge` deletes
them at the same point. The retention regimes are
described in [Recordings, voice data and AI outputs](../privacy/recordings-and-ai.md).

### Background jobs that touch recordings

| Job | What it does to recordings |
|---|---|
| `cleanup` | Deletes catch-up URLs past their fixed window (only when `tempRecordingStartedAt` is set). At the end of the recording's period (`recordingDeleteAfterDays`) it deletes the video objects of the event and of every session and the catch-up URL, clears the fields that point to them and the publication, deletes the transcript from captions and the speaker records, fails open jobs and sets `Recording.retentionUntil`. When an event's data retention expires, it deletes the object of the catch-up URL, deletes the track rows whose audio was already purged and clears the participant lists of its call sessions; the video and the transcripts stay. |
| `multitrack-purge` | Deletes per-participant track audio once transcription is done, for events that do not keep their tracks, and tracks that no transcription consumed when the event's data retention expires. Its branch for kept tracks applies only when `Recording.retentionUntil` is set, which the cleanup does at the end of the recording's period. With the last track of a recording it deletes the recording's `tracks.json`, as `postprod-retention` does. In the chart it exists when `postprod.enabled` or `recorder.enabled` is true. |
| `postprod-retention` | Purges the remaining per-participant tracks, including kept ones, once the event's data retention has passed, published or not; purges post-production artifacts, speaker records and job payloads only from `Recording.retentionUntil`, which the cleanup sets at the end of the recording's period. See [AI post-production](../POSTPROD.md). |
| `recordings-reconcile` | Lists every object under `recordings/` in the recordings storage domain, by key without the `recordings/` prefix, and compares it with names derived from `Event.recordingUrl` and `CallSession.recordingUrl` (the URL path after its first segment) and with `CallSession.recordingFilename`, and, while the event's data retention lasts (or a later retention date of the recording, or a pipeline task that reads them), with the keys of the per-participant tracks whose audio is still present and the `tracks.json` of their recordings. An object with no match becomes an orphan, shown in the **Orphans** tab of **Video recordings** in the administration area. Orphans are deleted after `SiteSetting.orphanRecordingGraceDays` unless an administrator marks them **Keep**; **Delete now** deletes them at the next run. It never re-links an orphan to an event. See [Known limitations](#known-limitations) for what the match misses. |

Schedules, Helm keys and what breaks when a job does not run are in
[Scheduled and background jobs](background-jobs.md).

### Hand-off to post-production

| Case | Root job | Enqueued by |
|---|---|---|
| Jibri only | `TRANSCRIBE` on the MP4 | Staff, confirming that every voice consented ([How work enters the queue](../POSTPROD.md#how-work-enters-the-queue)). The webhook does it, when `aiTranscriptEnabled`, only for a `Recording` without `transcriptConsentRule` on an event that asked no per-voice consent |
| Multitrack only | `TRANSCRIBE_MULTITRACK` on the tracks | The manifest ingest |
| Both | `TRANSCRIBE_MULTITRACK`; the MP4 is attached to the same `Recording`, where the archive job finds it | The manifest ingest (the webhook enqueues nothing) |

Enqueueing snapshots the event's AI flags onto the recording and does nothing
while the site-wide AI pipeline switch is off, or for a recording whose
transcript from live captions was corrected by hand, which an AI transcript
would replace ([Live captions](live-captions.md#transcript-from-captions)). On demand, an `ARCHIVE` job can
mux the composite video, the retained per-participant tracks (labeled with
names, where the consent covers them) and the subtitles into one MKV, available to administrators and the
event's organizer from the administration area, never through a moderator
link or publicly. From here on, the pipeline is described in
[AI post-production](../POSTPROD.md).

## Playback

- **Public video.** The event page plays the recording through
  `GET /api/events/<slug>/recording`, which answers only for a published
  recording of an `ENDED` or `ARCHIVED` event (`404` without a recording, `403`
  otherwise). It redirects (`302`) to a signed read URL valid for 120 minutes,
  so the browser streams straight from object storage with range requests and
  the portal never proxies the bytes. If signing fails, it redirects to the
  stored URL. Which events the **Video library** lists is described in
  [The recording and the video library](event-journey.md#the-recording-and-the-video-library).
- **Progressive streaming.** The faststart re-mux in the finalize script puts
  the index at the start of the file, so playback begins before the download
  ends.
- **Tracks in the player.** The player (`app/src/components/events/video-player.tsx`)
  adds WebVTT subtitles from `/api/events/<slug>/postprod/subtitle/<lang>` and
  alternative audio from `/api/events/<slug>/postprod/dubbed-audio/<lang>`,
  kept in sync with the video and marked as synthetic. When tracks are
  retained, the administration area can play each participant's track at its
  offset. See [AI post-production](../POSTPROD.md).
- **Content Security Policy.** The storage host must be allowed in
  `media-src`; see [Content Security Policy](../SECURITY-CSP.md).

### Synced slides

Jibri records the Jitsi page, not the portal, so a PDF presented in the room
([Presentation](live-interaction.md#presentation)) is not in the video. The
room's journal has it: `presentation.started`, `presentation.page` and
`presentation.stopped`, with the server time, the material, the page and the
title. The event page puts the pages back beside the published video
(`app/src/lib/presentation/recording-slides.ts`, pure, and
`recording-slides-data.ts`, which reads the database).

- **Which recording.** The page plays `Event.recordingUrl`. Slides go beside
  it only when it is the file of a room recording: the `Recording` whose call
  session has the same `recordingUrl`, as the recording webhook writes both.
  That recording gives the time base, the duration and the staff's choices. An
  event recorded in several segments has one `Recording` per segment, and the
  page shows the slides of the segment it plays; a video uploaded by hand has
  no `Recording`, no time base and no slides.
- **Time base.** The file of a room recording is the Jibri composite, which
  arrives with the webhook at the end of its call session, after the video
  ended. Zero is the start of the recording reported by the room
  (`recording.started`, `videoSegmentFromJournal`). With a duration, it is
  the start of the closed segment (a start and the `recording.stopped` that
  follows it, before the arrival) whose length best matches the duration,
  among those starting around the arrival minus the duration; without
  journaled stops, the start closest to that estimate, preferring those not
  after it, so that a recording stopped and restarted at once does not take
  the next start. Without any start, the estimate itself. Without a
  duration, the last closed segment before the arrival, which also gives
  the end; with none, the last start up to the arrival. Either way the
  entries of another segment of the same event never fall into this
  video. For a multitrack recording this differs from the zero of its
  transcript, which is the start of the tracks: the recorder begins when the
  room goes live, the composite video when a moderator presses **Start
  recording**. A journal entry at server time `at` lands at
  `(at − zero) + Recording.slidesOffsetSec` seconds in the video.
- **From entries to cues.** The entries are read in time order as a state
  machine: a start puts a document on screen from a page, a page change moves
  it (and also names the document on screen), a stop of the document on screen
  clears it, and `event.ended` closes the room. What happens before the first
  frame decides the opening page; what happens after the end of the video is
  not in it. Consecutive identical states merge, so a handover on the same page
  opens no new cue. The result is a list of non-overlapping cues
  `{start, end, materialId, page}` in video seconds.
- **Which materials.** A cue stays only when its material is still an
  uploaded PDF of the event (`isPresentableMaterial`) and visible after the
  event (`ALWAYS` or `AFTER`, `lib/events/material-visibility.ts`). Other
  cues are dropped and leave a gap. With no cue left, with
  `Recording.slidesEnabled` off, or with the page's materials switched off
  (`postEventShowMaterials`), the page gets no slides: it never shows a
  document it does not already list.
- **Serving the PDF.** The page receives the cues and, per material, a
  `fileUrl` on `GET /api/events/<slug>/recording/slides?m=<materialId>`. That
  route answers only while the concluded page is public
  (`isEventPageVisible`), or a reserved recording is open to registrants
  (`apertaAgliIscritti`), and the video published, checks first that the
  material can be shown and was presented in the room, then recomputes the
  slides and serves only a material among them, streaming it from files storage through
  a short-lived signed URL that never leaves the server
  (`lib/presentation/serve-pdf.ts`, shared with the room's presentation file
  route), with `Cache-Control: private, no-store`. It never hands out the
  material's `/api/assets` address. The page and the route keep what they
  read from the journal and the materials for 30 seconds per recording, in
  each app process; the staff's switch and correction apply at once.
- **In the browser.** `app/src/components/presentation/recording-slides.tsx`
  follows the `<video>` element on `timeupdate`, `seeked` and
  `loadedmetadata`, and on every animation frame while it plays, and re-renders
  only when the video crosses a cue boundary. It downloads each PDF once, the
  one on screen or the next one coming, and renders the page with the same
  pdf.js as the room, under `worker-src 'self'`.
- **Staff.** `GET` and `PATCH /api/admin/postprod/recordings/<id>/slides`
  (managers of the event) read the journal entries on the recording's time
  base and the presented materials with the reason one is not shown, and
  change `slidesEnabled` and `slidesOffsetSec` (whole seconds, within ±3600).
  The preview in the recording's **Slides** tab recomputes the cues in the
  browser with the same functions at every correction, plays the recording
  from `/api/admin/postprod/recordings/<id>/media`, and reads the PDFs from
  `/api/admin/postprod/recordings/<id>/slides/file`.
- **Limit.** Only a moderator's **End for everyone** writes `event.ended` to
  the journal. When the platform closes the room on its own (the lifecycle
  job) and nobody stopped the presentation, the last page stays beside the
  video until its end.

## Known limitations

- **People without the consent in the composite.** Jibri's session leaves them
  out through a Jitsi feature and a mark written by `mod_pa_media_lock`: retry it
  after every Jitsi upgrade, and restart Prosody when the module changes. A
  dedicated track for each person would keep them out by construction
  ([Roadmap](../ROADMAP.md)).
- **Custom consent text.** `Event.recordingConsentText` appears on the
  registration form, in the waiting room, in the room's consents dialog and in
  the notices above the conference. Nothing checks it against the destination,
  so it can contradict the box and the privacy sheet. It is not shown where
  there is no composite video, and no proof records it. A
  translation override of `gdpr.consent.recording` does not reach the texts of
  a declared destination, which are keys of their own.
- **A lost viewing link on a private page.** A registrant asks for the personal
  link again from the event page. With the page private, a reserved recording
  has no such form.
- **Instant calls have no destination.** Their participants are asked about
  their voice in the room, when a recording starts
  ([In instant calls](../GDPR.md#in-instant-calls)); the consents say nothing
  about where the video goes, and publishing it shows the warning of events
  without a destination.
- **Per-track consent needs Prosody's occupants module.** The portal learns
  which seat stands behind an endpoint only from `mod_pa_occupants`. Without
  it, as with an external Jitsi that does not load it, the recorder records no
  track at all; the chart refuses to render `recorder.enabled` when
  `XMPP_MUC_MODULES` does not load `pa_occupants`. A track whose seat the
  portal still does not know after the last retry is skipped for its whole
  session.
- **Recording indicator.** The room signals a recording from two sources:
  Jibri's own status event, and the `capture` field of
  `GET /api/events/{slug}/lifecycle` (`app/src/lib/live/capture-state.ts`),
  which the room reads every five seconds and which says from the event's
  configuration that the per-participant recorder should be running. A recorder
  that is still starting counts as running, so the signal can come on a few
  seconds before the bot joins.
- **A PDF presented in the room is not in the video.** Jibri records the
  Jitsi page, and the presentation area belongs to the portal around it; the
  multitrack recorder captures audio only. The pages reach the recording only
  if the presenter also shares their screen in the call, which the room
  suggests while a recording runs. The live action journal still records
  each start, page shown and stop, so the AI timeline and summary know which
  page was on screen and when ([Presentation](live-interaction.md#presentation)).
- **One composite recording at a time.** The JVB scaler asks for at most one
  Jibri replica.
- **A second multitrack recording in one event.** The portal recognizes the
  event's multitrack `Recording` by its placeholder key, and a Jibri webhook
  replaces that key. If a composite recording finishes while the event is
  still `LIVE` (a moderator stops Jibri and starts it again), the next
  desired-state call creates a second multitrack `Recording`, and the
  controller starts a second recorder while the first one is still running.
  The event then gets two sets of tracks and two `TRANSCRIBE_MULTITRACK`
  pipelines.
- **A second recorder run for the same recording.** The bot pod is never
  moved by the cluster autoscaler (`safe-to-evict: "false"`), but a node drain
  or a lost node can still stop it while the event is `LIVE`. On `SIGTERM` the
  bot closes the capture as it would at the end of the event, uploads the
  tracks recorded so far, sends the manifest with `interrupted: true` and
  exits with code 143. A clean exit would mark the Job complete and nothing
  would record the rest; on a failure the Job starts a new pod, and the
  chart's `podFailurePolicy` does not count a disruption against
  `recorder.backoffLimit`. Each run prefixes its
  track files with its own start time, so the second run never overwrites the
  first in storage. The portal keeps all tracks on one zero, the earliest
  first frame (`lib/recorder/track-zero.ts`), and shifts the offsets of the
  other run onto it; the alignment is as good as the agreement of the node
  clocks. A manifest marked `interrupted` while the event is still open (not
  `ENDED` or `ARCHIVED`) stores its tracks but does not enqueue the pipeline:
  the run that reaches the end enqueues it, with every track. If no later run
  sends a manifest (it captures nothing, or its pod fails for good), no
  pipeline starts until an administrator runs it. The silence guard looks at
  every track of the recording, so a short silent last run does not discard
  the audio of an earlier one. A run that ends
  on its own while the event is still `LIVE` (an empty room, then people come
  back) still enqueues at its end; the next run's tracks are stored, but the
  enqueue is idempotent per pipeline run (`Recording.runCount`), so they do
  not start a new transcription. The ingest still resets the recording's
  status: if every job of the pipeline already exists, the status stays
  `POSTPROD_QUEUED` with nothing to move it on, and the public transcript and
  downloads, which require `POSTPROD_DONE` or `POSTPROD_PARTIAL`, disappear.
  If every track of the recording is silent, the silence guard marks it
  `POSTPROD_FAILED` instead.
- **Orphan sweep and event videos.** `recordings-reconcile` derives a name from
  `Event.recordingUrl` by dropping the URL's first path segment, which matches
  the listed object only for virtual-hosted AWS S3 URLs. On Azure Blob, and on
  S3-compatible storage with a custom endpoint (path-style URLs, the default
  when an endpoint is set, as with MinIO), the derived name keeps the
  `recordings/` prefix and never matches. Jibri MP4s still match through
  `CallSession.recordingFilename`. A video referenced only by
  `Event.recordingUrl`, such as an upload to an event or a publication, appears
  under **Orphans** and is deleted after `SiteSetting.orphanRecordingGraceDays`
  (30 days by default in `schema.prisma`), even when it is published, unless an
  administrator marks it **Keep**. The chart runs the job by default
  (`cronjobs.recordingsReconcile.enabled: true` in `values.yaml`).
- **No automatic transcript when the recorder captures nothing.** On an event
  with per-participant recording, the Jibri webhook does not enqueue
  post-production. If the recorder produced no tracks, no pipeline starts
  until an administrator runs it.
- **Webhook failures.** An MP4 uploaded without a successful webhook becomes an
  orphan and is not linked to its event automatically.
- **Compose.** The per-participant path needs the additions listed under
  [Docker (single VM)](#docker-single-vm).

## Related pages

- [Setting up recording](../operations/recording-setup.md): the values that turn each path on.
- [Object storage](../configuration/storage.md): the recordings domain and its providers.
- [AI post-production](../POSTPROD.md): what happens after the hand-off.
- [GDPR](../GDPR.md) and [Recordings, voice data and AI outputs](../privacy/recordings-and-ai.md): retention and legal bases.
- [How PA Webinar extends Jitsi Meet](jitsi-integration.md): Prosody, the hidden domain and the IFrame API.
- [Event lifecycle](event-lifecycle.md) and [Scaling the media plane](scaling.md): when events are `LIVE` and how Jibri is scaled.
- [Data model](data-model.md) and [Scheduled and background jobs](background-jobs.md).
- [ADR-006](../adr/006-recording-and-storage.md) and [ADR-013](../adr/013-multitrack-speaker-attribution.md).
