# Incident response

This page is for the IT staff of an installation and for whoever is
responsible for its security. It describes what PA Webinar gives you to
detect an incident, contain it, keep the evidence and recover, and the
playbooks for the incidents specific to the platform. The administration's
own procedure, contacts and deadlines come first: this page fills in the
platform's part of them.

## In short

1. **Detect**: alerts, status pages, the installation check, audit logs and
   reports from people.
2. **Rate the severity**: it decides who is called and how fast.
3. **Contain** with the platform's switches: deactivate an account, rotate a
   key, withdraw an approval, stop the AI pipeline.
4. **Keep the evidence** before a restart or a rotation erases it.
5. **Notify** within the deadlines that apply to your administration.
6. **Review** what happened, and update your risk register.

## Detection

| Source | What it shows | Where |
|---|---|---|
| Alert rules | The portal down or slow, failed scheduled jobs, email that cannot be sent, storage errors, a stuck or failing AI queue | [Monitoring and health](monitoring.md) |
| Status pages and probes | Which component is unhealthy now | [Monitoring and health](monitoring.md) |
| `scripts/verify-install.sh` | Configuration drift: keys, certificates, HSTS, suspended jobs, orphan recordings | [Checklists](../install/checklists.md) |
| Staff audit log (`AdminAuditLog`) | Sign-ins (`STAFF_LOGIN` for accounts, `ADMIN_LOGIN` with the instance key), the second step, and the staff's changes, with the account, the client address and the user agent. Reads are mostly not recorded: downloading the registrations or the feedback as CSV leaves no row | [Audit trails](../GDPR.md#audit-trails) |
| GDPR audit log (`GdprAuditLog`) | Exports of consents and of a person's data, deletions and consent changes per event, without personal data and without the staff account; the rows of an event go with it | [Audit trails](../GDPR.md#audit-trails) |
| Scanners and advisories | Known vulnerabilities in the dependencies and images of a release | [Security policy](../../SECURITY.md) |
| People | A participant who sees someone else's data, an organizer who did not do what the log says | Your service desk |

The portal's own logs carry no client address ([Logs and external
resources](../GDPR.md#logs-and-external-resources)). The ingress controller's
logs do: they are the operator's, with the retention the operator gives them.

## Severity

| Level | Examples | First response |
|---|---|---|
| Critical | Personal data read by someone not entitled to it; a database copy or backup out of control together with `PII_ENCRYPTION_KEY`; an administrator account or the instance key used by someone else; `APP_SECRET` exposed; `CRON_API_KEY` exposed where its holder can reach the internal routes, which hand out transcripts and names: from inside the cluster, or from anywhere when `ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST` is on or the proxy sets no `X-Real-IP` ([Service-to-service trust](../architecture/security.md#service-to-service-trust)) | At once, whatever the hour. Start the notification clock ([Notification](#notification)) |
| High | A machine key exposed (`CRON_API_KEY`, `METRICS_API_KEY`, a webhook secret) when the internal routes cannot be reached by its holder; an organizer account taken over; an AI output with wrong or harmful content made public | The same working day |
| Medium | The platform unavailable during an event; backups failing; the AI pipeline stuck | Within the event, or the next working day |
| Low | A warning of the installation check; a failed job that the next run fixes | Routine work |

A Critical or High incident that may involve personal data goes to the
data protection officer as soon as it is rated.

## Containment

The platform's switches, and what each one stops:

| Switch | Effect | Where |
|---|---|---|
| **Deactivate** a staff account | Its sessions close on the next request, its unused sign-in links are deleted, the primary moderator link of every event it owns is rotated | **Staff accounts** ([Managing staff accounts](../architecture/identity-and-access.md#managing-staff-accounts)) |
| **Reset second step** | Clears the account's authenticator and closes its sessions | **Staff accounts** ([The second step](../architecture/identity-and-access.md#the-second-step)) |
| **Regenerate** a moderator link | The old primary link stops working | The event's **Moderator links** |
| A new value for a key | What the key opened is closed to the old value; what else breaks depends on the key | [Secrets rotation](../install/checklists.md#secrets-rotation) |
| **Withdraw approval** of an AI output | With **AI outputs require approval** on, the public sees no version of it until a person approves one. With it off, withdrawing changes nothing for the public: unpublish instead. Turning approval on at that moment takes every unapproved AI output of every event off the public pages until someone approves it | The recording's **Overview** ([Human review](../POSTPROD.md#human-review)) |
| **Post-event pipeline active** off (`aiPipelineEnabled`) | No new AI job starts; the public transcript, subtitle and dubbed-audio endpoints answer 404, except a transcript built from live captions, which stays until it is unpublished or, with approval required, its approval withdrawn | The settings' **Post-event AI pipeline** tab ([Runtime settings](../configuration/runtime-settings.md)) |
| Stop publishing the video or the transcript | The event's outputs leave the public page | The event's publication settings ([Public experience](../POSTPROD.md#public-experience)) |
| Hide the AI event report | The report leaves the event page. It has its own switch: neither the approval of AI outputs nor **Post-event pipeline active** reaches it | **Show the report on the event page** in the event's **After the event** tab ([The event report](../POSTPROD.md#the-event-report)) |
| `networkPolicy.enabled` | Restricts what the portal and the jobs can reach and be reached from | [NetworkPolicy](../DEPLOYMENT.md#networkpolicy) |

## Playbooks

### A key is exposed

1. Find the key in the [Secrets map](../CONFIGURATION.md#secrets-map): what
   it opens, and who else holds it.
2. Keep the evidence of its use: the ingress logs and the staff audit log
   since the moment it may have leaked ([Keeping the evidence](#keeping-the-evidence)).
3. Give it a new value as [Secrets rotation](../install/checklists.md#secrets-rotation)
   says, in the same rollout for the portal and every holder. The Jitsi
   credentials drop everyone in a room: change them outside events.
4. Two keys need more than a new value on an installation that holds data:
   - `PII_ENCRYPTION_KEY`, the key of the personal data at rest, is rotated
     in phases ([Rotating the personal-data key](../install/checklists.md#rotating-the-personal-data-key)).
     The rotation protects what is written afterwards: every copy of the
     database that may have been reached is readable with the old key, so
     treat those copies as exposed, and contain access to the database and
     its backups.
   - `APP_SECRET`, which signs sessions and emailed links and keys the stored
     email hashes. With it, a session cookie can be forged for any account
     whose identifier is known, with the second step marked as passed, and
     no rotation closes that today ([Known gaps](../architecture/security.md#known-gaps)).
     A forged session never signs in, so it leaves no `STAFF_LOGIN` row:
     look instead for staff changes in the audit log, and requests to the
     administration area in the ingress logs, that nobody made. Restrict who
     can reach the administration area and raise it with the project. The
     key also keys pseudonymous identifiers: the stored email hashes, and
     the chat identifiers of guests, made from their client IP address and
     name. With the key and a copy of the database they can be linked back
     to people by trying email addresses, or the whole IPv4 address space,
     so the data protection officer assesses the leak as a possible personal
     data breach.
5. If the key was committed to a repository, rotating it is the fix: removing
   it from the history does not unpublish it.

### A staff account is taken over

1. **Deactivate** the account. If it may have been an administrator,
   consider whether the instance key (`ADMIN_API_KEY`) was within its reach,
   and rotate it.
2. Read the staff audit log for that account since the suspected moment:
   sign-ins and their addresses, role changes, approvals, publications and
   emails sent. Exports of consents appear as `DATA_EXPORTED` in the event's
   GDPR audit log, without the account. Downloads of the registrations or of
   the feedback leave no row in either log, and the ingress logs do not name
   the account: look there for requests to `/api/admin/` with `format=csv`
   from the client addresses and user agents of the account's `STAFF_LOGIN`
   rows, and from addresses the account never used: a stolen session cookie
   never signs in, so its holder has no `STAFF_LOGIN` row. The audit log
   keeps addresses and user agents only for
   `AUDIT_LOG_PERSONAL_DATA_RETENTION_DAYS` (90 by default).
3. Undo what the account set up that outlives it. Deactivation changes the
   primary moderator link of its events, not the named grants, and the
   holder of a primary link can read the links of every named grant of that
   event: revoke and reissue every named grant of the account's events (the
   event's **People** tab), not only the ones it added. An administrator account may
   also have created or invited staff accounts, and changed the site settings
   (`SITE_SETTINGS_UPDATE`), such as the approval of AI outputs or the custom
   home page: check both.
4. Secure the person's mailbox before a new sign-in link goes to it: the link
   is the first factor.
5. **Reset second step**, then **Reactivate** the account and send a new
   sign-in link. The rotated moderator links stay rotated: send the new ones
   to whoever needs them.
6. If personal data was exported, the incident is Critical ([Notification](#notification)).

### The AI pipeline publishes wrong or harmful content

1. **Withdraw approval** of the output, or unpublish the event's video or
   transcript. While an output waits for approval, the public sees no
   version of it, but only with **AI outputs require approval** on: with it
   off, unpublish. The AI event report is not under approval: hide it with
   its own switch.
2. If the cause can repeat (a model, a glossary entry, a prompt), turn
   **Post-event pipeline active** off until it is understood.
3. Correct the output in the transcript or summary editor and approve it
   again, or run it again. A person's sentences that must go use the
   [removal from a recording](../POSTPROD.md#removal-from-a-recording).
4. Tell the people concerned where the wrong text was public, and for how
   long.
5. Read the [Quality indicators](../POSTPROD.md#quality-indicators) of the
   period: a single output, or a drift of the pipeline.

### The platform is down during an event

Follow [Troubleshooting](troubleshooting.md) for the symptom. People already
in the conference stay connected while the portal is down, but nobody new
can enter, because the portal issues the conference token: say in the
event's other channels where to wait.

## Keeping the evidence

Collect before you restart, roll back or rotate:

- **Pod logs.** `kubectl logs` of the portal, the jobs and the ingress
  controller, with `--previous` for a restarted container. Kubernetes keeps a
  container's log only while the pod exists, and finished Jobs are deleted
  after their time to live.
- **Kubernetes events.** `kubectl get events -A`: they are kept for about an
  hour.
- **Audit logs.** The staff audit log keeps client address and user agent
  for 90 days and its rows for 365 days
  (`AUDIT_LOG_PERSONAL_DATA_RETENTION_DAYS`, `AUDIT_LOG_RETENTION_DAYS`): copy
  the rows of the incident before those limits pass.
- **A backup** of the moment, with `scripts/backup.sh`
  ([Take a backup](upgrades.md#take-a-backup)), if the state itself is
  evidence.
- **A timeline**: when each thing was seen, by whom, what was done.

Evidence holds personal data: keep it under the same protections as the
database, readable by the people who handle the incident, and delete it
when the incident is closed and no obligation keeps it.

## Notification

This is a reminder of the general rules, not legal advice: the data
protection officer and the administration's security function decide what
applies.

- **Personal data breach** (GDPR, Articles 33 and 34): the controller, the
  administration, notifies the supervisory authority within 72 hours of
  becoming aware of it, unless it is unlikely to result in a risk to people;
  and tells the people concerned when the risk is high.
- **Significant incident** of an entity in scope of NIS2: an early warning
  within 24 hours, a notification within 72 hours and a final report within
  a month, to the national CSIRT (in Italy, CSIRT Italia at ACN).
- **A vulnerability of PA Webinar itself**: report it to the project as
  [Security policy](../../SECURITY.md) says, so that other installations get
  the fix.

The functions of the AI pipeline are not high-risk systems under the AI Act
([AI compliance profile](../privacy/ai-compliance.md)), so its serious-incident
reporting does not apply to them as the platform ships.

## After the incident

- Within two weeks, a review with whoever took part: the timeline, the
  cause, what detected it and how late, what worked and what was missing.
- Each action from it gets an owner and a date.
- Update the administration's risk register. The platform's own register is
  in [Security architecture](../architecture/security.md#known-gaps): a gap
  of the platform that the incident revealed goes to the project
  ([Security policy](../../SECURITY.md)).
- After a restore, run the [restore drill](../install/checklists.md#restore-drill)
  on the next quiet day, so that the next one is proven.

## Related pages

- [Monitoring and health](monitoring.md)
- [Troubleshooting](troubleshooting.md)
- [Upgrades and rollback](upgrades.md), for backups, restore and the
  recovery objectives
- [Checklists](../install/checklists.md), for secrets rotation and the restore drill
- [Identity, access and tokens](../architecture/identity-and-access.md)
- [Security architecture](../architecture/security.md)
- [Privacy and data protection](../GDPR.md)
- [AI compliance profile](../privacy/ai-compliance.md)
