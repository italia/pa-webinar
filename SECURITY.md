# Security policy

This policy covers PA Webinar, the open-source platform that public administrations (PAs) use to run public online events on their own infrastructure. It explains:

- which versions receive security fixes;
- how to report a vulnerability privately, and what the maintainers commit to in return;
- what is in scope;
- which supply-chain and CI controls protect the code and the published artifacts;
- how secrets are kept out of the repository.

For the security design of the application itself (trust boundaries, request handling, data protection, rate limits, runtime hardening), see [docs/architecture/security.md](docs/architecture/security.md).

## At a glance

| Topic | Policy |
|---|---|
| Supported versions | The latest released minor version only |
| How to report | Privately: GitHub Private Vulnerability Reporting where the repository offers it, otherwise email to the project's maintenance mailbox. Never a public issue |
| Acknowledgment | Within 3 business days |
| Initial assessment | Within 10 business days |
| Confidentiality | The report stays confidential until a fix is released |

## Supported versions

Only the latest released minor version receives security fixes. A release is a `vX.Y.Z` tag on `main`. It publishes the application image `ghcr.io/italia/pa-webinar:X.Y.Z`, its database-migration image, the auxiliary images and the packaged Helm chart.

- A fix ships as a new release on the latest minor line. Earlier minor versions receive no backports, so an older installation gets the fix by upgrading. The procedure is in [docs/operations/upgrades.md](docs/operations/upgrades.md).
- The latest release is listed in [CHANGELOG.md](CHANGELOG.md) and in the repository's [GitHub Releases](https://github.com/italia/pa-webinar/releases). An installation's `/changelog` page shows the version that installation runs (**Current version**) and the releases before it. Releases whose main purpose is security carry a **Security** badge there.
- Builds from the `dev` branch (`:dev` and `:dev-<sha>` images) are pre-release builds, not supported versions.

Each release publishes the auxiliary images with the same version, as `ghcr.io/italia/pa-webinar-<component>:X.Y.Z`: the recorder bot, the recorder controller, the post-production workers (with and without a GPU) and the live captions gateway and engine. Their image values in the chart are empty by default, and the chart then pulls them with the application image's tag (`pa-webinar.auxImage` in `infra/helm/pa-webinar/templates/_helpers.tpl`), so a release installs the auxiliary components of the same release. Releases before 0.13.0 have no versioned auxiliary images: for them, pin `:dev-<sha>` tags or digests, as described in [docs/operations/upgrades.md](docs/operations/upgrades.md#making-the-dev-components-roll-back).

The patched jitsi/web image has no numbered releases. It has one tag per patch revision, named after the upstream Jitsi build it is based on (`stable-<build>-rnnoise`, with a revision suffix such as `-r2` for a later patch on the same build). The workflow pushes whatever `IMAGE_TAG` says, so every fix must come with a new tag.

The release workflow, the image tags and their conventions are described in [docs/development/ci-and-release.md](docs/development/ci-and-release.md).

## Reporting a vulnerability

### How to report

Report the vulnerability privately, through one of these channels:

- **GitHub Private Vulnerability Reporting.** If the **Security** tab of [github.com/italia/pa-webinar](https://github.com/italia/pa-webinar/security) shows a **Report a vulnerability** button, use it. Only you and the maintainers can see the report.
- **Email.** If the button is not there, or you cannot use GitHub, write to segreteria.trasformazionedigitale@governo.it. It is the project's maintenance mailbox and the `Contact` published in the project's `security.txt`. No encryption key is published for this mailbox, so keep the first message to a description of the issue and ask the maintainers how to share a proof of concept.

**Do not open a public issue or pull request** for a suspected vulnerability. Do not mention it in any public place before a fix is released. The issue templates `bug.md` and `feature.md` send security reports here.

### What to include

- **Component and version.** Name the affected component (see [Scope](#scope)) and its version: a release tag, an image tag or digest, a chart version, or a commit.
- **Installation mode.** Say whether you used the Helm chart (profile `jitsi.mode`: `simple`, `standard` or `full`) or Docker Compose. List any non-default setting that matters.
- **Attacker's starting position.** State where the attack starts in PA Webinar's access model:
  - an anonymous visitor;
  - a guest or a registrant;
  - someone holding a moderator link or a named grant;
  - an organizer or an administrator;
  - someone with network access to the cluster.

  Each of these credentials is described in [docs/architecture/identity-and-access.md](docs/architecture/identity-and-access.md).
- **Steps to reproduce.** Give the steps or a proof of concept.
- **Impact.** Say what the attacker gains (data, privileges or availability) and who is affected.
- **A reproduction you ran.** A report produced by an automated or AI tool is considered only when a person has reproduced it on a [supported version](#supported-versions). Unverified reports are closed.
- **Optional.** A suggested fix, if you have one.

### Testing responsibly

- Test only what you run: your own local stack (see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)) or an installation you operate. Installations are run by public bodies, and this policy does not authorize testing against them.
- Do not access, keep or share the personal data of participants. If a proof of concept exposes such data, stop at the minimum that shows the issue.
- Do not put real personal data in the report.

## What we commit to

```mermaid
flowchart LR
  rep["Private report<br/>GitHub or email"]:::ext
  ack["Acknowledged<br/>within 3 business days"]:::step
  assess["Initial assessment<br/>within 10 business days"]:::step
  fix["Fix prepared<br/>report kept confidential"]:::risk
  rel["Release with the fix<br/>on the latest minor line"]:::out
  close["Closed"]:::neutral

  rep --> ack --> assess
  assess -- "confirmed" --> fix --> rel
  assess -- "not a vulnerability<br/>or out of scope" --> close

  classDef ext fill:#EEF1F4,stroke:#5C6F82,color:#17324D
  classDef step fill:#E6F0FA,stroke:#0066CC,color:#17324D
  classDef risk fill:#FDF1E0,stroke:#CC7A00,color:#17324D,stroke-width:2px
  classDef out fill:#E5F2EC,stroke:#008055,color:#17324D
  classDef neutral fill:#FFFFFF,stroke:#5C6F82,color:#17324D,stroke-dasharray:4 3
```

- **Acknowledgment.** We confirm receipt of the report within 3 business days.
- **Initial assessment.** We send an initial assessment of the report within 10 business days.
- **Confidentiality.** We keep the report confidential until a fix is released.

A confirmed vulnerability is fixed in a new release on the latest minor line (see [Supported versions](#supported-versions)).

The maintainers do not operate other administrations' installations and cannot patch them. The CI builds images but never deploys them, so each operator decides when to upgrade its own installation.

## Scope

### In scope

| Component | Source | Published as |
|---|---|---|
| Portal application, including the waiting-room square it bundles | `app/`, `lobby/` | `ghcr.io/italia/pa-webinar` (application and migration images) |
| Helm chart, including the scripts and configuration it mounts | `infra/helm/pa-webinar/` | Chart package attached to each GitHub Release |
| Recorder bot | `infra/recorder/` | `ghcr.io/italia/pa-webinar-recorder` |
| Recorder controller | `infra/recorder-controller/` | `ghcr.io/italia/pa-webinar-recorder-controller` |
| Live captions gateway and engine | `infra/captions/gateway/`, `infra/captions/engine/` | `ghcr.io/italia/pa-webinar-captions-gateway`, `ghcr.io/italia/pa-webinar-captions-engine` |
| AI post-production worker | `infra/ai/worker/` | `ghcr.io/italia/pa-webinar-postprod-worker` and, without a GPU, `ghcr.io/italia/pa-webinar-postprod-worker-cpu` |
| Patched jitsi/web image (the patches applied to the upstream bundle) | `infra/jitsi-web-patched/` | `ghcr.io/italia/pa-webinar-jitsi-web` |
| Jitsi extras: the custom Prosody modules (the chart ships its own copies under `infra/helm/pa-webinar/files/`), the web overrides that the Docker Compose stack mounts, and a standalone Jibri finalize script | `infra/jitsi/` | Not published separately |
| Docker Compose stack | `docker-compose*.yml` | Not published separately |
| CI and release workflows | `.github/workflows/` | Not applicable |

The rest of the repository is in scope too, including the load-test toolkit, the service-inventory generator and the scripts. These are tools and do not run in an installation.

### Report upstream as well

Some issues belong to third-party projects:

- Jitsi Meet components (web, Prosody, Jicofo, Jitsi Videobridge, Jibri), coturn (the TURN server) and the `jitsi-contrib` Helm chart that deploys them;
- the Bitnami PostgreSQL and Redis subcharts, and the Bitnami kubectl image used by the scheduled jobs;
- npm, pip and container-image dependencies.

Report these issues to the upstream project through its own security process. Tell us as well when PA Webinar ships or pins an affected version, or when PA Webinar's configuration makes the issue exploitable.

For the patched jitsi/web image, the report goes by where the flaw is. A flaw introduced by one of our patches belongs here. A flaw in the upstream code belongs upstream.

### Installations run by other administrations

Each installation is run by its **operator**: the public body that deployed it. The operator controls the configuration, secrets, network exposure and upgrades. It is also the controller of the personal data the installation processes.

- **A problem specific to one installation.** Report it to that operator. Examples: an exposed service, a leaked key, an outdated version.
- **A root cause in PA Webinar.** If the cause lies in the code, the chart defaults or this documentation, report it here as well. Describe the flaw, not the installation.
- **The `security.txt` file.** The application image serves `/.well-known/security.txt` (RFC 9116) from `app/public/.well-known/security.txt`. Its `Contact` is the project's maintenance mailbox, which accepts reports as described in [How to report](#how-to-report). `Policy` points to this file, `Acknowledgments` to the [Acknowledgments](#acknowledgments) section, and `Preferred-Languages` is `it, en`. The file has no `Encryption` field, since no encryption key is published for the mailbox. The file is part of the image, so an operator that wants reports to reach it directly must serve its own file, for example from the ingress.

What an operator takes on when adopting PA Webinar is described in [docs/REUSE.md](docs/REUSE.md).

### Not treated as vulnerabilities

- **The development placeholders in `docker-compose.yml` and `.env.example`.** They are public on purpose (see [Development placeholders](#development-placeholders)). A way to make a production installation run with one of them *is* in scope.
- **Findings accepted in `.trivyignore`.** Each one carries its justification. The accepted CVEs also state when to revisit them. A report showing that a justification no longer holds is in scope.
- **Documented design trade-offs.** One example is the moderator link, which identifies a seat, not a person (see [docs/architecture/identity-and-access.md](docs/architecture/identity-and-access.md)). Another is `'unsafe-inline'` in `style-src` (see [docs/SECURITY-CSP.md](docs/SECURITY-CSP.md)). A way to go beyond what those documents describe is in scope.
- **Scanner output on its own.** Include why the finding is reachable in PA Webinar.

## Supply chain and CI

Every control below can be checked in the files it names, unless it is marked as a repository setting. How each workflow runs and what it produces is described in [docs/development/ci-and-release.md](docs/development/ci-and-release.md).

### Where CI code runs

```mermaid
flowchart LR
  subgraph untrusted["Untrusted code"]
    pr["Pull request<br/>from a fork or a branch"]:::ext
    gate{"Approval<br/>needed?"}:::risk
  end
  subgraph hosted["GitHub-hosted runner"]
    gh["Ephemeral VM<br/>ubuntu-latest<br/>no publishing rights<br/>for pull requests"]:::data
  end
  subgraph trusted["Trusted events"]
    ev["Push to main or dev<br/>tag v*<br/>manual dispatch<br/>weekly schedule"]:::portal
  end
  subgraph cluster["Maintainers' Kubernetes cluster"]
    sh["Self-hosted runner<br/>Actions Runner Controller"]:::dark
  end
  out["GHCR images<br/>GitHub Release<br/>SBOMs and chart"]:::out

  pr --> gate
  gate -- "outside contributor:<br/>after maintainer approval" --> gh
  gate -- "repository collaborator:<br/>runs" --> gh
  ev -- "ci.yml, dev.yml,<br/>jitsi-web.yml,<br/>release.yml builds" --> sh
  ev -. "codeql.yml, scorecard.yml,<br/>buildcache-cleanup.yml,<br/>release attestation" .-> gh
  sh -- "publishes" --> out
  pr -. "never" .-> sh
  gh -. "release attestation:<br/>provenance bundle" .-> out

  classDef ext fill:#EEF1F4,stroke:#5C6F82,color:#17324D
  classDef risk fill:#FDF1E0,stroke:#CC7A00,color:#17324D,stroke-width:2px
  classDef data fill:#E0F5F5,stroke:#00A3A3,color:#17324D
  classDef portal fill:#E6F0FA,stroke:#0066CC,color:#17324D
  classDef dark fill:#E6F0FA,stroke:#17324D,color:#17324D,stroke-width:2px
  classDef out fill:#E5F2EC,stroke:#008055,color:#17324D
  linkStyle 6 stroke:#D1344C,stroke-width:2px,stroke-dasharray:6 4,color:#D1344C
  style untrusted fill:#FFFFFF,stroke:#5C6F82,color:#17324D
  style hosted fill:#FFFFFF,stroke:#00A3A3,color:#17324D
  style trusted fill:#FFFFFF,stroke:#0066CC,color:#17324D
  style cluster fill:#FFFFFF,stroke:#17324D,color:#17324D
```

The self-hosted runner runs inside a Kubernetes cluster. Code running there could reach the cloud metadata endpoint, a Kubernetes ServiceAccount or the Docker socket, so pull-request code must never run there. The workflows enforce this in four ways:

- **Conditional runner in `ci.yml`.** Every job in `.github/workflows/ci.yml` picks its runner with a conditional `runs-on`. `pull_request` events go to GitHub-hosted `ubuntu-latest` runners. Pushes to `main` and manual dispatches go to the self-hosted runner.
- **Trusted triggers for publishing workflows.** `dev.yml`, `jitsi-web.yml` and `release.yml` build and publish on the self-hosted runner. They start only on trusted events: pushes to `dev`, `v*` tags or manual dispatch. `codeql.yml` always runs on GitHub-hosted runners, and so do `scorecard.yml` (pushes to `main` and a weekly schedule), `buildcache-cleanup.yml` (its weekly schedule or a manual dispatch) and the attestation job of `release.yml`.
- **No privileged pull-request trigger.** No workflow uses `pull_request_target`.
- **Approval for outside contributors.** A maintainer must approve workflow runs on pull requests from outside contributors. This is a repository setting, so it does not appear in the workflow files. For pull requests from forks, GitHub also withholds repository secrets.

As a result, code from a pull request reaches the self-hosted runner only after a maintainer reviews and merges it. A new workflow that `pull_request` triggers must keep the same conditional `runs-on`. The review rules are in [docs/development/methodology.md](docs/development/methodology.md).

### Pinned actions and least-privilege tokens

- **Pinned actions.** Every `uses:` in `.github/workflows/` references a full commit SHA, with the tag in a trailing comment (`actions/checkout@<sha> # v4`). No workflow uses a floating reference such as `@v4` or `@main`. Dependabot updates the SHA and the comment together.
- **Pinned installs.** Builds and CI install packages from lockfiles that fix every version and its hash: `npm ci` everywhere (never an `npm install` fallback), and pip with `--require-hashes` for the CPU post-production worker, the worker's test suite, WhisperX and the PyYAML of the chart validation. Two installs are pinned by version only: the CUDA stack of the GPU worker (`infra/ai/worker/requirements.txt`), on top of the NGC base image, for the reason in [infra/ai/worker/README.md](infra/ai/worker/README.md#dependency-constraints); and the CycloneDX generator that `release.yml` runs with `npx` for the best-effort npm SBOM, in a job that holds no signing token.
- **Least-privilege tokens.** `ci.yml`, `codeql.yml`, `scorecard.yml`, `dev.yml`, `release.yml`, `image-scan.yml`, `buildcache-cleanup.yml` and `jitsi-web.yml` set a read-only workflow default. Only the jobs that need more than read access get it:

  | Workflow | Workflow-level permissions | Elevated jobs |
  |---|---|---|
  | `ci.yml` | `contents: read` | None: the Docker build uses `push: false`, and no job writes to the repository or a registry |
  | `codeql.yml` | `read-all` | The analysis job gets `security-events: write` to upload results |
  | `scorecard.yml` | `read-all` | The analysis job gets `security-events: write`, plus `id-token: write` to publish results |
  | `dev.yml` | `contents: read` | The jobs that push images get `packages: write` |
  | `jitsi-web.yml` | `contents: read` | The job that pushes the image gets `packages: write` |
  | `release.yml` | `contents: read` | The scan job gets `packages: write` to read and write the layer cache. The application image job gets `packages: write` and `contents: write`. The auxiliary images job gets `packages: write`. The chart job gets `contents: write` to attach files to the GitHub Release. The attestation job, on a GitHub-hosted runner with no checkout and no third-party code, gets `id-token: write` and `attestations: write` to sign the provenance of the release files, and `contents: write` to attach it. The signing job, on a GitHub-hosted runner with no checkout, gets `id-token: write` to sign the images keylessly and `packages: write` to store the signatures next to them |
  | `image-scan.yml` | `contents: read` | The scan job gets `packages: read`, to read the images that accept no anonymous pull. It uploads nothing |
  | `buildcache-cleanup.yml` | `contents: read` | The prune job gets `packages: write` to delete old untagged versions of the layer-cache package |

- **Jobs without a `permissions` block.** Such a job receives the workflow default, or, when the workflow declares none, the repository's default token permissions, a repository setting that the workflow files do not show. The change-detection jobs in `dev.yml` take the workflow's read-only default.

### Dependency updates

`.github/dependabot.yml` checks for updates every week. It is the authoritative list of what is covered:

- **npm:** the root project with its workspaces (the app and the lobby share one lockfile), the recorder, the recorder controller and the live captions gateway.
- **pip:** the AI post-production worker, and the PyYAML that the chart validation needs in CI.
- **Docker:** every base image is pinned by the digest of its multi-architecture index (`tag@sha256:…`), so every build starts from the same base whatever the tag points to later. Build steps that upgrade system packages (`apk upgrade` in the app image, for example) can still add newer packages on top. Dependabot updates the bases that a `FROM` line names literally, digest included, with one pull request per image that updates every directory using it: the app (its `node-base` stage), the recorder, recorder-controller, captions gateway, captions engine and CPU post-production worker, and the load-test tool. The GPU worker takes its base from a build argument (`BASE_IMAGE`), which Dependabot does not update. The patched jitsi/web image is left out on purpose: its base (`BASE_TAG` with `BASE_DIGEST`) and its build-only `node` stage move by hand with the Jitsi release, and its workflow never republishes a tag with different content. Those bases are manual bumps.
- **GitHub Actions:** every action used by the workflows.
- **Not covered:** the Helm subchart versions in `infra/helm/pa-webinar/Chart.lock`, and the image references in the chart's values.

For npm, minor and patch updates are grouped into one pull request per directory.

**Major versions.** Routine updates leave out the major versions of the dependencies listed under `ignore` in `.github/dependabot.yml`, which is the authoritative list. These are dependencies whose majors need code changes or new testing, such as the framework, the ORM, the build and lint tools and the worker's machine-learning stack, plus some base images. A few entries also hold back minor versions, and a few keep a dependency below a given version, with the reason in a comment next to the entry. Each excluded major is done as a dedicated upgrade, with the code adapted, the full gates run and a code review. The Node type definitions (`@types/node`) are matched by hand to the Node major used at runtime, in the same change that moves the runtime.

The `update-types` exclusions (`version-update:semver-major`, plus `version-update:semver-minor` where minors are held back) apply to routine version updates only. When Dependabot security updates are enabled for the repository, a vulnerable dependency still gets its pull request.

Moving to a new upstream Jitsi web build means changing the `BASE_TAG` and `BASE_DIGEST` defaults in `infra/jitsi-web-patched/Dockerfile` and `IMAGE_TAG` in `.github/workflows/jitsi-web.yml`, so it is always a deliberate change. The procedure is in [infra/jitsi-web-patched/README.md](infra/jitsi-web-patched/README.md).

### Scanners

| Scanner | Workflow and job | Runs on | Blocking |
|---|---|---|---|
| Trivy, repository filesystem | `ci.yml`, `Security Scan` | Pull requests to `main`, pushes to `main`, manual dispatch | Yes, on CRITICAL or HIGH findings |
| Trivy, application image built locally (never pushed) | `ci.yml`, `Docker Build & Scan` | Same as above | Yes, on CRITICAL or HIGH findings |
| Trivy, release application image, built locally before any image is pushed | `release.yml`, `Scan App Image` | Every release tag | Yes: on a CRITICAL or HIGH finding no image is pushed |
| Trivy, release application image, built locally right before its push, from the same builder and cache | `release.yml`, `Build & Push Docker Image` | Every release tag, and every re-run of that job | Yes: on a CRITICAL or HIGH finding the application and migration images are not pushed. It covers the layers published, also when only that job is re-run |
| Trivy, every published image of the latest release (app, migration, auxiliary), known vulnerabilities with a fix only | `image-scan.yml` | Weekly, manual dispatch | No: a red run means a fix exists and a patch release would ship it |
| CodeQL, JavaScript and TypeScript, `security-extended` queries | `codeql.yml` | Pushes and pull requests to `main` and `dev`, weekly | No (`continue-on-error`). Results go to the Security tab when code scanning is enabled in the repository settings |
| OpenSSF Scorecard | `scorecard.yml` | Pushes to `main`, weekly | No (`continue-on-error`). Runs on a GitHub-hosted runner, the only kind from which scorecard-action accepts published results; results go to scorecard.dev, and to the Security tab when code scanning is enabled ([details](docs/development/ci-and-release.md#codeqlyml-and-scorecardyml-code-analysis)) |
| Forbidden-license check | `ci.yml`, `License Compliance` | Same as `ci.yml` | Yes |
| GitHub secret scanning, with push protection | Repository setting, not a workflow. A fork must turn it on | Every push | Yes for the formats of known providers, unless the person pushing gives a reason to bypass it |

What the scanners do not cover:

- Pushes to `dev` and pull requests to `dev` get no Trivy scan.
- Before publication, only the release application image is scanned. The migration and auxiliary images (recorder, recorder controller, both post-production workers, captions gateway and engine) are scanned as built images only by the weekly scan, after they are published, and only for findings that have a fix. The `:dev` images and the patched jitsi/web image are never scanned as built images; the filesystem scan covers only their dependency manifests in the repository. An operator that needs more should scan the digests it deploys.
- Trivy runs with its default scanners: known vulnerabilities and embedded secrets. `.trivyignore`, at the repository root, records each accepted finding with its justification.
- GitHub secret scanning matches the formats of known providers. Generic patterns are off, and anyone who can push can bypass push protection by giving a reason.
- CodeQL does not analyze the Python worker: its language matrix is JavaScript and TypeScript only. CodeQL also needs code scanning to be enabled on the repository.
- The secret check before a commit is a pattern match. The pre-commit Git hook ([Git hooks](docs/development/methodology.md#git-hooks)) looks for common key and token formats in the added lines. It runs only where the hooks are installed, and it can be skipped with `--no-verify`. Code review, the Trivy scan and GitHub secret scanning remain the controls.

### Release artifacts and SBOMs

`release.yml` runs on every pushed `v*` tag (releases use `vX.Y.Z`). It attaches these files to the GitHub Release:

- **`sbom.spdx.json`:** an SPDX JSON SBOM of the published application image, generated with Syft (`anchore/sbom-action`).
- **`npm-sbom.json`:** a CycloneDX SBOM of the npm dependencies of the `app` workspace, generated with `@cyclonedx/cyclonedx-npm`. This file is best effort: its step is allowed to fail, so a release can lack it.
- **The packaged Helm chart.**
- **Signed provenance:** `pa-webinar-X.Y.Z.intoto.jsonl`, a Sigstore bundle with one SLSA build provenance attestation covering the files above, by the digests computed when they were built, made by `actions/attest-build-provenance` and signed keylessly with the identity of the release workflow at that tag. It is made in a separate job, so a Sigstore outage leaves the release complete without it. The same attestations are stored on GitHub, so a downloaded file can be checked with `gh attestation verify <file> --repo italia/pa-webinar`, or against the attached bundle with `--bundle`, without the GitHub attestations API (the Sigstore trusted root is still fetched unless `--custom-trusted-root` is given).

Every image a release publishes (the application, the migration image and the six auxiliary images) carries, in its image index, an SPDX SBOM and a SLSA provenance attestation made by the build, and is signed keylessly with cosign, by digest, with the identity of the release workflow at that tag. The signature covers the index, so the SBOM and provenance in it too. To verify an image with cosign 3:

```bash
cosign verify ghcr.io/italia/pa-webinar:X.Y.Z \
  --certificate-identity https://github.com/italia/pa-webinar/.github/workflows/release.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The same command checks `pa-webinar:X.Y.Z-migrate` and `pa-webinar-<component>:X.Y.Z`. A tag can move; what is deployed is decided by the digest, which `docker buildx imagetools inspect <image> --format '{{.Manifest.Digest}}'` prints. Verify `<image>@<digest>` and pin the same digest in the chart: `app.image.digest`, `app.migration.image.digest`, and for an auxiliary image its whole reference in its `image` value (`ghcr.io/italia/pa-webinar-recorder@sha256:…`). The SBOM and the provenance are read with `--format '{{json .SBOM.SPDX}}'` and `--format '{{json .Provenance.SLSA}}'` on the same command.

These artifacts have limits:

- The patched jitsi/web image, its own workflow's, has no SBOM and no signature, and neither do the `:dev` images. Releases published before image signing was added have no image signatures and no SBOM attestation in their images.
- The release application image carries the OCI labels set by `docker/metadata-action`, which include `org.opencontainers.image.revision`, the commit the image was built from. The release auxiliary images set the same revision label, and the version, in the workflow. The release migration image is built without these labels; its provenance names the commit.

Installations show an **SBOM** button on `/changelog` for releases flagged `sbom`; see [docs/development/ci-and-release.md](docs/development/ci-and-release.md#sboms).

The same installations serve a public **Security and transparency** page at `/security` (`/sicurezza` in Italian), which links to this policy.

The service inventory is a separate document. It is a CycloneDX 1.6 view of the deployed services, published at `/service-inventory`, and it is described in [docs/SERVICE-INVENTORY.md](docs/SERVICE-INVENTORY.md).

### License compliance

The `License Compliance` job in `ci.yml` fails in two cases:

- `npm run license:check` finds a production npm dependency under a forbidden license (GPL, AGPL, SSPL in every SPDX variant, or a source-available license), or one whose license is missing, not SPDX or not on the allowed list, unless it has been verified and recorded as an exception. It reads the lockfiles of the root workspaces (`app`, `lobby`) and of the recorder, the recorder controller and the captions gateway, and evaluates whole SPDX expressions;
- `license-report.json` is out of date.

The check has limits:

- **Declared licenses only.** It trusts the license each package declares. `license-report.json` and [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md) are the review point for anything else.
- **npm only.** The post-production worker's Python dependencies are not checked.

The license policy is in [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).

## Secrets

### Nothing secret in the repository

The repository contains no credentials. An installation supplies its secrets at runtime:

- **Helm:** a Kubernetes Secret (see [Secrets in a Helm installation](#secrets-in-a-helm-installation)).
- **Docker Compose: development only.** The tracked `docker-compose.yml` carries public placeholders as literal values and sets the `ALLOW_INSECURE_PII_KEY` escape hatch, so it must never hold real data (see [Local stack vs cluster](docs/DEVELOPMENT.md#local-stack-vs-cluster)).

The secrets map in [docs/CONFIGURATION.md](docs/CONFIGURATION.md) lists every secret key and what it protects.

### Development placeholders

The secret-looking values in `docker-compose.yml` and `.env.example` are public development placeholders. They are shaped so that the local stack starts:

- they are long enough to pass the length checks;
- the personal-data key is accepted only through an escape hatch that exists in `docker-compose.yml` alone.

Never replace them with real values in the repository, and never run an installation with them. Only the personal-data key is detected by its shape (see below). The other placeholders are not detected, among them `APP_SECRET`, `ADMIN_API_KEY`, `CRON_API_KEY` and `JITSI_JWT_SECRET`. An installation must supply a freshly generated value for every one of them, for example from `openssl rand -hex 32`.

### Secrets in a Helm installation

- `generate` mode is for development and test only. The chart renders the Secret from `secrets.generate.*`, so the values also live in the Helm release record and in the values file.
- Production uses `existing` or `external`. With `existing`, the default, the operator creates and rotates the Secret. With `external`, the External Secrets Operator syncs it from a cloud secret manager.
- Keep the datastore passwords in their own Secret, named by `secrets.datastoreSecretName`. The PostgreSQL subchart mounts its password Secret in full inside the database container, so the personal-data encryption key must not sit next to those passwords.

The modes, the providers and how to separate the datastore passwords on an existing installation are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#secrets).

### Guards against weak keys

- **Personal-data key.** `PII_ENCRYPTION_KEY` must be 64 hexadecimal characters, a 32-byte key for AES-256-GCM.
  - In production (`NODE_ENV=production`), a key made of a short block repeated to full length is rejected. Every placeholder shipped in the repository has that shape.
  - When the key is rejected, every operation that encrypts or decrypts personal data fails. Nothing is encrypted with a public key: the guard fails closed.
  - The check looks at the shape, not at literal values, so it keeps working if the placeholders change. The code is in `app/src/lib/crypto/pii.ts`.
- **Compose escape hatch.** The Docker Compose stack runs the production image. It sets `ALLOW_INSECURE_PII_KEY=true`, and only `docker-compose.yml` sets it. `.env.example` deliberately leaves it out, so an installation built from that template keeps the guard. When the guard fails, generate a real key. Do not set the escape hatch.
- **Signing secret.** An `APP_SECRET` shorter than 32 bytes stops the application at startup in production (`app/src/instrumentation.ts`). Signing also refuses a short secret (`app/src/lib/auth/app-secret.ts`).

## Acknowledgments

This section lists the people who reported a vulnerability responsibly and agreed to be named. The `Acknowledgments` field of the project's `security.txt` points here. The list is empty.

## Further reading

- [docs/architecture/security.md](docs/architecture/security.md): the application's security controls and their limits.
- [docs/architecture/identity-and-access.md](docs/architecture/identity-and-access.md): every credential, how it travels, and how long it lasts.
- [docs/SECURITY-CSP.md](docs/SECURITY-CSP.md): the Content Security Policy and companion headers.
- [docs/GDPR.md](docs/GDPR.md): personal data, retention, encryption at rest and data-subject rights.
- [docs/development/ci-and-release.md](docs/development/ci-and-release.md): the workflows, image tags and release procedure.
- [docs/development/methodology.md](docs/development/methodology.md): local gates, CI parity and code review.
- [docs/REUSE.md](docs/REUSE.md): what an operator takes on when adopting PA Webinar.
- [GOVERNANCE.md](GOVERNANCE.md): ownership, roles and support.
