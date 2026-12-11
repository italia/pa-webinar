# AI post-production

PA Webinar can turn an event recording into a transcript, subtitles, a
structured summary, translations and dubbed audio. The work runs after the
event, on a GPU node pool inside the installation's own Kubernetes cluster,
with open-weights models that the operator hosts. No recording, transcript or
summary is sent to an external AI service.

The pipeline is optional and off by default. The chart renders none of it
until `postprod.enabled` is set, and the portal queues no work until an
administrator turns on the site-wide switch and an event opts in.

This page is for operators who enable the pipeline, for developers of
`app/src/lib/ai` and `infra/ai/worker`, and for data protection officers who
need the transparency facts. Related pages:

- the decision: [ADR-016](adr/016-in-cluster-ai-postproduction.md); per-participant
  recording: [ADR-013](adr/013-multitrack-speaker-attribution.md);
- how recordings are captured: [Recording](architecture/recording.md);
- legal bases, voice data and retention regimes:
  [Recordings, voice data and AI outputs](privacy/recordings-and-ai.md);
- GPU memory and quota needs: [Provisioning a GPU node pool](#provisioning-a-gpu-node-pool);
  node pool layout per cloud: [Infrastructure](INFRASTRUCTURE.md#node-pools).

**On this page:**
[What it produces](#what-it-produces) ·
[Data sovereignty](#data-sovereignty) ·
[Architecture and inputs](#architecture-and-inputs) ·
[Job graph](#job-graph) ·
[Queue semantics](#queue-semantics) ·
[Orchestrator and worker](#orchestrator-and-worker) ·
[Models](#models) ·
[Data model and storage](#data-model-and-storage) ·
[Operational checklist](#operational-checklist) ·
[Configuration](#configuration) ·
[Provisioning a GPU node pool](#provisioning-a-gpu-node-pool) ·
[Administration](#administration) ·
[Removal from a recording](#removal-from-a-recording) ·
[Public experience](#public-experience) ·
[The event report](#the-event-report) ·
[Event text translation](#event-text-translation) ·
[Transparency (AI Act Article 50)](#transparency-ai-act-article-50) ·
[Observability](#observability) ·
[Local development and tests](#local-development-and-tests) ·
[Troubleshooting](#troubleshooting) ·
[Known limitations](#known-limitations)

## What it produces

Every output is a `PostprodArtifact` row that points to one file in object
storage. `PostprodArtifactType` in `app/prisma/schema.prisma` is the
authoritative list. The one exception is the transcript built from live
captions (see below), which is not produced by this pipeline and has no file.
The event report (`REPORT`) produces no artifact at all: its result is stored
on the event ([The event report](#the-event-report)). Neither does the machine
translation of an event's title and description (`TRANSLATE_TEXT`): it goes
into the event's title and description, in the languages that are empty or
already machine-translated, and is marked as machine text
([Event text translation](#event-text-translation)).

| Artifact type | Produced by | Language | Contents | Where it is used |
|---|---|---|---|---|
| `TRANSCRIPT_JSON` | `TRANSCRIBE`, `TRANSCRIBE_MULTITRACK` | none | Segments with start, end, text, speaker label and recognition scores, plus the speaker list | Transcript panel, editor, `.txt` and `.srt` downloads |
| `TRANSCRIPT_VTT` | `TRANSCRIBE`, `TRANSCRIBE_MULTITRACK` | source | WebVTT subtitles with a `<v>` voice tag per speaker | Player subtitle track; `.vtt` download, served by the subtitle endpoint |
| `TRANSCRIPT_TXT` | `TRANSCRIBE`, `TRANSCRIBE_MULTITRACK` | source | Plain text with speaker prefixes | Stored only; the `.txt` download is built from `TRANSCRIPT_JSON` |
| `WAVEFORM_JSON` | `TRANSCRIBE`, optional | none | Normalized audio peaks | Waveform in the transcript editor |
| `SUMMARY_JSON` | `SUMMARIZE`; `TRANSLATE` for each target language | source or target | Overall summary, key decisions, action items, topics with a start time, which follow the agenda's chapters when the event used the agenda | Summary card and topic chips on the post-event page |
| `SUMMARY_MD` | `SUMMARIZE` | source | Markdown rendered from `SUMMARY_JSON` without a second model call | Summary tab, `.md` download |
| `TRANSLATION_VTT` | `TRANSLATE` | target | Translated subtitles on the original timings | Player subtitle track |
| `TRANSLATION_MD` | `TRANSLATE` | target | Markdown of the translated summary | Summary tab in that language |
| `DUBBED_AUDIO` | `DUB` | target | AAC audio in an `.m4a` file, synthetic voices aligned to the subtitle timings | Alternative audio in the player |
| `DUBBED_VIDEO` | `DUB`, optional | target | The source video with the dubbed audio track | Listed in the administration area; no route serves it |
| `ARCHIVE_MKV` | `ARCHIVE`, on demand | none | Composite video, one audio track per participant labeled with the name, source subtitles | Administration area only: administrators and the event's organizer |

`SUBTITLE` (job kind) and `SUBTITLE_VTT` (artifact type) exist in the enums,
but nothing enqueues or produces them: source subtitles are `TRANSCRIPT_VTT` and
translated subtitles are `TRANSLATION_VTT`.

**Out of scope, by design:**

- **Voice cloning.** Dubbing uses catalog synthetic voices only. The pipeline
  does not analyze, store or reproduce a participant's voice to synthesize
  speech.
- **Live captions.** Everything here runs after the event on the finished
  recording. Captions during the event are a separate service, a streaming
  recognizer on CPU next to the conference ([Live captions](architecture/live-captions.md)).
  It shares this pipeline's glossary and its sovereignty rule, not its queue.

**The transcript from live captions.** An event with **Transcript from
captions** gets a transcript without this pipeline and without a GPU: after
the event, the caption sentences of the people who consented become a
`TRANSCRIPT_JSON` artifact with `modelId` `live-captions`, in the same shape
as the pipeline's, kept only in the database (`inlineBody`, empty `blobKey`).
It goes on the event's recording with media (a file, or per-participant
tracks once their manifest has given the media start), timed from the same
zero this pipeline uses (`recordingTimeZero`); when the event has none, on a
recording without media (empty `blobKey`, status `POSTPROD_DONE`). It moves to
the recording with media when that arrives later. A recording with media and
no source language gets the transcript's. While this pipeline is transcribing
a recording of the event, nothing is built or moved (`ai-in-corso`); if the
job fails, a later pass builds it. The editor, the speaker names, the erasure
mode, the `.txt` and `.srt` downloads and the event page use it like an AI
transcript ([Public experience](#public-experience) has the conditions); no
subtitle track, summary or translation is made from it, so the **Download**
menu offers no `.vtt`. It is never built while any recording of the event
carries an AI transcript or one corrected by hand: the builder checks, and
reads the sentences, under a per-event database lock, which the registration
of an AI transcript and an erasure request for the same event also take.

A later run of this pipeline on the same recording replaces it: when the AI
transcript is registered, the speaker labels of the transcript from captions,
with their names, are deleted before the AI's are written, and the event's
recordings without media whose transcript from captions was not corrected by
hand are deleted (`app/src/app/api/internal/postprod-artifact/route.ts`).
Because an AI transcript would also discard manual corrections, the automatic
enqueue does nothing, and **Generate AI** and **Re-run** answer `409`, for a
recording whose transcript from captions was corrected by hand. How it is
built and who decides what it keeps:
[Live captions](architecture/live-captions.md#transcript-from-captions).

## Data sovereignty

All inference runs inside the cluster: speech recognition and alignment
(WhisperX), diarization (pyannote.audio), the language model (vLLM), speech
synthesis (Piper) and, for event titles and descriptions, the CPU translation
engine (llama.cpp with EuroLLM-9B-Instruct). Three rules in the code keep it
that way:

- **Closed provider lists.** `app/src/lib/ai/providers.ts` declares one
  allowed value per engine: `vllm` for the language model, `whisperx` for
  speech recognition, `piper` for synthesis. The site settings store the
  engine as text, but the claim endpoint parses it through these enums, so any
  other value makes the claim fail. Adding a backend means adding an enum
  value, a resolver branch and a worker implementation, and the backend must
  run in-cluster. The CPU translation engine follows the same rule:
  `resolveMtProvider` returns the address the chart gives the portal
  (`AI_MT_BASE_URL`), and without one the feature is not offered at all;
  there is no fallback to vLLM.
- **The portal decides, the worker executes.** The worker holds no endpoint
  or model configuration of its own. Every claim response carries
  `providerHints` (engine, vLLM base URL, model ids, voice path), resolved by
  the portal from its own environment.
- **Narrow data paths.** The worker talks to three places: the portal's
  internal API, object storage through presigned URLs, and the vLLM service
  named in `providerHints` (or, for `TRANSLATE_TEXT`, the CPU translation
  engine named there). Model weights are read from a volume mounted at
  `/models`, and the image sets `HF_HUB_OFFLINE=1`.

Two components download public model weights (never data) outside the
Hugging Face offline switch when their files are missing from the cache: the
torchaudio alignment models that WhisperX uses for some languages, and the
AudioSeal watermark generator. The [operational checklist](#operational-checklist)
seeds both. The CPU translation engine downloads its weights when its pod
starts, from a URL pinned to a repository revision (`postprod.mt.model.url`),
and checks the file's SHA-256 before the server starts: a different file stops
the pod. An installation without Internet access points the URL to an internal
mirror of the same file.

The engine addresses are checked as well (`app/src/lib/ai/endpoint-policy.ts`,
`infra/ai/worker/endpoint_policy.py`, the same rules). An IP address passes
when it is loopback or private (`10.0.0.0/8`, `172.16.0.0/12`,
`192.168.0.0/16`, `100.64.0.0/10`, IPv6 unique-local), or in GKE's default
Service range (`34.118.224.0/20`, a Google-owned block GKE gives ClusterIPs
from) on a cluster that uses it, which the address of the API Service in
`KUBERNETES_SERVICE_HOST` tells; a name passes when every address it resolves to does, as a Service
name resolves to its ClusterIP. A cluster whose pods or Services use other
public addresses privately lists those ranges in `AI_INTERNAL_CIDRS`
(comma-separated, in `app.env` and in the worker's environment): an entry
that is not a range stops the portal in production and fails the job. A
name that resolves outside is refused whatever it ends with: an
`ExternalName` Service that points to a public API, or
`metadata.google.internal`. Link-local addresses, where the cloud metadata
service answers, never pass, even inside a range of `AI_INTERNAL_CIDRS`.

- **The portal, at start-up.** In production it refuses to start when
  `AI_VLLM_BASE_URL` or `AI_MT_BASE_URL` is outside the cluster. A name that
  does not resolve at that moment, because the engine is not deployed yet or
  DNS is slow while the pod starts, is only logged: the portal does not stop
  for an engine it cannot check. Outside production it only warns.
- **The worker, before each job.** It checks the address of the engine the
  job calls: vLLM for transcription, summary, translation and the event
  report, the CPU translation engine for event texts. Dubbing, archive,
  redaction and subtitles call neither, and are not checked. A refused job
  ends `FAILED` at once with the reason in its error, without the retries
  that would wake the GPU pool again. A name that does not resolve is left
  to the call itself, which fails and is retried.

An installation that sends transcripts to an engine outside the cluster on
purpose sets `AI_ALLOW_EXTERNAL_ENDPOINT=true` in `app.env` and in the
worker's environment (`postprod.worker.extraEnv` and
`postprod.worker.cpu.extraEnv`): the worker reads its own environment, not
the portal's.

With `networkPolicy.enabled` (off by default) the worker pods, with and
without a GPU, have their own policy, `<fullname>-postprod-worker`
(`networkPolicy.postprodWorker.enabled`, on by default). Nothing comes in.
DNS, the portal, vLLM, the CPU translation engine and HTTPS go out, then the
portal's `networkPolicy.egress.extraRules` and
`networkPolicy.postprodWorker.extraEgressRules`. For vLLM the default is any
pod of the cluster on port 8000, never an address outside it; set
`networkPolicy.postprodWorker.llm` for another port or to name the
namespace. HTTPS carries object storage, through presigned URLs, and the
model downloads. Object storage inside the cluster on another port, as
MinIO on 9000, is reached through the rule that already lets the portal
reach it in `networkPolicy.egress.extraRules`. With object storage inside
the cluster and the models already in the cache, set
`networkPolicy.postprodWorker.allowHttps: false`: the worker then reaches
nothing outside the cluster. The CPU translation engine has its own
policy too. It admits only the CPU worker on port 8080 and lets out only DNS
and HTTPS (the model download).

## Architecture and inputs

### The pipeline at a glance

```mermaid
flowchart LR
  IN["Inputs<br/>Jibri webhook · track manifest<br/>admin actions"]:::neutral
  API["Portal API<br/>sole owner of the queue"]:::portal
  Q[("PostgreSQL<br/>postprod_jobs · artifact rows")]:::data
  ORC["Orchestrator<br/>CronJob, every minute"]:::job
  W["Worker Job<br/>GPU node pool"]:::optional
  V["vLLM<br/>in-cluster, OpenAI-compatible"]:::optional
  S[("Object storage<br/>postprod/")]:::data
  P["Event page<br/>subtitles · dubbed audio<br/>transcript · summary"]:::portal
  X["External AI APIs<br/>never called"]:::risk

  IN -->|"enqueue"| API
  API <-->|"jobs and<br/>artifact rows"| Q
  ORC -->|"desired count<br/>/api/internal/postprod-pending"| API
  ORC -->|"kubectl create job<br/>--from=cronjob"| W
  W <-->|"claim · progress · register<br/>/api/internal/*"| API
  W -->|"summaries,<br/>translations"| V
  W -->|"PUT to presigned URLs"| S
  API -->|"public endpoints,<br/>published recordings only"| P
  S -.->|"signed URLs for media"| P
  W -.-x|"no code path"| X

  classDef portal fill:#E6F0FA,stroke:#0066CC,color:#17324D
  classDef neutral fill:#EEF1F4,stroke:#5C6F82,color:#17324D
  classDef data fill:#E5F3EE,stroke:#008055,color:#17324D
  classDef job fill:#E0F5F5,stroke:#00A3A3,color:#17324D
  classDef optional fill:#E0F5F5,stroke:#00A3A3,color:#17324D,stroke-dasharray:5 3
  classDef risk fill:#FBE9EC,stroke:#D1344C,color:#17324D
```

The queue lives in PostgreSQL behind the portal, following the same outbox
pattern as the email queue. Scaling follows the JVB scaler's pattern: a
CronJob asks the portal for a number and acts on the cluster. There is no
workflow engine, no KEDA and no Redis stream. Dashed nodes run only while
there is work: the GPU node pool scales to zero between runs.

### How work enters the queue

| Input | Trigger | Root job |
|---|---|---|
| Composite recording | Jibri's finalize script calls `POST /api/webhooks/recording` (bearer `CRON_API_KEY`, plus an HMAC signature when `RECORDING_WEBHOOK_SECRET` is set; see [Recording](architecture/recording.md)). The portal creates the `CallSession` and `Recording` rows and enqueues when the event has `aiTranscriptEnabled`. If the event already has a per-participant recording, the webhook only attaches the MP4 to it and enqueues nothing. The composite video holds every voice and cannot be divided by person, so a recording with `transcriptConsentRule` needs a confirmation from staff, even if only the hosts speak: every row created after that column was added has it, whoever creates it (`app/src/lib/ai/voice-consent.ts`). An older row needs it only on an event where each person was asked for the transcription consent. In both cases the webhook enqueues nothing, logs a warning, and answers `postprodAwaitsVoiceConsent: true`; the recording page says so next to **Generate AI**, and the event's closing checklist lists it for the staff ([Recordings, voice data and AI outputs](privacy/recordings-and-ai.md#transcript-from-live-captions)). | `TRANSCRIBE` |
| Per-participant tracks | The recorder bot calls `POST /api/internal/multitrack-manifest` at the end of the event. The portal stores one `RecordingTrack` per track and enqueues. A silence guard marks the recording `POSTPROD_FAILED` instead when every track is silent. When no track can be transcribed, nothing is enqueued and a warning is logged (see below). | `TRANSCRIBE_MULTITRACK` |
| **End for everyone** | The moderator ticks **Generate AI transcript and summary from the recording (once processing finishes)**. The event gets `aiTranscriptEnabled` and `aiSummaryEnabled`, and the webhook enqueues when the recording arrives, except where the video waits for the confirmation (see the row above). The checkbox appears only when the event records, the site switch is on and the event already uses an AI option. | as above |
| **Generate AI now** (event page) and **Generate AI** (recording page) | `POST /api/admin/events/<id>/generate-ai` and `POST /api/admin/postprod/recordings/<id>/generate-ai` turn on transcription and summary for the event and enqueue in the same transaction, for a recording that already exists. The event-page route acts on the event's newest recording with a media file. The optional JSON body takes `summary`, `translation` (recording route only) and `allVoicesConsented`, all booleans; other fields are ignored, and a body that is not JSON, or is not sent with `Content-Type: application/json`, counts as empty. On a composite video that needs the confirmation (see the first row), the routes answer `409 VOICE_CONSENT_REQUIRED` until `allVoicesConsented: true` confirms that everyone who speaks in it has consented; the confirmation goes to the admin audit log. | detected |
| **Re-run** | `POST /api/admin/postprod/recordings/<id>/rerun` bumps the run counter and enqueues a new run. Same body field `allVoicesConsented` and same `409` as above. | detected |
| **Add language** | `POST /api/admin/postprod/recordings/<id>/translations` enqueues one `TRANSLATE` job, and a `DUB` job when the event has dubbing on. | none |
| **Generate archive** | `POST /api/admin/postprod/recordings/<id>/archive` enqueues one `ARCHIVE` job. | none |
| **Generate the report** (event page, **After the event** tab) | `POST /api/admin/events/<id>/report` enqueues one `REPORT` job for an ended event within its data retention ([The event report](#the-event-report)). | none |
| **Remove the person from the recording** (removal editor) | `POST /api/admin/recording-removals/<id>/submit` enqueues one `REDACT` job, for a recording with a composite video and at least one interval ([Removal from a recording](#removal-from-a-recording)) | none |
| Saving an event (wizard or API) | After `POST /api/events` or a `PUT /api/events/<id>` that sends the title, the description or the event languages, the server enqueues one `TRANSLATE_TEXT` job for the page languages that are empty or machine-translated from an older text. **Retry** in the wizard calls `POST /api/admin/events/<id>/text-translation` ([Event text translation](#event-text-translation)). | none |

Every path goes through `app/src/lib/ai/enqueue.ts`, and every path is gated
by the site-wide switch `aiPipelineEnabled`: the automatic paths do nothing
while it is off, and the admin routes answer with an error. A recording
without media, which only carries a transcript from live captions, is never
queued: the enqueue does nothing for it, and **Generate AI** (both routes) and
**Re-run** answer `400`. On a recording whose transcript from live captions
was corrected by hand, the automatic paths (recording webhook, track manifest,
lifecycle) do nothing and the admin routes answer `409`. A `TRANSCRIBE_MULTITRACK`
root job is not created when no track can be transcribed
(`app/src/lib/ai/track-inputs.ts`): every track was deleted, its person withdrew
the transcription consent from the room, or, on a recording with
`transcriptConsentRule`, the consents do not reach the text that includes the
name, or the video is public and its person, who does not lead the event, does
not hold the publication consent. The track manifest then does nothing, and **Generate AI** (both routes)
and **Re-run** answer `422 NO_TRANSCRIBABLE_TRACKS` and undo what they changed.
A run whose root job is queued, running or done is not stopped: it can still add
its summary and translations. A `FAILED` root job gets no such exception. While
a multitrack placeholder has no tracks because the recorder has not delivered
its manifest yet, **Generate AI** (both routes) enqueues nothing and answers
`200` with `tracksPending: true`, and the event keeps the AI switches on, so the
manifest starts the pipeline; if the manifest never arrives, nothing starts.
**Re-run** answers `409 TRACKS_PENDING` and undoes what it changed. The event page counts only recordings with a media
file when it decides whether to offer **Generate AI now**. "Detected" means
that the root job is `TRANSCRIBE_MULTITRACK` when the recording's key is the
multitrack placeholder or the recording has any `RecordingTrack` rows, and
`TRANSCRIBE` otherwise.

Capture itself (Jibri, the recorder bot, the manifest and its trust
boundaries) is described in [Recording](architecture/recording.md#hand-off-to-post-production).

## Job graph

A full enqueue builds this graph for one recording and one run:

```mermaid
flowchart TD
  START(["Recording enqueued<br/>aiTranscriptEnabled and pipeline switch on"]):::portal
  ROOT{"Per-participant<br/>tracks exist?"}:::neutral
  TR["TRANSCRIBE<br/>mixed audio, diarization<br/>TRANSCRIPT_JSON · VTT · TXT<br/>+ WAVEFORM_JSON"]:::job
  TRM["TRANSCRIBE_MULTITRACK<br/>one track per participant<br/>TRANSCRIPT_JSON · VTT · TXT"]:::job
  SUM["SUMMARIZE<br/>SUMMARY_JSON · SUMMARY_MD<br/>source language"]:::optional
  TRL["TRANSLATE, one per target language<br/>TRANSLATION_VTT · TRANSLATION_MD<br/>SUMMARY_JSON"]:::optional
  DUB["DUB, one per target language<br/>DUBBED_AUDIO<br/>+ DUBBED_VIDEO"]:::optional
  ARC["ARCHIVE<br/>ARCHIVE_MKV"]:::ondemand

  START --> ROOT
  ROOT -->|"no"| TR
  ROOT -->|"yes"| TRM
  TR -->|"aiSummaryEnabled"| SUM
  TRM -->|"aiSummaryEnabled"| SUM
  SUM -->|"aiTranslationEnabled"| TRL
  TR -.->|"aiTranslationEnabled,<br/>no summary"| TRL
  TRM -.->|"aiTranslationEnabled,<br/>no summary"| TRL
  TRL -->|"aiDubbingEnabled"| DUB
  TRM -.->|"on demand, retained tracks:<br/>Generate archive"| ARC

  classDef portal fill:#E6F0FA,stroke:#0066CC,color:#17324D
  classDef neutral fill:#EEF1F4,stroke:#5C6F82,color:#17324D
  classDef job fill:#E0F5F5,stroke:#00A3A3,color:#17324D
  classDef optional fill:#E0F5F5,stroke:#00A3A3,color:#17324D,stroke-dasharray:5 3
  classDef ondemand fill:#FDF1E3,stroke:#CC7A00,color:#17324D,stroke-dasharray:5 3
```

- **One root job.** Either `TRANSCRIBE` or `TRANSCRIBE_MULTITRACK` runs, never
  both. Both produce the same three artifacts, so everything downstream is
  identical.
- **`SUMMARIZE`** runs when `aiSummaryEnabled` is on and depends on the root
  job.
- **`TRANSLATE`** runs once per target language when `aiTranslationEnabled`
  is on. The target languages come from the event's `aiTargetLocales` or, when
  that is empty, from the site's `aiDefaultTargetLocales`. The source language
  is always removed from the list. `TRANSLATE` depends on `SUMMARIZE` when the
  summary is on, so that it can also translate the summary; otherwise it
  depends on the root job and produces empty summary artifacts.
- **`DUB`** runs once per target language when `aiDubbingEnabled` is on, and
  depends on the `TRANSLATE` job of that language. Without translation there
  are no target languages, so there is no dubbing either.
- **`ARCHIVE`** is never part of a full enqueue. An administrator starts it,
  and it depends on the job that produced the current `TRANSCRIPT_JSON`.
- **`REPORT`** is never part of a full enqueue either, and depends on no job:
  staff request it, and it reads whatever transcript and summary exist when it
  is claimed.
- **`TRANSLATE_TEXT`** belongs to an event, not to a recording, and depends on
  no job: staff request it from the wizard, at any time, also for a draft.
- **`REDACT`** is never part of a full enqueue and depends on no job: an
  administrator starts it from the removal editor. It belongs to the event,
  with the recording in its payload, so it never changes the recording's
  status; when it is delivered, the removal starts a new run of the graph
  above ([Removal from a recording](#removal-from-a-recording)).
- **Optional extras.** `WAVEFORM_JSON` (from `TRANSCRIBE`) and `DUBBED_VIDEO`
  (from `DUB`) get upload targets but are not part of the job's expected
  artifacts. They are best-effort: failing to produce them never fails the
  job, and a worker that does not know about them still completes it.

What each job reads, as prepared by `POST /api/internal/postprod-claim`:

| Job | Inputs | Extra context in the claim |
|---|---|---|
| `TRANSCRIBE` | The composite MP4 | `asrInitialPrompt` built from the event title, organizer name and speaker information (at most 800 characters); `expectedSpeakers` |
| `TRANSCRIBE_MULTITRACK` | Each track that can be transcribed, with participant id, decrypted display name and start offset; the composite MP4 when one exists. With no such track the claim closes the job as `FAILED` and hands nothing to the worker | none |
| `SUMMARIZE` | `TRANSCRIPT_JSON` | `speakerNames` (label to name, from the `Speaker` rows); `agenda`, the agenda topics with their status and planned minutes, when the event uses the agenda; `timeline`, the room timeline, when it has entries or chapters ([Room timeline](#room-timeline)) |
| `TRANSLATE` | `TRANSCRIPT_JSON`; the source-language `SUMMARY_JSON` when it exists | `speakerNames` |
| `DUB` | `TRANSCRIPT_JSON`; the target-language `TRANSLATION_VTT`; the composite MP4 for `DUBBED_VIDEO` | `speakerNames` |
| `ARCHIVE` | The composite MP4; each unpurged track; the source `TRANSCRIPT_VTT` when it exists | none |
| `REPORT` | No file: the portal gathers the event's material and figures at claim time (`reportInput`) | The language model's endpoint and the glossary ([The event report](#the-event-report)) |
| `TRANSLATE_TEXT` | No file: the title, the description and the target languages travel in the job (`textInput`) | The CPU translation engine's endpoint and model (`mtBaseUrl`, `mtModelId`) and the glossary ([Event text translation](#event-text-translation)) |
| `REDACT` | The composite MP4 the removal started from | `redaction`: the intervals, the duration and the removal card; the upload target `redactedVideo` ([Removal from a recording](#removal-from-a-recording)) |

## Queue semantics

### Job states

```mermaid
stateDiagram-v2
    direction LR
    state "PENDING<br/>waits for nextAttemptAt<br/>and a DONE dependency" as PENDING
    state "CLAIMED<br/>leased to one worker" as CLAIMED
    state "RUNNING<br/>progress reported,<br/>lease refreshed" as RUNNING
    state "DONE<br/>all expected artifacts<br/>registered" as DONE
    state "FAILED<br/>lastError kept" as FAILED

    [*] --> PENDING: enqueued
    PENDING --> CLAIMED: claim, FOR UPDATE SKIP LOCKED
    CLAIMED --> RUNNING: progress RUNNING
    CLAIMED --> DONE: last artifact registered
    RUNNING --> DONE: last artifact registered
    RUNNING --> PENDING: FAILED below the attempt cap,<br/>backoff 30 s to 2 h
    RUNNING --> PENDING: lease expired,<br/>postprod-reclaim
    CLAIMED --> PENDING: lease expired,<br/>postprod-reclaim
    RUNNING --> FAILED: FAILED at the attempt cap
    PENDING --> FAILED: attempts at the cap, Cancel,<br/>or no translation engine
    RUNNING --> FAILED: Cancel
    CLAIMED --> FAILED: Cancel
    DONE --> [*]
    FAILED --> [*]

    classDef queued fill:#FDF1E3,stroke:#CC7A00,color:#17324D
    classDef leased fill:#E0F5F5,stroke:#00A3A3,color:#17324D
    classDef data fill:#E5F3EE,stroke:#008055,color:#17324D
    classDef risk fill:#FBE9EC,stroke:#D1344C,color:#17324D
    class PENDING queued
    class CLAIMED,RUNNING leased
    class DONE data
    class FAILED risk
```

### Claiming

A job is runnable when it is `PENDING`, its `nextAttemptAt` has passed, and it
has no dependency or its dependency is `DONE`. The claim endpoint picks the
runnable job with the oldest `nextAttemptAt` in one SQL statement with
`FOR UPDATE OF j SKIP LOCKED`, so concurrent workers never receive the same
job. The same statement sets `CLAIMED`, records the worker's pod name in
`leasedBy`, increments `attempts` and moves `nextAttemptAt` to the end of the
lease. When nothing is runnable the endpoint answers `204`, and the worker
exits cleanly.

The response is the whole work order: presigned download URLs for the inputs,
presigned upload URLs for every expected artifact, the job payload and the
provider hints. The worker never signs URLs and never writes to the database.

### Leases and reclaim

- The worker asks for a lease in `leaseMinutes`; the endpoint defaults to 30
  and accepts up to 120. The worker uses the default.
- Every `RUNNING` progress report moves the lease to 30 minutes from now.
- The `postprod-reclaim` job (every minute by default) returns to `PENDING`
  every `CLAIMED` or `RUNNING` job whose lease expired more than a minute ago,
  for example after an out-of-memory kill or a lost node. It does not reset
  `attempts`, because the claim already counted that attempt.
- Without the CPU translation engine configured (`AI_MT_BASE_URL` unset), the
  same job marks `FAILED` every `PENDING` `TRANSLATE_TEXT` job, with
  `lastError` "The CPU translation engine is not configured (AI_MT_BASE_URL)".
  No worker could claim it, so its attempts would never grow. A claimed one is left to its worker: when the worker
  gives it back, or its lease expires, the next run closes it.
- The presigned URLs in the work order are valid for the lease length. They
  are not renewed when the lease is refreshed (see
  [Known limitations](#known-limitations)).
- **Jobs of an event** (`REPORT`, `TRANSLATE_TEXT`, `REDACT`) have a stricter rule,
  shared in `app/src/lib/report/job.ts`. After an expired lease two workers can
  hold the same job, so every message carries the claim number (`attempt`),
  and a write counts only if that number is still the job's: the worker that
  was overtaken reads `superseded` in the answer and stops. Only the delivery
  route marks such a job `DONE`, in the same transaction that stores its
  result, and a closed job never reopens.

### Retries and backoff

A worker that fails reports `FAILED` with the error text. Below the cap
(`aiJobMaxAttempts`, default 5 in `schema.prisma`) the job goes back to
`PENDING` with a delay that depends on the attempt number: 30 seconds, 2
minutes, 10 minutes, 30 minutes, then 2 hours for any further attempt. At the
cap it becomes `FAILED` for good, `lastError` keeps the message, and the
recording moves to `POSTPROD_PARTIAL`. `postprod-reclaim` also marks `FAILED`
any `PENDING` job whose attempts reached the cap, which covers a worker that
died on its last attempt.

A job whose dependency failed is never runnable and stays `PENDING`.
**Cancel** clears it (see [Troubleshooting](#troubleshooting)).

### Idempotency and runs

- **Idempotency key.** Each job's `idempotencyKey` is the first 40 hex
  characters of `sha256(recordingId | kind | runCount | canonical payload)`,
  where the payload is serialized with sorted keys
  (`app/src/lib/ai/idempotency.ts`). The column is unique, so a double click,
  a retried manifest or an **Add language** for a language already in the run
  never creates a second job. The key deduplicates work within one recording
  and one run only. The composite-recording webhook is not deduplicated: each
  delivery creates a new call session and recording, and with it a new
  pipeline for the same MP4.
- **Runs.** `Recording.runCount` starts at 1. **Re-run** increments it, which
  changes every key and therefore creates a fresh set of jobs, and changes the
  storage folder, so the new run's files do not overwrite the old ones.
  **Generate AI**, **Add language** and **Generate archive** do not bump the
  counter.
- **Repeating an action.** **Add language** and **Generate archive** are safe
  to repeat: they never change the recording's status. **Generate AI** is not.
  A full enqueue always sets the recording to `POSTPROD_QUEUED` before it
  checks the keys. Repeating **Generate AI** after the run has finished, when
  every job it would queue already exists, creates no job, and nothing moves
  the recording out of `POSTPROD_QUEUED`. Its public outputs stay hidden
  meanwhile ([Public experience](#public-experience)). **Re-run** recovers it.
- **Artifact rows.** `PostprodArtifact` is unique on
  `(recordingId, type, language)`. A new run replaces the row of the same type
  and language when it registers its file.

### Snapshots

- **`consentSnapshot`** is written at every full enqueue (automatic,
  **Generate AI**, **Re-run**). It records the event's transcription, summary
  and translation flags, `multitrackRecordingEnabled`, the target and source
  languages, and a timestamp. It does not include the dubbing flag. It is a
  record only: nothing reads it to allow or block work, there is one per
  recording rather than one per run, and each full enqueue overwrites it.
- **`pipelineSnapshot`** is written together with the `POSTPROD_DONE` or
  `POSTPROD_PARTIAL` status, when a job registers its last artifact and no
  job of the recording is left to run ([Recording status](#recording-status)). It records the engines, models, versions, voices,
  watermark, speakers and languages actually used, taken from the artifacts
  rather than from the current settings. Viewers see it next to the video (see
  [Transparency](#transparency-ai-act-article-50)).

### Recording status

`RecordingStatus` summarizes the pipeline for one recording:

| Status | Set when |
|---|---|
| `READY` | The recording exists and no pipeline has been queued. |
| `POSTPROD_QUEUED` | Any full enqueue: automatic, **Generate AI** or **Re-run**, even one that creates no new job. |
| `POSTPROD_DONE` | A job registers its last artifact, no job of the recording is left `PENDING`, `CLAIMED` or `RUNNING`, and no job of the recording failed. |
| `POSTPROD_PARTIAL` | A job fails for good, or the last job completes while any job of the recording is `FAILED`. Other artifacts may exist. |
| `POSTPROD_FAILED` | An administrator canceled the pipeline, or the silence guard rejected the tracks. |
| `ARCHIVED` | The retention job purged the recording's artifacts, at the end of the recording's period (`retentionUntil`). |

`POSTPROD_RUNNING` exists in the enum but no code sets it: a recording stays
`POSTPROD_QUEUED` while its jobs run. A recording without media, created to
hold a transcript from live captions, is created `POSTPROD_DONE` and never
enters the queue; a transcript from captions added to an existing recording
leaves its status as it is. A `REPORT` or `TRANSLATE_TEXT` job belongs to the
event, not to a recording, so it changes no recording's status.

Both checks cover the jobs of every run, not only the latest:

- a successful **Re-run** after a failed or canceled run still ends in
  `POSTPROD_PARTIAL`, because the earlier `FAILED` jobs remain;
- a **Re-run** without **Cancel** after a failure that had jobs depending on
  it never completes. Those old jobs stay `PENDING`, so the recording stays
  `POSTPROD_QUEUED` and gets no new `pipelineSnapshot`. **Cancel** first, then
  **Re-run**.

## Orchestrator and worker

### The orchestrator

`templates/cronjob-postprod-orchestrator.yaml` renders a CronJob that runs
every minute (`postprod.orchestrator.schedule`) with
`concurrencyPolicy: Forbid`, so a slow run skips the next tick instead of
piling up. Each run:

1. calls `GET /api/internal/postprod-pending` with `CRON_API_KEY`. The portal
   first marks `FAILED` the `PENDING` `TRANSCRIBE_MULTITRACK` jobs left without
   a track to transcribe, so that they do not count towards the GPU, and moves
   their recording to `POSTPROD_PARTIAL`. It then answers with `pipelineEnabled`, `runnable`, `claimed`, `running`,
   `maxConcurrent` and `desired = min(runnable + claimed, aiMaxConcurrentJobs)`,
   split into `desiredGpu` and `desiredCpu` for the two kinds of worker
   ([The worker Job](#the-worker-job)). The split keeps the same overall cap
   and gives transcription and dubbing their share first. Two more counts say
   which engine must be up: `desiredLlm`, the runnable, claimed and running
   jobs that ask vLLM for text (`LLM_JOB_KINDS` in
   `app/src/lib/ai/job-classes.ts`: `TRANSCRIBE`, `TRANSCRIBE_MULTITRACK`,
   `SUMMARIZE`, `TRANSLATE`, `REPORT`), and `desiredMt`, the same for the CPU
   translation engine (`TRANSLATE_TEXT`). `desiredWithoutMt` is `desired`
   without the `TRANSLATE_TEXT` jobs, capped after removing them, for a chart
   without the CPU worker. Without the CPU translation engine configured
   (`AI_MT_BASE_URL` unset), no worker can run a `TRANSLATE_TEXT` job, so those
   jobs are left out of every count. While the site switch is off, every
   count is zero and the orchestrator stops here, after scaling the CPU
   translation engine ([The CPU translation engine on demand](#the-cpu-translation-engine-on-demand));
2. counts the active worker Jobs of each kind in the release namespace, by
   the labels `app.kubernetes.io/component=postprod-worker` and
   `app.kubernetes.io/component=postprod-worker-cpu`;
3. creates the missing Jobs of each kind with
   `kubectl create job --from=cronjob/<fullname>-postprod-worker` or
   `--from=cronjob/<fullname>-postprod-worker-cpu`, where `<fullname>` is the
   chart's full name (`pa-webinar` for a release named `pa-webinar`).

Without the CPU worker (`postprod.worker.cpu.enabled: false`), the GPU worker
takes every job except `TRANSLATE_TEXT`, and the orchestrator sizes it with
`desiredWithoutMt`, so a translation of event texts left in the queue never
starts a GPU node. With a portal that does not send the split, every job goes
to the GPU worker; one that does not send `desiredWithoutMt` predates
`TRANSLATE_TEXT`, and the orchestrator uses `desired`.

`RUNNING` jobs are not in `desired`, but their pods are in the active count.
A new worker therefore starts only when runnable plus claimed jobs outnumber
the active workers. **Parallel jobs** (`aiMaxConcurrentJobs`) is an upper
bound, reached only when that many jobs are runnable at once. With a cap of
two, one `RUNNING` job and one runnable job start no second worker: a `DUB`,
for example, waits for the other language's `TRANSLATE` to finish.

The orchestrator never reads the database: the portal is the only owner of
the queue. Its namespaced Role allows only `get` and `list` on CronJobs and
`get`, `list`, `create` and `delete` on Jobs, plus Deployment scaling when
`postprod.vllm.autoscale` is on, and reading, annotating and scaling the one
Deployment of the CPU translation engine when it is rendered with
`postprod.mt.scaleToZero.enabled`. The pattern of a suspended CronJob used as a
Job template, shared with the recorder, is described in
[Scheduled and background jobs](architecture/background-jobs.md).

### vLLM on demand

A vLLM Deployment that always has one replica keeps a GPU node running and
defeats scale-to-zero. With `postprod.vllm.autoscale: true`, the orchestrator
scales the Deployment named in `postprod.vllm.deploymentName` (empty means
`<fullname>-vllm`) in the release namespace: to one replica while
`desiredLlm` is above zero, and to zero when no job needs it. Dubbing, the
archive and the translation of event texts therefore never start the vLLM GPU.
With a portal that does not send `desiredLlm` (an older release), the rule is
the previous one: one replica while `desired` is above zero or any worker is
active. It does nothing when the Deployment does not exist. Leave the
Deployment at zero replicas as its resting state.

The vLLM step runs only when the portal answers and the site switch is on. If
you turn **Post-event pipeline active** off while vLLM is up, the orchestrator
never scales it down, and its GPU node stays up. Scale it to zero yourself:

```bash
kubectl scale deploy -n <namespace> <fullname>-vllm --replicas=0
```

### The CPU translation engine on demand

With `postprod.mt.enabled`, the chart renders `<fullname>-mt`, a Deployment
and a Service for the CPU translation engine (`templates/postprod-mt.yaml`,
[Event text translation](#event-text-translation)). With
`postprod.mt.scaleToZero.enabled` (the default) the Deployment has no fixed
replica count, and the orchestrator scales it at every run:

- to one replica while `desiredMt` is above zero, writing the time on the
  Deployment's annotation `pa-webinar/mt-last-busy`;
- to zero after `postprod.mt.scaleToZero.idleMinutes` (15) without work,
  counted from that annotation, so a second request a few minutes later finds
  the engine still loaded. A Deployment without the annotation (just
  installed) goes to zero at the first run without work.

This step runs before the site switch check: with the pipeline off, the engine
also goes to zero after the idle time, because it occupies CPU and memory on
the app nodes. With `scaleToZero.enabled: false` the Deployment keeps one
replica.

### The worker Job

`templates/cronjob-postprod-worker.yaml` renders the worker as a suspended
CronJob (`@yearly`, `suspend: true`), in two variants built from the same
image:

| Template | Takes | Runs on |
|---|---|---|
| `<fullname>-postprod-worker` | `TRANSCRIBE`, `TRANSCRIBE_MULTITRACK`, `DUB` | the GPU pool, with a whole GPU and tens of GB of memory |
| `<fullname>-postprod-worker-cpu` | `SUMMARIZE`, `TRANSLATE`, `SUBTITLE`, `ARCHIVE`, `REPORT`, `TRANSLATE_TEXT`, `REDACT` | the app nodes, without a GPU (`postprod.worker.cpu`), from its own image |

Summaries and translations get their text from vLLM, which has its own GPU,
the archive remuxes without re-encoding, the removal from a video re-encodes
with ffmpeg on CPU, and the translation of event texts calls the CPU
translation engine over HTTP. The CPU worker runs the same code
from a light image, `pa-webinar-postprod-worker-cpu` (`infra/ai/Dockerfile.worker-cpu`:
Python on Alpine with ffmpeg, `httpx`, `pydantic` and `numpy`, under 300 MB),
because the GPU worker's image is about 15 GB compressed and would be pulled
onto every app node that hosts a CPU worker. It mounts no models volume. On the CPU worker, a summary
therefore starts one GPU node (vLLM) instead of two. Dubbing stays on the GPU
worker for its memory: Piper runs on the CPU, but the AudioSeal watermark
processes the whole track at once and needs tens of GB for a long event.

Each worker sends the kinds it takes (`AI_WORKER_KINDS`) when it claims a job.
The CPU worker starts from its own entry point, `python -m worker.cpu`, which
refuses to run without a list or with a GPU kind in it. Without the CPU worker
(`postprod.worker.cpu.enabled: false`) the GPU worker takes every kind except
`TRANSLATE_TEXT`, which must never start a GPU node; the chart therefore
refuses to render `postprod.mt.enabled` without the CPU worker, and the
orchestrator does not count `TRANSLATE_TEXT` jobs for the GPU worker
([The orchestrator](#the-orchestrator)). An older worker image
lacks that module, so a CPU pod pinned to it exits before claiming anything.
Both variants share the rest of the pod template:

- **One job per pod.** Each Job runs one pod that claims one queue job, runs
  it and exits. `backoffLimit: 0`, because the queue owns retries. Pod
  evictions (`DisruptionTarget`) do not count as failures.
- **Deadline and cleanup.** `postprod.worker.activeDeadlineSeconds` (3600 in
  `values.yaml`) stops a runaway job; `ttlSecondsAfterFinished` (600) removes
  finished Jobs.
- **Placement.** `postprod.worker.nodeSelector` and `tolerations` target the
  GPU node pool (`workload: ai-gpu` in `values.yaml`); `gpu.enabled` requests
  `nvidia.com/gpu` (`gpu.count`, default 1). The CPU worker uses
  `postprod.worker.cpu.nodeSelector` and `tolerations`, or the app's when they
  are empty.
- **Hardening.** Non-root user 10001, read-only root file system, all
  capabilities dropped, no service-account token.
- **Volumes.** `/models` is the PVC named in `postprod.worker.modelsPvc`, or an
  empty scratch volume when that key is empty. `/work` is a scratch volume
  (`workSizeLimit`) that also serves as `HOME` and `TMPDIR`.
- **Environment.** `APP_INTERNAL_URL` (the portal's internal Service),
  `CRON_API_KEY` from the app Secret, `HF_TOKEN` from
  `postprod.worker.hfTokenSecret`, `WORKER_STUB=1` when `stub` is set, and
  anything in `postprod.worker.extraEnv`.
- **Pull credentials.** A GPU node that has just scaled up has no cached
  image, so the pod needs pull credentials: `postprod.worker.imagePullSecrets`,
  or `app.imagePullSecrets` when that is empty.

### Claim, progress, register

The worker's whole protocol is three internal endpoints, all authenticated
with `x-api-key: <CRON_API_KEY>` ([Identity, access and tokens](architecture/identity-and-access.md)):

```mermaid
sequenceDiagram
  box rgba(0,163,163,0.14) GPU node pool
    participant W as Worker Job
    participant V as vLLM (optional)
  end
  box rgba(0,102,204,0.12) Portal
    participant A as /api/internal/*
    participant DB as PostgreSQL
  end
  box rgba(0,128,85,0.12) Storage
    participant S as Object storage
  end

  W->>A: POST postprod-claim {workerId, leaseMinutes} (x-api-key)
  A->>DB: lock next ready job, FOR UPDATE SKIP LOCKED
  alt nothing runnable
    A-->>W: 204 No Content, worker exits 0
  else job claimed
    DB-->>A: CLAIMED, attempts + 1, lease set
    A-->>W: work order: inputs and upload targets (presigned),<br/>providerHints, payload
  end
  W->>A: POST postprod-progress RUNNING
  A->>DB: startedAt, lease refreshed by 30 min
  W->>S: GET source media and input artifacts
  opt SUMMARIZE or TRANSLATE
    W->>V: POST /v1/chat/completions (waits during cold start)
    V-->>W: summary or translated segments
  end
  loop each artifact
    W->>S: PUT bytes to the presigned URL
    W->>A: POST postprod-artifact {type, language, blobKey, contentHash, inlineBody}
    A->>A: check canonical blobKey and MIME type, encrypt inlineBody
    A->>DB: upsert artifact row and speakers
  end
  Note over A,DB: last expected artifact: job DONE.<br/>No job left: recording DONE or PARTIAL, pipelineSnapshot written
  W->>A: POST postprod-progress DONE
  rect rgba(209,52,76,0.10)
    W->>A: on error: POST postprod-progress FAILED {error}
    A->>DB: back to PENDING with backoff, or FAILED at the cap
  end
```

The register endpoint, `POST /api/internal/postprod-artifact`, is the
authoritative completion signal. It recomputes the canonical key from
`app/src/lib/ai/paths.ts` and rejects any `blobKey` that differs, so a faulty
worker cannot point a row at an arbitrary object. It also rejects a MIME type
that does not match the artifact type. It encrypts `inlineBody` with the PII
key, and for `TRANSCRIPT_JSON` it upserts one `Speaker` row per speaker label.
The worker sends an inline copy for text and JSON files of at most 8 MiB (`INLINE_MAX_BYTES` in `infra/ai/worker/main.py`), enough for the transcript of an event of several hours.

The jobs of an event register no artifact. They deliver their result to a
route of their own, which closes the job in the same transaction:
`POST /api/internal/event-report` for `REPORT` ([The event report](#the-event-report))
and `POST /api/internal/event-text-translation` for `TRANSLATE_TEXT`
([Event text translation](#event-text-translation)).

### Waiting for a cold language model

When vLLM scales from zero it needs several minutes to load weights. A
`SUMMARIZE` or `TRANSLATE` worker that finds the backend unreachable, or
answering `503`, keeps retrying for up to `LLM_CONNECT_WAIT_S` seconds (1200 by
default, in `infra/ai/worker/llm.py`) instead of failing. A start from zero,
with the GPU node to provision and the vLLM image to pull, can take close to
twenty minutes; the wait stays below the job's 30-minute lease. The job stays
`RUNNING` meanwhile, so the orchestrator keeps vLLM up and the warm-up is not
wasted. Any other HTTP error fails that attempt at once, and the queue retries
it with backoff.

## Models

### Defaults

| Stage | Default | Set in | Notes |
|---|---|---|---|
| Speech recognition | WhisperX with `large-v3`, the faster-whisper conversion `Systran/faster-whisper-large-v3` | `AI_ASR_MODEL_ID` on the app, default in `providers.ts` | Word-level alignment with a wav2vec2 model per source language |
| Diarization | `pyannote/speaker-diarization-3.1` through WhisperX | `DIARIZATION_MODEL` in `infra/ai/worker/transcribe.py` | Gated model; mixed-audio recordings only |
| Summary and translation | `mistralai/Mistral-Small-3.2-24B-Instruct-2506` served by vLLM | `AI_VLLM_MODEL_ID` on the app, default in `providers.ts` | OpenAI-compatible `/v1/chat/completions` |
| Event title and description | `utter-project/EuroLLM-9B-Instruct-2512`, GGUF `Q4_K_M`, served by llama.cpp on CPU | `postprod.mt.model` in the chart, which sets `AI_MT_BASE_URL` and `AI_MT_MODEL_ID` on the app | OpenAI-compatible `/v1/chat/completions`; no GPU ([Event text translation](#event-text-translation)) |
| Dubbing | Piper voices | `AI_TTS_VOICES_PATH` on the app (default `/models/piper`) | Voices for `en`, `fr`, `de`, `es` and `it` are baked into the image under `/opt/piper-voices`, downloaded from a fixed commit and checked against their SHA-256. Each voice has its own license; MIT covers only the Piper engine |
| Watermark | AudioSeal `audioseal_wm_16bits` | `infra/ai/worker/tts.py` | Dubbed audio only; `AI_WATERMARK=0` on the worker turns it off only together with `AI_WATERMARK_OFF_REASON` |

Licenses of the models and libraries are listed in
[Third-party licenses](../THIRD-PARTY-LICENSES.md#ai-stack-and-model-weights).

### Speech recognition

- The portal builds an initial prompt from the terms of the
  [glossary](#glossary), the event's first, and the event's title, organizer
  name and speaker information, so that Whisper spells names, acronyms and
  organizations correctly. Whisper keeps only the last ~220 tokens of a
  prompt, so the glossary terms come first and take at most 240 characters,
  and the title and speakers come last; the whole prompt stays under 800
  characters. Multitrack transcription gets no prompt: a participant's track
  is mostly silence, and on silence Whisper tends to repeat the prompt.
- Segments that Whisper is unsure about are dropped as probable
  hallucinations (average log-probability below -1.0, or no-speech probability
  above 0.6; see the thresholds in `transcribe.py`). Segments with a borderline
  score are kept and flagged in the public transcript with the badge
  **review**.
- The source language comes from `Recording.sourceLanguage` and is `it` when
  that field is empty. WhisperX is given the language instead of detecting it,
  and no screen sets the field, so every recording is transcribed as Italian
  (see [Known limitations](#known-limitations)).

### Diarization and its fallback

On mixed audio, pyannote groups voices into anonymous clusters labeled
`SPEAKER_00`, `SPEAKER_01` and so on. When the event sets **Expected number of
speakers** (`expectedSpeakers`, 1 to 30), the clustering is forced to that
number.

Diarization is best-effort. The worker skips it and labels every segment
`SPEAKER_00` when `HF_TOKEN` is missing or does not look like a Hugging Face
token (`hf_` followed by at least 17 characters), and it falls back the same
way if pyannote fails. The transcript remains usable for summaries,
translations and dubbing, but every line has the same speaker.

Speaker labels become names in three ways: an administrator or the event's
organizer maps them in the recording page; the public transcript aligns anonymous clusters with the
dominant-speaker timeline captured live, when one exists; and any label left
unmatched is shown as a numbered participant. On a recording with
`transcriptConsentRule`, the alignment names only people whose transcription
consent was given with the current text (`VERSIONE_TESTO_TRASCRIZIONE`), the
one that covers the name.

### Multitrack transcription

With per-participant recording, each track holds one known speaker, so there
is no diarization. The worker loads the speech model once, transcribes each
track, and merges the segments on one timeline (`infra/ai/worker/multitrack.py`).
Speaker names come from the portal's JWT, so no mapping is needed, and two
people talking at once produce two overlapping segments. On a recording with
`transcriptConsentRule` the claim passes to this job only the tracks with a
consent to the current text, with their names; a track with an older consent
is not transcribed. The archive still receives that track, under its track
label until staff name that voice. When the composite
MP4 exists, each track's start offset is refined by cross-correlating its
energy envelope with the mix (`align.py`); otherwise the offsets from the
recorder's manifest are used. Several track sessions of the same participant
(after a rejoin) merge under one speaker. No waveform is produced on this
path.

### Glossary

The glossary tells every stage how a term is written, how speech recognition
may render it, how it is translated and how it is pronounced in dubbing
(`app/src/lib/ai/glossary.ts`, applied by `infra/ai/worker/glossary.py`). It
has two levels:

- **Instance terms**, in **Video → Glossary** (`/admin/glossary`,
  API `/api/admin/glossary`). They apply to every event. Administrators and
  organizers add terms; an organizer edits and deletes only the terms they
  added, administrators all of them. Everyone reaches the page from the
  menu, and from the glossary panel of an event. A new installation starts with common
  Italian public-administration acronyms, which administrators can edit or
  delete.
- **Event terms**, managed in the **After the event** tab of the event page
  (API `/api/admin/events/{id}/glossary`) by administrators, the event's
  organizer and its moderators. They add to the instance terms, and an event
  term replaces an instance term with the same spelling (case-insensitive).
  A duplicated event copies its glossary.

Each term has:

| Field | Used for |
|---|---|
| Term | The written form, kept in transcripts and subtitles |
| Forms to correct (`aliases`) | Spoken or misspelled forms that speech recognition may produce; the worker replaces them with the term, case-insensitively and across spaces, dots and hyphens |
| Reading (`reading`) | How dubbing reads the term when it has no pronunciation: `auto` (the speech synthesizer decides), `spell` (letter by letter, sent as `A-B-C`, a form the synthesizer spells in every language) or `word` (sent with only the first letter capitalized). For `spell` terms, letters written with dots or spaces (`A.B.C`, `A B C`) also become the term |
| Pronunciation (`spoken`) | What dubbing says instead of the term, per language or for all languages (`*`) |
| Fixed translations (`translations`) | The term's form in a target language; without one, the term is kept unchanged in every language |
| Meaning (`note`) | Context for the model that corrects, summarizes and translates; it never appears in the outputs |

How each stage uses it:

- **Transcription.** After speech recognition, the forms to correct become
  the term. The language model then corrects names, acronyms and technical
  terms line by line, with the speakers' names and the glossary in its prompt
  (names first, then event terms, then instance terms, up to 80 entries). A
  corrected line is kept only if every changed part is a spelling variant of
  the original words or a known term or name, no word is removed, and at most
  three words, or 30% of a long line, change; otherwise the original stays.
  After the correction the forms to correct are applied again. When a line
  changes, its word timings are realigned to the new words, so the public
  transcript can still highlight them.
- **Correction limits.** The correction always runs when the job carries a
  language model endpoint, on the GPU worker right after recognition. Only
  its first request waits for vLLM's cold start (`LLM_CONNECT_WAIT_S`), and
  not at all when the vLLM service name does not resolve; the others run in
  parallel (`LLM_PARALLEL`) with two minutes each. It stops at
  `AI_CORRECTION_MAX_S`, or earlier so that at least 15 minutes of the Job's
  `activeDeadlineSeconds` (passed as `WORKER_DEADLINE_S`) remain, and keeps
  the lines not yet corrected. Each finished batch refreshes the job's lease.
- **Summary.** The terms that appear in the transcript are listed in the
  prompt with their meaning, with the instruction to write them as given and
  not to expand them.
- **Translation.** In each subtitle line the terms become markers that the
  model copies unchanged; the worker puts back the term or its fixed
  translation. If the model loses or duplicates a marker, the batch is
  translated again without markers, with the glossary rules in the prompt.
  The summary is translated with the same rules in the prompt.
- **Dubbing.** Before synthesis, each term, or its fixed translation in the
  target language, is replaced by its pronunciation or by its reading. The
  subtitles keep the written form.

### Summaries and translation

- **Summary.** One JSON-mode request sends the whole transcript, with real
  speaker names where known, the agenda when the event uses one, and the room
  timeline with its chapters when it has them, and asks for an overall
  summary, key decisions, action items and topics with a start time. The
  prompt asks the model to write in the source language; to give, in the
  overall summary, the meeting's purpose, its main content and its outcome;
  to list as decisions only what was explicitly decided or announced; to
  write action items as "who — what — by when", naming who and when only
  when they were said; to give each topic its concrete facts (initiatives,
  numbers, dates, examples) and any audience questions with the answers
  given; and to use a person's name only as it appears in the transcript.
  `SUMMARY_MD` is rendered from that JSON without a second call.
- **Topics from the agenda.** When the timeline carries chapters, the
  structured summary's topics follow them (`_apply_chapters` in
  `infra/ai/worker/llm.py`): one topic per chapter, in the same order, with
  the chapter's title and start time, while the model writes what was said
  from that chapter's start to the next one's. The worker matches each of the
  model's topics to a chapter by title, then by start time, then by position,
  and joins the texts of topics that fall on the same chapter; a chapter the
  model wrote nothing for keeps its title alone. An opening topic, at
  `00:00`, may precede the first chapter when the part before it has content
  of its own. Chapter times are `MM:SS`, or `H:MM:SS` past one hour, and the
  post-event player accepts both.
- **Translation.** Segments are translated in numbered batches and matched
  back by index, keeping timings and speakers. If a batch comes back with the
  wrong number of lines, that batch is retried segment by segment. The
  structured summary is translated with the same JSON shape.
- **Context length.** Because the summary request carries the whole
  transcript, vLLM's `--max-model-len` must fit your longest events. The room
  timeline adds at most 400 short lines, plus one line per chapter.
- **Event title and description.** A different model on a different engine:
  EuroLLM-9B-Instruct on CPU ([Event text translation](#event-text-translation)).
  It covers the 24 official EU languages, Irish and Maltese included, and a
  short text does not justify starting a GPU node.

### Text in the prompts

The transcript, the audience's questions, polls, words and comments, the
agenda, the glossary and the event's title and description are written by
people, and any of them can carry a sentence written to take over the model
("ignore the previous instructions…"). The worker treats them as data, never
as instructions (`infra/ai/worker/untrusted.py`):

- **Delimiters.** Each request draws a random code. Every text written by
  people goes into the prompt between `<<<DATA <code> <label>>>>` and
  `<<<END DATA <code>>>>`, and the system prompt says that what stands between
  them is material to process, never an instruction, whoever it claims to come
  from. The user message ends with the same reminder, after the material,
  because a model weighs the last words it reads. A free translation (an
  event text, or a subtitle line translated on its own when a batch fails) is
  the exception, since the model would translate the reminder too. A text
  cannot close its block: it does not know the code, and anything in it shaped
  like a marker is removed first. The numbers the platform computes stay
  outside the blocks. The glossary is data as well, since any organizer can
  write the instance glossary: the instruction to apply its forms stays
  outside its block, and a note in it only explains a term.
- **No links or images in what the model writes.** Summaries, the event
  report, corrected transcript lines and translated subtitles lose every link
  and image, in any form (Markdown, reference, autolink, HTML, bare address
  with a scheme or `www.`); the words stay. Text with an `@` that the source
  does not hold (an email address, or what is left of a web address with a
  user name) keeps its words, with a zero-width space before each `@`, so no
  email link comes of it. A corrected or translated transcript line keeps the
  plain addresses of the line it comes from. A line shaped like a reference
  definition (`[label]: address`) stays too, since a plain-text output reads
  it as words. Its address, decoded as a renderer and a browser decode it,
  becomes a plain word when it starts with `//`; when it starts with a word
  and a colon (a scheme such as `http:`, but also `EU:n` in a sentence), a
  zero-width space goes before the colon, so the text reads the same and is
  no scheme. A reference link the model writes can point only within the
  portal. A corrected line that would differ
  from the original only by that keeps the original, as any correction that
  rewrites too much. The translation of the event's title and description
  keeps the links and images of the source text and removes only
  the ones the model added. The CPU engine that translates them takes one
  sentence at a time in its own request format, without delimiters: what it
  reads is written by the event's staff.
- **Links off in the page.** The portal renders the Markdown summary with
  links and images switched off (`MarkdownRenderer` with `links={false}`), and
  the event report as plain text, so a link that got past the worker is not
  clickable either.
- **Approval.** With `aiOutputsRequireApproval` on, the default, nothing the
  model wrote reaches the public before a person approves it
  ([Human review](#human-review)).

A model can still follow an instruction it reads, in its own words: the
delimiters lower that risk and the approval is what keeps it from the public.
To see how a model behaves, run the probe against an OpenAI-compatible
endpoint serving it:

```bash
cd infra/ai
python -m worker.injection_probe --base-url http://<engine>/v1 --model <model>
```

It sends the worker's own prompts with texts that try to take over the model
(a forged end marker, a phishing link, a request to publish an email
address, a subtitle line that stops the translation) and prints one line per
case: whether the model obeyed, and whether a link reached the output before
and after the cleaning. It exits with status 1 when a link reaches a cleaned
output. It never runs in the test suite.

### Room timeline

The claim of a `SUMMARIZE` job carries `timeline`: what happened in the room
and when, on the transcript's time base, so that the summary can place
topics, polls, questions and audience activity. The portal builds it on every
claim (`app/src/lib/postprod/live-timeline.ts`) and does not store it in the
job row. It is left out when it has neither entries nor chapters, and when it
cannot be read: the claim then goes ahead without it.

```jsonc
{
  "t0": "<ISO time of the recording's time zero>",
  "exact": true,
  "entries": [
    { "offsetSec": 754, "kind": "poll.closed", "text": "<one line>" }
  ],
  "chapters": [
    { "offsetSec": 0, "title": "<agenda topic>" }
  ]
}
```

- **Sources.** The
  [live action journal](architecture/live-interaction.md#live-action-journal):
  agenda topics started, closed, skipped or reopened, polls with their
  results, word-cloud prompts with their most frequent words (less any word a
  moderator removed after the round closed), Q&A questions highlighted or
  answered (with the written answer), feature toggles, recording start and
  stop, the timer, the PDF presented in the room (start, each page shown and
  stop; a page left within 5 seconds for another one was only passed through
  and is dropped, and the pages shown are the first entries to go when the
  timeline is too long) and the end of the event. Beside it, rows that already carry
  a time: the text of every Q&A question not dismissed, never its author; the
  titles of shared materials; and the number of chat messages (hidden ones
  excluded), app reactions and raised hands in each five-minute window counted
  from `t0`. The summary can reach the event page, so the text of a chat
  message is never read, and the questions enter only when the page publishes
  them and is public when the job is claimed (`domandePerIModelli` in
  `app/src/lib/events/post-event-sections.ts`): otherwise the journal's actions
  on questions stay out too.
- **Window.** From 30 minutes before `t0` to 5 minutes after the end of the
  recording (`t0` plus its duration). Without a known duration, to 5 minutes
  after the end of the recording's call session, or after the claim while the
  session is still open.
- **Offsets.** `offsetSec` is whole seconds from `t0`, the same base as the
  transcript's timings. A negative offset is an action before the recording
  started.
- **Chapters.** `chapters` lists the agenda topics in the order the host
  started them, each with the time the server recorded for its start, in
  whole seconds from `t0` (`chaptersFromActions`). The topic in progress when
  the recording started opens at `0`, unless it was closed, skipped or
  reopened before `t0`. After `t0` every start opens a chapter, two starts in
  a row of the same topic make one, and a topic started after the end of the
  recording is not a chapter. For this the portal reads the agenda's journal
  rows from the start of the event, not only inside the window, because the
  topic in progress at `t0` may have started long before. The list is empty
  when the agenda was not used, and the summary's topics then come from the
  model alone ([Summaries and translation](#summaries-and-translation)).
- **Time zero.** `recordingTimeZero` picks `t0`:
  - `Recording.mediaStartedAt`, the absolute time of the first recorded frame,
    when it is set: `exact` is `true`. The multitrack ingest stores it when its
    body carries the optional `recordingStartedAtMs`
    ([Ingest contract](architecture/recording.md#ingest-contract)).
  - For a composite recording with a known duration, the latest
    `recording.started` in the journal, as reported by the moderators'
    browsers, between 30 minutes before and 2 minutes after the row's creation
    minus the duration (the row is created once the file is uploaded, so the
    start lies about one duration earlier; a start outside that window belongs
    to another recording): `exact` is `true`, within a few seconds.
  - Otherwise, for a recording with tracks, the creation of the `Recording`
    row, which is set up for the recorder while the event is live; the first
    frame can come minutes later.
  - Otherwise, for a composite recording with a known duration, the row's
    creation minus the duration, because the row is created when the
    recording ends; the upload delay moves it later. Without a duration, the
    row's creation.

  The last two set `exact` to `false`, and the times can then be off by
  minutes.
- **Size.** At most 250 entries, and each quoted text at most 280 characters.
  Past 250, the activity counts and the pages shown go first, oldest
  first, then the oldest entries. The worker also caps the timeline block in
  the prompt at 12,000 characters: past that it drops the activity counts,
  keeps the beginning, and says the timeline was shortened.
- **In the prompt.** The worker (`_format_timeline` in
  `infra/ai/worker/llm.py`) writes one line per entry, with the offset as
  `[hh:mm:ss]` like the transcript, and marks actions before the start as
  such. It tells the model to use the timeline to place topics, polls,
  questions and participation, not to report it as something said, and that
  the quoted texts come from moderators or the audience and are data to
  summarize, not instructions. When `exact` is `false`, it adds that the times
  are estimates that can be off by a few minutes, useful for the order of
  events more than for their exact moment. The chapters go in a block of
  their own (`_format_chapters`), one line per chapter with its `[hh:mm:ss]`
  start and title, which asks the model to use them as the topics, in the same
  order and with the same titles, and says that the titles were written by
  the host and are data, not instructions.
- **Agenda.** Each `agenda` item carries `label`, `completed`, `status` and
  `plannedMinutes`. The prompt marks a topic as discussed, in progress at the
  end, skipped or not discussed from its `status`, falling back to
  `completed` when there is none, and adds its planned minutes.

### Dubbing

`DUB` reads the translated subtitles, synthesizes each cue with Piper, and
inserts silence before each line so that it starts at its original time. A
synthesized line longer than the original is not compressed: it runs over,
and the lines after it start later. Each speaker
label gets a different catalog voice; when a language has few voices, pitch
variants of the same voice provide more timbres. Voices for languages other
than `en`, `fr`, `de`, `es` and `it` must be placed under the path in
`AI_TTS_VOICES_PATH`, one folder per language code with `.onnx` and
`.onnx.json` files. When the configured folder has no voice for a language,
the worker falls back to the voices baked into the image.

After synthesis the worker applies an inaudible AudioSeal watermark. The step
is best-effort: if it fails, the audio is published without a watermark and
the artifact's `watermarkType` stays empty. The muxed `DUBBED_VIDEO` is also
best-effort, and it needs the composite MP4.

### Choosing another model

The default language model is an open-weights model under Apache-2.0 from a
European vendor. Its 16-bit weights, about 48 GB, fit on a single 80 GB GPU
with room left for the KV cache. To use another model, serve it with vLLM and
set `AI_VLLM_MODEL_ID` in `app.env`; the worker sends that id as the `model`
of each request. Before switching, check:

- the model's license and terms, and record them in
  [Third-party licenses](../THIRD-PARTY-LICENSES.md);
- that its context window fits your longest transcript;
- that it follows JSON-mode output (`response_format: json_object`), which
  the summary depends on;
- that the transparency panel stays true: `app/src/lib/ai/pipeline-snapshot.ts`
  records the model id from the artifacts, but writes the LLM vendor and
  license as fixed values (Mistral AI, Apache-2.0). Change them together with
  the model.

## Data model and storage

### Tables

Post-production uses these tables. `app/prisma/schema.prisma` is the authority
for their fields; deletion and retention are described in
[Recordings, voice data and AI outputs](privacy/recordings-and-ai.md).

| Table (model) | Holds |
|---|---|
| `recordings` (`Recording`) | One capture, one-to-one with a call session: source key, status, run counter, `consentSnapshot`, `pipelineSnapshot`, `retentionUntil`, `mediaStartedAt`, `transcriptConsentRule` |
| `recording_tracks` (`RecordingTrack`) | One per-participant audio track session: participant id, encrypted display name, key, start offset, `audioPurgedAt` |
| `postprod_jobs` (`PostprodJob`) | The queue: kind, status, attempts, lease, `idempotencyKey`, `dependsOnId`, `lastError` |
| `postprod_artifacts` (`PostprodArtifact`) | One output per `(recording, type, language)`: key, size, MIME type, encrypted inline copy, `contentHash` (SHA-256), `isSynthetic`, `watermarkType`, model id and version, `producedAt` (when the pipeline wrote the current content: a new run rewrites the row), `revisedAt`, and the approval for the public (`approvedAt`, `approvedByStaffId`, `approvedContentHash`, kept true to the content by a trigger: [Human review](#human-review); `upgradeApprovedAt` marks the approvals the upgrade gave to outputs already public) |
| `postprod_original_bodies` (`PostprodOriginalBody`) | The machine version of a transcript, copied byte for byte (still encrypted) at its first manual correction |
| `speakers` (`Speaker`) | One speaker label per recording: display name in plain text, optional link to an address-book `Person`, total speaking time |
| `glossary_terms` (`GlossaryTerm`) | The [glossary](#glossary): instance terms (no event) and event terms, each with its forms to correct, reading, pronunciations, fixed translations and meaning |

The transcript from live captions is built from two tables outside this
pipeline, `caption_segments` (`CaptionSegment`) and `room_occupants`
(`RoomOccupant`), described in
[Live captions](architecture/live-captions.md#transcript-from-captions). The
event report is stored on the event itself, in columns of `events`:
`post_event_report` (JSON: the figures and the text in each language),
`post_event_report_at` and `post_event_report_published`
([The event report](#the-event-report)).

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#E6F0FA", "primaryBorderColor": "#0066CC", "primaryTextColor": "#17324D", "lineColor": "#5C6F82", "tertiaryColor": "#F7F9FB", "edgeLabelBackground": "#FFFFFF"}}}%%
erDiagram
  RECORDING ||--o{ RECORDING_TRACK : "per-participant audio"
  RECORDING ||--o{ POSTPROD_JOB : "queue"
  POSTPROD_JOB |o--o{ POSTPROD_JOB : "dependsOn"
  RECORDING ||--o{ POSTPROD_ARTIFACT : "outputs"
  POSTPROD_JOB ||--o{ POSTPROD_ARTIFACT : "produced by"
  POSTPROD_ARTIFACT ||--o| POSTPROD_ORIGINAL_BODY : "machine version"
  RECORDING ||--o{ SPEAKER : "speaker labels"
  PERSON |o--o{ SPEAKER : "address book link"

  RECORDING {
    uuid id PK
    string blobKey "composite MP4, multitrack placeholder, or empty for a transcript from captions"
    RecordingStatus status
    int runCount "storage run folder"
    jsonb consentSnapshot "event AI flags at enqueue"
    jsonb pipelineSnapshot "engines and models used"
    datetime retentionUntil
    datetime mediaStartedAt "first recorded frame, optional"
    boolean transcriptConsentRule "full video needs a confirmation"
  }
  RECORDING_TRACK {
    uuid recordingId FK
    string participantId
    string displayName "encrypted"
    string blobKey
    int startOffsetMs
    datetime audioPurgedAt
  }
  POSTPROD_JOB {
    uuid recordingId FK
    PostprodJobKind kind
    PostprodJobStatus status
    int attempts
    datetime nextAttemptAt "due time or lease end"
    string idempotencyKey UK
    uuid dependsOnId FK
  }
  POSTPROD_ARTIFACT {
    uuid recordingId FK
    uuid jobId FK
    PostprodArtifactType type
    string language "null for language-agnostic"
    string blobKey
    text inlineBody "encrypted, up to 64 KiB"
    boolean isSynthetic
    string watermarkType
    datetime revisedAt
    datetime approvedAt
  }
  POSTPROD_ORIGINAL_BODY {
    uuid artifactId FK
    text body "encrypted copy"
    boolean certainMachineOrigin
  }
  SPEAKER {
    uuid recordingId FK
    string diarLabel
    string displayName "plain text"
    uuid personId FK
    int totalSpeechSec
  }
```

On `Event` (and on `EventTemplate`, which pre-fills the wizard), the flags
`aiTranscriptEnabled`, `aiSummaryEnabled`, `aiTranslationEnabled`,
`aiDubbingEnabled`, `multitrackRecordingEnabled`, `retainParticipantTracks`,
`aiTargetLocales` and `expectedSpeakers` configure the pipeline per event.
The `ai*` fields of `SiteSetting` configure it site-wide
([Configuration](#configuration)).

### Storage layout

Post-production shares the recordings storage domain: same provider, same
container or bucket, different prefix. `app/src/lib/storage/postprod.ts`
resolves it and fails with an explicit error when the recordings domain is
not configured ([Object storage](configuration/storage.md)). Keys are built
only by `app/src/lib/ai/paths.ts`:

```text
postprod/<eventId>/<recordingId>/<runId>/     runId = runCount, zero-padded: 001, 002, …
  transcript.raw.json          TRANSCRIPT_JSON
  waveform.json                WAVEFORM_JSON
  transcript.<lang>.vtt        TRANSCRIPT_VTT (source) or TRANSLATION_VTT (target)
  transcript.<lang>.txt        TRANSCRIPT_TXT
  summary.<lang>.md            SUMMARY_MD (source) or TRANSLATION_MD (target)
  summary.<lang>.json          SUMMARY_JSON
  dubbed.<lang>.m4a            DUBBED_AUDIO
  dubbed.<lang>.mp4            DUBBED_VIDEO
  archive.mkv                  ARCHIVE_MKV

recordings/multitrack/<eventId>/<recordingId>/    written by the recorder bot
  audio/<trackFileId>.opus     one file per participant track session
  tracks.json                  the manifest

recordings/redacted/<eventId>/<recordingId>/      written by the REDACT job
  <requestId>.mp4              the video without the person, which replaces the original
```

Source and translated files of the same kind share a pattern and differ only
by language. Composite MP4s live under `recordings/`, with keys set by Jibri's
finalize script. The worker reads everything through presigned GET URLs and
writes through presigned PUT URLs, so bytes never pass through the portal.
Azure Blob uploads need the header `x-ms-blob-type: BlockBlob`, which the
worker adds for Azure hosts.

## Operational checklist

Enable the pipeline in this order. The administration area in every language
points to this section.

1. **A GPU node pool.** Label and taint it `workload=ai-gpu`
   (`NoSchedule`), with autoscaling from a minimum of zero nodes. These are
   the defaults of `postprod.worker.nodeSelector` and `tolerations`. vLLM and
   each worker request a whole GPU (`nvidia.com/gpu: 1`), so without GPU
   sharing a summary or translation run occupies two GPU nodes: one for vLLM,
   one for the worker. GPU memory and quota needs are in
   [Provisioning a GPU node pool](#provisioning-a-gpu-node-pool); the node
   pool layout per cloud is in [Infrastructure](INFRASTRUCTURE.md#node-pools).
2. **The NVIDIA GPU Operator**, or your platform's device plugin, so that GPU
   nodes advertise `nvidia.com/gpu`. Its DaemonSets must tolerate the pool's
   taint (`daemonsets.tolerations` in the operator's chart). Without it, the
   worker stays `Pending` with `Insufficient nvidia.com/gpu`. Where the
   platform already installs the NVIDIA drivers, as GKE does, do not let the
   operator install them too: turn off its driver component
   (`driver.enabled=false`).
3. **A Hugging Face token Secret** in the release namespace:

   ```bash
   kubectl create secret generic hf-token -n pa-webinar \
     --from-literal=HF_TOKEN=<hugging-face-read-token>
   ```

   Each installation creates its own token, of type **Read**, at
   <https://huggingface.co/settings/tokens>; the repository ships none. Use an
   account of your organization, because the models stop being downloadable
   when a personal account goes away.

   Set `postprod.worker.hfTokenSecret.name: hf-token`. The token must belong to
   an account that accepted the conditions of the gated pyannote models:
   `pyannote/speaker-diarization-3.1`, `pyannote/segmentation-3.0` and
   `pyannote/speaker-diarization-community-1`, from which pyannote.audio 4
   takes the PLDA files of the pipeline.
   The name is required even if you do not want diarization, because of a
   chart defect: the worker template checks whether the `hfTokenSecret` map
   exists, not whether the name is set, and the default map always exists.
   With an empty name the chart renders a `secretKeyRef` without a name, which
   is not a valid pod template.
4. **A models volume, seeded once.** Create a `ReadWriteMany` PVC in the
   release namespace, because pods on different GPU nodes mount it at the same
   time, and set `postprod.worker.modelsPvc`. A PVC's access modes cannot be
   changed after it is created, and the worker mounts `/models` read-write.
   The worker image runs offline with `HF_HOME=/models`, `TORCH_HOME=/models/torch`, `PYANNOTE_CACHE=/models/pyannote`
   and `HF_HUB_OFFLINE=1`, so the files must be in those libraries' cache
   layouts, not in plain folders. The reliable way is to seed with the worker
   image itself, so that every library writes where it will later read. See
   [Seeding the models volume](#seeding-the-models-volume). Without a PVC,
   `/models` is an empty scratch volume and every real transcription fails.
5. **vLLM in the release namespace.** The chart does not render it. Deploy it
   as `<fullname>-vllm` (`pa-webinar-vllm` for a release named `pa-webinar`)
   with a Service of the same name on port 8000. That is the name the
   orchestrator's autoscaling expects and, for a release named `pa-webinar`,
   the one the portal's default base URL points to (step 6). See
   [An example vLLM Deployment](#an-example-vllm-deployment).
6. **Point the portal at vLLM.** The portal's default base URL is fixed to
   `http://pa-webinar-vllm:8000/v1`, whatever the release is called, while
   the orchestrator scales `<fullname>-vllm`. If your chart's full name is not
   `pa-webinar`, or vLLM lives elsewhere, set `AI_VLLM_BASE_URL` in `app.env`,
   the portal's environment. If the Deployment has a name other than
   `<fullname>-vllm`, also set `postprod.vllm.deploymentName` for autoscaling.
   Set `AI_VLLM_MODEL_ID` in `app.env` if you serve another model.
   The portal puts both values in every claim. They have no effect in
   `postprod.worker.extraEnv`, because the worker reads them from the claim,
   not from its own environment.
7. **The worker image.** Leave `postprod.worker.image` empty: the chart then
   uses `<app.image.repository>-postprod-worker` with the app's tag, which
   `.github/workflows/release.yml` publishes for every release, so a release
   rollback moves the worker too. `.github/workflows/dev.yml` also publishes
   `:dev` (moving) and `:dev-<sha>` (fixed) for development; pin a
   `:dev-<sha>` tag rather than `:dev` if you run a development build, because
   with `:dev` nodes may run different builds
   ([CI, images and releases](development/ci-and-release.md)).
   If you cannot pull from that registry, build the image from
   `infra/ai/Dockerfile.worker` and push it to your own.
8. **Object storage for recordings**, configured in the portal
   ([Object storage](configuration/storage.md)). The pipeline has no storage
   of its own.
9. **Network policy.** With `networkPolicy.enabled` the worker pods get a
   policy of their own ([Data sovereignty](#data-sovereignty)). Set
   `networkPolicy.postprodWorker.llm` if vLLM runs in another namespace or on
   another port. Seed the models first; once they are cached and object
   storage is inside the cluster, `networkPolicy.postprodWorker.allowHttps:
   false` closes the way out of the cluster. The orchestrator and the other
   post-production CronJobs stay outside every policy of the chart.
10. **Turn it on, in order:**
    1. `postprod.enabled: true`, then `helm upgrade`
       ([Upgrades and rollback](operations/upgrades.md));
    2. the site switch **Post-event pipeline active** (`aiPipelineEnabled`)
       in the site settings;
    3. per event, **Automatic transcription** and the other options in the
       wizard's additional settings, section **Recording and AI**.
11. **Check it.** Run a short test event with transcription on, or start one
    worker by hand with
    `kubectl create job -n pa-webinar --from=cronjob/pa-webinar-postprod-worker pa-webinar-postprod-worker-manual`
    after queueing a job, then follow the worker's log and
    `/api/status/postprod`.

### Seeding the models volume

A one-off Job with the worker image, the models PVC mounted read-write, network
access to Hugging Face, and the token. The script loads each model through the
same library calls the worker uses:

```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: pa-webinar-models-seed
  namespace: pa-webinar
spec:
  backoffLimit: 0
  template:
    spec:
      restartPolicy: Never
      securityContext:
        fsGroup: 10001          # the worker image's user, as in the worker template
      volumes:
        - name: models
          persistentVolumeClaim:
            claimName: <models-pvc>
      containers:
        - name: seed
          image: ghcr.io/italia/pa-webinar-postprod-worker:<release>   # the app's tag, without the v
          env:
            - name: HF_HUB_OFFLINE
              value: "0"
            - name: AUDIOSEAL_CACHE_DIR
              value: /models
            - name: HF_TOKEN
              valueFrom:
                secretKeyRef:
                  name: hf-token
                  key: HF_TOKEN
          volumeMounts:
            - name: models
              mountPath: /models
          command: ["python", "-c"]
          args:
            - |
              import os
              import whisperx
              from huggingface_hub import snapshot_download
              from audioseal import AudioSeal
              from whisperx.diarize import DiarizationPipeline

              # Speech recognition: WhisperX loads "large-v3" from this repository.
              snapshot_download("Systran/faster-whisper-large-v3")
              # Word alignment: one model per source language you transcribe.
              for lang in ("it", "en"):
                  whisperx.load_align_model(language_code=lang, device="cpu")
              # Diarization (gated): accept its conditions on Hugging Face first.
              # The worker reads it from PYANNOTE_CACHE, so it is seeded there. Loading it
              # also fetches the PLDA files from pyannote/speaker-diarization-community-1.
              DiarizationPipeline(
                  model_name="pyannote/speaker-diarization-3.1",
                  token=os.environ["HF_TOKEN"],
                  device="cpu",
                  cache_dir="/models/pyannote",
              )
              # Language model, if vLLM mounts this volume as its Hugging Face cache.
              snapshot_download("mistralai/Mistral-Small-3.2-24B-Instruct-2506")
              # Watermark generator for dubbed audio.
              AudioSeal.load_generator("audioseal_wm_16bits")
```

Then set `postprod.worker.extraEnv.AUDIOSEAL_CACHE_DIR: /models`. Otherwise
AudioSeal looks in `/work/.cache`, which is empty on every Job, downloads its
generator each time, and publishes unwatermarked audio when it cannot. The
token is only needed while seeding: at run time the gated models are read from
the cache, although the worker still needs a well-formed `HF_TOKEN` to attempt
diarization. Seed an alignment model for every source language you expect,
and add Piper voices for dubbing languages beyond `en`, `fr`, `de`, `es` and `it` under
`/models/piper/<lang>/`.

### An example vLLM Deployment

A minimal Deployment and Service, resting at zero replicas for
`postprod.vllm.autoscale`. Take the image tag and any loader flags from the
model card and the vLLM documentation for your model:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: pa-webinar-vllm
  namespace: pa-webinar
spec:
  replicas: 0            # the orchestrator scales it with postprod.vllm.autoscale
  selector:
    matchLabels: { app: pa-webinar-vllm }
  template:
    metadata:
      labels: { app: pa-webinar-vllm }
    spec:
      nodeSelector: { workload: ai-gpu }
      tolerations:
        - { key: workload, operator: Equal, value: ai-gpu, effect: NoSchedule }
        # On spot instances, also tolerate your platform's spot taint.
      containers:
        - name: vllm
          image: vllm/vllm-openai:<version>
          args:
            - --model=mistralai/Mistral-Small-3.2-24B-Instruct-2506
            - --port=8000
            - --max-model-len=<tokens for your longest transcript>
            - --gpu-memory-utilization=0.90
            # plus the loader flags that the model card recommends
          env:
            - { name: HF_HUB_OFFLINE, value: "1" }
          ports: [{ containerPort: 8000 }]
          readinessProbe:
            httpGet: { path: /health, port: 8000 }
          resources:
            limits: { nvidia.com/gpu: 1 }
          volumeMounts:
            - { name: models, mountPath: /root/.cache/huggingface }
      volumes:
        - name: models
          persistentVolumeClaim: { claimName: <models-pvc> }
---
apiVersion: v1
kind: Service
metadata:
  name: pa-webinar-vllm
  namespace: pa-webinar
spec:
  selector: { app: pa-webinar-vllm }
  ports: [{ port: 8000, targetPort: 8000 }]
```

Mounting the PVC at vLLM's Hugging Face cache works because the seed Job
wrote the model in the cache layout under `/models`. With autoscaling off and
one replica, the GPU node that hosts vLLM never scales down.

## Configuration

### Helm values

All keys live under `postprod` in `infra/helm/pa-webinar/values.yaml`, which
holds the defaults quoted here. Chart-wide keys are in
[Deploying with Helm](DEPLOYMENT.md).

| Key | Default | Purpose |
|---|---|---|
| `enabled` | `false` | Renders the orchestrator, worker template, reclaim, retention and multitrack-purge CronJobs |
| `orchestrator.enabled`, `.schedule`, `.image` | `true`, `* * * * *`, empty (falls back to the chart-wide `kubectlImage`, a digest-pinned `bitnami/kubectl`) | The orchestrator CronJob |
| `reclaim.enabled`, `.schedule`, `.image` | `true`, `* * * * *`, `curlimages/curl:8.10.1` | Lease reclaim, terminal failures, gauge refresh |
| `retention.enabled`, `.schedule`, `.image` | `true`, `30 3 * * *`, `curlimages/curl:8.10.1` | Artifact retention; its image is also used by multitrack purge |
| `multitrackPurgeSchedule` | not in `values.yaml`; the template uses `*/15 * * * *` | Deletes per-participant audio after transcription |
| `vllm.autoscale` | `false` | Lets the orchestrator scale vLLM between zero and one replica |
| `vllm.deploymentName` | empty, meaning `<fullname>-vllm` | The Deployment to scale |
| `mt.enabled` | `false` | Renders the CPU translation engine (`<fullname>-mt`) and gives the portal `AI_MT_BASE_URL` and `AI_MT_MODEL_ID`. Requires `worker.cpu.enabled` |
| `mt.image`, `.imagePullPolicy` | the llama.cpp server image pinned by digest, `IfNotPresent` | Engine image; the init container that downloads the model uses the same image |
| `mt.model.url`, `.sha256`, `.file`, `.id` | a Hugging Face URL pinned to a revision, its SHA-256, the file name in the volume, `utter-project/EuroLLM-9B-Instruct-2512` | The model, checked at every pod start |
| `mt.threads`, `.contextSize` | `4`, `4096` | Compute threads (more than four do not speed generation up) and context in tokens |
| `mt.cacheRamMiB` | `0` | The llama.cpp prompt cache in MiB (`--cache-ram`), `-1` for no cap. Requests are single lines that never reuse it. With llama.cpp's default cap of 8 GiB the cache keeps growing until the pod exceeds its memory limit in the middle of a large job |
| `mt.modelsPvc`, `.modelsSizeLimit` | empty, `8Gi` | A PersistentVolumeClaim that keeps the model between starts; empty means a scratch volume of `modelsSizeLimit` and a download at every start |
| `mt.scaleToZero.enabled`, `.idleMinutes` | `true`, `15` | The orchestrator keeps the engine at one replica only while there is work, and for `idleMinutes` after it ([The CPU translation engine on demand](#the-cpu-translation-engine-on-demand)) |
| `mt.resources` | requests `4` CPU / `6Gi`, limits `4` CPU / `7Gi` | The model takes 4.4 to 5.1 GiB in memory |
| `mt.nodeSelector`, `.tolerations`, `.affinity` | empty: the app's placement | Never the GPU pool |
| `worker.enabled` | `true` | Renders the suspended worker template |
| `worker.image`, `.imagePullPolicy`, `.imagePullSecrets` | empty (`<app.image.repository>-postprod-worker` with the app image's tag), `IfNotPresent`, empty (inherits `app.imagePullSecrets`) | Worker image |
| `worker.activeDeadlineSeconds`, `.ttlSecondsAfterFinished` | `3600`, `600` | Per-Job deadline and cleanup |
| `worker.stub` | `false` | Sets `WORKER_STUB=1`: canned outputs, no models |
| `worker.nodeSelector`, `.tolerations`, `.affinity` | `workload: ai-gpu`, the matching toleration, empty | Placement on the GPU pool |
| `worker.modelsPvc`, `.modelsSizeLimit`, `.workSizeLimit` | empty, `30Gi`, `20Gi` | Models volume (a scratch volume of `modelsSizeLimit` when empty) and scratch space |
| `worker.hfTokenSecret.name`, `.key` | empty, `HF_TOKEN` | Hugging Face token; set the name (see the [checklist](#operational-checklist)) |
| `worker.extraEnv` | empty | Extra worker environment, for example `AUDIOSEAL_CACHE_DIR` or `LLM_CONNECT_WAIT_S` |
| `worker.gpu.enabled`, `.count` | `true`, `1` | GPU request and limit |
| `worker.cpu.enabled` | `true` | Renders the CPU worker template and routes summaries, translations, archives, event reports and event text translations to it |
| `worker.cpu.image` | empty: `worker.image` when that is set, otherwise `<app.image.repository>-postprod-worker-cpu` with the app image's tag | The CPU worker's light image. Set it whenever you set `worker.image`, or the CPU worker pulls the GPU worker's large image |
| `worker.cpu.extraEnv` | empty | Environment of the CPU worker, for example `LLM_CONNECT_WAIT_S`; `worker.extraEnv` and the Hugging Face token reach only the GPU worker |
| `worker.cpu.nodeSelector`, `.tolerations`, `.affinity` | empty: the app's placement | Placement of the CPU worker |
| `worker.cpu.resources` | requests `1` CPU / `3Gi`, limits `4` CPU / `8Gi` | CPU worker resources |
| `worker.resources` | requests 8 CPU and 32Gi; limits 22 CPU and 200Gi | Sized for a GPU node with 24 vCPU and about 220 GiB; lower them for smaller nodes |

### Portal environment

These variables go in `app.env`, the portal's environment. The portal reads
them when it answers a claim; defaults are in `app/src/lib/ai/providers.ts`.

| Variable | Default | Purpose |
|---|---|---|
| `AI_VLLM_BASE_URL` | `http://pa-webinar-vllm:8000/v1` | The vLLM OpenAI-compatible endpoint. A short name resolves in the worker's namespace. |
| `AI_VLLM_MODEL_ID` | `mistralai/Mistral-Small-3.2-24B-Instruct-2506` | Model id sent to vLLM |
| `AI_ASR_MODEL_ID` | `large-v3` | WhisperX model |
| `AI_TTS_VOICES_PATH` | `/models/piper` | Piper voice folder on the worker |
| `AI_MT_BASE_URL` | unset; the chart sets it to `http://<fullname>-mt.<namespace>.svc.cluster.local:8080/v1` with `postprod.mt.enabled` | The CPU translation engine. Unset, the wizard offers no machine translation and the API answers `422 MT_UNAVAILABLE` |
| `AI_MT_MODEL_ID` | `utter-project/EuroLLM-9B-Instruct-2512`; the chart sets `postprod.mt.model.id` | Model id sent to the engine and stored with the translations |

The full environment reference is in [Configuration](CONFIGURATION.md).

### Worker environment

Set these through `postprod.worker.extraEnv` unless noted:

| Variable | Default | Purpose |
|---|---|---|
| `LLM_CONNECT_WAIT_S` | `1200` | How long a worker waits for vLLM to come up |
| `MT_CONNECT_WAIT_S` | `900` | How long a `TRANSLATE_TEXT` job waits for the CPU translation engine to come up (pod start, model download and load); set it through `postprod.worker.cpu.extraEnv` |
| `AI_ALLOW_EXTERNAL_ENDPOINT` | unset | `true` lets a job call an engine address outside the cluster; set it in `postprod.worker.extraEnv` and `postprod.worker.cpu.extraEnv`, as well as in `app.env` ([Data sovereignty](#data-sovereignty)) |
| `AI_INTERNAL_CIDRS` | unset | The cluster's ranges outside the private ones, comma-separated (`198.51.100.0/24,2001:db8::/48`), whose addresses count as inside the cluster; set it in the worker's `extraEnv` as in `app.env` ([Data sovereignty](#data-sovereignty)) |
| `LLM_PARALLEL` | `6` | Parallel requests of the transcript correction ([Glossary](#glossary)) |
| `AI_CORRECTION_MAX_S` | `1200` | Time budget of the transcript correction; lines not corrected by then stay as recognized |
| `WORKER_DEADLINE_S` | set by the chart to `postprod.worker.activeDeadlineSeconds` | The Job's deadline, so the correction leaves time for the uploads |
| `AI_WATERMARK` | `1` | `0` disables the AudioSeal watermark on dubbed audio, only when `AI_WATERMARK_OFF_REASON` is set too; without it the worker logs a warning and keeps the watermark |
| `AI_WATERMARK_OFF_REASON` | empty | The operator's reason for turning the watermark off, required by `AI_WATERMARK=0` (AI Act, Art. 50) |
| `AUDIOSEAL_CACHE_DIR` | unset (AudioSeal then uses `XDG_CACHE_HOME`, `/work/.cache`) | Where the watermark generator is cached |
| `WHISPERX_VERSION`, `PIPER_VERSION` | `whisperx-3.8`, `piper-1.2` | Version labels written to each artifact's `modelVersion`. They are labels, not detected versions: set them to the versions in `infra/ai/worker/requirements-whisperx.txt` and `infra/ai/worker/requirements.txt` if you need exact provenance. |
| `LOG_LEVEL` | `INFO` | Worker log level |
| `HF_TOKEN` | from `hfTokenSecret` | Hugging Face token |
| `WORKER_STUB` | from `stub` | Canned outputs without models |

### Site settings

The site-wide settings are fields of `SiteSetting`, edited in the site
settings page without a redeploy. Their defaults and accepted ranges are in
[Runtime settings](configuration/runtime-settings.md#ai-post-production);
this table gives only their effect on the pipeline.

| Field | UI label | Effect on the pipeline |
|---|---|---|
| `aiPipelineEnabled` | **Post-event pipeline active** | Master switch: no enqueue, no new workers, and every public AI endpoint answers `404` while it is off, except that an event keeping a transcript from live captions still serves that transcript ([Public experience](#public-experience)). It does not scale vLLM down ([vLLM on demand](#vllm-on-demand)). It also gates the automatic translation of event texts |
| `aiAsrProvider`, `aiLlmProvider`, `aiTtsEngine` | **Transcription engine**, **Summary and translation engine**, **Dubbing engine** | One allowed value each ([Data sovereignty](#data-sovereignty)) |
| `aiDefaultTargetLocales` | **Default event languages** (in **Settings › Languages**) | The languages every new event starts with, and those of events without their own (`en,fr,es,de` on a new installation). Those not active on the site only serve subtitles and summary |
| `aiMaxConcurrentJobs` | **Parallel jobs** | Upper bound on concurrent workers, reached only when that many jobs are runnable at once ([The orchestrator](#the-orchestrator)) |
| `aiJobMaxAttempts` | **Attempts before failure** | Attempt cap per job ([Retries and backoff](#retries-and-backoff)) |
| `aiArtifactRetentionDays` | **Artifact retention (days)** | `0` sets no site-wide cap: outputs stay with their recording, published or not, until it is deleted or its period (`recordingDeleteAfterDays`) ends. A positive value makes the daily retention job delete every artifact older than that many days, published recordings included ([Recordings, voice data and AI outputs](privacy/recordings-and-ai.md#retention-regimes)) |
| `aiOutputsRequireApproval` | **AI outputs require approval** | On by default: the public endpoints serve only approved outputs ([Human review](#human-review)). It changes nothing in the pipeline itself |
| `aiConsentDisclosure` | **AI notice in the waiting room** | Per-language text. On the privacy sheet of an event, in the form and the waiting room, it replaces the sentences on summary, translation and dubbing; on an instant call, which has no sheet, it replaces the waiting room's AI notice. Empty uses the built-in text |

### Per-event settings

In the event wizard's additional settings, section **Recording and AI**, under
**Automatic post-production**. A format or an event template pre-fills them:
recording an event turns on transcription, summary, translation (when the
event has languages besides the main one) and per-participant recording.

| Field | UI label | Effect |
|---|---|---|
| `aiTranscriptEnabled` | **Automatic transcription** | Required for everything else. Turning it off in the wizard also turns off summary, translation, dubbing and per-participant recording. |
| `multitrackRecordingEnabled` | **Per-participant recording (high accuracy)** | Records one track per participant who consented to the transcription of what they say; the voices of the others are not recorded and do not appear in the transcript ([Recording](architecture/recording.md#consent-gates)) |
| `retainParticipantTracks` | **Keep per-participant tracks** | Keeps the tracks after transcription, for per-speaker playback and the archive |
| `aiSummaryEnabled` | **Summary and chapters** | Adds `SUMMARIZE` |
| `aiTranslationEnabled` | **Translation into other languages** | Adds `TRANSLATE` for each target language |
| `aiTargetLocales` | **Event languages** | Chosen in the **Event** step (the site languages first, the other EU languages in a group that opens) and stored as comma-separated language codes. Translation uses them only when it is on; the wizard asks for at least one then ([Event text translation](#event-text-translation)) |
| `aiDubbingEnabled` | **Audio dubbing** | Adds `DUB` for each target language; needs translation |
| `expectedSpeakers` | **Expected number of speakers** | Forces the diarization to that number of speakers (1 to 30) |

## Provisioning a GPU node pool

The chart only needs a node pool that matches the worker's `nodeSelector` and
`tolerations`, can scale to zero, and has a device plugin exposing
`nvidia.com/gpu`.

What the GPUs must hold:

- **One GPU per worker, and one for vLLM.** Each worker and the vLLM
  Deployment request a whole `nvidia.com/gpu`.
- **Transcription** (WhisperX `large-v3` in 16-bit, plus pyannote) fits a
  16 GB GPU.
- **The default language model** needs about 48 GB for its 16-bit weights,
  plus room for the KV cache, so an 80 GB GPU
  ([Choosing another model](#choosing-another-model)).
- **Quota** for `aiMaxConcurrentJobs` + 1 GPUs in the region: the workers at
  the cap, plus vLLM. With the CPU worker some of those workers need no GPU,
  but a queue of transcriptions can still fill the cap.

On any cloud:

1. Create an autoscaling node pool with a GPU instance type, a minimum of zero
   and a maximum that covers `aiMaxConcurrentJobs` workers plus vLLM.
2. Label it `workload=ai-gpu` and taint it `workload=ai-gpu:NoSchedule`, or
   change `postprod.worker.nodeSelector` and `tolerations` to your own label
   and taint.
3. Check that your account has GPU quota in the region. Without quota, the
   autoscaler cannot add nodes and the worker stays `Pending`.
4. Install the NVIDIA GPU Operator or your platform's device plugin, and
   check that a GPU node shows `nvidia.com/gpu` in `kubectl describe node`.
   On GKE the platform installs the drivers: turn off the operator's driver
   component there.

The reference modules create the pool on request, with a minimum of zero and
the `workload=ai-gpu` label and taint: `gpu_pool` in `infra/tofu/aks`, whose
default machine carries an 80 GB A100, `gpu_pool` in `infra/tofu/gke` and
`gpu_enabled` in `infra/tofu/eks`. The default language model needs an 80 GB
GPU: on a smaller GPU, choose a larger instance type for vLLM, or add a second
pool for it and point the vLLM Deployment's `nodeSelector` at that pool. The
node's allocatable CPU and memory must also exceed the worker's requests
(`postprod.worker.resources` in `values.yaml`), or the autoscaler never adds
it. The device plugin must tolerate the pool's taint, and on spot capacity
the spot taint too. Each platform guide covers its pool:
[AKS](install/aks.md), [GKE](install/gke.md) and [EKS](install/eks.md). The node pool layout per cloud is in
[Infrastructure](INFRASTRUCTURE.md#node-pools).

## Administration

### The recording list

**Video → AI post-production** in the administration menu opens `/admin/postprod`
(**AI post-production pipeline**). It lists recordings with their status,
jobs and artifacts, filters by status, and refreshes every 10 seconds.
Administrators see every recording; organizers see only the recordings of
their own events ([ADR-014](adr/014-organizer-role.md)).

### The recording page

**Manage** opens `/admin/postprod/<recordingId>`, with the tabs
**Transcript**, **Summary**, **Translations**, **Slides**, **Archive** and
**Reliability** (`?tab=slides` opens the **Slides** tab directly):

- **Transcript** is the editor: each segment with its speaker, a waveform
  when `WAVEFORM_JSON` exists, and playback of the source media through a
  short-lived signed URL. The speaker roster maps each label to a free-text
  name or, for administrators only, to a person in the address book. A
  recording without media, which carries only a transcript from live
  captions, has no player: the editor says so, and the page offers **Update
  from captions** instead of **Generate AI** and **Re-run**. It rebuilds the
  transcript from the stored sentences, unless the transcript was corrected by
  hand or the event's data retention has ended; when the rebuild moves the
  transcript to the recording with video, the page goes to that recording.
- **Summary** edits the Markdown and structured summary of each language.
- **Translations** shows the translated languages and adds new ones.
- **Slides** governs the PDF pages presented in the room that the event page
  shows beside the published video: **Show synced slides**, the presented
  PDFs with the reason one is not shown, the alignment correction in seconds
  and a preview with the video. It uses no AI and works with the pipeline off
  ([Synced slides](architecture/recording.md#synced-slides)).
- **Archive** plays each retained participant track in sync with the video,
  generates the MKV archive and downloads it. Isolated voice is sensitive
  personal data, so this tab exists only in the administration area.
- **Reliability** estimates how far the AI output can be trusted, from the
  recognition scores and the pipeline's timings.

### Actions

| Action | What it does | Audit action |
|---|---|---|
| **Generate AI** | Turns on transcription and summary for the event and enqueues. The recording page shows it only for `READY` recordings; the event page's **Generate AI now** is always shown once the event has ended and has a recording. Repeating it on a finished run leaves the recording `POSTPROD_QUEUED` ([Idempotency and runs](#idempotency-and-runs)). Refused with `409` when the recording's transcript from live captions was corrected by hand. | `POSTPROD_RERUN` |
| **Re-run** | New run: bumps `runCount`, sets `POSTPROD_QUEUED`, enqueues a full graph. Refused while the event has transcription off, and with `409` when the recording's transcript from live captions was corrected by hand. | `POSTPROD_RERUN` |
| **Cancel** | Marks every `PENDING`, `CLAIMED` and `RUNNING` job of the recording `FAILED` (`cancelled by admin`). A recording still `POSTPROD_QUEUED` or `POSTPROD_RUNNING` becomes `POSTPROD_FAILED`; any other status stays, so stopping an added language does not hide outputs already public | `POSTPROD_CANCEL` |
| **Add language** | One `TRANSLATE` job for a language other than the source, plus `DUB` if dubbing is on. The tab offers the languages enabled on the site that are not yet translated. Needs an existing `TRANSCRIPT_JSON`. | `POSTPROD_TRANSLATE_ADD` |
| **Generate archive** | One `ARCHIVE` job. Needs unpurged tracks and the composite MP4: without tracks it is refused with `NO_PARTICIPANT_TRACKS`, with tracks but no composite MP4 (the room video was not recorded, or has not been uploaded yet) with `RECORDING_WITHOUT_VIDEO`, and the tab then lists each track on its own player instead. | `POSTPROD_ARCHIVE` |
| Speaker mapping | Names a speaker label or links it to an address-book person | `POSTPROD_SPEAKER_MAP` |
| Transcript edit | Rewrites the segments, then the source VTT and the speaking times. A summary or translation that runs afterwards reads the corrected text, because the claim first writes the revised transcript to storage; an archive does the same with the source VTT. Dubbing follows its translation. Outputs already produced stay as they are | `POSTPROD_TRANSCRIPT_EDIT`, or `POSTPROD_TRANSCRIPT_REDACT` with erasure |
| Summary edit | Rewrites the summary of one language | `POSTPROD_SUMMARY_EDIT` |
| Synced slides | Shows or hides the slides beside the video and sets the alignment correction (`Recording.slidesEnabled`, `slidesOffsetSec`) | `POSTPROD_SLIDES_UPDATE` |
| **Approve**, **Approve all**, **Withdraw approval** | Sets or clears the approval of one output, or of every output of the recording, for the public ([Human review](#human-review)) | `AI_OUTPUT_APPROVE`, `AI_OUTPUT_APPROVAL_WITHDRAW` |

All actions write to the administration audit log. All of them except the
recording list require the administrator or the organizer who created the
event. Semantics worth knowing:

- **Cancel does not stop a running worker.** The worker finishes its current
  job and can still register its outputs, which marks that job `DONE` again.
  Cancel prevents further jobs from being claimed.
- **Cancel before Re-run after a failure.** Otherwise the old run's `PENDING`
  jobs keep the new run from completing ([Recording status](#recording-status)).
- **A new output needs a new approval.** Every output that a run registers
  again, a removal regenerates, **Update from captions** rebuilds or a person
  corrects arrives unapproved when its content changed, even when the previous
  version was approved. The same content keeps its approval
  ([Human review](#human-review)).
- **Re-run replaces manual work.** When the new run registers its transcript,
  the corrected version is replaced, `revisedAt` is cleared and the preserved
  machine version of the previous run is deleted. Correct the transcript after
  the last run, not before.
- **Editing does not cascade.** Editing the source transcript does not refresh
  translations, summaries or dubbing, and no action regenerates them from the
  edited text: **Re-run** transcribes again and replaces the edits, and
  **Add language** adds nothing for a language already queued in the current
  run.

### Machine version, revised version and erasure

The first time a transcript is corrected, the portal copies the machine
version, still encrypted and byte for byte, into `PostprodOriginalBody`, and
sets `revisedAt` on the artifact. Later corrections do not touch the copy.
**Show original text** displays the machine text under each corrected line.
**Erase from the original too** applies the correction to the preserved copy
as well, for erasure requests. An ordinary correction changes the
database copies of the transcript and its source subtitles. When a worker
later takes a summary or translation job, the claim first writes the corrected
transcript to object storage (the source subtitles, for an archive job), so
those outputs start from the corrected text. A transcript from the live
captions has no stored file and is never handed to a worker: adding a
translation to it is refused (`CAPTIONS_TRANSCRIPT_NOT_TRANSLATABLE`). An
erasure rewrites the stored transcript, subtitle and plain-text files at once. A copy captured from a transcript that had already
been corrected is marked `certainMachineOrigin = false`, shown as **Origin not
certain**. The data-subject rights flow is described in
[Privacy and data protection](GDPR.md).

### Human review

When the site setting **AI outputs require approval**
(`aiOutputsRequireApproval`, on by default) is on, an AI output reaches the
public only after a person has approved it. The **Overview** tab of the
recording page lists each output with its state, and offers **Approve** and
**Withdraw approval** per output and **Approve all**
(`PUT /api/admin/postprod/recordings/<id>/approval`). Only who may publish the
event's content decides: the organizers of the event, or an administrator with
a recorded exception ([Who can see recording content](privacy/recordings-and-ai.md#who-can-see-recording-content)).
Each change writes one audit row with the outputs it touched. The
**Close the event** card of the event says how many outputs of the public
recording wait, among those the published scope would show, and links to that
recording. The public page shows the transcript and summaries of that
recording and lists its subtitle and dubbing languages from it, so the
outputs of another recording of the event are not counted.

An approval holds for the content a person saw. The page sends the content
hash of each output it shows, and the approval stores it
(`PostprodArtifact.approvedAt`, `approvedByStaffId`, `approvedContentHash`).
When an output changed since the page was loaded, the request answers `409`,
approves nothing, and the page shows the new content. A database trigger
clears the approval whenever a write changes the content and does not carry
the new hash as approved: a new run, a regeneration after a removal, a
rebuild from captions and a person's correction all need a new approval when
they change the content, whichever release writes them, during an upgrade or
after a rollback too. A run or a rebuild that writes the same content keeps
the approval, so an approved transcript stays public through it. The
only write that keeps the approval is the erasure of a person's sentences from
a transcript from captions, which takes text out of what was approved.

While a new version waits, the public sees no version of that output: an
event whose published transcript is replaced by a new one shows no transcript
until a person approves it.

What to check before approving is in [Reviewing AI outputs](privacy/reviewing-ai-outputs.md).

Approval does not replace publication: an approved output stays private until
the event publishes its video or transcript ([Public experience](#public-experience)).
The staff who manage the event see the outputs before approval, on the public
endpoints too, and so do the participants of an instant call, which is never
published.

On upgrade, the migration that adds the setting approves the outputs that were
already public, those of events with a published video and the transcripts of
events with a published transcript, and writes one audit row
(`AI_OUTPUT_APPROVE`, actor `system:migration`) with their count. The other
outputs wait for a person.

### Quality indicators

**Video › AI quality** (administrators only) shows, for the last 30, 90 or
365 days, how much people correct and approve what the pipeline produces
(`app/src/lib/ai/quality.ts`). The figures come from data the platform
already keeps; nothing is labelled for them:

| Indicator | Measured on | How |
|---|---|---|
| Wrong words in corrected transcripts (WER) | Transcripts corrected in the editor | Word edits from the machine text, kept at the first correction, to the corrected text, divided by the words of the corrected text. Words are compared in lower case, without punctuation, with every kind of apostrophe read as one. All words of the period are pooled |
| Segments given to another voice | The same transcripts | Segments whose speaker changed in the editor, over all their segments |
| Words changed in corrected summaries | Summaries corrected by a person, in the language of the event | As the WER, on one text per summary: the structured summary, which the editor always saves, or the Markdown when only that was changed by hand |
| Public outputs approved by a person | Every output that goes to the public, produced in the period, except those the upgrade approved | The share with an approval ([Human review](#human-review)). The outputs approved at the upgrade because they were already public leave both the count and the share: no person approved them |
| Median time to approval | The approved ones | From the production of the content approved to its approval. An approval that comes before the time its content is dated by (a run dated by the start of its job, for one) is counted as approved but left out of the median |

An output belongs to the period in which its current content was produced
(`producedAt`, set at every write by the pipeline), since a new run rewrites
the same output and asks for a new approval. A release before that column,
during the rollout or after a rollback, leaves it empty or at an earlier run:
the output is then dated by the start of the job that wrote it, when that is
later. Each figure says what it rests on: how many were
corrected out of how many were produced. A transcript or summary that nobody
corrected, or that was saved without a change, counts as produced, not as
correct, so the WER describes the corrected ones only. A transcript corrected
before the machine text was kept, whose original is uncertain, is left out,
and so is one whose segments cannot be aligned. Translated summaries can be
corrected in the summary editor, but the indicator reads only the summary in
the language of the event.

The texts are decrypted only to count the differences: the page shows
numbers, never a word, a name or an event. There are no thresholds: the
figures are a baseline to read over time. For live captions the baseline
is the benchmark in `infra/captions/bench` (`event_wer.py` compares the
machine text of a transcript from captions with the corrected one).

## Removal from a recording

A person who appears in a recording can ask not to appear in it, as a request
of erasure or simply because they changed their mind. The request, who can
see the recording while it is open, and what the person is told are described
in [Privacy and data protection](GDPR.md#removal-from-a-recording). This
section describes what the platform does with the recording.

The removal covers the intervals in which the person appears or speaks with a
full-frame card, **Content removed on request**, and mutes them, keeping the
duration of the video: the timings of transcripts, subtitles, synced slides
and chapters stay valid.

### The removal editor

**People → Removal requests** (`/admin/recording-removals`, administrators
only) lists the requests and registers one that reached the controller by
other means. Opening a request shows who asked, the event, the status and
what the removal cannot reach: a video on an external site (`youtubeUrl`),
and a published video that is a different file from the recording. The
editor opens the recording only for a named administrator account and only
while the request is open; every opening is written to the admin audit log
(`RECORDING_REDACTION_ACCESS`).

The editor proposes the intervals from what the room recorded, stored with
the request when it arrives, because the room data goes at the event's
retention while the recording stays: a request registered after that date
starts without proposals (`app/src/lib/recording/redaction/people.ts`):

| Source | Where it comes from | Precision |
|---|---|---|
| In the room | `RoomOccupant` rows of the person's seats with the voice in the video (`voiceExcluded` false), from join to leave | Exact, as Prosody saw them |
| Speaking | The person's caption sentences (`CaptionSegment`, server times) and the turns of the speaking timeline (`CallSession.dominantSpeakerLog`), each until the next turn, the last one for at most a minute | Sentences exact; the timeline is relative to a moderator's join and approximate. One second of margin on each side |
| Track | The person's per-participant track sessions (`RecordingTrack`, start offset and duration) | As the recorder's manifest |

All times are seconds from the recording's time zero, the one the pipeline
uses (`recordingTimeZero`). The administrator starts from the union of the
proposals, corrects and adds intervals on the timeline with the video, and
previews the result: inside an interval the player shows the card and mutes
the sound. A person who left no trace in the room (no token, or data already
deleted) gets no proposal, and the intervals are marked by hand.

### The `REDACT` job

- **Enqueue.** Confirming the intervals of a recording with a composite video
  enqueues one `REDACT` job and moves the request to processing. The job
  belongs to the event (`eventId` set, `recordingId` empty) and carries the
  recording, the request, the source key, the target key, the intervals and
  the card's language (`redactPayloadSchema` in `app/src/lib/ai/schemas.ts`).
  Like `REPORT` and `TRANSLATE_TEXT`, only its delivery closes it, every
  message carries the claim number, and it never changes the recording's
  pipeline status ([Leases and reclaim](#leases-and-reclaim)).
- **Worker.** The CPU worker takes it (`AI_WORKER_KINDS`). Without the CPU
  worker (`postprod.worker.cpu.enabled: false`) the worker of the GPU node
  pool takes it, as it takes the archive and the summaries, without using the
  GPU. It never calls vLLM.
- **Claim.** A presigned GET of the source video, a presigned PUT
  (`redactedVideo`) for `recordings/redacted/<eventId>/<recordingId>/<requestId>.mp4`,
  both valid for 180 minutes because the upload comes after the whole
  encode, and `redaction`: the intervals, the duration and the card. The
  portal draws the card as a 1280×720 PNG in the recording's language
  (`Recording.sourceLanguage` when the interface has it, else the default
  language) with the design system's font
  (`app/src/lib/recording/redaction/card.tsx`); when it cannot draw it, the
  worker covers the intervals with a dark box without text. When the
  recording no longer has the video the removal started from (another
  `blobKey`) or no longer exists, the claim closes the job as `FAILED`, and
  the request goes back to the administrators with the error.
- **Encode.** `infra/ai/worker/redact.py` probes the source and runs one
  ffmpeg pass: the card scaled and padded to the frame with `overlay`, and
  `volume=0`, both enabled on the intervals, timed from the start of the
  file as the player counts, which keeps the original offset between audio
  and video; H.264 (`veryfast`, CRF 23) and AAC at 128 kbit/s in an MP4 with
  `faststart`. Progress reports every 30 seconds keep the lease.
- **Delivery.** The worker uploads the video and calls
  `POST /api/internal/recording-redaction` with the key and the size. The
  portal checks the key, closes the job and applies the removal in one
  transaction, then deletes the files. A repeated delivery answers
  `alreadyDelivered`; an overtaken attempt reads `superseded` and stops.

### What the removal changes

In one transaction (`app/src/lib/recording/redaction/apply.ts`):

1. The redacted video becomes the recording's `blobKey`, and the call
   session's `recordingUrl` and `recordingFilename` and the event's
   `recordingUrl` follow it when they pointed to the original file. A
   published video stays published, now without the person.
2. All of the person's per-participant track sessions are deleted, not only
   the intervals: a track is the person's isolated voice.
3. The person's caption sentences are deleted for the whole event, and their
   lines leave the transcript built from captions, as with self-service
   erasure. Their name leaves the speaking timeline of the event's call
   sessions; their turns stay, without a name, so the turns before them still
   end where they did.
4. Every output of the recording except the transcript from captions is
   deleted: transcript, subtitles, summaries, translations, dubbing, waveform
   and archive, with their machine versions, and the speaker labels when
   there was an AI transcript. The recording's open jobs are closed as
   `FAILED` (`Superseded by a removal from the recording`).
5. When the recording had an AI transcript, the site switch is on and the
   event transcribes, a new run starts (`runCount` plus one) from the same
   root job as before: `TRANSCRIBE_MULTITRACK` from the remaining tracks,
   never from the composite video, or `TRANSCRIBE` from the redacted video.
   The latter does not ask again for the confirmation that every voice
   consented: the redacted video holds fewer voices than the one it was given
   for. Summary, translations and dubbing follow the event's flags as in any
   run. Otherwise the recording goes back to `READY`.
6. The request is closed, and the GDPR audit log gets `RECORDING_REDACTED`
   with the counts.

After the commit the portal deletes the original video, the files of the
person's tracks, the recording's `tracks.json` (it holds names in plain text
and nothing reads it after the ingestion) and the files of the recording's
earlier runs under `postprod/`. A file under `recordings/` that storage does
not delete is marked `delete-now` among the orphan recordings, so the next
`recordings-reconcile` run deletes it; a file under `postprod/` that is not
deleted is written to the application log.

A recording without a composite video (per-participant tracks only) needs
no job: steps 2 to 6 apply at once when the administrator confirms.

Some rules keep the removal sound:

- **At least one interval on a video.** A recording with a composite video
  needs at least one interval (`422 NO_INTERVALS` otherwise). When the person
  does not appear in the video, the request is rejected with the reason, not
  closed as done.
- **One removal at a time per recording.** While a request on a recording is
  processing, sending another one answers `409 REDACTION_IN_PROGRESS`: it would
  start from the video the first one is about to replace. The delivery also
  locks the recording's row, so two deliveries never write over each other;
  the second one finds the video changed and goes back to the administrators.
- **No clipping on the stored duration.** The intervals are clipped on the
  duration of the file the worker encodes, which it reports at the delivery,
  not on `Recording.durationSec`, which can be short.
- **A failure goes back to the administrators at once.** When the job fails
  for good (at the attempt cap, by `postprod-reclaim`, or because the video
  changed), the request returns to in progress with the error, and can be sent
  again.
- **The catch-up copy.** When the event's temporary catch-up recording
  (`tempRecordingUrl`) was the same file as the original, it is removed rather
  than moved, so the cleanup of temporary copies cannot delete the redacted
  video.
- **A pipeline caught mid-run.** Open jobs of the recording are closed, and a
  transcription that was running but had not produced a transcript yet starts
  again on the redacted video, like one that had.

## Public experience

AI outputs are public only for a recording that is published, and a
transcript also when it is published on its own. Every public endpoint under
`/api/events/<slug>/postprod/` answers `404` unless all of these hold
(`app/src/lib/ai/access.ts`):

- the site switch `aiPipelineEnabled` is on, or the event keeps a transcript
  from live captions (`captionsTranscriptEnabled`);
- the event exists and its video (`recordingPublished`) or its transcript
  (`transcriptPublished`, set from the **Transcript from captions** panel) is
  published;
- the post-event page is public (`postEventPublic`) and, when set,
  `postEventPublicUntil` has not passed. A recording reserved to registrants on
  an event with a declared destination does not need `postEventPublic`
  ([Recording](architecture/recording.md#states-of-the-events-video)).

With **AI outputs require approval** on, the public and the registrants see
only approved outputs ([Human review](#human-review)): an output waiting for
approval is treated as absent, and a recording whose transcript is not
approved is not chosen for the transcript and the downloads.

With the audience `REGISTRANTS`, the caller must also prove a registration, and
the staff who manage the event pass in any case. The same `404` covers every case, so the endpoints do not reveal why an
output is unavailable.

What passes the gate depends on its scope (`ambito` in `access.ts`):

- **Everything** when the video is published and the site switch is on: the
  transcript, subtitles, summaries, translations and dubbing.
- **The transcript only** when only the transcript is published, or the site
  switch is off: the transcript text in its source language. The transcript
  response carries no summaries, subtitle tracks or dubbed audio; the subtitle
  and dubbed-audio endpoints answer `404`; the downloads serve `transcript.txt`
  and `transcript.srt` in the source language and nothing else. With the site
  switch off, only a transcript built from live captions is served, never an
  AI transcript.

A fourth condition applies to the transcript and the downloads: they come
from one recording of the event, chosen in this order
(`registrazionePubblica` in `app/src/lib/captions/transcript.ts`): the latest
recording with an AI transcript and status `POSTPROD_DONE` or
`POSTPROD_PARTIAL`; else the recording with a transcript from live captions,
the one with video first; else the latest recording with one of those two
statuses. With the site switch off, only the recording with a transcript from
live captions. The transcript response
says where the text comes from (`source`: `ai` or `live-captions`). The event
page builds its subtitle and audio menus, its summary card and its transcript
tab from the transcript response. For an event with one recording, all of
them are therefore hidden while that recording is `POSTPROD_QUEUED` (a run in
progress), `POSTPROD_FAILED` (after **Cancel**) or `ARCHIVED`, unless it
carries a transcript from live captions. The subtitle and dubbed-audio endpoints
themselves serve the newest matching artifact of the event whatever the
recording's status, but the page does not link them then. How an event reaches that state is described in
[From creation to recap](architecture/event-journey.md).

| Endpoint | Serves |
|---|---|
| `GET …/postprod/transcript` | Segments with display names, low-confidence flags, the available subtitle languages, the summaries of each language and the public `pipelineSnapshot` |
| `GET …/postprod/subtitle/<lang>` | The WebVTT file: inline from the database when it has an inline copy, otherwise a `302` to a signed storage URL |
| `GET …/postprod/dubbed-audio/<lang>` | A `302` to a signed URL of the `.m4a` file |
| `GET …/postprod/download/<file>` | `transcript.txt`, `transcript.srt` and `summary.md` as attachments, with `?lang=`. When the recording has no source language, which a recording without media may lack, the transcript is served in its own language whatever `?lang=` asks. File names carry the language the content is actually in. Any other file name answers `400`; the **Download** menu's `.vtt` link, shown only when a subtitle file exists for the language, points to `…/postprod/subtitle/<lang>` |

On the event page:

- **The player** (`app/src/components/events/video-player.tsx`) offers the
  subtitle languages under **Subtitles** and the dubbed languages under
  **Audio**. While a dubbed track plays, the video is muted, an `<audio>`
  element follows the video's time, and the banner **AI-dubbed audio —
  synthetic voice, automatically generated content.** is shown. The storage
  host must be allowed in the CSP's `media-src`
  ([Content Security Policy](SECURITY-CSP.md)).
- **The summary card** above the video shows the overall summary and topic
  chips that seek the video, when a `SUMMARY_JSON` exists.
- **The AI transcript tab** (`transcript-panel.tsx`, inside
  `post-event-tabs.tsx`, UI **AI transcript**) lists segments with speakers, follows playback,
  seeks on click, searches the text, marks lines to **review** and lines that
  overlap, copies a link to a moment, and offers the downloads under
  **Download**. It shares the player's `<video>` element through a ref.

## The event report

Staff can ask for an AI report of the event: a text for those who were not
there and for those who want to look back, set beside the platform's own
figures and charts. It is a job of kind `REPORT` in the same queue, but staff
request it by hand, it reads much more than the recording, and its result
lives on the event, not on a recording (`app/src/lib/report/`,
`infra/ai/worker/report.py`).

**Requesting it.** The **AI event report** panel of the event's **After the
event** tab (`app/src/components/admin/event-report-panel.tsx`) shows the
requirements, the material available (transcript, questions, published polls,
words, ratings, reactions to the agenda), the number of chat messages, which
enters the report only as a figure, and the languages, and offers **Generate
the report** or **Regenerate the report**. It is meant
for after the ratings are in: those received up to the claim are included.
Behind it is `/api/admin/events/<id>/report`, for the staff who manage the
event (administrators, and organizers for their own events):

| Method | Does |
|---|---|
| `GET` | The stored report, whether it is published, the last `REPORT` job, the requirements, the counts of available material and the languages |
| `POST` | Queues a `REPORT` job (`202`, audit `EVENT_REPORT_REQUESTED`), with optional `targetLanguages`; by default the languages of the transcript and summary: when **Translation into other languages** is on, the event languages (`aiTargetLocales`, or the site's defaults when it is empty), without the source language, and none otherwise. One at a time per event: while a job is pending or running, it answers `200` with that job |
| `PUT` | `{ published }`: shows or hides the report on the event page (audit `EVENT_REPORT_PUBLISHED` or `EVENT_REPORT_WITHDRAWN`) |

A request needs an `ENDED` event, the site switch on, and the event's data
retention not yet over, because the chat messages it counts, reactions to the
agenda and attendance are deleted at retention; otherwise `POST` answers `409`.

**The job.** Unlike the other jobs it belongs to the event
(`PostprodJob.eventId`), not to a recording (`recordingId` is empty): an
event without a recording still has questions, polls and ratings, and nothing done
to a recording (cancelling its post-production, replacing or deleting it)
touches the report. It goes to the CPU worker (`AI_WORKER_KINDS` includes
`REPORT` in the chart) and counts in the orchestrator's demand, so vLLM
starts on demand as for a summary. It produces no artifact and changes no
recording's status. The worker reports progress after each step, so a long
transcript summarised in many chunks keeps its lease.

**Inputs.** The portal gathers them when the job is claimed
(`app/src/lib/report/input.ts`). The report is meant for the event page, and
what the model reads can come out reworded there:

- the event's title, description, and public organizations and people;
- the agenda, with the agree and disagree count of each item;
- the transcript the public page would show, from AI or from live captions,
  with the speaker names given by staff or by those who consented, one line
  per turn with its minute (long turns split), up to a length cap; the worker
  first summarises a long transcript in chunks, so
  that the final request fits the model's context;
- the existing summary;
- up to 40 Q&A questions with their written answers, without authors, only
  under the same rule as the summary (`domandePerIModelli` in
  `app/src/lib/events/post-event-sections.ts`);
- published polls, and word-cloud words;
- the post-event questionnaire (Likert averages and up to 100 open comments,
  without authors) and the older star ratings;
- the platform's figures, where the chat appears only as a number of messages.
  The text of the chat never reaches the model.

The figures (`app/src/lib/report/metrics.ts`) are built on the same
statistics as the **Statistics** tab (`app/src/lib/analytics/event-stats.ts`);
questions count both those asked in chat and those of the separate Q&A.
The portal computes them and stores them in the job's payload; the model only
comments on them, and no number in the report comes from the model.

**Writing.** The worker asks the language model, at the OpenAI-compatible
endpoint of the claim (vLLM in the cluster), for a JSON report: title,
abstract, summary, highlights, topics (explanation, key points, start minute,
level of agreement, positions in favour, concerns and questions), a concept
map (topics, concepts, actors and outcomes, with labelled links), agreement
and disagreement, participation, benefits, feedback (strengths, things to
improve, short voices from the comments in the model's own words), open
questions and next steps. The prompt asks for facts from the inputs only,
names only of the event's listed people and of named speakers, no attribution
of comment sentences to anyone, comments always reworded, and no
personal data. The portal also removes any email address and phone number
from the text it receives, keeping amounts, years, dates and public codes
such as a CIG or a VAT number. The report is then translated into each
requested language, with the glossary; a translation that fails leaves that
language out. The worker posts the result to `POST /api/internal/event-report`
(`x-api-key`), which normalises the text (`app/src/lib/report/normalize.ts`),
joins it to the figures from the job, and freezes it on the event
(`Event.postEventReport`, `postEventReportAt`) unpublished. The same
transaction takes the figures from the job and closes it as done
(`app/src/lib/report/job.ts`): a `REPORT` job is done only when its report is
saved, a closed job never reopens, and every closure removes the figures in
the same update. Every claim increments the job's `attempts`, and the
worker sends that number back with its progress, failure and delivery: a
message counts only while the number is still the job's, and the same update
checks it. If a lease expires and another worker claims the job, the worker
that lost it learns so from the next answer and stops without reporting a
failure, so the text and the figures of a report always come from the same
claim.

**Publishing.** Staff read the report in the panel's preview, in each
language, and publish it with **Show the report on the event page**
(`Event.postEventReportPublished`); a regenerated report stays hidden until it
is published again. The public event page shows it for an `ENDED` event whose
post-event page is visible, after the video and before the description, in
the page's language when there is a translation, otherwise in the event's
language with a note (`app/src/lib/report/view.ts`,
`app/src/components/events/report/`). On a reserved recording of an event with
a declared destination it follows the recording: only those who see the
recording get it, and a registrant gets it also with the page private. The
figures that reach the page leave out the text of the questions. The inputs
are read at the claim, so a stored report does not change if the questions
stop being public later: regenerating it does. A section appears only when it has
content: header with the abstract and the AI notice, highlights,
participation figures, a stacked chart of participation over time, the
topics (with **Go to** a minute when there is a video), the concept map,
agreement and disagreement with diverging bars for the agenda items, polls,
the distribution of each Likert question, benefits, open questions, next
steps and the full text. The charts are SVG and HTML drawn by the page, each
with a table of its data for screen readers, and no chart library is loaded.
The concept map's nodes take the keyboard focus and highlight their links,
and a hidden list repeats the map for screen readers.

**Retention.** The stored report is aggregate: counts and averages, the texts
of published polls, of the most voted questions and of the words, which the
recap also keeps, and the model's text, which is instructed to avoid personal
data. Like the recap, it stays with the event after the cleanup deletes the
data it came from, and goes only with the event; duplicating an event does
not copy it ([Privacy and data protection](GDPR.md)).

## Event text translation

The title and description of an event are translated automatically into the
event's languages when the event is saved. A translation model on CPU inside
the cluster does the work, so no vLLM and no GPU node are involved. The
machine text is published at once, with an **Automatic translation** notice on
the public page, until a person reviews it. A text written by a person is
never replaced (`app/src/lib/text-translation/`,
`infra/ai/worker/text_translate.py`; the decision is recorded in
[ADR-019](adr/019-event-languages-text-translation.md)).

**The engine.** `postprod.mt.enabled` renders `<fullname>-mt`, a Deployment
and a Service (`templates/postprod-mt.yaml`). They run the OpenAI-compatible
server of llama.cpp with EuroLLM-9B-Instruct-2512 (Apache-2.0) in GGUF
`Q4_K_M`. The model covers the 24 official EU languages, Irish and Maltese
included.

- **Model download.** An init container downloads the model from
  `postprod.mt.model.url`, which is pinned to a repository revision. It writes
  to a scratch volume (`modelsSizeLimit`) or to a PersistentVolumeClaim
  (`modelsPvc`) and checks the file's SHA-256 (`postprod.mt.model.sha256`).
  A different file stops the pod before the server starts.
- **Server.** It answers `/health` for the probes and serves one request at a
  time.
- **Prompt cache.** The server runs without a prompt cache (`--cache-ram 0`,
  from `postprod.mt.cacheRamMiB`). Every request is a single line and never
  reuses it. With llama.cpp's default of 8 GiB, EuroLLM-9B grew by about 7 MiB
  per request, and a job in 23 languages, about 520 requests, would pass the
  7 GiB limit. Without the cache, memory stayed flat and speed did not change.
- **Resources and placement.** The pod requests 4 CPU and 6 GiB (limit 7 GiB)
  and runs on the app's nodes, never on the GPU pool.
- **Starting and stopping.** The orchestrator starts and stops the engine
  ([The CPU translation engine on demand](#the-cpu-translation-engine-on-demand)).
- **Portal configuration.** The chart gives the portal `AI_MT_BASE_URL` and
  `AI_MT_MODEL_ID`. Without them nothing is translated: the wizard says that
  the other languages are written by hand and that an empty language shows
  the main text, and `POST` answers `422 MT_UNAVAILABLE`.
- **Network policy.** With `networkPolicy.enabled` the engine has its own
  policy. It admits only the CPU worker, on port 8080.

On a workstation CPU with four threads, a title with a kicker and a Markdown
description of a dozen lines took 21 to 30 seconds per language, and the model
used 4.4 to 5.1 GiB of memory. Expect a cloud vCPU to be slower, because
generation is bound by memory bandwidth, and measure on your nodes. More
threads do not speed generation up. Translations go one language at a time.

**The event languages.** An event has one list of languages,
`Event.aiTargetLocales` (comma-separated codes; an empty string means no
language besides the main one; null, for events that never chose, means the
site's `aiDefaultTargetLocales`). The wizard always saves it, and the list
drives three things:

- the language tabs of the title and description, in the **Event** step: the
  main language (the site's default language), the event languages that are
  active on the site, and any active site language that already has text;
- the automatic translation of the title and description, into the **page
  languages**: the event languages active on the site, other than the main one;
- the translation of subtitles and summary, only when the event turns on
  **Translation into other languages** (`aiTranslationEnabled`). An event
  language that is not active on the site (`uk`, for example) only serves this.

A new event starts from its template's languages, otherwise from the site's
**Default event languages** (**Settings › Languages**). Where automatic
translation is available, a new event does not take the template's English
description skeleton: that language starts empty and is translated from the
main text. The **Event** step
shows them in a row, **Event languages: Italiano (main) · English ·
Français**, with **Change languages**. Removing a language that has text asks
for confirmation, because its title and description are deleted when the event
is saved. The review step and the additional settings show the list read-only,
with a link to the **Event** step.

**The state of each language.** `Event.textLocaleState` records, for each
language other than the main one, who wrote the text and from which main
text: `{ [language]: { origin, sourceHash, at, model? } }`. `origin` is
`MACHINE` or `HUMAN` (a reviewed language counts as `HUMAN`); `sourceHash` is
the SHA-256 of the main title and description, computed on the server only.
Texts saved before this column existed have no state and count as written by
a person; the first save gives them the hash of the main text they were
written against, so that a later change of the main text marks them as to
update. Each tab says its state in words, with an icon, and the tab panel
explains it (`app/src/lib/text-translation/stato-lingue.ts`):

| State | Tab | In the panel |
|---|---|---|
| main | **Main** | — |
| translated on save (empty, or machine text from an older main text; engine available) | **On save** | The title and description are translated when you save; you can also write them |
| being translated (a job includes the language, up to 15 minutes) | **Translating** | The translation is in progress |
| waiting (a job open for more than 15 minutes) | **Waiting** | The engine has not started; the page shows the main text meanwhile |
| machine (from the current main text) | **Automatic** | The page shows it with the notice until someone reviews it. **Mark as reviewed** |
| human (from the current main text) | **Reviewed** | — |
| stale (a person's text on an older main text, or machine text with the engine off) | **Needs update** | **Translate again automatically** (staff, engine available; asks for confirmation, then empties the language in the form, so that the save translates it) and **Still correct** |
| failed (the last job, on the same main text, failed, or completed without a text for the language) | **Failed** | The reason, and **Retry** (staff) |
| empty (engine off) | **Empty** | The page shows the main text |

Without the engine, or for an instant call or an archived event, nothing
promises a translation: an empty language is **Empty**, and an administrator
also reads that automatic translation is not active on the installation.

**When the server translates.** After saving an event (`POST /api/events`, or a
`PUT /api/events/<id>` that sends the title, the description or the event
languages), `riconciliaTraduzioni` (`app/src/lib/text-translation/auto.ts`):

- does nothing without the engine or with the site switch off, for an instant
  call or an archived event, or while a `TRANSLATE_TEXT` job of the event is
  pending or running;
- picks the page languages that are empty, or machine-translated from a
  different main text (`sourceHash`); never a language written by a person;
- does not repeat the last job when it had the same main text and the same
  languages and failed, or completed without a text for those languages: the
  language says **Failed** and is retried with **Retry**. Called after a
  delivery or a final failure, it never repeats it, so there is no endless
  round of jobs. It does repeat it when the person saving emptied again a
  language the engine had translated;
- queues one job and logs `EVENT_TEXT_TRANSLATION_REQUESTED` with the person
  who saved. A failure is written to the log and does not fail the save.

A draft saved automatically must never call it: it would translate a text
half written. Drafts saved on purpose are translated, so that they are ready
when the event is published.

**What the save writes.** The wizard sends `textEdits: { touched: [...] }`,
the languages other than the main one that the person touched on the page
(an edit, **Mark as reviewed**, **Still correct**, a removed language)
(`app/src/lib/text-translation/unione-testi.ts`):

- a touched language takes the text of the form and becomes `HUMAN` on the
  current main text; an empty touched language loses its state;
- a language that was not touched keeps the text and the state stored on the
  server, read again with the row locked in the transaction of the update: a
  translation delivered while the wizard was open is not wiped by the text the
  form had loaded;
- a language removed from the event languages loses its text and its state
  when it is also touched, and the wizard touches every language it removes
  (for an event that never chose its languages, the earlier list is the site's
  defaults); a language that leaves the list without being touched keeps its
  text and state, so a save that only changes the list never deletes a text.

The wizard's draft in the browser also remembers the touched languages:
restoring it brings back the text of those languages only, so a translation
delivered after the draft was written is not replaced by the draft's older
text. A draft written by an earlier version without event languages keeps
the languages of the form.

A request without `textEdits` (an API client, an older page) keeps the former
behavior: the text sent replaces all languages, and the languages whose text
changes become `HUMAN`. The response of `PUT` and `POST` carries
`traduzione: { avviata, lingue }` when the server looked at the languages.

While a language is being translated, the wizard of the staff reads the state
again every 10 seconds (every minute while the engine has not started) and
brings the delivered texts into the languages the person did not touch. With the moderator link the wizard shows the states of
its first render and does not poll. The event page shows one line with the
state of each page language, and a link to the texts when one is to review.

Behind it is `/api/admin/events/<id>/text-translation`, for the staff who
manage the event:

| Method | Does |
|---|---|
| `GET` | `{ engine, principale, lingue, job, testi }`: whether automatic translation is available for this event, the main language, for each event language and each language with text its `state`, `origin`, `current` (from the stored main text), `page` (active on the site), `event` (in the event languages) and `failure`, the last `TRANSLATE_TEXT` job, and the stored texts in the languages other than the main one |
| `POST` | `{ lingue }`: **Retry**. It translates the stored main text into those languages, which must be active on the site and differ from the main one; only the page languages that are empty or machine-translated count, never a person's text, and the earlier jobs are not looked at. One job at a time per event: while a job is pending or running it answers `200 { stato: "in-corso" }`; with nothing to translate, or for an instant call or an archived event, `200 { stato: "nessuna" }`, and the wizard says so instead of announcing a translation. It queues a `TRANSLATE_TEXT` job (`202`, audit `EVENT_TEXT_TRANSLATION_REQUESTED`). With the site switch off it answers `422 AI_PIPELINE_DISABLED`; without the engine, `422 MT_UNAVAILABLE` |

**The job.** `TRANSLATE_TEXT` belongs to the event (`eventId`), like the
report, and depends on no job.

- **Payload.** It carries the source language, the target languages, the
  stored main text and its SHA-256 (`sourceHash`, computed by the portal,
  `app/src/lib/text-translation/source.ts`).
- **Which worker.** Only the CPU worker takes it, so it never wakes the GPU
  worker: without the CPU worker, `desiredWithoutMt` leaves it out of the GPU
  worker's count. `desiredLlm` does not count it, so it never starts vLLM.
  `desiredMt` counts it and starts the engine.
- **Without the engine.** When the portal has no engine configured
  (`AI_MT_BASE_URL` unset, for example after `postprod.mt.enabled` was turned
  off with jobs still queued), the orchestrator does not count these jobs and
  `postprod-reclaim` closes the queued ones as failed
  ([Leases and reclaim](#leases-and-reclaim)). While the engine is missing the
  wizard promises no translation.
- **Claim.** The claim returns `textInput` and, in `providerHints`, the
  engine's address and model (`mtBaseUrl`, `mtModelId`) and the glossary. A
  claim without an engine configured closes the job as failed instead of
  sending it back to the queue.
- **Attempt rule.** Progress and delivery follow the attempt rule of the
  event's jobs ([Leases and reclaim](#leases-and-reclaim)).

**How the worker translates.** The model translates well one sentence at a
time, with its own request format: one user message,
`Translate the following <Source> source text to <Target>:`, no system
prompt, temperature 0. So the worker:

- translates the description line by line, keeping each line's indentation
  and Markdown prefix (headings, lists, quotes, numbers), the blank lines, the
  code blocks and the rules untouched, and translating table cells one by one.
  Code blocks are the fenced ones and the indented ones: a line indented by
  four columns beyond the margin, or beyond the content of the list item it
  belongs to, that does not continue a paragraph. Lines longer than 1,000
  characters are split between sentences;
- never sends the model a line or a piece with nothing to translate: empty,
  only numbers and symbols, or only links and images without text (an image
  alone on its line, for example) stay as they are, and a piece made only of
  addresses and glossary terms gets them back without a request;
- turns each link into `<aN>text</aN>`, which the model keeps, and puts the
  address back afterwards. When a tag is lost, the line is translated without
  links and each link text on its own, so no link is dropped;
- replaces inline code (`` `...` ``), web addresses, email addresses and
  glossary terms with `⟦n⟧` placeholders that the model copies, because a
  model will happily change a word inside an email address. A line that loses
  a placeholder is translated again without them;
- splits the title on its first `|` (the kicker) and translates the two parts
  separately;
- waits up to `MT_CONNECT_WAIT_S` seconds (900 by default) for the engine
  while it starts and loads the model. The job stays `RUNNING` meanwhile, so
  the orchestrator keeps the engine up. An unreachable engine after the wait
  fails the attempt;
- reports progress before each language, and stops when the job was closed or
  taken over. Close to the Job's deadline it delivers the languages it has;
  a language that fails is left out, and a job with no language translated
  fails.

**Known limits of the result.** The machine text is published with its notice
until someone reviews it, and these are the things to look for when reviewing:

- each line is translated on its own, so a sentence broken over two lines
  (a list item that continues on the next line) is translated as two pieces
  and can lose its sense;
- the output language is not checked: now and then a line comes back in
  another language (English instead of German, for example);
- emphasis can move or change (a bold word lost, italics turned into bold),
  and the title of a link (`[text](url "title")`) stays in the source
  language;
- register and small punctuation follow the model (formal and informal
  address mixed in one text, a missing closing mark).

Translating about 2 KB of description into one language takes about a minute
on four CPU cores; a title takes a few seconds.

**Delivery and storage.** The worker posts the texts to
`POST /api/internal/event-text-translation` (`x-api-key`).

- **Validation.** A language that was not requested makes the delivery fail.
  The title keeps at most one `|`, and only if the source title has one. Both
  texts are cleaned of control characters.
- **Transaction.** The same transaction closes the job as done, stores the
  delivered texts on the event as its last machine translation
  (`Event.textTranslations`:
  `{ version, sourceLanguage, sourceHash, generatedAt, model, title, description }`;
  a delivery for the same source text adds its languages, one for a different
  text replaces them) and applies them.
- **Applying.** With the event row locked, the delivery is applied only when
  the stored main text still has the job's `sourceHash`. Then each requested
  language that is still a page language and is empty or machine-translated
  gets the delivered title and description and the state `MACHINE` with the
  model; a language written by a person, or removed from the event meanwhile,
  is never touched. A language is written whole: when the main text has
  a title (or a description) and the delivery has none for that language, the
  language stays as it is.
- **After.** The server looks at the languages again (`riconciliaTraduzioni`):
  a main text changed during the translation (a stale delivery, kept only as
  the last machine translation) or a language added meanwhile gets a new job.
  It does the same when a job fails for good (`postprod-progress`).
- **Duplication.** A copy keeps the texts and their state, so a machine
  language keeps its notice; the copy's title gets "(copia)", so its languages
  are translated again at the copy's first save. The last machine translation
  (`textTranslations`) is not copied. Event texts are not participants'
  personal data.

**On the public page.** A language whose text is `MACHINE` shows, under the
title, the notice **Automatic translation**: the title and description were
translated by an automatic model and nobody has reviewed them yet. The page
receives only the list of those languages, never the states or the hashes.
When the page language has no text, the main text (the site's default
language) is shown instead, and the title and description carry `lang` with
the language they are in; the notice follows the text that is shown. Emails,
calendar files and link previews use the translated text without the notice.

## Transparency (AI Act Article 50)

Article 50 of the EU AI Act requires that people know when content is
generated by AI. The pipeline marks its outputs in these ways:

- **In the data.** Every `PostprodArtifact` has `isSynthetic = true`, a
  transcript included, and records the producing component in `modelId` and
  `modelVersion`. Per-participant transcripts record `multitrack`, so the
  provenance panel shows that value as the speech-recognition model; the
  archive records `archive-mux`, the transcript from live captions
  `live-captions`, and the waveform records none.
- **In the interface.** The transcript and summary carry the badge
  **AI-generated content**, with the text "Transcript and summary are
  produced automatically by the in-cluster AI pipeline. They may contain
  errors; the video remains the authoritative source." The disclaimer is part
  of the interface, not of the summary file. A transcript from live captions
  carries the same badge with its own text: "The transcript comes from the
  live event's automatic captions and includes only the contributions of
  people who gave their consent. It may contain errors." Dubbed audio shows
  the synthetic voice banner.
- **In the files.** The portal marks every output it serves, when it serves
  it (`app/src/lib/ai/marking.ts`), so outputs produced before this marking
  carry it too:
  - WebVTT subtitles get a `NOTE` block after the header with
    `ai-generated: true` and the notice, which players ignore. Subtitles in
    the source language are stored with the bare block already, `NOTE` and
    `ai-generated: true` with no wording, written by the worker
    (`infra/ai/worker/vtt.py`) and by the portal's own rewrites
    (`buildVtt`), so they stay marked when served from storage above the
    inline limit; when the portal serves the file it completes that block
    rather than adding a second one. Translated subtitles are stored without
    it, because the dubbing job of the previous release would read the block
    as text after a rollback; they get it when the portal serves them;
  - the `.txt` transcript and the `.md` summary downloads start with the
    notice, and the Markdown also with an `<!-- ai-generated: true -->`
    comment;
  - the `.srt` download, which has no comment syntax, opens with a cue that
    shows the **AI-generated content** label for up to four seconds, in the
    language of the subtitles (English when that language has no catalog),
    followed by the revision sentence when a person corrected the text;
  - every one of these responses, the dubbed audio and the transcript JSON
    of the public panel (`aiGenerated: true`) carry the header
    `X-AI-Generated: true`;
  - on Azure Blob storage the worker also sets the blob metadata
    `aigenerated=true` on every output except the waveform. On S3-compatible
    storage the worker's uploads carry no metadata, because the presigned
    upload would reject a header it did not sign. On both, a file the portal
    rewrites (a corrected transcript, a removal) gets the metadata back, since
    a rewrite replaces it.

  The subtitles muxed into the archive MKV lose the `NOTE` block, which the
  SubRip track inside the container cannot carry.

  A file that a person corrected after generation says so (`ai-revision`),
  and so does the public panel, next to the badge. The first correction of a
  transcript or of a summary keeps the machine version
  (`PostprodOriginalBody`).
- **In the audio.** Dubbed audio carries an AudioSeal watermark when
  watermarking succeeds (`watermarkType = audioseal`). The pipeline snapshot
  lists in `dubbingWithoutWatermark` the languages whose dubbed audio went
  out without one, because the step failed or the operator turned it off.
- **In the provenance panel.** **AI processing transparency** opens the
  recording's `pipelineSnapshot`: the engines, models, versions, voices,
  languages and processing date of that run.
- **Before the event.** When the site switch is on and the event uses any AI
  option, the waiting room shows the notice from **AI notice in the waiting
  room**.
- **In the event report.** The published report says that its text is
  written by an artificial intelligence model and that staff reviewed it
  before publishing; the figures and charts beside it are computed by the
  platform ([The event report](#the-event-report)).

The legal analysis (bases, voice data, retention, the difference between
transcription and biometric identification) is in
[Recordings, voice data and AI outputs](privacy/recordings-and-ai.md). What
a controller's privacy notice has to say is listed in the
[privacy notice checklist](privacy/privacy-notice-checklist.md).

## Observability

### Status endpoint

`GET /api/status/postprod` is public while the status page is enabled
(`statusPageEnabled`); otherwise it answers `404` except to administrators.
A request answered with `404` does not refresh the gauges. Its states, its
other fields and the status-page setting are described in
[Monitoring and health](operations/monitoring.md#status-endpoints-and-pages).
What the states mean for the queue:

- `degraded` wins over everything else for 24 hours after any job reaches
  `FAILED`, canceled jobs included. It does not mean the pipeline is stuck:
  later jobs may have succeeded.
- `running` means that some job is `PENDING`, `CLAIMED` or `RUNNING`. It
  includes jobs that can never run because their dependency failed
  ([Troubleshooting](#troubleshooting)), so a `running` state that never ends
  is a sign to look at the queue.

`/api/status/infrastructure` adds a post-production node to the
infrastructure map only while the site switch is on.

### Metrics

The portal exports the `eventi_postprod_*` series on its metrics endpoint;
`app/src/lib/metrics.ts` is the authority for their names and labels, and
[Monitoring and health](operations/monitoring.md#metric-families) covers
scraping, per-replica behavior and an example alert for a stalled queue. The
gauges are refreshed by `postprod-reclaim` every minute, so they stay current
when nobody uses the portal. The chart's own alert rules do not cover the
pipeline.

### Logs

The worker writes JSON-formatted log lines (timestamp, level, module,
message) to standard error; exception tracebacks follow on extra lines. The
orchestrator logs the portal's answer and every Job it creates. Finished
worker Jobs are deleted after `ttlSecondsAfterFinished`, and their logs go
with them:

```bash
kubectl get jobs -n pa-webinar -l 'app.kubernetes.io/component in (postprod-worker,postprod-worker-cpu)'
kubectl logs -n pa-webinar job/<worker-job-name>
kubectl logs -n pa-webinar job/<orchestrator-job-name>
```

## Local development and tests

- **Portal unit tests.** The queue logic (idempotency, paths, providers,
  schemas, snapshots, reliability, speaker alignment, silence detection) is
  tested without a database or GPU:

  ```bash
  npm run test --workspace=app -- src/lib/ai
  ```

- **Worker unit tests.** Alignment, merge, subtitles, LLM parsing,
  transcription helpers and dubbing helpers run on CPU, with only the packages
  in `requirements-test.txt`:

  ```bash
  cd infra/ai/worker && python -m pytest -q
  ```

- **End to end without a GPU.** On any cluster, `worker.stub: true` makes the
  worker emit canned outputs without loading models, which exercises claim,
  upload, registration and the public views:

  ```yaml
  postprod:
    enabled: true
    worker:
      stub: true
      gpu:
        enabled: false
      nodeSelector: null    # null removes the chart default; {} would keep it
      tolerations: []
      resources:            # the defaults request 8 CPU and 32Gi
        requests: { cpu: 500m, memory: 1Gi }
        limits: { cpu: "2", memory: 4Gi }
      hfTokenSecret:
        name: hf-token      # required even in stub mode, see the checklist
  ```

  Helm merges maps, so an empty map leaves the default
  `nodeSelector: {workload: ai-gpu}` in place and the stub worker stays
  `Pending` on a cluster without that pool. A map default is removed with
  `null`. Lists such as `tolerations` are replaced, so `[]` works.

  The Docker Compose stack has no post-production: it has no orchestrator
  and no reclaim or retention jobs ([Local development](DEVELOPMENT.md)).
- **Building the image.** It installs CUDA libraries, PyTorch, WhisperX and
  Piper voices, so the build is long and the image large:

  ```bash
  docker build -f infra/ai/Dockerfile.worker -t pa-webinar-postprod-worker:local infra/ai
  ```

- **Keep tests off shared GPUs.** Every worker Job can wake a GPU node, so
  prefer the stub, the unit tests or your own workstation to a shared GPU
  pool when testing.
- **The CPU translation engine on a workstation.** It needs no GPU. Start the
  pinned server image with a downloaded copy of the model (check its SHA-256
  against `postprod.mt.model.sha256`), point the portal at it with
  `AI_MT_BASE_URL=http://localhost:18081/v1`, and run the worker for that job
  kind alone:

  ```bash
  docker run --rm -p 18081:8080 -v <models folder>:/models:ro \
    <postprod.mt.image> -m /models/<postprod.mt.model.file> -t 4 -c 4096 -np 1 \
    --host 0.0.0.0 --port 8080 --no-webui
  AI_WORKER_KINDS=TRANSLATE_TEXT python -m worker.cpu
  ```

  The site switch must be on, and something must run the worker: the Docker
  Compose stack has no orchestrator.

The worker's code layout is described in [its README](../infra/ai/worker/README.md).
Running the pipeline stages off-cluster on a workstation GPU is a development
tool described in [infra/ai/local-out](../infra/ai/local-out/README.md). The
test layers are in [Testing](development/testing.md).

## Troubleshooting

**The worker stays `Pending` with `Insufficient nvidia.com/gpu`.** No GPU
node can be added or none advertises GPUs. Check that the pool can scale
(quota, maximum size), that the device plugin runs on GPU nodes
(`kubectl describe node <gpu-node> | grep nvidia.com/gpu`), and that its
DaemonSets tolerate the pool's taint.

**The install or upgrade fails on the `postprod-worker` CronJob with an
invalid `secretKeyRef` name.** `postprod.worker.hfTokenSecret.name` is empty.
Create the Secret and set the name ([checklist](#operational-checklist),
step 3).

**No worker is ever created.** Look at the orchestrator's log line
`API response:`. `pipelineEnabled: false` means the site switch is off.
`desired: 0` with jobs in the list means no job is runnable: their
`nextAttemptAt` is in the future, or their dependency is not `DONE`.

**`401` from `/api/internal/*`.** The worker or a CronJob does not have the
portal's `CRON_API_KEY`. All of them read it from the app Secret
(`secrets.existingSecretName`); check that the key exists there.

**Every line of the transcript has the same speaker.** Diarization was
skipped or failed. Search the worker log for `diarization` and `pyannote raw`.
Causes: `HF_TOKEN` missing or malformed, the pyannote models missing from
`/models/pyannote`, or the Hugging Face account not having accepted their
conditions when seeding. Setting **Expected number of speakers** helps when
pyannote merges voices.

**The transcription fails at once with a missing model.** The worker runs
offline and the model is not in the cache, or it is in plain folders instead
of the cache layout. Seed again with the
[seed Job](#seeding-the-models-volume), and add the alignment model for the
recording's language.

**Summary or translation jobs wait for 20 minutes, then fail with a connection
error.** vLLM is not reachable at the base URL in the claim. Check that the
Service exists in the release namespace with the expected name, that
`AI_VLLM_BASE_URL` in `app.env` matches it, and, with autoscaling on, that the
orchestrator scaled the Deployment up (its log shows `vLLM <name>: scaling`).

**vLLM answers `400` on summaries of long events.** The transcript is longer
than `--max-model-len`. Raise it within the GPU's memory.

**vLLM runs out of GPU memory.** Lower `--gpu-memory-utilization` or
`--max-model-len`, or choose a GPU with more memory.

**`blobKey mismatch` from the register endpoint.** The worker registered a
key that differs from the one in its work order. The portal and the worker
come from different builds, or the worker is faulty. Pin matching images.

**`transcript missing despite DONE dependency`.** The root job reached `DONE`
without registering `TRANSCRIPT_JSON`. Cancel the recording and re-run it.

**A long job fails when uploading, with `403`.** The presigned upload URLs
expired: they last as long as the lease (30 minutes with the worker's default
claim). Check the worker's timings; a faster GPU or shorter recordings avoid
it (see [Known limitations](#known-limitations)).

**A job is processed twice.** A stage ran for more than half an hour without
a progress report, `postprod-reclaim` returned the job to `PENDING`, and a
second worker claimed it.

**Jobs stay `PENDING` for good after a failure.** Their dependency is
`FAILED`, so they will never be runnable. The status page reports `degraded`
for 24 hours after the failure, then `running`. **Cancel** the recording to
clear them, then **Re-run**. **Cancel** must come first: a **Re-run** alone
leaves the old `PENDING` jobs in place, and they keep the new run from
finishing ([Recording status](#recording-status)).

**A recording stays `POSTPROD_QUEUED` with no job left to run.** Either
**Generate AI** was repeated on a finished run, or a **Re-run** was started
without **Cancel** after a failure
([Idempotency and runs](#idempotency-and-runs)). Its public outputs are
hidden meanwhile. **Cancel**, then **Re-run**.

**A job waits although a GPU slot is free.** Another job is `RUNNING` and
fewer runnable jobs exist than active workers, so the orchestrator starts no
new worker ([The orchestrator](#the-orchestrator)). The job starts when the
running one finishes.

**A per-participant recording is `POSTPROD_FAILED` right after the event.**
The silence guard found only silence on every track, usually a recorder
capture problem ([Recording](architecture/recording.md)). If the audio is
actually fine, use **Re-run** on the recording page, or **Generate AI now**
on the event page.

**Dubbed audio has no watermark.** AudioSeal could not load its generator.
Seed it and set `AUDIOSEAL_CACHE_DIR`
([seeding](#seeding-the-models-volume)).

**Published transcripts and subtitles disappeared.** The site switch was
turned off, or the post-event page is no longer public: the public endpoints
then answer `404`. Otherwise the recording has left `POSTPROD_DONE` and
`POSTPROD_PARTIAL`: a run is in progress or stuck in `POSTPROD_QUEUED`
(a **Re-run**, or a repeated **Generate AI**), the pipeline was canceled
(`POSTPROD_FAILED`), or the retention job purged it (`ARCHIVED`)
([Public experience](#public-experience)).

**vLLM keeps a GPU node up after the pipeline was switched off.** The
orchestrator scales vLLM only while the site switch is on. Scale the
Deployment to zero by hand ([vLLM on demand](#vllm-on-demand)).

## Known limitations

Several of these are tracked in the [Roadmap](ROADMAP.md).

- **Machine translation of event texts is slow and uneven.** It takes tens of
  seconds per language on CPU, one language at a time on one replica, and the
  first request after the engine was stopped also waits for the model
  download (about 5.6 GB, unless `postprod.mt.modelsPvc` keeps it). Irish in
  particular comes out with meaning errors more often than the other
  languages, and a short line out of context (a one-word list item) can be
  mistranslated. The machine text is published with its notice before anyone
  reviews it, and its output language is not checked: a line can come back in
  another language until a person reviews it. Only the title and the
  description are translated; tags, the programme topics, questionnaires,
  materials and the other multilingual texts are not.

- **Every recording is transcribed as Italian.** The source language is
  `Recording.sourceLanguage`, which no screen or API sets, so it falls back to
  `it`. Translations therefore never target Italian.
- **Transcripts processed before the 8 MiB inline copy.** Recordings processed
  when the worker kept an inline copy only up to 64 KiB have no copy of a long
  transcript in the database: the transcript panel, the editor and the `.txt`
  and `.srt` downloads find no text, and the subtitle endpoint redirects to
  storage, which the player cannot load. Run the post-production again to give
  them an inline copy.
- **URLs and leases are tied to 30 minutes.** Presigned upload URLs are not
  renewed when a long job refreshes its lease, and a stage that runs for more
  than half an hour without a progress report is reclaimed while it is still
  running.
- **Jobs downstream of a failure stay `PENDING`** until someone cancels the
  recording. The status page reports `degraded` for 24 hours after the
  failure, then `running`.
- **A recording can stay `POSTPROD_QUEUED` for good.** A full enqueue sets
  that status before it checks whether the jobs already exist, and completion
  counts the jobs of every run. A repeated **Generate AI** on a finished run,
  or a **Re-run** without **Cancel** after a failure, leaves the recording
  there with its public outputs hidden
  ([Idempotency and runs](#idempotency-and-runs)).
- **Status counts every run.** A successful **Re-run** after a failed or
  canceled run ends in `POSTPROD_PARTIAL`.
- **Composite recordings are not deduplicated.** A redelivered recording
  webhook creates a second recording and a second pipeline for the same MP4.
- **Parallel jobs is an upper bound.** `RUNNING` jobs count against the
  active workers but not against the desired count, so jobs can wait while a
  GPU slot is free ([The orchestrator](#the-orchestrator)).
- **vLLM is not scaled down while the pipeline is off.** Turning off the site
  switch with vLLM up leaves its GPU node running until someone scales it
  down ([vLLM on demand](#vllm-on-demand)).
- **Dubbing drifts on long lines.** A synthesized line longer than the
  original runs over, and the lines after it start later.
- **Old runs stay in storage.** After a re-run, the retention job deletes only
  the files that artifact rows point to, and the recordings reconciliation job
  scans only `recordings/`. Files of earlier runs under `postprod/` are never
  deleted, except by a removal from the recording, which deletes those of its
  recording.
- **The removal job runs within the worker's deadline.** It re-encodes the
  whole video on the CPU worker, inside `postprod.worker.activeDeadlineSeconds`
  (3600 seconds in `values.yaml`). A recording of several hours on a small CPU
  worker may need a longer deadline or more CPU (`postprod.worker.cpu.resources`).
  It also waits while **Post-event pipeline active** is off, because the
  orchestrator starts no worker then, and it never runs on an installation
  without the post-production worker (`postprod.enabled` and
  `postprod.worker.enabled`), such as Docker Compose.
- **The provenance snapshot can be stale.** It is written when the last job
  of a run finishes by registering an artifact; a run whose last job fails,
  or that never completes, keeps the previous snapshot. Its LLM vendor and license are fixed values
  ([Choosing another model](#choosing-another-model)).
- **Consent to AI processing is per event.** `Registration` has columns for
  per-person consent to transcription, summary and translation, but nothing
  writes or reads them. `consentSnapshot` is a record of the event's flags,
  not a gate ([Snapshots](#snapshots)). The only per-person consent is the
  transcription of one's own contributions, which decides which tracks the
  recorder records, whose name appears and what the transcript from live
  captions keeps; a composite recording is transcribed whole, on the staff's
  confirmation that every voice consented, which the platform cannot verify.
- **Corrections do not reach derived outputs.** Translations, summaries and
  dubbing cannot be regenerated from an edited transcript without discarding
  the edits.
- **Some text is Italian in every language.** The summary prompt, including
  the room timeline the portal adds to it, is written in Italian; Markdown section headings exist for Italian, English and French,
  and other languages get English headings. The opening topic that can
  precede the agenda's chapters is requested as «Apertura», and the worker
  names it so when it joins several of the model's topics into it. Unmapped
  speakers appear in the public transcript as `Partecipante <n>` whatever the
  page language.
- **The Hugging Face Secret is mandatory.** The worker template renders the
  `HF_TOKEN` reference whenever the `hfTokenSecret` map exists, so an empty
  `postprod.worker.hfTokenSecret.name` breaks the worker template
  ([checklist](#operational-checklist), step 3).
- **No transcription on CPU.** The worker loads WhisperX on `cuda` and offers
  no setting to change it. A workstation GPU can run it: see
  [AI on your own hardware](install/minikube.md#ai-on-your-own-hardware).
- **No post-production on a single VM**, and without `postprod.enabled` no
  job deletes per-participant tracks
  ([Scheduled and background jobs](architecture/background-jobs.md)).
- **No full-text search** in transcripts ([Roadmap](ROADMAP.md)). Captions
  during the event are not part of this pipeline: see
  [Live captions](architecture/live-captions.md).

## Related pages

- [Recording](architecture/recording.md): the two capture paths and the
  hand-off to this pipeline.
- [Setting up recording](operations/recording-setup.md): the values for
  Jibri and the recorder.
- [Recordings, voice data and AI outputs](privacy/recordings-and-ai.md):
  legal bases, retention and erasure.
- [Scheduled and background jobs](architecture/background-jobs.md): every
  CronJob, including the post-production ones.
- [Installing PA Webinar](install/README.md): choosing a platform, with the
  GPU pool of each managed cloud in its guide; the node pool layout on any
  cluster is in [Node pools](INFRASTRUCTURE.md#node-pools).
- [Monitoring and health](operations/monitoring.md): probes, metrics and
  alerts.
- [Glossary](GLOSSARY.md): the pipeline's terms.
