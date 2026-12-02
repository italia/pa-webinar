# AGENTS.md

Instructions for AI coding tools that work on PA Webinar, and for the people who run them. PA Webinar is open-source software for reuse by public administrations: whoever installs it never saw the discussion behind a change, so every change must stand on its own.

This file is short on purpose. It states the hard rules of the project and points to the page that owns each topic. When this file and one of those pages disagree, the page wins, and when a page and the code disagree, the code wins.

## Who answers for a change

The person who opens the pull request is its author and answers for every line, whatever tool wrote it. Read [Contributions written with AI tools](CONTRIBUTING.md#contributions-written-with-ai-tools) before you start: it sets what may be given to an external tool and what happens to unverified reports.

- Give a tool no personal data, secrets, moderator or magic links, logs of a real installation, or information of a public body that is not public.
- Do not open an issue, a pull request or a vulnerability report that no person has checked against the code.
- Do not add tool signatures or attribution trailers to commits, comments or pull requests.

## Where things are

| You need | Read |
|---|---|
| What the software does | [README.md](README.md), [docs/FEATURES.md](docs/FEATURES.md) |
| Structure, data model, API surface | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Local stack, database, troubleshooting | [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) |
| Conventions and a checklist per kind of change | [docs/development/extending.md](docs/development/extending.md) |
| Gates, CI parity, code review | [docs/development/methodology.md](docs/development/methodology.md) |
| What a reviewer checks | [REVIEW.md](REVIEW.md) |
| Installing on a cluster or a single machine | [docs/install/](docs/install/README.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Environment variables and feature flags | [docs/CONFIGURATION.md](docs/CONFIGURATION.md) |
| Personal data, retention, encryption | [docs/GDPR.md](docs/GDPR.md) |
| Reporting a vulnerability | [SECURITY.md](SECURITY.md) |

## Commands

Run everything from the repository root.

```bash
npm install                 # also installs the Git hooks
scripts/compose-up.sh       # full local stack with demo data
```

Before every commit, all three must pass:

```bash
npm run lint --workspace=app
npx tsc --noEmit --project app/tsconfig.json
npm run test --workspace=app
```

Each area has its own additional check, and a push needs the same commands CI runs: both lists are in [methodology.md](docs/development/methodology.md#local-gates-before-every-commit). A pull request into `dev` runs no blocking CI, so these commands are the gate. Say in the pull request which checks ran and which were skipped, with the reason. Never use `--no-verify` without saying so.

## Hard rules

Breaking one of these causes an outage, a leak of personal data or a rejected pull request, and most of them are not caught by a test. They are the ones to know before writing any code.

**Scope**

- Do what the issue asks. No refactoring, dependency upgrade or reformatting bundled with another change.
- Do not lower a coverage threshold, and do not delete, skip or weaken a test to make a change pass.
- Do not edit generated files by hand: `CHANGELOG.md`, `license-report.json`.

**Application code** (Next.js App Router, TypeScript strict, Prisma)

- Every mutation is a route handler under `app/src/app/api/`, wrapped in `withErrorHandling` and validated with Zod. No Server Actions.
- No `any`: use `unknown` and narrow.
- New code, and the code a change touches, is in English: identifiers, test names and comments. Existing Italian comments and names stay until the code around them is rewritten.
- Read `NEXT_PUBLIC_*` only through `getPublicEnv()`.
- Interface text comes from next-intl, in all 24 catalogs. A new string is translated, not left as a copy of the English one.
- A new page is declared in `pathnames` in `app/src/i18n/routing.ts`. No localized URL is written by hand.
- Email goes through `enqueueEmail()`, never `sendEmail()`.
- Use the `Icon` of `@/components/ui/icon`, not the one of design-react-kit.
- Jitsi is driven through the IFrame API and configuration. Only `JitsiRoom` creates the API object. Do not patch Jitsi sources.

**Data**

- Schema changes go through a migration, never `db:push`. Migrations are additive, and a merged migration is never edited.
- A new model that holds participants' data is added to the cleanup job and its test.
- No personal data, token or client IP address in a log line.
- No request from the browser to a third party: no external CDN, font, analytics or pixel.
- AI processing stays inside the installation: no call to an external AI service.

**Identity**

- A token identifies a seat, not a person. Acting as the author of someone else's content needs a per-person identity.
- Staff permissions are decided from the account read by `getStaffSession`, never from the role in the session token.
- Do not remove or loosen a guard (authentication, ownership, rate limit) without the reason and an updated test.

**Supply chain**

- A dependency change comes with a regenerated `license-report.json` and a license the policy allows.
- In workflows, every action is pinned to a full commit SHA, and pull-request code never runs on the self-hosted runner.
- The secret-looking values in `docker-compose.yml` and `.env.example` are development placeholders: leave them as they are.

## What a public repository must not contain

No secrets, no personal data, no internal names (people, meetings, events, ticket codes) and no data from a real environment (hosts, IP addresses, cluster, namespace or secret names). Use placeholders such as `webinar.example.com` and `<namespace>`. Describe the general case, not the event or the public body that prompted the change.

## Commits and pull requests

- Branch from `dev` and open the pull request against `dev`.
- Conventional Commits in English: `type(scope): subject`, imperative, 72 characters or fewer, no emoji. The body says what changes, why, and what was verified.
- Documentation is written in English and describes current behavior, not its history.

The full process is in [CONTRIBUTING.md](CONTRIBUTING.md).

## If you install or operate PA Webinar

A tool that helps you install or run the platform follows the installation guides and changes your own values files, not the chart. Never paste credentials, kubeconfig files or logs of your installation into an external service. Operational procedures are in [docs/operations/](docs/operations/).
