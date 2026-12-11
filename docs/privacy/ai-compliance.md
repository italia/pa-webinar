# AI compliance profile

This page is for the administration that installs PA Webinar and turns on its
AI functions: the legal office, the data protection officer and whoever
answers for the AI Act. It lists each AI function, how the project reads its
classification, what the platform does for transparency and oversight, and
what stays with the administration. It does not repeat the technical pages:
it points to them. It is the project's reading, not legal advice; the
administration makes its own assessment for its use.

## In short

- Every AI function runs inside the installation's cluster, on models with a
  recorded license ([Data sovereignty](../POSTPROD.md#data-sovereignty)).
- None of them, as the platform ships, is a prohibited practice or a
  high-risk system under the AI Act. A different use can change that
  ([Classification](#classification)).
- The outputs are marked as machine-generated in the data, in the interface
  and, for audio, with a watermark (Article 50).
- By default a person approves every output of the post-event pipeline
  before the public sees it, and the platform measures how much people
  correct. The captions shown live, automatic translations of event texts (marked as
  such until reviewed) and the event report (published on its own) are
  outside that approval.
- One switch stops the post-event pipeline; the event report, published
  on its own, is hidden on its own.
- AI literacy of the staff, the privacy notice, the impact assessment and
  the decision to publish stay with the administration.

## Functions

| Function | What it does | Engine | When | Output |
|---|---|---|---|---|
| Live captions | Speech to text while the event runs | Streaming recognizer, on CPU ([Live captions](../architecture/live-captions.md)) | During the event, when captions are on for the instance and the event | Text over the video; optionally the event's transcript, kept only for people who consented |
| Transcription | Speech to text of the recording | WhisperX ([Speech recognition](../POSTPROD.md#speech-recognition)) | After the event, when the pipeline is on | Transcript and subtitles |
| Speaker separation | Groups a single-track recording by voice, without identifying anyone and without voiceprints ([No voiceprints](recordings-and-ai.md#no-voiceprints)) | pyannote ([Diarization](../POSTPROD.md#diarization-and-its-fallback)) | With transcription of a composite recording | Speaker labels, named by staff |
| Summary and chapters | Writes a summary, decisions, actions and chapters from the transcript | Language model served by vLLM ([Summaries and translation](../POSTPROD.md#summaries-and-translation)) | When the event asks for it | Summary in Markdown and structured form |
| Translation | Translates subtitles and summary | The same language model | When the event asks for it | Translated subtitles and summaries |
| Event text translation | Translates the title and description into the page languages | Language model on CPU ([ADR-019](../adr/019-event-languages-text-translation.md)) | At save, when the engine is installed | Event texts marked as automatic until reviewed |
| Event report | Writes a report for the public event page from the transcript, the summary, the Q&A questions and answers under the same rule as the summary, the polls, the word-cloud words, the agenda votes, the questionnaire answers (up to 100 open comments, without authors) and the platform's figures; the figures are computed, not written by the model | The same language model ([The event report](../POSTPROD.md#the-event-report)) | When staff request it | A report with an AI notice, shown only after staff publish it |
| Dubbing | Speaks the translated subtitles with synthetic voices, without cloning anyone ([Dubbing without cloning](recordings-and-ai.md#dubbing-without-cloning)) | Piper ([Dubbing](../POSTPROD.md#dubbing)) | When the event asks for it | Audio tracks with a watermark |

The models, their licenses and their pinned downloads are listed in
`scripts/licenses/models.json`.

## Classification

In the project's reading:

- **No prohibited practice** (Article 5). No function recognizes emotions,
  categorizes people by biometric data or identifies them: speaker separation
  groups voices inside one recording and keeps no voiceprint.
- **No high-risk system** (Article 6 and Annex III). Webinars, their
  transcripts and summaries are not among the high-risk uses as the platform
  ships. A use that is among them changes that, for example using
  transcripts or summaries to evaluate staff or candidates, or to assess
  students in an exam. The administration assesses its own use.
- **Transparency obligations** (Article 50) apply to the generated text and
  audio: see [Transparency](#transparency).

An administration that runs PA Webinar and puts its AI functions into
service is their deployer, and for what it puts into service under its own
name it may also be their provider. The project supplies the means described
here; it does not take on either role for an installation it does not run.

## Transparency

- **In the data and the interface.** Every AI output is recorded as
  synthetic with the component that produced it, the transcript and summary
  carry an **AI-generated content** badge and disclaimer, dubbed audio a
  banner, subtitles a machine-readable note, and the event page a panel with
  the engines and models used ([Transparency (AI Act Article 50)](../POSTPROD.md#transparency-ai-act-article-50)).
- **Audio.** Dubbed audio carries an inaudible watermark, best effort, and
  the run records the languages dubbed without one.
- **Before the event.** The waiting room of an event with AI options shows a
  notice, which the administration can rewrite (`aiConsentDisclosure`,
  [Runtime settings](../configuration/runtime-settings.md)).
- **Event texts.** A machine translation of the title or description shows an
  **Automatic translation** notice until a person reviews it.

The known gaps of the marking, such as subtitles inside the archive video,
are listed in [Marking machine-generated content](recordings-and-ai.md#marking-machine-generated-content).

## Human oversight

- **Approval before publication.** With **AI outputs require approval**
  (`aiOutputsRequireApproval`, on by default) an output reaches the public
  only after a person who may publish the event's content approved that
  exact content; any later change needs a new approval. The event report is
  outside this switch: it is shown only once staff publish it, and a
  regenerated report is hidden until they publish it again
  ([Human review](../POSTPROD.md#human-review)). For text published to
  inform the public, a human review under editorial responsibility is what
  Article 50(4) asks before it lifts the disclosure duty: the disclosure stays
  anyway.
- **Correction.** Transcript, speaker names, summary and translations are
  editable, and the machine text is kept at the first correction
  ([Machine version, revised version and erasure](../POSTPROD.md#machine-version-revised-version-and-erasure)).
- **Removal.** A person can be taken out of a recording's outputs
  ([Removal from a recording](../POSTPROD.md#removal-from-a-recording)).
- **Measurement.** **Video › AI quality** shows how much people correct and
  approve: word error rate, speaker reassignments, changes to summaries,
  share approved and time to approval ([Quality indicators](../POSTPROD.md#quality-indicators)).
- **Stop.** **Post-event pipeline active** (`aiPipelineEnabled`) off starts no
  new job and takes the transcript, subtitles and dubbed audio off the public
  endpoints ([Runtime settings](../configuration/runtime-settings.md)),
  except a transcript built from live captions, which stays until it is
  unpublished or, with approval required, its approval withdrawn. A published event report stays
  until staff hide it on the event. Live
  captions have their own switches, per instance and per event.

A guide for the people who review outputs is in
[Reviewing AI outputs](reviewing-ai-outputs.md).

## Data flows

| Data | Read by | Leaves the installation |
|---|---|---|
| Voices in the room | The captions recognizer, live | No |
| Recording and per-participant tracks | The transcription and separation engines | No |
| Transcript, agenda, room timeline and the Q&A questions and answers under the summary's rule (no chat text, no authors) | The language model, for the summary and translations | No |
| Event title and description, the names, roles and organizations of the event's public people, the agenda, the transcript with its speaker names, summary, Q&A under the same rule, polls, word-cloud words, agenda votes, questionnaire answers and figures (no chat text, no authors of questions or answers) | The language model, for the event report | No |
| Translated subtitles | The speech synthesis engine | No |
| Event title and description | The CPU translation engine | No |
| Model weights | Downloaded once, pinned by revision and checksum | Inbound only, and not at all when seeded |

The engines are a closed list. In production the portal refuses to start
with a language-model address outside the cluster, and the worker refuses a
job that would call one, unless the operator declares it
(`AI_ALLOW_EXTERNAL_ENDPOINT`, [Data sovereignty](../POSTPROD.md#data-sovereignty)).
What the summary model reads is described in
[What the pipeline produces](recordings-and-ai.md#what-the-pipeline-produces).

## What stays with the administration

- **AI literacy** (Article 4): the staff who run events and approve outputs
  know what the functions can get wrong. [Reviewing AI outputs](reviewing-ai-outputs.md)
  is a starting point, not a training plan.
- **Keeping approval on**, or deciding in writing why not.
- **The privacy notice** and the record of processing, with the AI purposes
  ([Privacy notice checklist](privacy-notice-checklist.md)).
- **The impact assessment** where it is due (GDPR Article 35), for which
  [Recordings, voice data and AI outputs](recordings-and-ai.md) describes the
  processing.
- **The choice of models.** Another model needs its license checked and
  recorded, and the transparency panel names the default model's vendor
  ([Choosing another model](../POSTPROD.md#choosing-another-model)).
- **Watching the indicators** over time, and acting on a drift.
- **Incidents** with AI outputs ([Incident response](../operations/incident-response.md#the-ai-pipeline-publishes-wrong-or-harmful-content)).

## Related pages

- [AI post-production](../POSTPROD.md)
- [Recordings, voice data and AI outputs](recordings-and-ai.md)
- [Reviewing AI outputs](reviewing-ai-outputs.md)
- [Live captions](../architecture/live-captions.md)
- [ADR-016: In-cluster AI post-production](../adr/016-in-cluster-ai-postproduction.md)
- [Privacy and data protection](../GDPR.md)
