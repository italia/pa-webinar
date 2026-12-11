# ADR-024: A second sign-in step for staff, and sessions that can be closed

**Status:** Accepted

**Extends:** [ADR-009](009-admin-session.md) (the instance key and the session cookie),
[ADR-014](014-organizer-role.md) and [ADR-015](015-named-administrators.md) (staff accounts)

## Context

Staff sign in with a one-time link sent by email ([ADR-014](014-organizer-role.md)), and
administrators also with the instance key ([ADR-015](015-named-administrators.md)). Three gaps were
left:

- **The mailbox was the only factor.** Whoever reads a staff member's email, or intercepts a link
  before it is used, gets the session, including the powers of an administrator over every event
  and the address book.
- **A session could not be closed from outside.** Deactivating an account or demoting it took effect
  on the next request, but nothing could end the sessions of an account that stays active: after a
  lost laptop, or once a person is promoted and must from then on sign in with more care.
- **A key session outlived the key.** The key was checked only at sign-in, and the refresh kept the
  session sliding, so changing `ADMIN_API_KEY` did not end the sessions already opened with it.

## Decision

### A second step after the link

After the link, an account may need a code from an authenticator app (TOTP, RFC 6238: SHA-1, six
digits, 30-second steps, one step of tolerance either side). It is **required for every
administrator** and **optional for organizers**, who turn it on and off from **Account security**
(`/admin/account`). An administrator who has none sets it up at the first sign-in, between the link
and the area.

- **The link opens only the pending step.** For who needs a code, `POST /api/staff/login-link/verify`
  answers `next: "code"` or `next: "setup"` and sets a pending cookie (`staff_mfa_pending`, a JWT of
  10 minutes with the account and its session version, and no role). The session cookie is set only
  by `POST /api/staff/mfa/verify` with a valid code, or by the confirmation of the setup.
- **A code is used once.** The step a code matched is stored with a conditional update, and a code of
  that step or an earlier one is refused, also when two requests race.
- **Recovery codes.** Ten codes of 80 random bits each, shown once when the setup is confirmed and
  stored as SHA-256. Each opens once and is removed by the same statement that checks it. A person
  replaces them with a current code from the app.
- **Storage.** The TOTP secret is stored encrypted with the PII key, as the other personal fields.
- **Losing the app.** Another administrator resets the second step of the account
  (`POST /api/admin/organizers/{id}/mfa-reset`, never on oneself). An administrator then sets it up
  again at the next sign-in.
- **Limits and audit.** Codes are limited per address and per account (five a minute). A wrong code
  is recorded (`STAFF_MFA_FAILED`); so are the setup, a person turning it off, a reset and new
  recovery codes. The sign-in row (`STAFF_LOGIN`) is written when the session opens, and says which
  second step was used.

No library is added: TOTP is HMAC-SHA1 over a counter, built on `node:crypto` and tested against the
RFC vectors. The setup page shows the key and an `otpauth://` link; no QR code is drawn, because
that would need a new dependency for a code that can be typed.

### Sessions carry a version and their second step

An account session carries `sv`, the account's session version, and `mfa`, whether the sign-in passed
the second step. `getStaffSession` re-reads the account on every request, as before, and now also
refuses a session whose version is not the account's, and the session of an account that needs a
second step when `mfa` is not set. The version is raised by a deactivation, a change of role, a reset
of the second step and an organizer turning it off. Every session opened before closes on its next
request. The refresh signs again exactly what it verified, both values and the role, without reading
the account a second time: a change that lands during the refresh is not carried into the new token.

Turning the second step on closes, through `mfa`, the sessions the account had opened without it. The
session in use continues, re-signed with the step passed.

### The instance-key session is bound to the key

A session opened with the instance key lasts **8 hours from sign-in and is never renewed**:
`POST /api/admin/refresh` answers `renewed: false` and sets nothing. Its token carries a fingerprint
of the key (`kf`, an HMAC of the key keyed with `APP_SECRET`), and `getStaffSession` accepts it only
while it matches the configured key. Changing `ADMIN_API_KEY`, or removing it, closes every key
session on its next request.

The key gets no second step. It is a credential held by the operator for first access, emergencies
and automation; it is protected by its length, the sign-in limits and the audit of failed attempts.

## Consequences

- A stolen sign-in link no longer opens an administrator's session, nor that of an organizer who
  turned the second step on.
- Every administrator needs an authenticator app on a phone. Installations that upgrade see each
  administrator set it up at the first sign-in after the upgrade. Sessions already open when the
  upgrade lands carry no version and no second step: those of administrators close on the next
  request, those of organizers continue.
- Automation that kept a key session alive by refreshing it must sign in again at least every
  8 hours.
- A person who loses both the app and the recovery codes depends on another administrator. An
  installation with a single administrator falls back on the instance key to reset it.
- The middleware still checks only the token's signature and role: it lets a page render, and the
  page and every API call decide from `getStaffSession`.

## Known limitations

- A session is closed on its next request, not at once: a copy of the cookie stays usable until the
  account's version changes or the token expires, as before for other kinds of session.
- The code limits live in the memory of each replica, like every limit of the application.
