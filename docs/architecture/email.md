# Email and calendar

PA Webinar sends a small, fixed set of transactional emails: registration confirmations, reminders, date-change notices, post-event follow-ups, recording notices, moderator and speaker links, staff sign-in links and the verification links of data-subject requests. It never sends marketing mail, and there is no mailing-list feature. Every message goes through one durable queue, the email outbox, and leaves over SMTP from a single scheduled job.

This page owns outgoing email behavior: the outbox pattern, the catalog of emails, their languages, reminders, calendar files, the sender identity and the editable templates, and the known gaps. It is written for developers who add or change an email and for operators who need to find out why a message did not arrive.

It does not repeat the neighboring topics:

- SMTP host, port, TLS, credentials, provider examples and relay-side delivery problems: [Email delivery (SMTP)](../configuration/email.md);
- the schedule, authentication and deployment of the `email-outbox` and `reminders` jobs: [Scheduled and background jobs](background-jobs.md);
- the security of the staff sign-in link and of the personal join link: [Identity, access and tokens](identity-and-access.md);
- retention of registrations and of the data the emails reference: [Privacy and data protection](../GDPR.md);
- the site name and other branding an administration can set: [Branding and white-labeling](../configuration/branding.md).

## Quick answers

| Question | Answer |
|---|---|
| Does registering send the confirmation right away? | No. The registration route **queues** the confirmation in the outbox and returns. The `email-outbox` job sends it at its next run, normally within a minute. |
| What happens if the `email-outbox` job does not run? | Nothing is sent. Messages pile up as `PENDING` rows and go out once the job runs again. In Docker Compose the job is the `cron` service; in the Helm chart it is the CronJob enabled by `cronjobs.emailOutbox.enabled`. |
| In which language does an email arrive? | Italian, English, French, German or Spanish. Anyone whose language is not one of those five receives English text, with links that open the pages in their own language. |
| Can the wording be changed? | Only for the registration confirmation and the reminder, per language, in **Email templates**. Every other email has fixed text. |
| Can the sender be changed? | The display name and the reply-to address, yes, from the administration area. The sending address comes only from the deployment (`SMTP_FROM`). |
| Do moderators, speakers or invited guests get their link by email? | Moderators and speakers, yes, when their address is given: the event's primary contact when the event is created or published, and named co-moderators and speakers when they are added ([Moderator and speaker links](#moderator-and-speaker-links)). Invited people receive nothing until they register themselves; their personal link then arrives in the confirmation, like everyone else's. See [What the platform does not email](#what-the-platform-does-not-email). |

## The outbox pattern

### From feature to inbox

```mermaid
sequenceDiagram
    autonumber
    box rgba(0,102,204,0.10) Portal: request path
        participant F as Feature code<br/>(route or job)
        participant Q as enqueueEmail()
    end
    box rgba(23,50,77,0.10) Data
        participant DB as EmailOutbox row<br/>(PostgreSQL)
    end
    box rgba(204,122,0,0.12) Scheduled job
        participant J as email-outbox job<br/>GET /api/cron/email-outbox
    end
    box rgba(0,163,163,0.12) External
        participant S as SMTP relay
        actor R as Recipient
    end

    F->>Q: to, subject, html, text,<br/>attachments, metadata
    Q->>DB: INSERT status PENDING, nextAttemptAt = now<br/>(address and bodies encrypted)
    Q-->>F: row id: the request carries on
    loop Every minute
        J->>DB: Claim up to 50 due PENDING rows<br/>(FOR UPDATE SKIP LOCKED, 5-minute lease)
        J->>S: sendEmail(): pooled SMTP connection,<br/>From resolved from settings
        alt Relay accepts the message
            S-->>J: accepted
            J->>DB: status SENT, sentAt
            S->>R: message delivered
        else Relay or network error
            S-->>J: error
            J->>DB: attempts + 1, lastError,<br/>nextAttemptAt = now + backoff
            Note over J,DB: Backoff 1 min, 5 min, 30 min, 2 h, 12 h.<br/>The 6th failure sets status FAILED.
        end
    end
```

### The rules

- **Producers only enqueue.** Every feature that sends mail calls `enqueueEmail()` (`app/src/lib/email/outbox.ts`), which is a single `INSERT` into `EmailOutbox` (table `email_outbox`). The request that triggered the email does not wait for SMTP, and a pod restart cannot lose a message that was already queued.
- **One consumer sends.** `sendEmail()` (`app/src/lib/email/send.ts`) is called only by the `GET /api/cron/email-outbox` route. Nothing enforces this mechanically: it is a convention that code review upholds. A direct call would bypass retries, the durable record and the shared SMTP pool.
- **Without the job, nothing leaves.** The web application never drains the queue on its own. When email "does not work" on a local stack, the `cron` service is almost always stopped ([Local development](../DEVELOPMENT.md)).
- **Delivery is at least once.** A run leases the rows it claims for five minutes. If the run dies after the relay accepted a message but before the row was marked `SENT`, the lease expires and the message is sent again. SMTP offers the same guarantee, so recipients may occasionally see a duplicate, but never a silent loss.
- **The job is protected by `CRON_API_KEY`**, passed in the `x-api-key` header, like every scheduled route ([Scheduled and background jobs](background-jobs.md)).

To add a new kind of email, follow the checklist in [Extending PA Webinar](../development/extending.md).

### What a row holds

| Column | Stored as | Why |
|---|---|---|
| `to_address`, `html`, `text` | Encrypted with `PII_ENCRYPTION_KEY` (AES-256-GCM, `encryptPII()`) | A database dump or an ad hoc query does not reveal recipients, personalized greetings or the access links inside the body |
| `subject` | Plain text | It contains at most the event title or the site name, and keeping it readable makes triage possible |
| `attachments` | Plain JSON, or encrypted (`encryptJSON()`) when the row carries a calendar invitation | The personal calendar invitation, which holds the recipient's address and join link, and any other attachment (see [Calendar files](#calendar-files)). Rows without an invitation keep the plain list; a reader of the previous version that meets an encrypted row sends the email without its attachments |
| `metadata` | Plain JSON | A `kind` (listed in the [catalog](#emails-the-platform-sends)) plus record ids such as `registrationId`, `eventId` or `accountId`. The job never reads it; it exists for tracing |
| `dedup_key` | Plain text, unique, optional | An email with a key is queued only once. An event invitation's key starts with `event-invitation:<invitationId>:` (`chiaveEmailInvito()`), which is also how the emails of an invitation are found when they must go |
| `status`, `attempts`, `next_attempt_at`, `sent_at`, `last_error` | Scheduling state | `last_error` is truncated to 1,000 characters (`app/src/app/api/cron/email-outbox/route.ts`) |

Because the recipient column is encrypted with a random nonce, a row cannot be found by email address. Operators look rows up by `metadata` or `subject` instead ([Tracing a missing email](#tracing-a-missing-email)).

### A row's life

```mermaid
stateDiagram-v2
    direction LR
    state "PENDING<br/>waits for nextAttemptAt" as P
    state "Claimed<br/>still PENDING, 5-min lease" as C
    state "SENT<br/>sentAt set" as S
    state "FAILED<br/>lastError kept" as F

    [*] --> P: enqueueEmail()
    P --> C: due, claimed by a run
    C --> S: relay accepts
    C --> P: send fails (attempts < 6),<br/>retry after backoff
    C --> F: 6th failed attempt
    C --> P: run dies mid-send,<br/>lease expires

    note right of S
        SENT and FAILED rows are deleted
        by the GDPR cleanup after retention
    end note

    classDef pending fill:#FDF1E3,stroke:#CC7A00,color:#17324D
    classDef claimed fill:#E6F0FA,stroke:#0066CC,color:#17324D
    classDef ok fill:#E5F3EE,stroke:#008055,color:#17324D
    classDef bad fill:#FBE9EC,stroke:#D1344C,color:#17324D
    class P pending
    class C claimed
    class S ok
    class F bad
```

The GDPR cleanup deletes `SENT` and `FAILED` rows `EMAIL_OUTBOX_RETENTION_DAYS` days (30 by default) after their last update; rows with a deduplication key (moderator links, calendar invitations, event invitations) are emptied instead of deleted, so that each one is still sent only once. When an invitation stops, because the person withdrew or their address-book entry expired or was deleted, its emails not sent yet leave the queue, retries included (`fermaInviti()` in `app/src/lib/persons/inviti-fermati.ts`). Staff who correct an invitation's address delete all its rows, sent included, which frees the key for the new address; staff who delete an invitation remove the rows not sent yet. Erasure on request deletes the rows written for the erased registrations and every email of the address's invitations, those already sent included ([Privacy and data protection](../GDPR.md)).

"Claimed" is not a separate status in the table: the run pushes the row's `next_attempt_at` five minutes into the future, so no other run sees it as due. The retry schedule and the attempt limit are `nextAttemptDelayMs()` and `MAX_EMAIL_OUTBOX_ATTEMPTS` in `app/src/lib/email/outbox.ts`: six attempts in all, spaced 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours apart, so a message is given up about fourteen and a half hours after its first failure. A `FAILED` row is never retried automatically.

### Throughput and timing

The constants live in `app/src/app/api/cron/email-outbox/route.ts`:

- each run claims at most 50 rows (`BATCH_SIZE`), oldest due first;
- it sends them five at a time (`PARALLELISM`), matching the default size of the SMTP connection pool;
- it leases them for five minutes (`LEASE_MS`).

The schedules belong to [Scheduled and background jobs](background-jobs.md#job-catalog): in the chart they are `cronjobs.emailOutbox.schedule` and `cronjobs.reminders.schedule` in `infra/helm/pa-webinar/values.yaml`, and in Docker Compose the `cron` service of `docker-compose.yml`. With the defaults, the outbox job runs once a minute in both, and runs never overlap; the reminders job runs every 15 minutes in the chart and every five minutes in Compose. The outbox therefore delivers **at most about 50 messages a minute**. For most events this is invisible. For a large one it is not: a reminder to 1,500 registrants needs about 30 runs, so the last copies leave half an hour after the first, and a confirmation queued in that window waits behind them. On events with thousands of registrants, reminders with short offsets can therefore arrive after the start.

Each run answers with a JSON summary (`processed`, `sent`, `retried`, `failed`); in the chart it is the log of each CronJob run.

## Emails the platform sends

This is the complete list of producers: every call to `enqueueEmail()` in the application belongs to one of these rows.

| Email | Sent when | To | Carries | Editable | `metadata.kind` |
|---|---|---|---|---|---|
| Registration confirmation | A registration is created (`POST /api/events/<slug>/registrations`), or someone presses **Resend my access link** after the form reports that the address is already registered (`POST /api/events/<slug>/registrations/resend`). When registration is by invitation only, also whenever the form is submitted again for an address that is already registered ([Invitation-only registration](#invitation-only-registration)) | The registrant | Personal join link, event page link, add-to-calendar links, the registrant's [calendar invitation](#calendar-files) | Yes, **Registration confirmation** | `confirmation` |
| Reminder | The reminders job finds the event's current reminder due ([Reminders](#reminders)) | Every registrant who had registered by the reminder's moment and has not received it | The same as the confirmation, plus a "starts tomorrow / in N hours / in N minutes" note | Yes, **Event reminder** | `reminder` |
| Date-change notice | An edit of the event (`PUT /api/events/<id>`) changes its start or end time while the event is `PUBLISHED` | Every registrant | The new date and time and the registrant's updated calendar invitation, which moves the entry already in the calendar. The body has no link: it says that the personal join link is unchanged | No | `date-change-notification` |
| Post-event thank-you | The reminders job finalizes an event that opted in (see [After the event](#after-the-event)) | Every registrant, whether or not they attended | Event page link, where the recap and the feedback form are | No | `post_event_participant` |
| Post-event recap | The same run | The event's moderator contact (`moderatorEmail`), if set | Headcount, registrations, questions, polls and average feedback; event page link; recording link if the recording is published | No | `post_event_moderator` |
| Recording notice | The reminders job finds an `ENDED` event whose recording is visible on its public page, or open to its registrants when reserved ([Recording notice](#recording-notice)) | Every registration the event still keeps, whether or not they attended | Event page link, where the recording is, or a personal viewing link to the same page for a recording reserved to registrants | No | `recording_published` |
| Moderator link | An event with a primary contact address (`moderatorEmail`) is published or leaves the draft state (`PUT /api/events/<id>`), or that address changes on an event that is not a draft; once per address | The event's primary contact | The event's management link and the room link, both with the primary moderator token, the warning that the link is personal and must not be shared, and a calendar invitation with the room link | No | `moderator-link` |
| Calendar update for the people running the event | An edit of the event changes its start or end time while the event is `PUBLISHED`, as for the date-change notice | The primary contact and every active named grant with an address. A primary contact changed in the same save is skipped: their new moderator link already carries the invitation | The new date and time, the room link with the person's token, the personal-link warning and the updated calendar invitation | No | `calendar-invite` |
| Co-moderator or speaker link | A named grant with an email address is created on an event that is not a draft (`POST /api/events/<id>/moderators`), the event it belongs to is published, or the event is saved again from the wizard while not a draft (which retries links that did not reach the outbox); once per grant | The grant's address | The room link with the grant's token, a text for the role (co-moderator or speaker), the same warning and a calendar invitation with the room link | No | `moderator-link` |
| Calendar invitation | An administrator resends the invitations of an event (`POST /api/admin/events/<id>/calendar-invites`, [Updates and resending](#updates-and-resending)) | Every registrant, the primary contact and every active named grant with an address; once per person, start and end time, address and, for moderators and speakers, token | A short text, the personal link (the signed entry link for registrants, the room link with the token for moderators and speakers, with the personal-link warning) and the calendar invitation | No | `calendar-invite` |
| Event invitation | Staff press **Send the invitation** in the event's **Invitees** panel, for everyone not yet invited or for one person (also again), on an event that is published and not ended (`POST /api/admin/events/<id>/invitations/send`; a draft answers `409 EVENT_NOT_SENDABLE`). Never by itself on save | Each selected invitee who has not registered yet, except a stopped invitation and an address whose address-book entry has opted out; both count as skipped in the answer (`{ sent, skipped, remaining }`), and a stopped row shows **Receives no invitations** in the panel. The row is read again just before queuing, so a withdrawal that arrives during the run stops that email. A row added or moved to an address that has stopped receiving invitations starts stopped, and only a confirmed address-book tick reopens it, with the limit in [Known limitations](../GDPR.md#known-limitations) | The event's title, date and time, and **Register**: the registration page with the form already filled with the invitee's name and address (`?invito=<token>`, a random token kept on the invitation). With invitation-only registration, the email says that registration is reserved to invited people. The token only fills the form: it gives no seat, and invitation-only registration still checks the address. For a person in the address book, found by address even on an invitation typed by hand, the email carries a new opt-out link. In the language of the administration page that sends it, with the email languages' fallback | No | `event-invitation` |
| Staff sign-in link | A request from the sign-in page (`POST /api/staff/login-link`), an administrator creating a staff account with the invitation option, or re-sending the link from **Staff accounts** | An active staff account | One-time sign-in link ([lifetime](#what-each-link-is)) | No | `staff-login` |
| Data export link | A data subject asks for a copy of their data (`POST /api/gdpr/export/request`, right of access, Art. 15) | The address typed in the form | Signed link to `/privacy/my-data` ([lifetime](#what-each-link-is)) | No | `gdpr-export-request` |
| Erasure link | A data subject asks for erasure (`POST /api/gdpr/erasure/request`, right to erasure, Art. 17) | The address typed in the form | Signed link to `/privacy/my-data/erasure` ([lifetime](#what-each-link-is)) | No | `gdpr-erasure-request` |
| Confirmation code | A data subject asks, from the **My data** page, to correct or delete one registration or to set or remove its nickname (`POST /api/gdpr/registrations/edit`, `/nickname` or `/cancel` without a code) | The registration's address | A six-digit code valid 15 minutes, in the body only, and what it confirms; no link ([Data-subject rights](../GDPR.md#self-service-access-and-erasure)) | No | `gdpr-confirmation-code` |
| Consent receipt | A consent is given or withdrawn: the registration form, the waiting room, the room or **My data** | Whoever holds the consent: the registration's address, the grant's, the staff account's, or the one a guest gave with the consent | The event, what was given or withdrawn and when, and a link to **My data** ([Receipts](../GDPR.md#receipts)) | No | `consent-receipt` |
| Deactivation notice | The GDPR cleanup finds an active staff account inactive for `STAFF_INACTIVE_DEACTIVATE_DAYS` minus `STAFF_INACTIVE_NOTICE_DAYS` days, once per period of inactivity ([Inactive accounts](identity-and-access.md#inactive-accounts)) | The staff account | The deactivation date, that signing in before it keeps the account, that nothing is deleted, the instance's support address when set, and a link to the sign-in page | No | `staff-deactivation-notice` |
| Recording deletion notice | The GDPR cleanup finds a recording whose deletion date is 30 days away or less, once per deletion date ([Recording retention](../GDPR.md#recording-retention)) | The staff account that created the event, if active, the primary moderator and the event's named moderators with an address; the active administrators when none of them can be written to | The deletion date, what goes with the video, that copies published elsewhere are theirs to remove, and that the organizers can change the period before then | No | `recording-deletion-notice` |

### What each link is

| Link | Path | Lifetime | Owner page |
|---|---|---|---|
| Personal join link | `/api/events/<slug>/registrations/enter?token=…&sig=…&lang=…`, or with `proof=…` in place of `sig=…`, which redirects to `/events/<slug>/live?token=<accessToken>`; the add-to-calendar links carry the second form ([The signed personal link](#the-signed-personal-link)) | As long as the registration exists; it identifies a seat, and a forwarded copy works for whoever holds it | [Identity, access and tokens](identity-and-access.md) |
| Event page | `/events/<slug>` | Public while the event page is visible | [Event lifecycle](event-lifecycle.md) |
| Calendar download | `/api/events/<slug>/calendar.ics` | Public while the event page is visible; 404 otherwise | [Calendar files](#calendar-files) |
| Staff sign-in link | `/admin/access?t=<token>` | 20 minutes (`DURATA_LINK_MINUTI` in `app/src/lib/auth/staff-link-config.ts`), one use; opening it consumes nothing until **Sign in** is pressed | [Identity, access and tokens](identity-and-access.md) |
| Data-subject links | `/privacy/my-data?t=…`, `/privacy/my-data/erasure?t=…` | One hour (`TOKEN_TTL_SECONDS` in `app/src/lib/gdpr/request-token.ts`) | [Privacy and data protection](../GDPR.md) |

Every page link is built with `localizedUrl()`, so it carries the localized path for the recipient's language (`/it/eventi/<slug>`, `/en/events/<slug>`). The calendar download and the entry route are API routes and are not localized; the entry route carries the language in `lang` and redirects to the localized live page.

### The confirmation in detail

The confirmation is **queued, not sent directly**. `sendConfirmationEmail()` (`app/src/lib/email/confirmation.ts`) builds the message, calls `enqueueEmail()` and sets `Registration.confirmationSentAt` to the time of queuing: from the registrant's point of view, the platform has taken responsibility for delivery. Whether the relay accepted it is recorded only on the outbox row.

Queuing errors are logged and swallowed, so a registration never fails because of email. In that case `confirmationSentAt` stays empty, and the registrant can ask for the message again with **Resend my access link**.

The resend route answers the same way whether or not the address is registered, and queues a message only when it is. It is rate-limited per IP address ([Security architecture](security.md)). It uses the language stored with the registration, not the language of the page that asked, so someone who knows an address cannot change the language in which its owner receives the link.

The confirmation contains, in order:

- the event's cover image as a banner, when there is one (an absolute `http` or `https` address; the recipient's mail client loads it from its host);
- the event title and a details table (date, time, duration);
- a **Join the event** button with the personal join link;
- add-to-calendar links for Google, Outlook and Yahoo, and a **Download .ics** link;
- the note "Keep this email — it contains your personal link to access the event";
- a **View event page** link;
- a footer note, then the calendar invitation ([Calendar files](#calendar-files)). For registrants in the address book, the default footer note says how to leave the address book, and the signed opt-out link (**Remove me from the address book**, valid 90 days) follows the note even when an administrator has customized it ([Privacy and data protection](../GDPR.md#the-address-book)).

A reminder has the same layout, with the "starts in…" sentence as its introduction and no note under the button.

### The signed personal link

Confirmations, resends and reminders carry the personal link through the entry route, `/api/events/<slug>/registrations/enter`, with a signature next to the token, an HMAC keyed with `APP_SECRET` (`app/src/lib/events/registration-link.ts`). The registration form proves nothing about the address typed in it; opening the email does. The signature is chosen when each message is built, from whether the event's registration is open at that moment (the event's own choice, or **Public registration enabled** for an event without one), and the link keeps it whatever applies when it is opened:

- `proof`, with registration open to anyone: the browser that registered keeps its identity, and opening the link there also records in its `event_access_<eventId>` cookie that the address is proved, which the profile photo requires, and confirms an address-book tick left pending. Any other browser enters the live room with the seat only, as with a forwarded link.
- `sig`, with invitation-only registration: opening the link binds that browser to the registration with the signed cookie, as described next. A link sent this way keeps binding after registration is opened, and it confirms no tick: that stays with the person's data page.
- The two signatures are not interchangeable. Either way the route redirects to the live room.
- The add-to-calendar links (Google, Outlook, Yahoo) in the same emails always carry the unsigned personal link, `/live?token=…`, because calendar entries are forwarded and shared without much thought. That link admits whoever opens it to the registrant's seat, but not with the registrant's identity. The response to the registration form carries the unsigned link too.

### Invitation-only registration

When an event is set to **Invited people only** (`Event.accessMode` `INVITATION`, in the wizard's **People** step), or has no choice of its own while an administrator has turned off **Public registration enabled** (`SiteSetting.publicRegistrationEnabled`, in the **Features** tab of the **General** settings page), only addresses on the event's invitation list (`EventInvitation`) can register, and the email becomes the only way to receive the personal link (`app/src/lib/events/registration-access.ts`):

- The registration form answers `202` with the same body whether the address is invited, already registered or neither. It queues a confirmation for a new registration and again for an existing one, and nothing for an address that is not on the list. The form shows no link and sets no cookie.
- The personal link in the email, signed with `sig`, binds the browser that opens it to the registration with the signed `event_access_<eventId>` cookie, and redirects to the live room.

The access model behind this is in [Identity, access and tokens](identity-and-access.md#registrants), and the registration flow in [From creation to recap](event-journey.md#invitation-only-registration).

### After the event

When an event has **Send recap email when the event ends** turned on (`Event.postEventEmailEnabled`), the reminders job finalizes it once it is `ENDED`. Events reach `ENDED` by themselves after their end time, once the room has emptied or at the overtime limit, through the JVB scaler or the lifecycle job, so the follow-up needs no manual end ([Event lifecycle](event-lifecycle.md#running-without-the-scaler)). The logic is in `app/src/lib/events/post-event-finalize.ts`:

- only events that ended within the last seven days (`MAX_AGE_DAYS`) are considered, so turning the option on for an old event sends nothing;
- historical events created from **Publications** (type `LEGACY`) are skipped;
- the event is claimed first by setting `postEventEmailSentAt`, with a conditional update, so two overlapping runs cannot both send; the follow-up goes out at most once per event;
- the recap is computed if nobody has opened it yet, and its figures go into the moderator's email.

The thank-you links to the event page, and for registrants in the address book it carries the same opt-out link as the confirmation. An `ENDED` event's page answers 404 unless **Event page visible after end** is on and its **Visible until:** date (`postEventPublicUntil`), if set, has not passed ([Event lifecycle](event-lifecycle.md)); the exception is a registrant who can see a reserved recording ([Audience](recording.md#states-of-the-events-video)). The finalization checks neither, so the two options should be turned on together, with an end date that leaves registrants time to open the link ([Known gaps](#known-gaps)).

### Recording notice

When an event's recording becomes visible on its public page, or opens to its registrants, the reminders job tells the registrants, once. The switch is **Notify registrants when the recording is published** in the **Post-event configuration** panel (`Event.recordingNotifyEnabled`, on by default; `POST /api/events` and `PUT /api/events/<id>` accept it). The logic is in `app/src/lib/events/recording-notify.ts`:

- an event qualifies when it is `ENDED`, not a historical event from **Publications** (type `LEGACY`), has the switch on, has not been notified (`recordingNotifiedAt` is empty), and has a published recording with a URL (`recordingPublished` and `recordingUrl`) or an external video (`youtubeUrl`). It does not matter where the recording was published from;
- the event page must be publicly visible ([Event lifecycle](event-lifecycle.md)). Until it is, the event waits and is checked again on the next run. A recording reserved to registrants on an event with a declared destination ([Recording destination](recording.md#recording-destination)) follows its own rule: the video must be published on the platform and open to them, whether or not the page is visible. An external video alone does not start the notice there, because the page shows that link only to those who see the video;
- the event is claimed first by setting `recordingNotifiedAt`, with a conditional update, so two overlapping runs cannot both send; the notice goes out at most once per event;
- it goes to every registration the event still has, in the registration's language, with a link to the event page (for a recording reserved to registrants, the personal viewing link, which leads to the same page) and, for registrants in the address book, the same opt-out link as the confirmation. Registrations deleted by data retention or erasure receive nothing, so a recording published after the event's retention notifies nobody.

The panel shows when the notice went out, and from then on the switch has no effect; turned off before, it prevents the notice. The migration that adds the two columns marks the events whose recording is already public as notified, so an upgrade sends no late notices. Duplicating an event copies the switch, not `recordingNotifiedAt`.

### Moderator and speaker links

The people who run an event receive their own link by email when an address is known (`app/src/lib/email/moderator-link.ts`):

- **The primary contact** (`Event.moderatorEmail`) receives the management link and the room link, both with the event's primary moderator token. The email goes out when the event is published (or otherwise leaves the draft state) and when the address changes on an event that is not a draft. It is sent once per address: the outbox row carries a deduplication key (the event and an HMAC of the address, never the token) in the unique column `email_outbox.dedup_key`, so a later publication or save, or two concurrent requests, queue nothing more (`enqueueEmailOnce()` in `app/src/lib/email/outbox.ts`). A co-moderator cannot change the primary contact address: `PUT /api/events/<id>` ignores `moderatorEmail` unless it comes with the primary token.
- **Named co-moderators and speakers** (`EventModerator`) receive the room link with their own grant's token, once: when the event is published, for grants created while it was a draft, or when the grant is created on an event that is already published. The outbox key is the event and the grant. The text depends on the role and promises a speaker no moderation powers.
- **The language** is the one of the administration page that made the request: `?locale=`, then the language segment of the page in the `Referer`, then the site default. The text follows the five email languages.
- **The link is a durable credential.** Each email says it is personal and must not be forwarded, pasted in a chat or shown while sharing the screen. The subject, which the outbox stores in plain text, never contains it, and errors log only the error's name. Nothing is sent for draft, `ENDED` or `ARCHIVED` events or for revoked grants: a draft that is saved and reviewed several times, or abandoned, sends no credentials.

Staff can still copy the links from the administration area (**Copy moderator link**) and pass them on, for example while the event is a draft or for a grant created without an address. **Resend link**, on the **People** tab, queues a named grant's email again on request (`POST /api/events/<id>/moderators/<modId>` with the primary token, `resendGrantModeratorLink()`): if the first email was never queued the resend takes its place, with its key, otherwise it is queued without one. It refuses a draft (`409 EVENT_DRAFT`), a concluded or archived event (`409 EVENT_ENDED`), a revoked grant (`409 GRANT_REVOKED`) and a grant without an address (`422 GRANT_NO_EMAIL`). At most three link emails per grant are queued in ten minutes, the first one included (`429`): the count is taken from the outbox, so it holds across replicas and a failed attempt does not use it up.

### What the platform does not email

- **Announcements of future events.** Where an event offers the address book, the form's single stay-in-touch box records both `consentAddressBook` and `consentFutureCommunications`, but the platform sends nothing by itself based on them: the only email that can follow is an invitation that staff send. The flag is included in the **Export CSV** file of **Sign-ups** and in the data subject's own data export, for the controller to use outside the platform ([Privacy and data protection](../GDPR.md)).
- **The outcome of a data-subject request.** The export is delivered in the browser that opens the signed link, and a completed erasure, correction or deletion of one registration is confirmed on screen only.
- **Event cancellation.** Archiving or deleting an event notifies nobody.

Several texts in the administration area say otherwise; they are listed under [Known gaps](#known-gaps).

## Languages

Emails exist in five languages, listed in `EMAIL_LOCALES` in `app/src/lib/email/lingua.ts`: Italian, English, French, German and Spanish. **English is the fallback** for every other interface language. Each email uses two languages:

- the **page language**, for the event title and the links, which can be any of the 24 platform languages;
- the **text language**, for everything written by the platform: the page language if it is one of the five, otherwise English.

A Polish registrant therefore receives English text, the event title in Polish if the event has one (otherwise in Italian), and links that open the Polish pages.

### How a registrant's language is chosen

```mermaid
flowchart TD
    REQ(["Registration request"]):::neutral --> PAGE{"Page language<br/>in the request?"}:::primary
    PAGE -- "a platform language" --> STORE
    PAGE -- "missing or unknown" --> HDR{"Accept-Language<br/>header?"}:::primary
    HDR -- "names a platform language" --> STORE
    HDR -- "nothing usable" --> DEF["Code default: it<br/>defaultLocale, app/src/i18n/config.ts"]:::neutral
    DEF --> STORE[("Registration.locale")]:::dark
    STORE --> LINKS["Links and event title<br/>in that language<br/>(title falls back to Italian)"]:::teal
    STORE --> FIVE{"In EMAIL_LOCALES?<br/>it, en, fr, de, es"}:::primary
    FIVE -- yes --> SAME["Email text in<br/>that language"]:::green
    FIVE -- no --> EN["Email text<br/>in English"]:::amber

    classDef neutral fill:#EEF1F4,stroke:#5C6F82,color:#17324D
    classDef dark fill:#E8ECF1,stroke:#17324D,color:#17324D
    classDef primary fill:#E6F0FA,stroke:#0066CC,color:#17324D
    classDef teal fill:#E0F5F5,stroke:#00A3A3,color:#17324D
    classDef green fill:#E5F3EE,stroke:#008055,color:#17324D
    classDef amber fill:#FDF1E3,stroke:#CC7A00,color:#17324D
```

The language is stored once, at registration, and every later email to that registrant uses it.

| Email | Where its language comes from |
|---|---|
| Confirmation | The page the person registered from, as above; a resend uses the stored `Registration.locale` |
| Reminder, date-change notice, post-event thank-you, recording notice | `Registration.locale`; for registrations that have none, the installation's default language (`SiteSetting.defaultLocale`) |
| Post-event recap to the moderator | The installation's default language (`SiteSetting.defaultLocale`) |
| Moderator and speaker links | The administration page that made the request: `?locale=`, then the language of the page in the `Referer`, then the installation's default language |
| Staff sign-in link | The page the link was requested from: the sign-in page, or the administration page of the administrator who sent it |
| Data-subject links | The page the request was made from, otherwise Italian |

**Staff sign-in emails exist in all five languages**, like every other email. Dates and times in the body are written in the text language's regional format (English uses day-month order and a 24-hour clock) and in the event's time zone (`Event.timezone`, falling back to `Europe/Rome` in `app/src/lib/utils/date-format.ts`), with no zone label. The calendar invitation carries the event's time zone ([Time zones](#time-zones)).

That emails cover five languages while the interface covers 24 is a known limitation tracked in the [roadmap](../ROADMAP.md#known-limitations-of-shipped-features). The interface side is described in [Languages and localization](i18n.md).

## Reminders

### Defaults and choices

- **Two by default.** Every event created through `POST /api/events` (the event wizard) gets two reminders: one day before (1,440 minutes) and one hour before (60 minutes). The defaults are written in `app/src/app/api/events/route.ts`.
- **Duplicates copy them.** Duplicating an event copies its reminders with the rest of the configuration. Instant calls and historical events created from **Publications** have none.
- **Fixed presets, at most five per event.** Reminder offsets must be one of `REMINDER_PRESETS` in `app/src/lib/events/reminder-presets.ts` (from seven days to fifteen minutes before the start; `MAX_REMINDERS` is the limit). `POST /api/events/<slug>/reminders` (`app/src/app/api/events/[param]/reminders/route.ts`) refuses a moment that has already passed (`409 REMINDER_PASSED`: it would never be sent), a sixth reminder (`422 REMINDER_LIMIT`) and a duplicate offset (`409 REMINDER_EXISTS`). `DELETE /api/events/<slug>/reminders/<id>` removes one that has not gone out yet; a reminder already sent stays (`409 REMINDER_SENT`), because deleting it would delete its `ReminderSent` rows, the record of what was sent. Both routes require the event's moderator link token; a named grant is not enough.
- **Chosen on the event page.** The **Notifications** panel of the event page lists the reminders, each named in the viewer's language from its offset (`app/src/lib/events/reminder-presets.ts`; the stored `label` keeps the Italian text written at creation), with how many were sent or when the next one goes out. Before the event (draft or published, not for instant calls) **Edit** opens the list of presets: each choice is saved at once through the routes above, with the primary moderator token the page already holds, and the list is read again from the server when it opens and after every change. The presets the routes would refuse are locked, each with the reason in its name: already sent, moment passed, limit reached.

A reminder is stored as `EventReminder` (`offsetMinutes`, `label`), and each delivery as a `ReminderSent` row, unique per reminder and registration. The GDPR cleanup deletes `ReminderSent` rows together with the registrations they point to.

### When a reminder goes out

On each run, the reminders job (`GET /api/cron/reminders`) does the following:

1. It loads the reminders of every event that is `PUBLISHED`, `LIVE`, `PROVISIONING` or `IDLE`. Drafts receive nothing, and neither do ended or archived events.
2. For each event that has not started, it picks the **current** reminder: among those that are due (`startsAt − offset ≤ now`), the one with the smallest offset, whose wording ("in 30 minutes") is closest to the time actually left. Larger due reminders are superseded and are not sent (`app/src/lib/email/reminder-plan.ts`).
3. A current reminder that was created after its own moment goes to nobody. Otherwise it goes to every registration created by that moment with no `ReminderSent` row for it: the job queues the email, then writes the `ReminderSent` row.
4. It runs the post-event finalization ([After the event](#after-the-event)).
5. It sends the recording notices that are due ([Recording notice](#recording-notice)).

What follows from these rules:

- **At most one reminder per registrant per run**, never a burst of "starts tomorrow", "in one hour" and "in 30 minutes" together.
- **Late registrants get only what is still ahead.** Someone who registers after a reminder's moment does not receive it: they have just received the confirmation. With the defaults, a person who registers in the last hour receives no reminder.
- **Events created late skip the reminders already past.** An event created less than a day before its start never sends the one-day reminder, and a reminder added after its moment never goes out.
- **The start closes the window.** A reminder that has not gone out when the event starts never goes out; the **Notifications** panel then shows "Not sent — the moment has passed". Before the start, a superseded reminder that never went out is shown as still pending.
- **Rescheduling does not re-send.** `ReminderSent` rows are kept when the date changes, so after an event is postponed, reminders that already went out are not sent again. A superseded reminder that never went out can become current again at the new date and go out then. Registrants learn about the change from the date-change notice, which is sent only while the event is `PUBLISHED`. If the start moves earlier, into its last day, the one-day reminder can still be the current one and go out with its "starts tomorrow" wording.
- **Precision depends on the schedule.** A reminder is queued by the first run of the reminders job after its moment, so it leaves up to one run interval late ([default schedules](#throughput-and-timing)), plus the outbox's minute and the [throughput](#throughput-and-timing) limit. With the chart default, the fifteen-minute preset can arrive at, or just after, the start: for an event that starts at 10:00:30, the only run inside the window is the one at 10:00, and the outbox sends the message at 10:01.
- **At least once.** The email is queued before its `ReminderSent` row is written, so a failure between the two repeats the reminder at the next run.

Reminders go to registrants only. Moderators and speakers receive none.

## Calendar files

### Where they appear

| Where | File | Method |
|---|---|---|
| The confirmation, every reminder, the date-change notice, the moderator and speaker links, and the resent invitation | The recipient's **calendar invitation**: a `text/calendar; method=REQUEST` part of the message, plus the same file attached as `invite.ics` | `REQUEST` |
| Public download, `GET /api/events/<slug>/calendar.ics`, linked from emails, the registration confirmation screen and the add-to-calendar menu on the event page (**Download .ics file**) | `evento-<slug>.ics`, cached publicly for an hour (`app/src/app/api/events/[param]/calendar.ics/route.ts`) | `PUBLISH` |

### The calendar invitation

Every email that confirms a person's part in an event carries a personal invitation (`generateEventInvitation()` in `app/src/lib/ical/invitation.ts`), so that Gmail, Outlook and other clients show it as an invitation to accept or add, not as a link or an attachment to open:

- **Message shape.** The invitation travels as nodemailer's `icalEvent`: a `text/calendar; charset=utf-8; method=REQUEST` part inside the `multipart/alternative` next to the text and HTML bodies, and an `invite.ics` attachment for clients that do not read that part (`mailOptions()` in `app/src/lib/email/send.ts`).
- **`METHOD:REQUEST`**, with `ORGANIZER` set to the platform address (`calendarOrganizerEmail()`, `SMTP_FROM`, the same address as the sender) and the organizing body's name, and a single `ATTENDEE`: the recipient, with `RSVP=FALSE`. The platform reads no replies, and Outlook then does not offer to send one to a mailbox that does not answer.
- **The personal join link** is in `URL` and at the top of `DESCRIPTION`, followed by the event description as plain text and the event page. Registrants get the unsigned room link, `/live?token=…`, as in the add-to-calendar links ([The signed personal link](#the-signed-personal-link)), and it is also their `LOCATION`. Moderators and speakers get the room link with their token and the personal-link warning; their `LOCATION` is the public event page, because the token is a durable credential and calendar reminders show the location on screen, also during a screen share.
- **No personal data beyond the recipient's**: their address and their link. `CLASS:PRIVATE` asks calendars that are shared with others to show the slot as busy without the details.
- **`UID`**: `<event id>.<seat>.<HMAC>@<portal host>`, where the seat is `registration`, `primary` or `grant`, and the HMAC (keyed with `APP_SECRET`) covers the event, the seat and the lowercased address (`invitationUid()`). It is the same in every email to that person for that event, so a reminder, a date-change notice or a resent invitation updates the entry already in the calendar. It reveals neither the address nor a value shared across events, and a person who is both a registrant and a speaker keeps two separate entries, each with its own link.
- **`SEQUENCE`**: the seconds from 2024-01-01 UTC to the event's last update (`Event.updatedAt`, `icsSequence()`), which grows with every change of the event, dates included.
- **The outbox stores the invitation encrypted** ([What a row holds](#what-a-row-holds)). A failure to build it is logged with the error's name only, and the email goes out without it.

Replies are not processed: accepting or declining in a calendar client changes nothing on the platform ([Roadmap](../ROADMAP.md)).

### Updates and resending

When the start or end time of a `PUBLISHED` event changes, registrants receive the date-change notice and the people who run the event receive their updated invitation through the same module (`sendStaffCalendarUpdates()`), in the language of the administration page that made the change. Like the notice, it is queued after the response and a failure does not fail the save. A date change while the event is `PROVISIONING`, `IDLE` or `LIVE` sends neither.

When an administrator corrects a registrant's address (`PATCH /api/admin/events/<id>/registrations/<regId>`), the emails still queued for that registration go to the new address without their calendar invitation, which names the old one; the next email carries the invitation for the new address.

Invitations reach only the people who receive one of the emails above after the feature is deployed. Their `UID` differs from the one of the public download and of the calendar files that earlier versions attached (`<event id>@<portal host>`): an entry imported from one of those stays beside the invitation and is not updated by it. For an event whose people registered earlier, or after a change that calendars must receive, an administrator can send every person their invitation again (`app/src/lib/email/calendar-invite.ts`):

- `GET /api/admin/events/<id>/calendar-invites` is a dry run: it counts registrants, active named grants with an address and the primary contact, and sends nothing.
- `POST /api/admin/events/<id>/calendar-invites` with `{ "confirm": "<event slug>" }` queues the emails; any other body answers `422`. Draft, `ENDED` and `ARCHIVED` events, and events whose end time has passed, answer `409`. The answer counts the queued, already queued and failed messages, and the action is written to the audit log (`EVENT_CALENDAR_INVITES_SEND`).
- Each person receives the invitation once: the outbox key holds the event, its start and end, the seat and an HMAC of the address and, for moderators and speakers, of the token, so repeating the request queues nothing more, while a change of the time, a corrected address or a renewed primary token allows a new send. The key does not use the `SEQUENCE`, which also grows with the status changes of the event's lifecycle. The update after a date change has no key: it is sent once per change, also when the event moves back to a time it had before. Registrants receive it in their registration language; moderators and speakers in the language of the administration page that made the request.
- Both routes are for administrators only. With the default schedule the outbox sends about 50 messages a minute ([Throughput and timing](#throughput-and-timing)).

### The public download

The download is the same for everyone and carries neither a recipient nor a personal link (`generateEventICal()` in `app/src/lib/ical/generate.ts`, built on `ical-generator`):

- `METHOD:PUBLISH`: calendar clients add the event without asking for a reply.
- `SUMMARY`: the event title in the page language; `DESCRIPTION`: the event description as plain text; `URL`: the public event page.
- `ORGANIZER`: the platform address (`SMTP_FROM`; an empty value counts as unset and gives the built-in placeholder), named after the event's first organizing body, or else the installation's organization name, or else the site name (`app/src/lib/ical/organizer.ts`); never the moderator.
- `UID`: `<event id>@<portal host>`, the same in every download (`icsUid()`), with the same `SEQUENCE` as the invitations.

### Time zones

The invitation writes start and end as local times of the event's time zone (`DTSTART;TZID=Europe/Rome:20301015T111500`), with a `VTIMEZONE` component that defines that zone (`fusoCalendario()` in `app/src/lib/ical/timezone.ts`). The definition is derived from the runtime's time-zone data: the changes between standard and daylight time in the event's year become two yearly rules, used only if they reproduce exactly every change of the year before and the year after. The invitation falls back to **UTC instants** (`DTSTART:20301015T091500Z`) when the zone is `UTC` or unknown, when its rules are not two yearly changes, or when the start or end is within three hours of a change, where a local time can be ambiguous. Both forms give every client the same instant; the local form also shows the event's own zone.

The public download always writes UTC instants, with no `TZID` and no `VTIMEZONE`. A `TZID` label must never be written without a matching `VTIMEZONE` and a real conversion: labeling a UTC wall-clock time as local time shifts the event by the zone's offset.

### Add-to-calendar links

Confirmation and reminder emails also carry links that open a pre-filled entry in Google Calendar, Outlook on the web and Yahoo Calendar (`app/src/lib/ical/calendar-links.ts`). In those links the entry's location and details hold the **personal join link**, always in its unsigned form ([The signed personal link](#the-signed-personal-link)): following one hands the link to that calendar provider and stores it in the recipient's calendar. The add-to-calendar menu on the public event page uses the same generator with the public event page address instead.

## Sender identity and templates

### Sender name, address and reply-to

`resolveSender()` in `app/src/lib/email/send.ts` resolves the `From` and `Reply-To` of every message at send time:

| Part | Source, in order of precedence | Where it is set |
|---|---|---|
| Display name | `SiteSetting.emailFromName`, then `SMTP_FROM_NAME`, then `SiteSetting.siteName`, then "PA Webinar" | **Sender name** under **Email sender** in the **Features** tab of the **General** settings page, or the deployment environment |
| Address | `SMTP_FROM` only | The deployment environment ([Email delivery (SMTP)](../configuration/email.md)) |
| Reply-To | `SiteSetting.emailReplyTo`, or none | **Reply-to address** under **Email sender** in the **Features** tab of the **General** settings page |

- **The address is not editable from the administration area** on purpose. The relay authorizes a specific sender, and an address typed in by hand would silently break SPF and DKIM alignment instead of rebranding anything.
- **Set a reply-to address.** The sending address is normally a no-reply mailbox, so without **Reply-to address** a registrant's reply reaches nobody.
- **An empty `SMTP_FROM` is not the same as an absent one.** The built-in fallback address applies only when the variable is not set at all. An empty value, which is the placeholder in the chart's `values.yaml`, produces an empty sender address; calendar files, which treat it as unset, name the built-in placeholder address as organizer.
- **If the settings cannot be read** (a database blip), the display name falls back to `SMTP_FROM_NAME`, then to "PA Webinar", no Reply-To is set, and a warning is logged. The send is not blocked.

The display name is passed to the mail library as a structured value, which quotes and encodes it, so no character in a configured name can corrupt the `From` header.

### Editable templates

Administrators can override the text of two emails from **Email templates** (`/admin/settings/email-templates`): **Registration confirmation** (key `confirmation`) and **Event reminder** (key `reminder`). Organizers cannot open this page.

- **Scope.** One override per email and per language (`EmailTemplate`, unique on `key` and `locale`), for the five email languages. Overrides apply to the whole installation, not to single events.
- **Fields.** Subject, main heading, intro paragraph, button label, info note and footer note. The layout, the details table, the calendar links and the labels stay as built in. The lists are `OVERRIDABLE_FIELDS` and `ALLOWED_PLACEHOLDERS` in `app/src/lib/email/resolve-template.ts`.
- **Placeholders.** `{{eventTitle}}`, `{{eventDate}}`, `{{eventTime}}`, `{{eventDuration}}`, `{{joinUrl}}`, `{{eventPageUrl}}`, `{{siteName}}` and `{{offsetMinutes}}` are replaced at send time. Unknown placeholders are left as typed. `{{offsetMinutes}}` and `{{siteName}}` have a value only in reminders; in a confirmation both render empty (for `{{siteName}}`, see [Known gaps](#known-gaps)).
- **One text for every offset.** A reminder override applies to every reminder of every event, whatever its offset. The built-in subject and intro adapt ("starts tomorrow", "starts in 1 hour"); an override does so only through `{{offsetMinutes}}`, which is a number of minutes.
- **Empty means default.** A field left empty, or cleared, uses the built-in text. A built-in text therefore cannot be blanked, only replaced. **Reset to default** deletes the override.
- **Plain text only.** The heading, intro, info note and footer note are HTML-escaped when inserted. The button label is inserted as is, so it must stay plain text, and it should not contain `{{eventTitle}}` ([Known gaps](#known-gaps)).
- **Defaults are visible.** The editor shows the built-in text of every field from `GET /api/admin/email-templates/defaults`, with placeholders in place of real values, except the reminder offset, which is shown for one hour.

The date-change notice, the post-event emails, the recording notice, the staff sign-in email and the data-subject emails have fixed texts in code: `app/src/lib/email/notification.ts`, `app/src/lib/email/post-event-templates.ts`, `app/src/lib/email/staff-login-template.ts` and the two `request` routes under `app/src/app/api/gdpr/`. The confirmation code email, the consent receipt, the deactivation notice and the recording deletion notice take their texts from the message catalogues (`email.confirmationCode`, `email.consentReceipt`, `email.staffDeactivationNotice` and `email.recordingDeletionNotice`; `app/src/lib/email/confirmation-code.ts`, `app/src/lib/email/consent-receipt.ts`, `app/src/lib/auth/staff-inactivity.ts` and `app/src/lib/recording/deletion-notice.ts`).

### What the emails look like

Every email is self-contained HTML with inline styles and a plain-text alternative. None loads web fonts, style sheets or tracking pixels. The only remote resource is the event banner image in confirmations and reminders.

The layout differs by email:

- **Confirmations, reminders, post-event emails, the recording notice and the staff sign-in email** share one layout from `app/src/lib/email/templates.ts`, with a header band above the heading. The band shows the site name in post-event, recording-notice and staff emails; in confirmations and reminders it always reads "PA Webinar" ([Known gaps](#known-gaps)).
- **The date-change notice** has its own layout in `app/src/lib/email/notification.ts`: its header band shows its heading, and its footer always says the email was sent automatically by PA Webinar, whatever the site name is.
- **The data-subject emails** are plain paragraphs with the signed link, with no header or footer.

## Tracing a missing email

For operators. Relay-side causes (authentication, TLS, SPF and DKIM, provider limits) are covered in [Email delivery (SMTP)](../configuration/email.md); symptoms that span several subsystems are in [Troubleshooting](../operations/troubleshooting.md).

```mermaid
flowchart TD
    START(["An expected email<br/>did not arrive"]):::neutral --> ROW{"Its row in<br/>email_outbox?"}:::primary
    ROW -- "no row" --> PROD["Never queued<br/>check the trigger<br/>and the app log"]:::red
    ROW -- "PENDING, attempts 0,<br/>recent created_at" --> WAIT["Normal wait<br/>or backlog<br/>a later run sends it"]:::neutral
    ROW -- "PENDING, attempts 0,<br/>old created_at" --> JOB["Job not running<br/>CronJob or Compose<br/>cron service"]:::amber
    ROW -- "PENDING,<br/>attempts above 0" --> RETRY["Relay failing<br/>read last_error,<br/>retry is scheduled"]:::amber
    ROW -- "FAILED" --> GAVE["Gave up<br/>fix last_error,<br/>then re-queue"]:::red
    ROW -- "SENT" --> OK["Relay accepted it<br/>spam filter, SPF, DKIM,<br/>relay logs"]:::green

    classDef neutral fill:#EEF1F4,stroke:#5C6F82,color:#17324D
    classDef primary fill:#E6F0FA,stroke:#0066CC,color:#17324D
    classDef green fill:#E5F3EE,stroke:#008055,color:#17324D
    classDef amber fill:#FDF1E3,stroke:#CC7A00,color:#17324D
    classDef red fill:#FBE9EC,stroke:#D1344C,color:#17324D
```

**1. Find the row.** The recipient column is encrypted, so search by `metadata` or `subject`:

```sql
-- State of the queue
SELECT status, count(*) AS messages, min(next_attempt_at) AS oldest_next_attempt
FROM email_outbox
GROUP BY status;

-- Everything queued for one registration
SELECT id, metadata->>'kind' AS kind, status, attempts, created_at, sent_at, last_error
FROM email_outbox
WHERE metadata->>'registrationId' = '<registration-id>'
ORDER BY created_at;

-- Recent failures and retries
SELECT id, metadata->>'kind' AS kind, subject, attempts, next_attempt_at, last_error
FROM email_outbox
WHERE status = 'FAILED' OR (status = 'PENDING' AND attempts > 0)
ORDER BY updated_at DESC
LIMIT 20;
```

**2. Read what the row says.**

- **No row:** the producer never queued the message. Check its trigger in the [catalog](#emails-the-platform-sends): a draft event gets no reminders, a date change on an event that is not `PUBLISHED` notifies nobody, while registration is by invitation only an address that is not on the invitation list gets no confirmation, the post-event follow-up needs its option on and a recently ended event ([After the event](#after-the-event)), the recording notice needs its option on, a visible event page and registrations not yet deleted ([Recording notice](#recording-notice)), and the data-subject and staff forms stop queuing, without saying so, once their per-address rate limits are reached ([Security architecture](security.md)). Queuing errors are logged by the application with an `[email]`, `[cron/reminders]`, `[post-event-finalize]` or `[recording-notify]` prefix.
- **`PENDING` with `attempts` at 0 and a recent `created_at`:** the row is waiting for the next run, or behind a large mailing ([Throughput and timing](#throughput-and-timing)).
- **`PENDING` with `attempts` at 0 and an old `created_at`:** nothing is draining the queue. Check the job:

  ```bash
  # Helm (release and namespace pa-webinar)
  kubectl -n pa-webinar get cronjob pa-webinar-email-outbox
  kubectl -n pa-webinar get jobs --sort-by=.metadata.creationTimestamp | grep email-outbox

  # Docker Compose
  docker compose logs cron
  ```

- **`PENDING` with `attempts` above 0:** the relay refuses the message or cannot be reached. `last_error` holds the relay's answer, and `next_attempt_at` says when the next try is due. With the chart's NetworkPolicy enabled, egress to the relay is open only on `networkPolicy.egress.smtpPort` (587 by default) unless `networkPolicy.egress.allowImplicitTlsSmtp` also opens 465 ([Deploying with Helm](../DEPLOYMENT.md)).
- **`FAILED`:** all six attempts are used. Fix the cause shown in `last_error`, then put the row back in the queue; the next run sends it:

  ```sql
  UPDATE email_outbox
  SET status = 'PENDING', attempts = 0, next_attempt_at = now()
  WHERE id = '<row-id>';
  ```

- **`SENT`:** the relay accepted the message. What happens next is outside the platform: spam filtering, SPF and DKIM alignment of `SMTP_FROM`, and the relay's own logs.

**3. Run the job by hand** to see its summary without waiting for the schedule:

```bash
# Helm: start a one-off Job from the CronJob, then read its output
kubectl -n pa-webinar create job email-outbox-manual --from=cronjob/pa-webinar-email-outbox
kubectl -n pa-webinar logs job/email-outbox-manual

# From the Compose host, with the key
curl -fsS -H "x-api-key: $CRON_API_KEY" http://localhost:3000/api/cron/email-outbox
# {"ok":true,"processed":3,"sent":3,"retried":0,"failed":0}
```

Through the public host the route answers `404`: call it on the portal's
internal address, as the job does ([Machine routes](api.md)).

In the chart, each Job's log is that JSON summary. The Compose `cron` service discards the body and logs only `[cron] email-outbox ok` or a failure line.

Two things do **not** prove that email works:

- the SMTP entry on the status page (**System status**, `/status`) and on the infrastructure page (`/admin/infrastructure`) turns healthy as soon as `SMTP_HOST` is set: `/api/status` and `/api/status/infrastructure` never contact the relay;
- a successful job run. The route answers `200` even when every message in the batch failed, and reports the failures only in the `retried` and `failed` counts, so the Job succeeds while the relay refuses mail.

No built-in metric or alert covers the outbox; alerting on it is an open roadmap item ([Roadmap](../ROADMAP.md#installation-and-operations)). [Monitoring and health](../operations/monitoring.md#what-the-rules-do-not-cover) gives a custom rule that fires when the job stops succeeding. It catches a stopped job, not a refusing relay, which only `last_error` and `attempts` show.

On a local stack, every message is captured by Mailpit instead of being delivered; see [Local development](../DEVELOPMENT.md).

## Known gaps

| Gap | Effect | Tracked in |
|---|---|---|
| **Texts promise emails that are not sent.** The event wizard says that invited guests each get "a personal join link". | Invited guests receive nothing until they register; staff must send them the event page. | Not yet tracked |
| **Confirmations and reminders ignore the site name in their header.** No caller passes the site name to these two templates. | The header band always reads "PA Webinar", and `{{siteName}}` renders empty in confirmation overrides (it works in reminder overrides). | Not yet tracked |
| **The date-change notice always names PA Webinar.** Its footer text is fixed in `app/src/lib/email/notification.ts`. | A white-labeled installation still tells registrants that the email was sent automatically by PA Webinar. | Not yet tracked |
| **The button label of the confirmation and reminder is not escaped.** `ctaButton()` in `app/src/lib/email/templates.ts` inserts it into the HTML as is. | An override, or an event title placed in it through `{{eventTitle}}`, can add markup to the email. | Not yet tracked |
| **Rescheduling does not reset reminders.** | After a postponement, reminders already sent are not sent again for the new date ([When a reminder goes out](#when-a-reminder-goes-out)). | Not yet tracked |
| **The post-event thank-you does not check page visibility.** | With **Event page visible after end** off, or its end date already passed, registrants receive a link that answers 404. | Not yet tracked |
| **Emails in five languages.** | Registrants in any other interface language receive English text. | [Roadmap: known limitations](../ROADMAP.md#known-limitations-of-shipped-features) |
| **Outbox throughput is fixed.** | At about 50 messages a minute, large mailings drain slowly and short-offset reminders can arrive late ([Throughput and timing](#throughput-and-timing)). | Not yet tracked |
| **Nothing watches the queue.** No built-in metric or alert covers the outbox, and the job succeeds even when the relay refuses every message. | A custom rule on the CronJob's last success catches a stopped job ([Monitoring and health](../operations/monitoring.md#what-the-rules-do-not-cover)). A failing relay shows only in `last_error` and `attempts`, and is otherwise noticed when people complain. | [Roadmap: noticing when something breaks](../ROADMAP.md#installation-and-operations) |

## Where the code lives

| Concern | File |
|---|---|
| Queue, encryption, retry schedule | `app/src/lib/email/outbox.ts` |
| Transport, sender resolution | `app/src/lib/email/send.ts` |
| Draining the queue | `app/src/app/api/cron/email-outbox/route.ts` |
| Reminders, post-event run and recording notice | `app/src/app/api/cron/reminders/route.ts`, `app/src/lib/events/post-event-finalize.ts`, `app/src/lib/events/recording-notify.ts` |
| Confirmation | `app/src/lib/email/confirmation.ts` |
| Moderator and speaker links | `app/src/lib/email/moderator-link.ts` |
| Which reminder is current | `app/src/lib/email/reminder-plan.ts` |
| Address-book opt-out link in emails | `app/src/lib/persons/opt-out-link.ts` |
| Stopped invitations | `app/src/lib/persons/inviti-fermati.ts` |
| Personal join link and invitation-only registration | `app/src/lib/events/registration-link.ts`, `app/src/lib/events/registration-access.ts` |
| Date-change notice | `app/src/lib/email/notification.ts` |
| Built-in texts and layouts | `app/src/lib/email/templates.ts` (layout, confirmation, reminder), `post-event-templates.ts` and `staff-login-template.ts` beside it |
| Template overrides | `app/src/lib/email/resolve-template.ts`, `app/src/app/api/admin/email-templates/` |
| Email languages | `app/src/lib/email/lingua.ts` |
| Calendar files, invitations and links | `app/src/lib/ical/` |
| Resending the calendar invitations | `app/src/lib/email/calendar-invite.ts`, `app/src/app/api/admin/events/[id]/calendar-invites/route.ts` |
| Staff sign-in email | `app/src/lib/auth/staff-login.ts` |
| Deactivation notice of an inactive staff account | `app/src/lib/auth/staff-inactivity.ts` |
| Notice before a recording is deleted | `app/src/lib/recording/deletion-notice.ts` |
| Data model (`EmailOutbox`, `EmailTemplate`, `EventReminder`, `ReminderSent`) | `app/prisma/schema.prisma`; see [Data model](data-model.md) |
