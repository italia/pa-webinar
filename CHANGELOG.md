# Changelog

All notable changes to PA Webinar, newest first.

This file is **generated** — run `npm run changelog:md` after editing
`app/src/content/changelog/releases.json` or
`app/src/content/changelog/translations/en.json`. The same data renders the
public `/changelog` page, translated into every language the site ships.

Versions follow [semantic versioning](https://semver.org/). Releases marked
🔒 were primarily security or dependency hardening.

## 0.15.0 — 2026-12-11

**Terms and consents, AI outputs approved by a person, two-step sign-in**

- Each installation can publish its own terms and conditions, per language; the privacy notice and the terms have a version that goes up only when the text changes. Whoever enters the room without a registration of their own (guests, whoever opens someone else's link, instant-call participants, moderators and speakers) ticks a required acknowledgement box; whoever registers ticks it in the form. When the texts change, the box is asked again on the new versions. Each staff account can record the IPA code of the administration it acts for.
- Where the video is public, publication is a separate, optional consent, and recording and transcription of those who do not lead the event are given with a single box. Guests and whoever uses someone else's link give their consents with an email address and withdraw them from "My data", also after the event. Every consent given or withdrawn sends a receipt, and a withdrawal opens a removal request for each recording in which the person was in the room. A new recording is deleted after 365 days unless another period is chosen, and "no deletion" is offered only where the administrator allows it; whoever runs the event gets an email 30 days before.
- Transcripts, summaries, subtitles, translations and dubbing produced by artificial intelligence reach the public only after a person approves them; the setting is on by default and, when the text changes, the approval has to be given again. The Video › AI quality page shows, in numbers only, how much people correct and approve what post-production produces. An output generated again with the same content stays approved.
- Text written by people reaches the language model as material, never as an instruction, and links the source did not contain are removed from what the model writes. The portal and the worker refuse an AI engine outside the cluster, unless chosen on purpose. AI subtitles and transcripts carry a machine-readable mark, also in downloaded files, and the speech synthesis voices are pinned to a revision and verified.
- After the link received by email, administrators enter a code from an authenticator app or a recovery code; organizers can turn on the same step. After 20 wrong codes in a day, the account cannot try again until the next day. The session opened with the instance key lasts 8 hours. Limits on sign-ins and on requests about one's own data hold for the whole installation, not per replica. An inactive staff account gets an email before it is deactivated, with the date and how to keep it.
- Requests that change data and come from other sites are refused. Internal routes (scheduled jobs, notices from Jibri and Prosody, metrics) answer only on the cluster's internal address, and metrics have a key of their own. Every response carries HSTS and `nosniff`, every JSON response a closed content policy. With NetworkPolicies on, scheduled jobs reach only DNS and the application. The key that encrypts personal data (`PII_ENCRYPTION_KEY`) can be replaced in phases, without making the stored data unreadable.
- The administrative audit log records failed sign-ins, publications and withdrawals, changes made through moderator links, retention runs and AI jobs, and is kept for 365 days. New alerts report failed scheduled jobs, stuck or undelivered email, storage errors, a stuck post-production queue and Jibri being unavailable.
- Every image published with a version is signed and carries an SBOM and a provenance attestation; the app image is scanned before publication and a serious finding stops the release. The chart accepts the digest of the app and migration images.
- A registrant's access token no longer appears in logs or metrics. Fixes in the administration area, updated libraries (including DOMPurify, for a security advisory) and unused code removed, with an automatic check that prevents it. New guides for whoever runs an installation: incident response, AI compliance, reviewing AI outputs before publication, a risk register and recovery objectives. Avatars are no longer looked up on Gravatar: they are the initials or the photo the person uploads, served by the portal.
- When upgrading: do it outside live events, because a room page opened before does not send the entry box and must be reloaded. With Jibri on, the chart stops if `jitsi-meet.web.custom.configs._custom_config_js` replaces the conference text without `config.hiddenFromRecorderFeatureEnabled = true`: copy the chart's text at its top, or declare `jitsi.participantsMayAppearInVideo: true`; Prosody restarts. `AI_VLLM_BASE_URL` and `AI_MT_BASE_URL` must point inside the cluster and `NEXT_PUBLIC_APP_URL` must be the portal's public address. A Jitsi or Jibri on another network, an external scheduler or a Prometheus outside the cluster that call internal routes on the public address get 404: they should use the internal address, or `ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST=true`. An installation that had Gravatar on removes it from its privacy notice. GKE's default Service range counts as inside the cluster; a cluster that uses other public ranges privately lists them in `AI_INTERNAL_CIDRS`. Whoever pins images by digest updates the digests together with the tags.
- After the upgrade, open administrator sessions close and each administrator sets up the app at the next sign-in; an automation that uses the instance key signs in again at least every 8 hours. AI outputs that were already public count as approved, new ones wait. Consents already given for a public video include publication, transcription-only ones do not. The first scheduled cleanup deletes the administrative log older than 365 days (`AUDIT_LOG_RETENTION_DAYS=0` keeps it). The first cleanup warns staff accounts already past the inactivity threshold instead of deactivating them. Recordings with no deletion date keep it that way; an administrator can give them all the default period from Settings › Features. The first cleanup also sends the notice for every recording deleted within 30 days. Whoever comes from 0.13.0 also applies the 0.14.0 notes.

## 0.14.0 — 2026-11-25

**A new room, live captions, separate consents**

- Live captions with the speaker's name, produced by the installation itself on CPU, with no external service. An event can keep their transcript, with only the sentences of the people who consented.
- Recording, transcription and address book have separate consents, optional and never pre-ticked. Whoever refuses the recording takes part and stays out of it, and every consent can be withdrawn from "My data". Before the event the organizer declares whether the video will be reserved or public, and a sheet explains what happens to the data.
- The recorded video shows only the people who lead the event: with their consent, participants are in it by voice. Staff can remove a person from a video already recorded, each event chooses how long to keep its recording, and people who were in an instant call can watch it again.
- A redesigned room: collapsible panels, a Control panel for whoever runs the event, "Give the floor", PDFs presented without sharing the screen, speaking timers, QR codes for the links. Locking participants' microphones and cameras now holds on the video bridge too, and the waiting room has a new look, square included.
- Participants can appear under a nickname or a pseudonym, where the event allows it, and in large events or those where the audience only listens the participant list is hidden. From the opening of the waiting room people can also enter without registering, if the administration allows it.
- Creating an event is simpler: a few questions choose the starting values, the programme is prepared in advance, invitations go out by email, and an event can be reserved to invitees. Title and description are translated into the chosen languages, on CPU, where the installation turns it on.
- After the event the page leads with the video in its languages, with synced slides and the programme as an index. On request, staff get an event report written with artificial intelligence, a glossary guides transcription and translation, and "Close the event" says what is left to do.
- Header, menus and administration follow the Designers Italia models. More automated accessibility checks, security fixes, updated libraries and Next.js 15.5.29.
- When upgrading: the Jitsi components move to stable-11031 and the chart stops if one of them is pinned to another version; remove `jitsi-meet.jibri.custom.other._finalize_sh`; whoever replaces the Jitsi configuration must add `config.hiddenFromRecorderFeatureEnabled = true`; Prosody restarts; captions are on by default (`global.captions.enabled`).

## 0.13.0 — 2026-09-28

**More complete privacy, and transcripts of long events**

- Asking to delete your data now removes all of it: besides the registration, also chat messages, questionnaire answers, feedback, invitations and queued emails. Sent emails are deleted after 30 days, IP addresses in the activity log after 90, and a guest's chat identifier no longer contains their IP address.
- On the registration form, consent to video recording can no longer be confused with signing up, and the live room shows the consent text chosen for the event. An event's privacy notice can now be removed, not only replaced.
- Transcripts, subtitles and summaries of long events now show on the event page and in the editor: beyond a certain length they used to stay empty.
- Starting an event now asks for confirmation before the room opens to anyone with the link, and events that never took place no longer appear among upcoming events. The recorder, its controller and the AI worker now carry the version of each release, so an upgrade or a rollback takes them along.

## 0.12.0 — 2026-09-26

**Ready for reuse: one-command installation, and events run on their own**

- One-command installation: on a computer with minikube to evaluate and develop, on a k3s server for production, with certificates, a test mailbox, object storage, TURN and scheduled backups. Every installation can be checked with one command, database and file backup and restore have their own scripts, and the documentation, now in English, has guides for minikube, k3s, AKS, GKE and EKS and go-live checklists.
- Events open at their start time and close at their end even on installations where video bridges are not started automatically. «Start event» is always available to whoever runs the event, and an event no longer stays stuck while the room is being set up.
- Named staff accounts: administrators and organizers sign in with a personal link sent by email, and each sees only what their role allows. The instance key remains for first access and emergencies.
- Emails in Italian, English, French, German and Spanish, in the recipient's language. Moderators and speakers receive their personal links by email, reminders no longer arrive all at once, and calendar invitations are no longer duplicated.
- In the video conference, the role depends on the link used to join: guests and registrants are participants and can no longer mute or remove the moderator.
- In the room: questions, votes and the word cloud also work for guests and speakers; materials accept files as well as links; people who leave on their own can rejoin instead of seeing «event ended»; if the video conference cannot be reached, the room says so and offers «Retry»; camera and microphone start off for participants; the virtual background can be chosen in the waiting room.
- Privacy: the chat no longer sends guests' IP addresses to the other attendees; the links to export or erase one's data point to the right address; the recording notice and consent appear wherever something can record.
- The status page checks the services from inside and no longer reports an outage because of a non-public certificate; installations with a fixed video bridge are shown correctly.
- Administration: revoking co-moderators and speakers from the wizard really works, the wizard says what was not saved, and publishing lands on the event page. Instant calls no longer have a public page, and shared links show a preview of the event.
- When upgrading: Prosody, Jicofo, the web conference and the video bridge restart once, so upgrade with no event in progress; installations with custom Prosody volumes or modules must add the chart's own; without the scaler, live events now close at their end plus the grace period.

## 0.11.0 — 2026-07-27

**The room now reacts the moment something changes**

- Questions, polls, the agenda and the word cloud update as soon as something changes, instead of re-checking the server every few seconds: people in the room see a question appear straight away, and on a busy event the traffic drops sharply.
- Less work for the server too: the room's periodic checks now ask only for the data they need, and materials — which rarely change — are re-checked less often.
- If the immediate connection is unavailable, the room falls back on its own to the previous periodic check: no feature stops working because of the new mechanism.
- Fixes: opening two new word clouds in quick succession could leave one of them invisible, and words sent to it appeared to nobody; the service status page always reported the same version number instead of the one actually running.

## 0.10.0 — 2026-07-27

**Chat questions, simpler recurring series, and institutional colours restored**

- Anyone writing in the chat can mark their own message as a question: moderators mark it as answered or set it aside, and a filter shows only the questions. There is no second channel to watch during the event.
- Chat questions, together with the reactions they received, now appear on the event's public summary page and stay readable even after participants' personal data has been deleted.
- Preparing the next occurrence of a series is quicker: copying an event carries over tags, organisers, co-moderators (each with fresh access credentials), the agenda, questionnaires and reminders, and templates keep their recording and post-processing settings.
- Fixes: the institutional colours are back to what they should be — the band at the top of the site was showing white —, the button that creates a copy of an event no longer leads to a missing page, and when retention expires the contact details of invitees, named moderators and speakers are deleted too.

## 0.9.0 — 2026-07-26 🔒

**Dependency security, documentation realigned, and a complete local stack**

- Every known dependency vulnerability has been fixed, and automated code checks no longer run on the infrastructure that hosts the events: an outside contribution can no longer execute anything there.
- The documentation now matches the software: install instructions, commands and the privacy and security pages describe what the system actually does — for anyone reusing the platform in their own administration.
- Installing on a single machine now also gets the scheduled work (sending email, reminders, deleting data when it expires) and real-time chat, as in production.
- Fixes: the page describing the public API no longer errors out, and the guard on the personal-data encryption key works again when no real key has been configured.

## 0.8.9 — 2026-07-23

**The changelog, now with the software inventory built in**

- Each release now opens its software bill of materials (SBOM) right here: a searchable list of every component it ships, with version and ecosystem — no download needed.
- The technical section is now a set of links — SBOM, the GitHub release, the source at that tag, the build pipeline — instead of a paragraph that repeated the summary above.
- The footer adds the project's security signals: the OpenSSF Scorecard and the code-scanning results.

## 0.8.8 — 2026-07-23

**The what's-new page, redesigned**

- Each release now reads on two levels: the highlights that matter to you, and — under a “Technical detail” tab you open only if you want — the engineering behind them.
- Every version that ships with a software bill of materials (SBOM) links straight to its release on GitHub, where the SBOM is attached. The source code repository is now public.
- The timeline strip at the top is gone: it grew cluttered as releases piled up and told you little. The dates stay on each card.

## 0.8.7 — 2026-07-23

**The interface complete in all 24 languages, and a refreshed visual identity**

- The interface is now fully translated in all 24 EU languages: before, several screens — including the waiting room and the consent texts — fell back to Italian where a translation was missing.
- Refreshed logo and visual identity (favicon, icon, watermark), and an image preview when an event link is shared on chat and social.
- A what's-new page in every language, with links to the service transparency and security pages.

## 0.8.6 — 2026-07-22

**The waiting room: a page, and a square you choose to enter**

- The waiting room is now a clean page that follows the design system: the event, the audio and video controls, your name, the chat. The small game that used to sit in the side box is gone.
- The interactive square opens only if you choose it, and it fills the screen. The page's own controls stay beside it — name, microphone, camera, chat, notices — and you can step back out whenever you like. Anyone who would rather have no animation can switch to the classic version, and that choice is remembered.
- Avatars: if the address you registered with has a Gravatar, it can now appear as your picture in the room. An administrator turns it on, and our server makes the request: participants' browsers never contact gravatar.com.
- The component that records the event no longer appears among the participants or in the headcount: it is an internal service, not someone in the room. The notice that the event is being recorded stays exactly where it was.

## 0.8.5 — 2026-07-22 🔒

**A livelier chat: mentions, reactions, corrections and export**

- Chat: being named with @ now highlights the message and, if you are looking elsewhere, sends a notification. Until now a mention was indistinguishable from any other message.
- Chat: you can react to a single message with an emoji, and correct your own message within fifteen minutes (it is marked as edited). The “Reply” button is now discreet.
- Chat: a new button downloads the conversation, as text or as data. The messages were already kept, but there was no way to take them with you.
- In the room: a timer shows how long is left (or how long you have been going), on by default for whoever is running it and available to everyone.
- A room is no longer started by someone opening the event page hours ahead: it warms up when it should. This also fixes a case where an event was shut down minutes after it began.
- Analytics: the peak number of participants is now recorded on the individual session too, not only on the event.

## 0.8.4 — 2026-07-22

**Confirmation emails: the event name, its image, and a configurable sender**

- Registration confirmation emails carry the event name again, in the subject and in the body. Anyone registering from a page in a language the title had not been translated into received an email with no event name and a calendar attachment with no title.
- Confirmation emails and reminders now open with the event image and show the title prominently, instead of tucking it into a row of the details table.
- New settings in the admin panel: the name the sender appears under in a recipient's inbox, and a reply-to address (emails are sent from an address that does not receive replies).
- More generally, text that has not been translated into a language now shows the original instead of appearing blank — this affected titles and descriptions on the public pages too.

## 0.8.3 — 2026-07-21 🔒

**Chat privacy, an accurate participant count and moderation restored**

- Chat history can no longer be read by people who are not taking part in the event. Until now, anyone who knew an event's address could download its messages — together with the names of the people who wrote them — even after the event had ended. Access now requires being a registered attendee, being a moderator, or being in the room while the event is under way.
- The participant count shown in the room was off by one, because each person was not counting themselves. The same error carried through to the event statistics (peak participants). The count is now correct and matches the figure recorded in the statistics.
- Moderator controls in the participant list work again: removing a participant and adjusting an individual's volume previously had no effect.
- Reactions are now available on smartphones as well, where the button to send them had disappeared. Emoji floating across the screen no longer intercept clicks on the control bar.
- In full screen, dialogues — link sharing and, for moderators, “Leave the room” — are visible again: they used to stay hidden behind the video, which made the buttons look broken.
- Event templates now start with chat switched on, in line with the room itself: creating a “Webinar” still produced an event without chat.
- The English translation of the interface is now complete; a number of items were missing, including the whole “Share” dialogue.

## 0.8.2 — 2026-07-17

**No empty room left running past its end time**

- A room left open past its end time and then emptied stayed active indefinitely, tying up video resources for no reason. It is now closed once it has been empty for 45 minutes beyond the scheduled end time. A room that is still in use is never interrupted: past the end time it simply shows a notice, and nobody is disconnected.

## 0.8.1 — 2026-07-17

**Configurable reactions, empty-room closing and a more secure admin area**

- Emoji reactions can now be configured by the administrator. By default the platform uses the native Jitsi reactions, available straight from the control bar (lightweight and short-lived). Alternatively you can switch on the platform's own reactions, shown in a bar at the bottom left, which are counted in the event statistics.
- New administrator option: automatically close a room that has been left completely empty, moderators included, as a sign that the event has been abandoned. It is off by default — inactivity with no moderator present is already handled safely, since the room goes dormant after 45 minutes — and can be enabled in the settings.
- A more secure administration area: when a session expires you are taken back to the login screen, so admin pages can no longer be used after expiry. Sessions also last longer and renew automatically while you work.

## 0.8.0 — 2026-07-17

**A cleaner live room: chat, reactions, full screen and registration**

- Chat: you can now add emoji to your messages with a dedicated picker, and a small indicator warns you if chat updates start to lag. Messages you send appear immediately, even on corporate networks that buffer real-time updates.
- Full screen: the full-screen button now keeps the chat visible alongside the video instead of hiding it.
- Emoji reactions no longer cover the controls at the bottom of the screen: the bar stays clickable at all times, including in tile view.
- The “Share” and “Leave the room” buttons are now clearly visible and coloured by default (leave in red), rather than only when you hover over them.
- The “Recorder” bot no longer appears in the participant list or in the count.
- Registration: if you sign up well in advance you are taken to a confirmation page with a link to add the event to your calendar, instead of being sent to the waiting room; close to the start time you go straight into the room. The event page now also shows whether you have already registered.
- Chat is now the main way to interact in the room. Automatic closing of events left empty and the participant count in the statistics have also been improved.

## 0.7.8 — 2026-07-17

**Moderators can lower a raised hand**

- In the raised-hands queue, moderators now have a button to lower an individual participant's hand — useful when someone has already spoken or has left their hand up by mistake. The request reaches that participant, who sees their own hand go down; nobody else is affected.

## 0.7.7 — 2026-07-16

**Less background noise when you speak**

- Advanced background-noise cancellation is applied when you take the floor: it does a better job of damping sounds such as typing, fans or traffic, on top of the basic suppression already in place.

## 0.7.6 — 2026-07-16

**Per-participant volume**

- A new volume control for each individual participant in the “Participants” panel: if someone sounds too loud or too quiet, you can adjust them just for yourself, without changing what anyone else hears.
- Separate per-participant audio recording, used in post-production, is more reliable: if a capture turns out to be silent, the system detects it straight away and avoids producing empty transcripts.

## 0.7.5 — 2026-07-16

**Raised hands stay raised**

- When you raise your hand it now stays up until you lower it yourself, or a moderator deals with it. It used to drop on its own the moment you started speaking, making you disappear from the speaking queue.

## 0.7.4 — 2026-07-15 🔒

**Chat names protected against forwarded links (security)**

- In the chat, a registered attendee's real name is shown only on the device they registered with: anyone opening a forwarded joining link now takes part under the name they type in, not under the original attendee's name. This closes a gap that allowed messages to be wrongly attributed.
- The same protection applies to attachments: a file sent from a forwarded link is no longer attributed to the original attendee's name.
- Anyone joining from a second device — a phone, for example — or with a link received in advance can still take part, write in the chat and send attachments without interruption. The only difference is the name displayed, which becomes the one typed when entering the room.

## 0.7.3 — 2026-07-15

**Accurate attendance count, centred reactions and room refinements**

- The count of people present no longer multiplies someone who leaves and comes back, for example using the browser's Back button: duplicate connections from the same person are counted once. The participant list still shows every connection, so moderators can always see and manage them all.
- The reactions bar now sits at the bottom centre of the screen, clearly visible and easy to find, instead of in the bottom-left corner.
- The number of registered attendees is no longer shown publicly on the event page or in the event listing; it remains visible to administrators in the admin panel. During a live event the audience only sees how many people are present.
- Background-noise suppression is now switched on automatically for every microphone: basic audio processing — echo and noise — is always enabled, with nothing to turn on by hand.
- Joining the room is slightly faster: the video system starts waking up as soon as you click the join button.

## 0.7.2 — 2026-07-15

**A richer chat: attachments, replies and mentions**

- You can now send images and attachments in the chat (PNG, JPEG, WebP, GIF and PDF, up to 10 MB), with a preview shown directly in the message.
- New “Reply” function: you can quote a specific message, and the quotation stays visible in the thread of the conversation.
- Mentions with @: you can address a participant by name inside a message.
- Chat moderation: moderators can remove individual messages during the event.

## 0.7.1 — 2026-07-09

**Post-event statistics for every event**

- A new “Statistics” tab for each event in the admin panel, available even for events with no registration and for events with no video recording. It shows how the call unfolded, who spoke the most, the overall level of participation and the key indicators.
- A chart of interaction over time — chat, questions, votes on questions, polls, word cloud entries and reactions — highlighting the peak moment of the call.
- A ranking of who spoke for longest, in minutes each, showing how evenly speaking time was shared, alongside counts of reactions and raised hands.
- A new estimate of how long participants stayed in the room on average, which also feeds into the overall attention score.

## 0.7.0 — 2026-07-09

**Editable speaker names and an audio-only player**

- After an event you can now rename speakers, correcting the names automatically detected in the transcript.
- If a recording has no playable video, the editing page still offers an audio-only player so you can listen back and fix the text and the speaker names.
- Multi-track recording fix: the actual audio of remote participants is now captured correctly.

## 0.6.9 — 2026-07-09

**Reliability of AI processing**

- The admin panel now shows a reliability indicator for post-event AI processing (transcription, summaries, translations), so you can tell at a glance whether the result is complete and trustworthy.

## 0.6.8 — 2026-07-08

**A clearer post-event editing page**

- The editing page for transcripts, summaries and translations now explains when AI content is not yet available — “processing under way” or “start processing from the controls above” — instead of showing a red error that looked like a fault.
- A failed save is now shown in red, with the specific reason returned by the server, instead of appearing in green as if it had worked.
- An expired administrator session and a loading problem now produce their own distinct messages, rather than a single generic error.
- If the audio of a recording cannot be played, the page says so, and you can still correct the text and the speaker of each segment.

## 0.6.7 — 2026-07-08

**Always-visible reactions and “Notes / Checklist”**

- Emoji reactions are now always visible in a bar at the bottom left, rather than tucked away behind a button: easier to find and to use during an event.
- The “Agenda” feature has been renamed “Notes / Checklist” to make clear that it is a checklist-style notes area whose content does not go into the chat. Moderators can still enable it for each event.

## 0.6.6 — 2026-07-08

**Refinements: chat, counts and access**

- Links shared in the chat are now clickable and open safely in a new tab; previously they were plain text.
- In the room, the total number of registered attendees is now visible only to moderators: participants see only how many people are actually present.
- Faster access to the room: the connection to the video server is prepared while you are still in the waiting room, cutting the wait when you join.
- In the participant list, the header with the count stays visible as you scroll through the list.

## 0.6.5 — 2026-07-08

**Recordings and counts**

- The count of people in the room now excludes the recorder: it shows only real people, not the bot capturing the audio.
- Post-production: a new “Generate with AI” button starts transcription, summarising and translation for audio-only recordings too, with one track per participant. Until now these offered no way to start the process.
- In the list of tracks, each nickname is paired with an identifier: different people using the same nickname are given distinct identifiers, while several contributions from the same person share one.
- A clear message is shown when starting the pipeline queues no work — because AI is disabled for the event or the pipeline is paused — instead of a misleading “operation successful”.

## 0.6.4 — 2026-07-08 🔒

**Identity security and room refinements**

- Security fix: if you share your personal link to the room, whoever opens it now enters under their OWN name. Previously they could inherit the name of the person who sent the link.
- Sharper screen sharing: it now favours resolution (5 fps at high quality) over smoothness, so slides and documents stay legible when there is little movement.
- The “hide your own video” option has been removed: once switched on, it left no way to bring your own tile back.
- Administrator access: after signing in again following a period of inactivity, the page refreshes properly — no more screens that seem stuck until you reload them by hand.

## 0.6.3 — 2026-07-08

**Event room refinements — round 2**

- The presentation timer is now built into the moderator's control bar instead of taking up a row of its own; the countdown bar appears only while the timer is running.
- The chat now shows the real name of whoever is writing, rather than a generic “Moderator”.
- Chat has become a panel of its own in the sidebar, instead of always overlapping the other content: a cleaner interface, with an unread-message counter on the tab.
- A new “Whiteboard” button lets moderators open the shared whiteboard straight from the control bar.
- The “Share” button now has the right colour, so it can no longer be mistaken for “Leave”; links have icons beside them; and the moderator link, shown to moderators only, sits behind a warning so that other moderators can be invited without any mix-ups.
- The word cloud is no longer on by default: moderators can still switch it on during the event if they want it.

## 0.6.2 — 2026-07-08

**Refinements to the live event room**

- The control bar (microphone, camera, screen sharing) stays visible and clickable at all times: in full screen, while someone is sharing, and when you are alone in the room.
- Moderators can once again turn live features (Questions, Chat, Agenda) on and off during the event.
- Audio and video controls can be used while the room is still being set up, without waiting for the video server to start.
- The “Raised hands” list correctly shows who has asked to speak.
- A new “Share” button in the room copies the joining link and the event page link in one click, without exposing any private tokens.
- PA Webinar branding is visible again in the top bar of the event room.

## 0.6.1 — 2026-07-07 🔒

**Public changelog and security updates**

- A new public changelog page, reached by clicking the version number in the footer, lists every release of the platform along with its main new features.
- Security updates to dependencies (undici, nodemailer) and a hardened build pipeline with vulnerability scanning.

## 0.6.0 — 2026-07-07

**Post-event workflow and interactive waiting room**

- New end-of-event workflow: when the event finishes, a dedicated prompt asks the moderator where the recording should go — published on the event page, added to the library, or kept in the archive only.
- An automatic, anonymised post-event recap — attendance, most-voted questions, poll results, word cloud and ratings — shown on every completed event page, even when there is no recording.
- A post-event summary email sent to participants with the content of the event.
- An interactive “Piazza Digitale” waiting room: you walk your avatar up to the gateway to enter the call, with the classic join button always available alongside it.
- The word cloud now has a section of its own on the completed event page, with a visibility toggle for administrators.
- A shared whiteboard that can be enabled for individual events and from templates.
- A reworked event creation wizard: advanced options collapsed, a main moderator with a link, warnings about personal data, draft saving and better handling of partial errors.
- Separate retention periods for recordings and for per-speaker audio tracks, tied to the “video published” signal, together with GDPR clean-up of chat messages.

## 0.5.11 — 2026-06-17

**Moderation, call closing and audio refinements**

- Moderators now appear under their real names, rather than a generic “Moderator”.
- An in-app closing screen is shown when the event ends, instead of the misleading “Room being set up” message.
- Fixed overlapping icons in the waiting room.
- Noise suppression forced off through the IFrame API to resolve audio problems.

## 0.5.9 — 2026-06-17

**Stable multi-track recording, star ratings and performance**

- Per-speaker (multi-track) recording made reliable end to end: complete audio on every track, no truncation, parallel uploads.
- A post-event feedback questionnaire with star ratings and a summary dashboard for administrators.
- Performance improvements: VP9 codec for the camera, lazy loading on mobile, recorder tuning.
- A post-upgrade Helm hook that automatically reloads the Jitsi config.js.

## 0.5.8 — 2026-06-16

**Configurable audio and video quality, and a new join flow**

- Audio and video quality can be configured by the administrator, with presets per event.
- Redesigned join flow: registration, then waiting room, then video call.
- Raised hands show each participant's real name.

## 0.5.6 — 2026-06-12

**Configurable waiting room and event cover images**

- The waiting room experience can be configured — game, garden or classic — both site-wide and for individual events.
- Cover images on the event page and in card thumbnails.
- Uploaded files served through a dedicated route, using signed URLs that expire quickly.
- An “Enter now” button available immediately after registering.
- A consolidated admin section for managing AI processing of recordings, and more robust multi-track capture.

## 0.5.2 — 2026-06-11

**Event preparation and refinements**

- An agenda with agree and disagree feedback, plus fixes to permissions inherited from templates.
- Real names instead of “SPEAKER_00” in summaries and subtitles.
- A series of hotfixes (v0.5.2 to v0.5.5) in preparation for public events.

## 0.5.1 — 2026-06-05

**Community-first home page and multi-track archive**

- A community-first redesign of the home page, with translation overrides that can be applied at runtime and AgID accessibility compliance.
- A multi-track MKV archive with a player for listening back to each speaker individually.
- Multi-track audio aligned to the Jibri mix using cross-correlation.

## 0.5.0 — 2026-06-04

**AI post-production and multi-track recording**

- An AI post-production pipeline: transcription, summaries, subtitles, translations and multi-voice dubbing (always synthetic), with the provenance of the models tracked.
- Multi-track recording, one track per speaker, with speaker attribution and automatic naming (ADR-013).
- A public video library and a post-event management page for administrators.
- A post-event transcript editor for correcting the text and reassigning speakers.
- An overhaul of the admin interface: .italia toasts and dialogues in place of native browser alerts, skeleton loaders, and colour design tokens replacing hundreds of hard-coded hex values.
- Per-participant consent for multi-track recording (GDPR) and an extended Article 15 data export.

## 0.4.0 — 2026-04-24

**Engagement and lifecycle**

- New live features: word cloud, presentation timer, reaction counter, Meet-style live controls and a raised-hands panel.
- A recording lifecycle, from temporary to published, with admin controls (preview, publish, delete) and separate retention periods.
- A tabbed post-event page (recording, Q&A archive, polls, feedback, materials), with control over what is published and when.
- A five-step event creation wizard, a tag taxonomy, a contacts directory and an editorial kicker for titles.
- A public video library at /video-library and a transparency page at /service-inventory (per-tenant CycloneDX 1.6).
- Two-stage JVB autoscaling, with a Redis snapshot feeding the status page.
- Three-stage GDPR clean-up: immediate removal of personal data, removal of content once its retention period ends, then hard deletion.

## 0.3.0 — 2026-04-03

**Configurable platform and infrastructure**

- Site settings that let other public bodies reuse the platform — branding, colours, favicon, SEO, footer, home page mode, privacy and accessibility pages — without rebuilding it.
- An analytics dashboard and an infrastructure admin panel.
- Three Helm deployment modes (simple, standard, full) and JVB scale-to-zero on a dedicated node pool.
- A multi-cloud Jibri pipeline (Azure Blob, S3, GCS, MinIO or local storage) and a configurable Jitsi watermark.
- OpenSSF Scorecard, Dependabot, a dependency SBOM, centralised error handling, rate limiting and more than 210 unit tests.
- Numerous incremental releases (v0.3.8 to v0.3.45) following feedback from the demo.

## 0.2.0 — 2026-04-01

**DTD feedback**

- Participant profiling at registration (organisation, role, category), configurable for each event, with CSV export and aggregate statistics.
- Configurable reminders, with several lead times and different emails for each.
- Polls with real-time results and CSV export.
- GDPR improvements: a privacy policy for each event, granular consent, an audit log of deletions and Article 15 data export.
- Consolidated Moderator and Auditor roles, and an audit of dependency licences.

## 0.1.0 — 2026-03-31

**MVP — first release**

- A public platform for digital events, built on the .italia design system (Bootstrap Italia, design-react-kit).
- A live room powered by Jitsi Meet (IFrame API, JWT authentication), with roles enforced server-side.
- GDPR-compliant participant registration, with personal data encrypted (AES-256-GCM).
- Q&A with upvoting and moderation, and a waiting room with a countdown and guest access.
- Confirmation and reminder emails, plus calendar integration (Google, Outlook, Yahoo, iCal).
- An admin panel with API key authentication, GDPR clean-up and Prometheus metrics.
- A production-grade Helm chart, non-root read-only Docker images, CI/CD with GitHub Actions and publiccode.yml.
