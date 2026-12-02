# Review guidelines

This file tells a reviewer what to look for in a change to PA Webinar, how to rate a finding, and what to leave alone. It applies to every review: a pull request, a commit on `dev`, or a periodic review of everything merged since the last one.

It adds to the project rules and does not repeat them. The process is in [Code review](docs/development/methodology.md#code-review), the conventions in [Extending PA Webinar](docs/development/extending.md#code-conventions), and the author's checklist in [CONTRIBUTING.md](CONTRIBUTING.md#pull-request-checklist).

## How to review

- Review the diff and the code around it: the callers of what changed, the paths through it, the tests and the documentation that describe it.
- Report a finding only when you can show the failure: the input or state, the path through the code, and the wrong result. A suspicion you cannot show is a question for the author, and is labeled as one.
- Check each finding against the current code before you report it. Do not report what a guard test, lint or the type check already rejects, provided those gates ran on the change. When they did not run, the missing run is the finding.
- Give the file and line, the failure in one or two sentences, and the smallest fix you would accept.

## Severity

Every confirmed finding is settled: fixed, or accepted on purpose with the reason written in the commit body or the pull request. For a commit on `dev` that happens before the commit, for a pull request before the merge. A finding from a periodic review of merged work becomes a fix or a written acceptance before the next release. The severity says how much reason an acceptance needs.

**Important** findings block the commit or the merge until they are fixed or a maintainer accepts them in writing:

- A regression in a path that worked before the change: a caller, a reader of a renamed field, or a role (guest, registrant, speaker, moderator, organizer, administrator) that no longer passes a guard or now passes one it should not. See [Regression discipline](docs/development/methodology.md#regression-discipline).
- A shared contract or a default changed without its consumers: a response shape, an enum value, a token rule, an i18n key used elsewhere, a default in `values.yaml`, `schema.prisma` or the site settings.
- Anything under [Security](#security) or [Personal data](#personal-data) below.
- A migration that is not additive, or an edit to a migration that is already merged. Dropping what no release that an installation may upgrade from, or roll back to, still reads is accepted when the change says which release stopped reading it ([Migrations](docs/architecture/data-model.md#migrations)).
- A behavior change with no test that would fail without it, where a test is possible.
- A coverage threshold lowered in `app/vitest.config.ts`, or a test deleted, skipped or weakened to make a change pass.

**Minor** findings are fixed or accepted by the author with a one-line reason: a missed convention with no user-visible effect, duplicated logic, a missing documentation update on the owner page.

**Nits** are style and naming. Report at most five per review, and none that Prettier or lint would settle.

## Tests and gates

Review does not replace the gates, and the gates do not replace review.

- The change passes `npm run lint --workspace=app`, `npx tsc --noEmit --project app/tsconfig.json` and `npm run test --workspace=app`, plus the checks for each area it touches ([Local gates before every commit](docs/development/methodology.md#local-gates-before-every-commit)). When you can run them, run them. When you cannot, check that the author says which ones ran and which were skipped, with the reason.
- Before a change is pushed, to `dev` as much as to a branch with a pull request, the commands in [CI parity before every push](docs/development/methodology.md#ci-parity-before-every-push) pass as well, including the coverage run. A job whose area the change does not touch may be skipped when the commit body or the pull request says so ([Declaring what you skipped](docs/development/methodology.md#declaring-what-you-skipped)).
- New logic has tests, of the kind listed in [Tests expected per kind of change](docs/development/extending.md#tests-expected-per-kind-of-change). A test that asserts nothing about the new behavior does not count.
- A green run proves only that what was tested still works. Read what the tests do not cover.

## Always check

- **Route handlers** are wrapped in `withErrorHandling`. The exceptions are the routes listed in [Routes outside the wrapper](docs/architecture/api.md#routes-outside-the-wrapper): a new unwrapped route returns a stream, a file or a document rather than the JSON of the API, maps its own errors, and is added to that list and to [Routes without the wrapper](docs/architecture/security.md#routes-without-the-wrapper). A route that is not public authenticates its caller in the handler, because the middleware runs on pages only. A mutation validates its body with a Zod schema. No Server Actions.
- **Staff permissions** are decided from the account read by `getStaffSession`, never from the role inside the session token. A route or page opened to organizers is listed in `app/src/lib/auth/staff-access.test.ts`.
- **Acting as the author** of someone else's content needs a per-person identity. Holding an event token is not enough, because a token identifies a seat ([Seats and people](docs/architecture/identity-and-access.md#seats-and-people)).
- **Interface text** comes from next-intl, including `aria-label` and `title`. New strings are translated in every catalog, not left as the English copies that `scripts/sync-i18n.mjs` fills in.
- **Pages and links**: a new page is declared in `pathnames` in `app/src/i18n/routing.ts`, and no localized URL is written by hand.
- **Email** goes through `enqueueEmail()`, in every email language.
- **Configuration**: `NEXT_PUBLIC_*` is read only through `getPublicEnv()`.
- **A live-toggleable flag** is wired in every place of the checklist in [A live-toggleable flag](docs/development/extending.md#a-live-toggleable-flag). No test checks that the places agree.
- **Failures the user caused are visible**: no `.catch(() => {})` on a mutation.
- **Jitsi** is driven through the IFrame API and configuration. Only `JitsiRoom` creates the API object.
- **Documentation** on the owner page matches the new behavior, and describes the product rather than its history.

## Security

- User-supplied HTML or Markdown reaches the page only through the shared Markdown renderer (`app/src/components/ui/markdown.tsx`). The only unsanitized HTML is the administrator-authored site settings, and the only other raw markup is the two constrained values listed with them in [Administrator-authored HTML](docs/architecture/security.md#administrator-authored-html). A new `dangerouslySetInnerHTML`, one of those fields made writable by anyone but an administrator, or a loosened constraint on one of those values is a finding.
- No SQL built by string interpolation, and no `$queryRawUnsafe` with caller input.
- A server-side request to a URL that a user supplied is restricted to the hosts it is meant for.
- A secret compared in code against a known value (an API key, a webhook secret, the primary moderator token) is compared in constant time. A token found through a unique index lookup needs no comparison, and neither does a check that two values supplied by the same caller match. No secret or token is ever logged. Each credential travels only the way [Credentials](docs/architecture/identity-and-access.md#credentials) lists for it: a new header, query parameter or body field for an existing credential is a finding.
- A guard that is removed or loosened (authentication, ownership, rate limit, key-strength check) comes with the reason and an updated test.
- A workflow change keeps pull-request code off the self-hosted runner, every action pinned to a full commit SHA, and `permissions:` minimal ([Supply chain and CI](SECURITY.md#supply-chain-and-ci)).
- A dependency change comes with a regenerated `license-report.json`, a license the policy allows, and no major upgrade bundled with other work ([Dependency updates](SECURITY.md#dependency-updates)).
- A new entry in `.trivyignore` or `scripts/licenses/exceptions.json`, and a new lint or scanner suppression in code, states why the finding does not apply. An entry with no reason is an important finding.
- Base images and model downloads stay pinned to a revision and a checksum.

Known vulnerabilities in dependencies and images are not listed here: the scanners described in [Scanners](SECURITY.md#scanners) report them. A review checks what a change introduces.

## Personal data

- A new model that holds participants' data is purged by the `/api/cron/cleanup` transaction, covered by its test and classified in `app/src/lib/gdpr/cleanup-coverage.ts`. A stored file it points to is deleted too ([A model that holds participant data](docs/development/extending.md#a-model-that-holds-participant-data)).
- No personal data, token or client IP address in a log line.
- No email address, and no hash of one, in the Jitsi token.
- The browser makes no request to a third party: no external CDN, analytics or pixel. Besides the services the operator configures (database, Redis, SMTP relay, object storage, Jitsi and the in-cluster AI engines), the server requests an external host only in the cases listed in [Outbound requests](docs/architecture/security.md#outbound-requests), and calls no AI service outside the cluster. A new server-side request to an external host is a finding unless that table and the reason change with it.
- Consent is never pre-ticked, and a refused consent affects only the person who refused.

## What a public repository must not contain

Flag as important, in code, comments, documentation and commit messages: secrets, personal data, internal names (people, meetings, events, ticket codes), and data from a real environment (hosts, IP addresses, cluster, namespace or secret names). Leave the development placeholders in `docker-compose.yml` and `.env.example` as they are ([Development placeholders](SECURITY.md#development-placeholders)).

## Do not review

- Generated files: `CHANGELOG.md` and `license-report.json`. Check only that they were regenerated when their source changed.
- `package-lock.json` line by line. Check that it changed together with a `package.json`.
- The wording of translations in languages you cannot judge. Check that they exist and are not English copies.
- Formatting, import order and anything else lint or Prettier decides.
- Code the change does not touch, unless the change breaks it.
