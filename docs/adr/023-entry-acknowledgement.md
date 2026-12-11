# ADR-023: Entry acknowledgement of privacy notice and terms

**Status:** Accepted

**Builds on:** [ADR-004](004-jitsi-jwt.md), [ADR-010](010-site-settings-singleton.md) and [ADR-020](020-consents-follow-event-format.md)

## Context

A registrant ticks a required box on the registration form: they have read the privacy notice. Everyone else entered the conference without reading or accepting anything: guests on a public event, participants of an instant call, whoever opens a registration link that someone forwarded, and the people who lead the event from a moderator or speaker link. An installation can also publish its own terms and conditions (`SiteSetting.termsAndConditions`), which include, for those who lead or speak, the release for the use of their image and voice. Nothing tied the people who entered to the texts in force when they did.

The site settings already give each of the two texts an integer version, raised by the settings route only when the text changes (`SiteSetting.privacyPolicyVersion`, `termsVersion`, `app/src/lib/settings/document-versions.ts`).

A conference token identifies a seat, not a person ([Seats and people](../architecture/identity-and-access.md#seats-and-people)), and a page can stay open for hours while an administrator changes a text.

## Decision

1. **One required box for every seat without a registration of its own.** The waiting room shows it before **Enter now** to guests, to whoever opens someone else's registration link, to instant-call participants and to every moderator or speaker link, the primary one included. It cites the event's privacy notice, the one the registration form shows, and, where published, the installation's terms. It is never ticked in advance. Its text for hosts adds that the terms include the image release. A registrant on their own link is not asked: the registration form's box cites the same texts, and the registration stores the versions accepted (`Registration.privacyPolicyVersion`, `termsVersion`). Whether the link is the registrant's own is decided by the server from the registration cookie: when it expires while the page is open, the token route refuses the entry without the box and the page reloads with the link's token in the address, so that the server draws it as someone else's link, without the registration's name, nickname and consents.
2. **The box is a condition of entry, not a consent.** It is not withdrawn and it does not gate any processing: the recording and transcription consents stay optional and separate ([ADR-020](020-consents-follow-event-format.md)).
3. **The server enforces it on the token, and the registration keeps what the form showed.** The registration form sends the versions it showed, and the route refuses them with `422` if a text changed while the form was open. The waiting room sends the versions it showed (`entryAcknowledgement`) with every token request of the visit, reconnections included. `POST /api/events/{slug}/jitsi/token` refuses a seat without a registration of its own that does not carry the versions in force with `428` `ENTRY_ACKNOWLEDGEMENT_REQUIRED` and those versions, after its existing refusals. Before refusing, it reads the settings row again, because the settings are cached per process. The waiting room says the texts changed and asks again. A seat already in the room keeps its place; the next entry asks.
4. **One proof per seat, without a name.** `EntryAcknowledgement` stores the event, the seat, the versions, the time and the page language, and for hosts their grant or staff account and the keyed fingerprint of their address, as the room consent proofs do. Writing it is best effort: the request itself carried the acceptance, and a failed write must not keep anyone out of a running event. The proofs go with the event's personal data at retention and with an erasure request for the address; the export lists them.

## Consequences

- Every way into the conference now has a record of the texts accepted: the registration for registrants, the proof for everyone else.
- A change of the privacy notice or of the terms asks the box again of everyone who enters without a registration of their own, including people who reconnect after the change.
- Scripts and harnesses that request conference tokens for guests or hosts send `entryAcknowledgement` (`scripts/verify-jitsi-roles.sh` reads the versions from `GET /api/admin/settings`).
- The Jitsi token does not change: the box is not an identity and carries no personal data ([ADR-004](004-jitsi-jwt.md)).

## Known limitations

- The versions are those of the installation's privacy page and terms. An event with a notice of its own (its text, a privacy template or a link) shows that notice in the box and on the registration form, and that notice has no version: the proof dates the acceptance instead.
- Pages opened before the upgrade that introduces the box do not send it: a seat without a registration of its own that reconnects after the upgrade is refused until the page is reloaded ([Pick an upgrade window](../operations/upgrades.md#pick-an-upgrade-window)).
- A registrant who opens their own link is not asked again after a change of the texts: the versions on the registration say which texts they accepted, and the controller decides whether a change needs a new acceptance from registrants.
