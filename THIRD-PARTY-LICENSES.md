# Third-party licenses

PA Webinar is distributed under the European Union Public Licence (EUPL-1.2). This page states the license policy for everything PA Webinar builds on. It explains how the policy is enforced and where enforcement stops, and it records the components that no npm report covers: container images, the AI stack and its model weights, and bundled assets.

The page is maintained by hand and describes the repository as it is. It is not legal advice. Items marked **to verify** are open for a legal reading and are collected under [Open points](#open-points). For what the license means in practice for an adopting public administration (PA), see [Reusing PA Webinar](docs/REUSE.md).

## PA Webinar's license

- **License.** EUPL-1.2. The [LICENSE](LICENSE) file holds the full English text, unchanged. The images do not carry it. See [Open points](#open-points). The same identifier appears in `publiccode.yml` (`legal.license`).
- **Copyright owner.** `publiccode.yml` names the Dipartimento per la Trasformazione Digitale (Italian Department for Digital Transformation) as `mainCopyrightOwner`.
- **Source files.** Every source file starts with an SPDX header that names the license and the copyright holder. `npm run license:headers` lists the files without it, and `npm run license:headers -- --fix` adds it. A third-party file keeps its own license and holder in the same header, written by hand. CI workflows, `publiccode.yml`, generated files, SQL migrations and the assets in `app/public/` carry no header: an applied migration must not change, and the assets keep their own licenses.
- **Contributions.** Contributions come in under the same license: inbound equals outbound. See [CONTRIBUTING.md](CONTRIBUTING.md#license-of-contributions).
- **npm manifests.** Every `package.json` in the repository declares `EUPL-1.2` in its `license` field: the root, the `app` and `lobby` workspaces, and the recorder, recorder controller and captions gateway services.

## License policy

### The rule

A third-party component may be used only if PA Webinar stays distributable under EUPL-1.2. Components fall into three groups:

| Group | Examples | Position |
|---|---|---|
| Permissive | MIT, MIT-0, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0, CC0-1.0, CC-BY-3.0, CC-BY-4.0, BlueOak-1.0.0, Python-2.0, Unlicense, Zlib, BSL-1.0 | Accepted. These licenses let a combined work be distributed under another license, EUPL included, provided their notices are kept. |
| Weak copyleft | LGPL-2.1, LGPL-3.0, MPL-2.0 | Accepted case by case, when the component stays a separate library that PA Webinar does not modify. Its own files keep its license, and the rest of PA Webinar stays under EUPL. Each accepted case is listed under [npm licenses assessed individually](#npm-licenses-assessed-individually). |
| Strong copyleft and source-available | GPL-2.0, GPL-3.0, AGPL-3.0, SSPL-1.0 | Not accepted in the production npm dependencies of the portal and the Node services. |

### How the EUPL compatibility clause fits

Article 5 of the EUPL contains a compatibility clause. Suppose a derivative work combines EUPL code with code under a license listed in the EUPL appendix. That combined work may then be distributed under the listed license. The appendix lists only copyleft licenses: GPL-2.0 and GPL-3.0, AGPL-3.0, OSL-2.1 and OSL-3.0, EPL-1.0, CeCILL-2.0 and CeCILL-2.1, MPL-2.0, LGPL-2.1 and LGPL-3.0, CC BY-SA 3.0 (for works other than software), EUPL-1.1 and EUPL-1.2, and LiLiQ-R and LiLiQ-R+.

This has three consequences for the policy:

- The appendix names the licenses a combined work may be moved to, so it is not an allow-list. Permissive licenses are absent from it because they need no such clause: they already allow relicensing.
- GPL-2.0, GPL-3.0 and AGPL-3.0 are in the appendix, yet the CI license check blocks them in production dependencies on purpose (see [Limits of the automated check](#limits-of-the-automated-check)). If PA Webinar relied on the clause, the combined work would have to be distributed under the GPL or the AGPL, and PA Webinar would no longer be distributable under EUPL.
- SSPL-1.0 is not in the appendix. The clause offers no route for it, and the CI check blocks it as well.

## Enforcement

A dependency change goes through two CI steps before it reaches `main`, and a reviewer reads the change to the license report. The pre-commit Git hook runs the first step when a `package.json` or `package-lock.json` is staged, and the second when the root `package-lock.json` is ([Git hooks](docs/development/methodology.md#git-hooks)).

```mermaid
flowchart LR
  change["Dependency change<br/>in a lockfile"]:::portal
  report["npm run license:report<br/>regenerates license-report.json"]:::step
  commit["Commit license-report.json<br/>with package-lock.json"]:::step
  policy{"CI step 1: license:check<br/>only allowed licenses?"}:::check
  diff{"CI step 2: report diff<br/>report up to date?"}:::check
  review["Reviewer reads the<br/>license-report.json diff"]:::step
  merge["Merge to main"]:::data
  fail1["Job fails: replace the<br/>dependency or record a<br/>verified exception"]:::risk
  fail2["Job fails:<br/>regenerate and commit"]:::risk

  change --> report --> commit --> policy
  policy -- "no" --> fail1
  policy -- "yes" --> diff
  diff -- "no" --> fail2
  diff -- "yes" --> review --> merge

  classDef portal fill:#E6F0FA,stroke:#0066CC,stroke-width:2px,color:#17324D
  classDef step fill:#E6F7F7,stroke:#00A3A3,stroke-width:2px,color:#17324D
  classDef check fill:#FFF4E5,stroke:#CC7A00,stroke-width:2px,color:#17324D
  classDef risk fill:#FCE8EC,stroke:#D1344C,stroke-width:2px,color:#17324D
  classDef data fill:#E6F4EE,stroke:#008055,stroke-width:2px,color:#17324D
```

### What CI runs

The **License Compliance** job (`license-check` in `.github/workflows/ci.yml`) runs on pushes and pull requests to `main` and on manual dispatch. It does not run on `dev`. It has two steps:

```bash
# 1. Production licenses, read from the lockfiles
npm run license:check

# 2. Fail if the committed report is stale
npm run license:report
git diff --exit-code license-report.json
```

**Step 1** runs `scripts/licenses/check.mjs`. It reads `package-lock.json`, which holds the `app` and `lobby` workspaces, and the lockfiles of `infra/recorder/`, `infra/recorder-controller/` and `infra/captions/gateway/`, whose packages ship in images. It takes every package that is not a development-only dependency and evaluates the SPDX expression the package declares, with the rules in `scripts/licenses/policy.mjs`:

- an identifier on the allowed list passes: the permissive licenses and the weak-copyleft ones of [The rule](#the-rule), and EUPL-1.2. The list is `AMMESSE` in the script;
- an identifier in a forbidden family fails: GPL, AGPL and SSPL in every SPDX variant (`-only`, `-or-later`, `+`), and the source-available families BUSL, Elastic, PolyForm, Commons Clause and CC BY-NC;
- `A OR B` passes when one side is allowed, and `A AND B` only when both are. `WITH` exceptions do not change the family;
- anything else fails too: a missing license, a name that is not SPDX (`BSD`, `Proprietary`), a `LicenseRef`. It passes once someone verifies the real license and records it, with the reason, in `scripts/licenses/exceptions.json`. Entries are keyed by name and version, so an update is checked again. An exception applies only to such a license: it never clears a forbidden one, and the license it records is judged by the same rules.

A new weak-copyleft dependency passes the check, but it is accepted case by case: the report diff shows it, and the reviewer records it under [npm licenses assessed individually](#npm-licenses-assessed-individually).

The rules have tests (`npm run test:scripts`), which the Lint & Typecheck job runs.

Step 1 also checks the registry of model weights, described in [The model registry](#the-model-registry).

**Step 2** fails when the committed report no longer matches the installed tree. When you change dependencies, run `npm run license:report` and commit `license-report.json` in the same commit as `package-lock.json`. Local CI parity is described in [docs/development/methodology.md](docs/development/methodology.md), and the workflows in [docs/development/ci-and-release.md](docs/development/ci-and-release.md).

Dependabot opens its pull requests against `main`. Its npm updates change `package-lock.json` but not the report, and the report keys include package versions, so **License Compliance** fails on them until a maintainer runs `npm run license:report` on the branch and commits the result. Step 1 also covers Dependabot updates under `infra/recorder/`, `infra/recorder-controller/` and `infra/captions/gateway/`. Updates to the AI worker's Python requirements are covered by no license check. The Dependabot configuration is described in [SECURITY.md](SECURITY.md#dependency-updates).

### The model registry

`scripts/licenses/models.json` lists the model weights that PA Webinar downloads, bakes into an image, keeps in the repository or loads by default: the live captions model, the translation model, the post-production models and voices, and the background model that runs in the browser. Step 1 of License Compliance (`npm run license:check`) checks it with `scripts/licenses/models.mjs`, and the rules have tests in `npm run test:scripts`. The tables in [AI stack and model weights](#ai-stack-and-model-weights) explain each model; the registry is the list that CI checks. The word-alignment models that WhisperX picks for languages other than English, Italian, French, German and Spanish are not listed, because they vary with the language.

Each entry gives the model's `name`, what it is for (`use`), how it reaches an installation (`delivery`), its `license` as an SPDX expression (a `LicenseRef-` identifier, or `NOASSERTION` when the terms are unclear) and its file `format`. The check fails when:

- **the license** is not on the allowed list of [The rule](#the-rule) and nobody recorded, after reading the terms, why it is acceptable (`licenseReview`), or it belongs to a forbidden family, such as CC BY-NC. A forbidden license passes only as a declared gap;
- **the format** runs code when it is loaded. The accepted formats are GGUF, CTranslate2, safetensors, ONNX, TensorFlow Lite and NumPy arrays loaded without `allow_pickle` (`gguf`, `ctranslate2`, `safetensors`, `onnx`, `tflite`, `numpy`). A PyTorch pickle (`pytorch-pickle`) passes only as a declared gap;
- **the pinning** is missing. What the chart, Compose, a script or an image build downloads (`delivery` `download` or `image`) needs a URL at a fixed revision, a Hugging Face commit rather than a branch, and its SHA-256. Every file listed in `usedIn` must contain that checksum and download that revision, so the registry cannot fall behind the file that really downloads the model. A file kept in the repository (`repository`) must match the checksum recorded for it;
- **a model is outside the registry**: a full Hugging Face file URL in a tracked file, a call that loads a model by a name written out in full (`from_pretrained`, `hf_hub_download`, `snapshot_download`, `torch.hub.load`, AudioSeal's `load_generator`), a tracked weights file (`.gguf`, `.onnx`, `.safetensors`, `.pt`, `.bin` and similar), or a Piper voice that a Dockerfile downloads. Documentation, tests and test data are not searched;
- **an entry is not described** on this page: its name must appear here;
- **a gap no longer applies**: a `format` or `pinning` gap on an entry that meets the rule must be removed, like an exception that is no longer needed.

A gap (`gaps`, with a `kind` of `license`, `format` or `pinning` and a `note`) records a known deviation that is still open. Each gap stays visible in the registry, the check prints how many there are, and a license gap on a default model is also listed under [Open points](#open-points). A license gap cannot be checked automatically, because a model can carry an allowed license and still have training data to verify, so it stays until someone closes it.

Models that the operator seeds or that a library fetches at run time (`operator`) carry, in `ids`, the names the code passes to load them by default. The search above cannot see a name built at run time, so two tests check the defaults instead: `app/src/lib/ai/providers.test.ts` fails when a default model id of the portal is not in the registry, and `infra/ai/worker/test_model_registry.py` when a default of the worker is not (the diarization pipeline, the fallback transcription model, the suggested voices, the watermark generator). A model loaded by a name that is neither written out nor a default, for example one read from configuration, is still a matter for review.

The registry checks what is declared. Whether a model card states its license correctly, and whether the training data allows the use, is still a reading of the terms, recorded on this page.

### Limits of the automated check

- **Declared licenses only.** The check trusts the license each package declares, as the lockfile records it. A package that declares the wrong license passes. The report diff and the review are the controls for that.
- **npm and the model registry only.** The AI worker's Python packages, the container images, fonts and other assets are assessed by hand on this page. For model weights and voices, the check reads what [the registry](#the-model-registry) declares; the terms themselves are assessed by hand.
- **The report reads `node_modules`.** `license:report` runs a pinned `license-checker` on the installed tree, so run `npm ci` first. The policy check reads the lockfiles and needs no install.

The diagram shows which control covers each part of PA Webinar:

```mermaid
flowchart LR
  ws["npm workspace tree<br/>app/ and lobby/"]:::portal
  appimg["App image<br/>ghcr.io/italia/pa-webinar"]:::portal
  migimg["Migration image<br/>X.Y.Z-migrate"]:::other
  rec["infra/recorder,<br/>infra/recorder-controller and<br/>infra/captions/gateway npm trees"]:::portal
  py["AI worker<br/>Python packages"]:::other
  img["Other images and<br/>chart dependencies"]:::other
  mdl["Model weights<br/>and voices"]:::other
  ast["Fonts, audio<br/>and images"]:::other

  rep["license-report.json<br/>and CI License Compliance"]:::data
  chk["CI license:check<br/>on the lockfiles"]:::data
  reg["CI license:check<br/>on the model registry"]:::data
  sbom["Release SBOM<br/>sbom.spdx.json"]:::data
  manual["Manual assessment<br/>on this page"]:::check

  ws --> rep
  ws --> chk
  appimg --> sbom
  migimg --> manual
  rec --> chk
  py --> manual
  img --> manual
  mdl --> reg
  mdl --> manual
  ast --> manual

  classDef portal fill:#E6F0FA,stroke:#0066CC,stroke-width:2px,color:#17324D
  classDef other fill:#EEF1F4,stroke:#5C6F82,stroke-width:2px,color:#17324D
  classDef data fill:#E6F4EE,stroke:#008055,stroke-width:2px,color:#17324D
  classDef check fill:#FFF4E5,stroke:#CC7A00,stroke-width:2px,color:#17324D
```

### The npm report: `license-report.json`

`license-report.json` is the authoritative list of npm packages in the workspace tree and their declared licenses. It covers development and production dependencies alike. This page repeats neither its counts nor its versions.

`npm run license:report` runs `scripts/generate-license-report.mjs`, which works in three steps:

1. It calls `license-checker`, at the version pinned in the script, with `--json --relativeLicensePath --excludePrivatePackages`. That last flag leaves out the workspace packages themselves, which are private.
2. For each package it keeps `licenses`, `repository`, `publisher`, `email` and `url`. It drops local paths and license-file paths, so every machine produces the same file.
3. It omits platform-specific native packages (`linux`, `linuxmusl`, `darwin`, `win32` and similar builds), so the report does not depend on the platform it was generated on. As a result, the LGPL libvips binaries (`@img/sharp-libvips-*`) are missing from the report. libvips appears in it only through `@img/sharp-wasm32`. The image SBOM does list the binaries (see [Release SBOMs](#release-sboms)).

Two queries are useful when you review the report:

```bash
# Licenses in the report, with the number of packages under each
node -e 'const r=require("./license-report.json");const c={};for(const p of Object.values(r)){const l=String(p.licenses);c[l]=(c[l]||0)+1}console.table(c)'

# Why a package is in the tree
npm ls <package> --all
```

Nothing regenerates this page at release time. Contributors regenerate `license-report.json` whenever dependencies change.

### Release SBOMs

The release workflow (`.github/workflows/release.yml`) attaches an SPDX SBOM of the app image (`sbom.spdx.json`) to each GitHub release. It also tries to attach a CycloneDX SBOM of the `app` workspace (`npm-sbom.json`), but that step is allowed to fail without failing the release, so a release can lack it. Check the release assets.

The image SBOM is generated with Syft. Its `licenseDeclared` field is populated for most npm and Alpine packages (`licenseConcluded` is `NOASSERTION`), so it is a useful cross-check of the report: it lists `@img/sharp-libvips-*` (LGPL-3.0-or-later) and BusyBox (GPL-2.0-only), which the report does not. To list the copyleft entries of a release's image SBOM:

```bash
gh release download vX.Y.Z -R italia/pa-webinar -p sbom.spdx.json
node -e 'const s=require("./sbom.spdx.json");for(const p of s.packages){const l=p.licenseDeclared||"";if(/GPL/.test(l))console.log(p.name,l)}'
```

The migration image and the other published images have no SBOM. The SBOMs and the in-app viewer are described in [SECURITY.md](SECURITY.md#release-artifacts-and-sboms).

## npm licenses assessed individually

These entries in `license-report.json` need a reason to be accepted. Every other entry is under a permissive license from the table in [The rule](#the-rule).

| Package | License | How PA Webinar uses it | Assessment |
|---|---|---|---|
| libvips (`@img/sharp-libvips-*`, and compiled into `@img/sharp-wasm32`) | LGPL-3.0-or-later | `sharp` (Apache-2.0) loads libvips as a separate shared library (`libvips-cpp.so`) for Next.js image optimization. `sharp` is an optional dependency of both the app and `next`, and the standalone build copies it and its libvips package into the app image. The migration image carries them too. | Dynamic linking to an unmodified library. Whoever distributes the image also distributes libvips in object form, together with the LGPL's conditions for doing so: the license text, a notice, and access to the library's source, which upstream publishes. The platform packages are missing from the report but listed in the image SBOM (see [Release SBOMs](#release-sboms)). |
| `axe-core`, `@axe-core/playwright` | MPL-2.0 | Development only. `@axe-core/playwright` is a development dependency of the app, for the accessibility checks in the end-to-end tests, and brings `axe-core`, which also arrives through `eslint-config-next` and `eslint-plugin-jsx-a11y`. | Not in the runtime image. The migration image contains them unmodified, so the MPL's file-level terms are met by keeping their notices. |
| `dompurify` | MPL-2.0 OR Apache-2.0 | In production, through `isomorphic-dompurify`, for HTML sanitization. | Dual-licensed. A recipient may take it under Apache-2.0. |
| `caniuse-lite` | CC-BY-4.0 | Browser-support data, used at build time by `next` and `browserslist`. | The Dockerfile deletes it from the standalone output, so the runtime image does not contain it. The migration image still contains it, and its LICENSE file travels with the package. |
| `design-react-kit` | reported as `BSD*` | The .italia design system components. | Its manifest says `BSD-3`, which is not an SPDX identifier. Its LICENSE file is BSD-3-Clause. |

## Container images and runtime components

Publishing or redistributing an image distributes everything inside it. Base images (Alpine, Debian, Ubuntu) contain packages under their own licenses, including the GPL (BusyBox on Alpine, for example). These packages run as separate programs next to PA Webinar and are not linked with its code. Image keys and profiles are documented in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

| Component | Image and where it is set | License | Notes |
|---|---|---|---|
| Portal | `ghcr.io/italia/pa-webinar:X.Y.Z`, built from `Dockerfile` on `node:22-alpine` (pulled through `mirror.gcr.io` by default) | Node.js: MIT. npm packages: see the report. | The only image with a release SBOM. |
| Migrations | `ghcr.io/italia/pa-webinar:X.Y.Z-migrate` and `:vX.Y.Z-migrate`, the `builder` stage of the same `Dockerfile` | As the portal, plus the development dependencies | Carries the whole workspace dependency tree, development dependencies included. No SBOM. |
| Jitsi Meet web | `ghcr.io/italia/pa-webinar-jitsi-web` (`jitsi-meet.web.image` in `values.yaml`), built from `jitsi/web`. `docker-compose.yml` runs stock `jitsi/web`, pinned to a `stable-<build>` tag. | Apache-2.0 | Modified third-party code. See [Modified third-party code](#modified-third-party-code). |
| Prosody | `jitsi/prosody`, through the `jitsi-meet` subchart, or `jitsi/prosody` with a `stable-<build>` tag in `docker-compose.yml` | Prosody: MIT. Image recipe: Apache-2.0. | The modules in `infra/jitsi/prosody-plugins/` are PA Webinar's own code. |
| Jicofo, Jitsi Videobridge (JVB), Jibri | `jitsi/jicofo`, `jitsi/jvb`, `jitsi/jibri`, through the subchart, or `jitsi/jicofo` and `jitsi/jvb` with a `stable-<build>` tag in `docker-compose.yml` | Apache-2.0 | Jibri is off by default (`jitsi-meet.jibri.enabled`). The Jibri image includes Chrome (Google's terms, **to verify** for redistribution) and ffmpeg. |
| JVB metrics exporter | `systemli/prometheus-jitsi-meet-exporter`, a sidecar the subchart adds to the JVB pod when `jitsi-meet.jvb.metrics.enabled` is set (on in `examples/values-full.yaml` and `values-production.yaml`) | GPL-3.0 | Runs as a separate program in its own container and is not linked with PA Webinar. The subchart's other exporters and Excalidraw are off in every value set the repository ships. |
| Helm subcharts | `jitsi-meet` (jitsi-contrib), `postgresql` and `redis` (Bitnami), locked in `Chart.lock` | jitsi-helm: MIT. Bitnami charts: Apache-2.0. | |
| coturn | `coturn/coturn`, through the subchart when `jitsi-meet.coturn.enabled` is set | BSD-3-Clause | |
| PostgreSQL | `bitnami/postgresql`, pinned by digest inside the tag (`postgresql.image.tag` in `values.yaml`), or `postgres:16-alpine` via `mirror.gcr.io` in `docker-compose.yml` | PostgreSQL License | |
| Redis | `bitnami/redis`, pinned by digest inside the tag (`redis.image.tag` in `values.yaml`), or `redis:7-alpine` in `docker-compose.yml` | Depends on the version: RSALv2, SSPLv1 or AGPLv3 | **To verify.** See [Redis](#redis). |
| kubectl | `bitnami/kubectl`, pinned by digest in `kubectlImage` in `values.yaml`, the default for `jvbScaler.image`, `postprod.orchestrator.image` and `configReloadHook.image` | Kubernetes: Apache-2.0 | |
| curl | `curlimages/curl`: the CronJob images in `values.yaml` and the `cron` service in `docker-compose.yml` | curl license (MIT-style) | |
| Recorder bot | `ghcr.io/italia/pa-webinar-recorder`, on `node:22-bookworm-slim` | Puppeteer: Apache-2.0. Chrome for Testing, downloaded by Puppeteer at build time: **to verify**. | The bot's own npm tree, with its own lockfile, is not in the report. |
| Live captions gateway | `ghcr.io/italia/pa-webinar-captions-gateway`, on `node:22-bookworm-slim` | npm dependencies: `ws` (MIT) and `opus-decoder` (MIT, a WebAssembly build of libopus, BSD-3-Clause, with `@wasm-audio-decoders/common`, MIT). | Own lockfile, not in the report. |
| Live captions engine | `ghcr.io/italia/pa-webinar-captions-engine`, on `debian:bookworm-slim`, with the NeMo-Speech.cpp CPU release downloaded at build time and checked by SHA-256 | NeMo-Speech.cpp: Apache-2.0 for NVIDIA-authored code; its bundled third-party components (llama.cpp and ggml: MIT; the GNU OpenMP and C++ runtime libraries: GPL with the GCC Runtime Library Exception) keep their own terms. | The model is not in the image. See [AI stack and model weights](#ai-stack-and-model-weights). |
| Recorder controller | `ghcr.io/italia/pa-webinar-recorder-controller`, on `node:22-bookworm-slim` | npm dependencies are permissive, for example `@kubernetes/client-node` and `dockerode` (both Apache-2.0). | Own lockfile, not in the report. |
| AI post-production worker | `ghcr.io/italia/pa-webinar-postprod-worker`, on `nvcr.io/nvidia/pytorch` (NVIDIA NGC), with the CUDA libraries that the PyTorch wheels install (`nvidia-*-cu12`, cuDNN 9 among them) | NVIDIA container and cuDNN terms: **to verify** for redistribution. ffmpeg: Ubuntu package. | See [AI stack and model weights](#ai-stack-and-model-weights). |
| AI post-production worker without a GPU | `ghcr.io/italia/pa-webinar-postprod-worker-cpu`, on `python:3.13-alpine` | Python packages, pinned with their whole dependency tree in `infra/ai/worker/requirements-cpu.txt`: `httpx`, `httpcore` and `idna` (BSD-3-Clause), `numpy` (BSD-3-Clause, with bundled 0BSD, MIT, Zlib and CC0-1.0 parts), `pydantic`, `pydantic-core`, `annotated-types`, `typing-inspection`, `anyio` and `h11` (MIT), `typing-extensions` (PSF-2.0), `certifi` (MPL-2.0). ffmpeg: Alpine package, built with GPL components (for example x264), so the image carries GPL-licensed binaries. | Same code as the GPU worker; `infra/ai/worker/requirements-cpu.txt`. The translation of event texts adds no package: it calls the CPU translation engine over HTTP. |
| CPU translation engine | `ghcr.io/ggml-org/llama.cpp:server-b11277`, pinned by digest in `postprod.mt.image` in `values.yaml`, published by the llama.cpp project on Ubuntu 24.04. Rendered only with `postprod.mt.enabled` | llama.cpp and ggml: MIT. Ubuntu packages keep their own terms, among them the GNU C++ and OpenMP runtime libraries (GPL with the GCC Runtime Library Exception), OpenSSL (Apache-2.0) and curl (curl license). | A third-party image that the project does not build. The model is not in the image. See [Machine translation model](#machine-translation-model). |
| vLLM | Not in the chart. The operator deploys it; [docs/POSTPROD.md](docs/POSTPROD.md) shows an example based on `vllm/vllm-openai`. | Apache-2.0 | |
| Mailpit | `axllent/mailpit`, in `docker-compose.yml` only | MIT | A local mail catcher. Not part of the Helm chart. |
| MinIO | `cgr.dev/chainguard/minio` and `minio-client`, in `infra/helm/pa-webinar/examples/minio-minikube.yaml` only | AGPL-3.0 | An object store for evaluation on minikube. Not part of the Helm chart |
| Load-test tooling | Built locally from `scripts/load-test/Dockerfile` on `maven:3.9-eclipse-temurin-17`, plus the Selenium Grid images in `scripts/load-test/` | Temurin: GPL-2.0 with Classpath Exception. Google Chrome stable: Google's terms. jitsi-meet-torture and Selenium: Apache-2.0. | CI does not publish these images. They are for testing only. |

Bitnami now publishes only the `latest` tag of its images in its public registry, so `values.yaml` pins each `bitnami/*` image by digest and explains in a comment how to update it. Before installing, check that the `bitnami/*` images are still available and that their terms suit you.

### Redis

Redis 7.2 and earlier are licensed under BSD-3-Clause. From Redis 7.4 the server is available under RSALv2 or SSPLv1, and Redis 8 adds AGPLv3 as a third option. The chart pins the Bitnami Redis image by digest inside the tag (`redis.image.tag` in `values.yaml`), and the comment next to that value names the release behind the digest, which is in the Redis 8 line. `values.yaml` overrides the subchart's default tag, which Bitnami no longer publishes. `docker-compose.yml` uses `redis:7-alpine`, which resolves to the 7.4 line, under RSALv2 or SSPLv1. None of these options is a permissive license.

PA Webinar talks to Redis over the network through `ioredis` (MIT) and does not link the server. SSPL-1.0 is on the CI block list for npm dependencies, but that check does not reach a server image. The server's terms concern whoever runs and redistributes it. Operators must assess them, and can pin a Redis version, or choose a Redis-compatible server, under terms they accept. Redis settings are in [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

### Modified third-party code

The patched Jitsi web image is the only place where PA Webinar changes third-party code. At build time, `infra/jitsi-web-patched/` rewrites Jitsi Meet's Apache-2.0 web bundle to apply fixes that have no configuration point, and it appends one stylesheet rule. The patch script and the Dockerfile in the repository document every change. The decision is recorded in [ADR-017](docs/adr/017-patched-jitsi-web-image.md), and the build is described in [infra/jitsi-web-patched/README.md](infra/jitsi-web-patched/README.md).

Apache-2.0 section 4(b) asks that modified files carry prominent notices stating that they were changed. The added stylesheet rule carries a comment. The rewritten JavaScript bundle carries no notice. **To verify.**

## AI stack and model weights

The [AI post-production](docs/POSTPROD.md) worker runs in-cluster and reads its weights from a volume mounted at `/models`: its image points `HF_HOME`, `TORCH_HOME` and `PYANNOTE_CACHE` there and sets `HF_HUB_OFFLINE=1`, so Hugging Face Hub downloads are blocked at run time. The operator seeds that volume, and whoever seeds it accepts the model terms. One exception: the AudioSeal watermark generator (`audioseal_wm_16bits`) is loaded with `torch.hub` from huggingface.co, which `HF_HUB_OFFLINE` does not block. Unless it is seeded under `AUDIOSEAL_CACHE_DIR`, each `DUB` job tries to download it at run time (see [infra/ai/worker/README.md](infra/ai/worker/README.md)). The privacy side of recordings and AI outputs is covered in [docs/privacy/recordings-and-ai.md](docs/privacy/recordings-and-ai.md).

No Python counterpart of `license-report.json` exists. `infra/ai/worker/requirements.txt` lists the direct dependencies. To get a complete license listing, produce it from a built image. Licenses below come from each model card, each source repository or the PyPI metadata, as stated.

| Component | Role | License and source | Notes |
|---|---|---|---|
| WhisperX | Transcription pipeline: ASR, word alignment, diarization glue | BSD-2-Clause (repository LICENSE) | |
| faster-whisper, CTranslate2 | ASR runtime | MIT (PyPI metadata) | |
| `Systran/faster-whisper-large-v3` | Speech recognition weights, loaded as `large-v3`, the default of `AI_ASR_MODEL_ID` in `app/src/lib/ai/providers.ts` (the worker falls back to the same value) | MIT (model card) | Converted from `openai/whisper-large-v3`, which is Apache-2.0 per its model card. `AI_ASR_MODEL_ID` replaces it. A replacement model must be assessed on its own terms. |
| pyannote.audio | Diarization library | MIT (repository LICENSE) | Version 4 sends usage telemetry to its vendor unless `PYANNOTE_METRICS_ENABLED=false`, which the worker image sets. Its `pyannoteai-sdk` dependency is a client for the vendor's hosted service and is never called. |
| `pyannote/speaker-diarization-3.1` and `pyannote/segmentation-3.0` | Diarization of single-track recordings | MIT (model cards) | Gated. To download them you accept conditions that ask for your company or university and website, and you need a Hugging Face token when seeding. |
| `pyannote/wespeaker-voxceleb-resnet34-LM` | Speaker embeddings used by the diarization pipeline | CC-BY-4.0 (model card) | Attribution. |
| `pyannote/speaker-diarization-community-1`, `plda` folder | PLDA files that pyannote.audio 4 loads with the diarization pipeline | CC-BY-4.0 (model card) | Gated, like the models above. Attribution. |
| torchaudio `WAV2VEC2_ASR_BASE_960H` | Word alignment for English (WhisperX default) | MIT (torchaudio documentation, from fairseq) | |
| torchaudio `VOXPOPULI_ASR_BASE_10K_IT`, `VOXPOPULI_ASR_BASE_10K_FR`, `VOXPOPULI_ASR_BASE_10K_DE`, `VOXPOPULI_ASR_BASE_10K_ES` | Word alignment for Italian, French, German and Spanish (WhisperX defaults) | CC BY-NC 4.0 (torchaudio documentation) | **To verify.** These are non-commercial terms, and Italian is the default source language. |
| Other WhisperX alignment models | Word alignment for the other languages: one Hugging Face wav2vec2 model per language | Varies | **To verify** for each language an installation transcribes. |
| `mistralai/Mistral-Small-3.2-24B-Instruct-2506` | Default LLM for summaries and translations, set in `app/src/lib/ai/providers.ts` | Apache-2.0 (model card) | `AI_VLLM_MODEL_ID` replaces it. A replacement model must be assessed on its own terms. |
| vLLM | LLM inference server | Apache-2.0 (PyPI metadata) | Deployed by the operator. |
| `piper-tts` | Speech synthesis for dubbing | MIT (PyPI metadata) | Catalog synthetic voices only, no voice cloning. |
| `piper-phonemize` with espeak-ng | Phonemization. The wheel ships `libespeak-ng` as a shared library. | `piper-phonemize`: MIT. espeak-ng: GPL-3.0-or-later. | **To verify.** This puts GPL code in the worker image. |
| `audioseal` and the `audioseal_wm_16bits` weights | Inaudible watermark on dubbed audio | MIT (PyPI metadata, `facebook/audioseal` model card) | The weights are not read from `/models`: `torch.hub` fetches them from huggingface.co unless they are seeded under `AUDIOSEAL_CACHE_DIR` (see above). |
| Punkt sentence-splitting parameters | Sentence splitting during word alignment | Written at image build by `infra/ai/worker/punkt_params.py` | NLTK's pretrained Punkt data is not shipped: the terms of its training corpora are not declared. |
| torch, torchaudio, torchvision, torchcodec, transformers, numpy, pandas, NLTK, httpx, pydantic, webvtt-py, onnxruntime | Runtime libraries | Permissive (BSD-style, Apache-2.0, MIT) | Confirm them with a listing from the built image. |

### Machine translation model

The [machine translation of event texts](docs/POSTPROD.md#event-text-translation) runs `utter-project/EuroLLM-9B-Instruct-2512` on CPU, in a GGUF `Q4_K_M` conversion, at the URL, revision and SHA-256 set in `postprod.mt.model` in `infra/helm/pa-webinar/values.yaml`. The weights are not in any image the project publishes: an init container downloads them when the engine's pod starts, from Hugging Face or from a mirror the operator sets, and checks the SHA-256. Whoever installs the engine accepts the model terms.

| Component | Role | License and source | Notes |
|---|---|---|---|
| `utter-project/EuroLLM-9B-Instruct-2512` | Translation of event titles and descriptions into the 24 official EU languages | Apache-2.0 (model card) | Published by the `utter-project` organization on Hugging Face. |
| `mradermacher/EuroLLM-9B-Instruct-2512-GGUF`, file `EuroLLM-9B-Instruct-2512.Q4_K_M.gguf` | The default conversion that the chart downloads: GGUF, 4-bit `Q4_K_M` quantization | Same terms as the original weights (Apache-2.0) | A third-party conversion, pinned to a revision and checked by SHA-256. An operator who prefers not to rely on it converts the official weights with llama.cpp's `convert_hf_to_gguf.py` and `llama-quantize`, publishes the file on a mirror and sets `postprod.mt.model.url` and `.sha256`. |

### Live captions model

The [live captions](docs/architecture/live-captions.md) engine runs `nvidia/nemotron-3.5-asr-streaming-0.6b` in its Q8_0 GGUF form, at the revision and SHA-256 set in `captions.model` in `infra/helm/pa-webinar/values.yaml`. The weights are not in any image the project publishes: an init container downloads them when the pod starts, from Hugging Face or from a mirror the operator sets, and whoever installs the service accepts the model terms.

| Component | Role | License and source | Notes |
|---|---|---|---|
| `nvidia/nemotron-3.5-asr-streaming-0.6b` | Streaming speech recognition for live captions | OpenMDW-1.1 (model card), stated as ready for commercial use | Trained on NVIDIA proprietary data and public sets (Granary, Multilingual LibriSpeech, Common Voice, FLEURS, VoxPopuli, Europarl-ASR), per the model card. |
| FLEURS, Italian test split | Speech used by the benchmark in `infra/captions/bench/` only, downloaded at run time | CC-BY-4.0 (dataset card) | Not part of any image or installation. |

### Piper voices

The `rhasspy/piper-voices` repository declares MIT. Each voice's `MODEL_CARD` names the dataset that the voice was trained on and that dataset's license. Most voices are fine-tuned from the US English `lessac` voice, so the question about `lessac` reaches them too.

| Voice | Where it comes from | Dataset license in the model card | Notes |
|---|---|---|---|
| `en_US-lessac-medium` | Baked into the image; used for `en` dubbing | Blizzard 2013 Lessac data, under a research license agreement | **To verify** for use outside research. |
| `en_US-amy-medium` | Baked into the image; used for `en` dubbing | "See URL" (Mycroft), fine-tuned from `lessac` | **To verify.** |
| `fr_FR-tom-medium` | Baked into the image; used for `fr` dubbing | AGPLv3 | **To verify.** A copyleft license on a model file inside a distributed image. It is in the voice pool of every French dub made from the baked voices. |
| `fr_FR-siwis-medium` | Baked into the image; used for `fr` dubbing | CC-BY 4.0, fine-tuned from `lessac` | Attribution. |
| `it_IT-paola-medium` | Baked into the image; used for `it` dubbing | Dataset CC0-1.0 (dataset card), fine-tuned from `lessac` | |
| `de_DE-thorsten-medium` | Baked into the image; used for `de` dubbing. Also named in `DEFAULT_VOICES` as the voice to seed under `/models/piper/de/`. | CC0, fine-tuned from `lessac` | |
| `de_DE-kerstin-low` | Baked into the image; used for `de` dubbing | CC0, fine-tuned from `en_US-ryan-low`, whose dataset is CC BY-NC-SA 4.0 | **To verify.** The base voice's data is non-commercial and share-alike. |
| `es_ES-davefx-medium` | Baked into the image; used for `es` dubbing. Also named in `DEFAULT_VOICES` as the voice to seed under `/models/piper/es/`. | CC0, fine-tuned from `lessac` | |
| `es_AR-daniela-high` | Baked into the image; used for `es` dubbing | CC BY-SA 4.0 (OpenSLR 61) | **To verify.** Attribution and share-alike. |

The baked voices are listed in `infra/ai/Dockerfile.worker`, which downloads them from a fixed commit of `rhasspy/piper-voices` and checks every file against its SHA-256; the registry records the same commit and checksums. The worker builds its pool from every voice in `/models/piper/<lang>/` (the default of `AI_TTS_VOICES_PATH` in `app/src/lib/ai/providers.ts`), or in the baked folder when that is empty; `DEFAULT_VOICES` in `infra/ai/worker/tts.py` only names the voice suggested for seeding. An operator who seeds other voices takes on their terms.

## Bundled assets

| Asset | Location | License | Notes |
|---|---|---|---|
| Titillium Web, Roboto Mono and Lora fonts | `app/public/fonts/` | SIL Open Font License 1.1, per the license URL in each bundled file's metadata | The copyright notices travel inside each file's `name` table. The OFL also requires the license text to travel with the fonts, and the folder does not contain it. Lora carries the Reserved Font Name "Lora". See [app/public/fonts/README.md](app/public/fonts/README.md). |
| Waiting-room music | `app/public/audio/waiting-room-default.mp3` | Pixabay Content License | Not under EUPL. The Pixabay license forbids distributing content "on a Standalone basis". **To verify** whether shipping the unmodified file in the public repository and in the image is covered. The waiting room plays it only for an event whose `waitingRoomAudioUrl` points at it; an event without its own audio shows no music toggle. See [app/public/audio/README.md](app/public/audio/README.md). |
| Virtual backgrounds | `app/public/images/virtual-backgrounds/` | Repository license (EUPL-1.2) | Abstract gradients and light effects made for the repository. See [the README](app/public/images/virtual-backgrounds/README.md). |
| Selfie segmentation model | `app/public/models/selfie-segmentation/selfie_segmenter_landscape.tflite` | Apache-2.0 (model card), text in the folder's `LICENSE` | MediaPipe's landscape selfie model, used by the waiting room's background preview in the browser. Trained on Google's own images, which are not distributed. See [its README](app/public/models/selfie-segmentation/README.md). |
| Background-preview engine | `app/public/vendor/mediapipe/`, copied from `@mediapipe/tasks-vision` at install time by the app's `copy-vision` script (and by the `Dockerfile`); not committed | Apache-2.0 | Covered by the `@mediapipe/tasks-vision` entry in the report. |
| Icon sprite | `app/public/svg/sprites.svg`, generated from `bootstrap-italia` at install time by the app's `copy-sprites` script (and by the `Dockerfile` in the image); not committed | BSD-3-Clause | Covered by the `bootstrap-italia` entry in the report. |
| Logo and default watermark | `app/public/images/logo/`, `app/public/images/default-watermark.svg` | Project artwork | The repository states no separate license or trademark policy for them. |
| The square (waiting room) | `lobby/` | Repository license (EUPL-1.2) | The lobby draws its avatars and scenery in code and bundles no third-party art. |
| PDF viewer worker (pdf.js) | `/_next/static/media/pdf.worker.min.<hash>.mjs` in the build output, emitted at build time from `pdfjs-dist/legacy/build/`; not committed | Apache-2.0 | Covered by the `pdfjs-dist` entry in the report. The live room serves it to its own browsers to show presented PDFs, with no CDN. The build's minifier processes it like the rest of the bundle and drops the upstream comment header, as it does for every bundled dependency. |

## Adding a third-party component

Record every new component here, or in `license-report.json` for the npm workspaces, before the change is merged:

- **npm dependency in `app/` or `lobby/`.** Run `npm run license:report` and commit the report with `package-lock.json`. If the new license is not in the permissive group, say so in the pull request and add a row to [npm licenses assessed individually](#npm-licenses-assessed-individually).
- **npm dependency in `infra/recorder/`, `infra/recorder-controller/` or `infra/captions/gateway/`.** The report does not cover these trees, although `npm run license:check` reads their lockfiles. Check the license, and add a note to the component's row if the license is not permissive.
- **Python dependency of the AI worker.** Check the PyPI metadata and the source repository. Add a row to [AI stack and model weights](#ai-stack-and-model-weights) if the license is not permissive.
- **Container image or chart dependency.** Add a row to [Container images and runtime components](#container-images-and-runtime-components). Prefer a pinned tag or digest over `latest` when the license depends on the version.
- **Model weights or voices.** Read the model card and the license of the training dataset. Record both here, add an entry to `scripts/licenses/models.json` ([The model registry](#the-model-registry)), and document any gating terms in [docs/POSTPROD.md](docs/POSTPROD.md). `npm run license:check` tells you what the entry is missing.
- **Font, image or sound.** Commit its license text next to the file, and add a row to [Bundled assets](#bundled-assets). Prefer assets made for the repository.

## Open points

These points need a decision by the maintainers. Each one is described in the section it links to.

- **EUPL text in the images.** `LICENSE` holds the full text, but the images do not carry it. Redistributors must include a copy of the license (EUPL Article 5), so adding it to the images would make that obligation easy to meet. [Reusing PA Webinar](docs/REUSE.md#eupl-12-in-plain-words) already tells adopters to include a copy. See [PA Webinar's license](#pa-webinars-license).
- **Report generator.** It omits platform-specific packages because it assumes they share their parent's license. That assumption does not hold for libvips. The omitted binaries can be seen in the image SBOM. See [The npm report](#the-npm-report-license-reportjson) and [Release SBOMs](#release-sboms).
- **GPL code in the AI worker image.** espeak-ng, through `piper-phonemize`. See [AI stack and model weights](#ai-stack-and-model-weights).
- **Non-commercial alignment weights.** The default alignment models for Italian, French, German and Spanish are CC BY-NC 4.0. See [AI stack and model weights](#ai-stack-and-model-weights).
- **Piper voices.** `fr_FR-tom-medium` is AGPLv3, several voices descend from `lessac`, whose data is under a research license, `de_DE-kerstin-low` descends from `en_US-ryan-low`, whose data is CC BY-NC-SA 4.0, and `es_AR-daniela-high` is trained on CC BY-SA 4.0 data. See [Piper voices](#piper-voices).
- **Redis license.** The release pinned by the chart is in the Redis 8 line (RSALv2, SSPLv1 or AGPLv3), and Compose uses the 7.4 line (RSALv2 or SSPLv1). No option is permissive. See [Redis](#redis).
- **Redistribution terms of vendor binaries.** The NVIDIA base image and cuDNN in the worker image, Chrome for Testing in the recorder image, and Chrome in the Jibri image. See [Container images and runtime components](#container-images-and-runtime-components).
- **Change notice in the patched Jitsi bundle.** See [Modified third-party code](#modified-third-party-code).
- **Font license texts and the waiting-room track.** See [Bundled assets](#bundled-assets).
