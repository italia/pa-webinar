# Security architecture

This page owns the application's security controls and their limits: where the trust boundaries are, how requests are handled, why there is no CSRF token, how content is sanitized, how personal data and secrets are protected at rest, how abuse is limited, how the services trust each other, how the pods are hardened, and what gets logged.

It is written for security reviewers and auditors of an adopting public administration (PA), and for developers who change any of these controls. Each statement names the file that implements it. Where protection depends on how an installation is deployed, the page says so and names the setting.

Related pages:

- Every credential, session, cookie and the Jitsi JWT: [Identity, access and tokens](identity-and-access.md).
- The exact Content Security Policy and its companion headers: [Content Security Policy](../SECURITY-CSP.md).
- Supply chain, CI isolation, scanners, SBOMs and vulnerability reporting: [Security policy](../../SECURITY.md).
- Which columns hold personal data, retention and data-subject rights: [Privacy and data protection](../GDPR.md). Encryption mechanics: [Data model](data-model.md#encrypted-fields).
- Network design, firewall and TURN decisions: [Infrastructure](../INFRASTRUCTURE.md#networking).

## At a glance

| Area | What the code does | Where it stops | Details |
|---|---|---|---|
| Transport | The chart's default Ingress terminates TLS with a cert-manager certificate. Page responses carry HSTS | Inside the cluster, the ingress, the jobs and the portal talk plain HTTP, and the chart's Redis URL uses no TLS | [Trust boundaries](#trust-boundaries-and-surfaces) |
| Authentication | Seat tokens, staff sessions and a machine key. Every API route checks its own caller | The middleware guards pages only, never `/api/*` | [Authentication](#authentication-and-authorization) |
| Input | Mutations are route handlers only. Bodies are validated with Zod. One wrapper maps errors | A few streaming and read-only routes build their own responses | [Request handling](#request-handling) |
| CSRF | No token. A request that changes state is refused when the browser marks it as coming from another site (`Sec-Fetch-Site`, `Origin`). JSON is read only from requests that declare it. Bearer tokens and `SameSite=Lax` cookies add to it | `GET` is not checked, so it must never change state | [CSRF stance](#csrf-stance) |
| Browser | Nonce-based CSP with `'strict-dynamic'`, `frame-ancestors 'none'`, HSTS, `nosniff`, Referrer-Policy, Permissions-Policy | Page responses only. `style-src` keeps `'unsafe-inline'` | [Browser headers](#browser-security-headers) |
| Content | Markdown goes through a DOMPurify allowlist. Chat text is never parsed as HTML | Three administrator-authored HTML fields are not sanitized | [Content sanitization](#content-sanitization) |
| Data at rest | AES-256-GCM on personal fields, a keyed email hash, and placeholder keys refused in production | Object contents rely on the storage provider. The key rotates in phases ([Rotating the personal-data key](../install/checklists.md#rotating-the-personal-data-key)); the email hash key, `APP_SECRET`, does not | [Data protection](#data-protection-at-rest) |
| Abuse | Per-route rate limits. Sign-in, sign-in links, the second sign-in step and the data-subject routes count in Redis, once for every replica | The other limits live in each pod's memory and multiply by the replica count. With Redis not answering, the shared limits count per pod too | [Rate limits](#rate-limits-and-abuse-controls) |
| Service to service | One machine key, internal routes refused on the public host, an HMAC on the recording webhook, presigned storage URLs, SSRF guards | The internal-address check reads headers, not the network | [Service-to-service trust](#service-to-service-trust) |
| Runtime | Portal and job pods run non-root, with a read-only root filesystem, seccomp and no capabilities | Jitsi pods keep upstream defaults. The NetworkPolicy is opt-in and covers the portal pods only | [Runtime hardening](#runtime-hardening) |
| Logs | No IP address, query string or body in application logs | This is a coding rule, not a filter. Ingress logs record query strings | [Logging](#logging) |

## Trust boundaries and surfaces

The diagram shows a Helm installation. On a single VM, Docker Compose runs the same components as containers: the same credentials apply, and the scheduled jobs are the `cron` service.

```mermaid
flowchart TB
  people["Visitors, registrants,<br/>guests, moderators"]:::ext
  staff["Staff browsers<br/>organizers, administrators"]:::ext

  subgraph edge["Boundary: cluster edge"]
    ing["Ingress controller<br/>TLS, routes every path"]:::risk
    udp["JVB UDP port and TURN"]:::risk
  end

  subgraph ns["Release namespace"]
    app["Portal<br/>pages and /api/*"]:::portal
    jitsi["Jitsi web and Prosody<br/>conference host"]:::media
    jvb["Jitsi Videobridge"]:::media
    jobs["Cluster jobs<br/>CronJobs, JVB scaler, recorder,<br/>AI worker, controllers"]:::job
  end

  subgraph stores["Datastores"]
    pg[("PostgreSQL")]:::data
    redis[("Redis")]:::data
    blob[("Object storage")]:::data
  end

  people -- "nothing, Bearer seat token<br/>or event cookie" --> ing
  staff -- "admin_session cookie" --> ing
  people -- "SRTP media" --> udp
  ing -- "portal host" --> app
  ing -- "conference host:<br/>portal-signed JWT" --> jitsi
  udp --> jvb
  app -. "signs the JWT Prosody checks<br/>shared JITSI_JWT_SECRET" .-> jitsi
  jobs -- "x-api-key<br/>CRON_API_KEY" --> app
  app -- "password" --> pg
  app -- "password" --> redis
  app -- "provider credentials" --> blob
  jobs -- "presigned URLs<br/>from the portal" --> blob

  classDef ext fill:#EEF1F4,stroke:#5C6F82,color:#17324D
  classDef risk fill:#FBE9EC,stroke:#D1344C,color:#17324D,stroke-width:2px
  classDef portal fill:#E6F0FA,stroke:#0066CC,color:#17324D,stroke-width:2px
  classDef media fill:#E0F5F5,stroke:#00A3A3,color:#17324D
  classDef job fill:#FDF1E3,stroke:#CC7A00,color:#17324D
  classDef data fill:#E5F3EE,stroke:#008055,color:#17324D
  style edge fill:#FFFFFF,stroke:#D1344C,color:#17324D,stroke-dasharray:6 4
  style ns fill:#FFFFFF,stroke:#17324D,color:#17324D
  style stores fill:#FFFFFF,stroke:#008055,color:#17324D
```

### Surfaces

| Surface | Paths | What authenticates the caller |
|---|---|---|
| Public pages | `/{locale}/…` outside `/admin` | Nothing for public content. The live page and the registration pages check a seat token, an event cookie or a join grant |
| Public API | `/api/events/…`, `/api/gdpr/…`, `/api/rubrica/opt-out`, `/api/assets/…`, `/api/avatar`, `/api/og/…`, `/api/status/…`, `/api/changelog/…`, `/api/organizations/suggestions`, `/api/public/…`, `/api/openapi.json`, `/api/jitsi-branding.json`, `/api/health`, `/api/ready` | It depends on the route: nothing, a seat token (`Authorization: Bearer`, or `?token=` on most routes when the header is missing), an event cookie, or a signed token from an email link |
| Administration area | `/{locale}/admin/…` pages, `/api/admin/…`, `/api/staff/…` | The `admin_session` cookie, checked again by page guards and staff guards. The event management page also opens with the event's primary moderator token |
| Live room and streams | `/{locale}/events/{slug}/live`, `/api/events/{param}/chat/stream`, `…/control/stream`, `…/live/stream` | The read rule of each panel. The chat stream takes its token as `?token=`, because `EventSource` cannot set headers |
| Conference host | `https://meet.webinar.example.com`, the JVB UDP port, TURN | A portal-signed JWT that Prosody verifies. Media is encrypted per hop with DTLS-SRTP |
| Internal and scheduled endpoints | `/api/internal/…`, `/api/cron/…`, `/api/metrics`, `/api/webhooks/recording` | The internal address, then `CRON_API_KEY`; for the metrics `METRICS_API_KEY`, or `CRON_API_KEY` while it is unset. The webhook also takes an HMAC signature when one is configured |
| Cluster jobs | CronJobs, JVB scaler, recorder controller and bot, AI orchestrator and worker | Each receives only the keys it needs. The JVB scaler, the recorder controller and the AI orchestrator hold a namespaced Role, and so does the configuration reload hook. See [Kubernetes API access](#kubernetes-api-access) |
| Datastores | PostgreSQL, Redis, object storage, SMTP relay | Passwords and provider credentials, held by the portal |

### What the diagram implies

- **The ingress routes every path.** The chart's default Ingress sends the whole portal host (prefix `/`) to the portal. `/api/internal/…`, `/api/cron/…`, `/api/metrics` and the recording webhook answer `404` to a request that came through the ingress or names the public host, with or without the key; `ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST=true` turns that off. See [Service-to-service trust](#service-to-service-trust).
- **Some infrastructure data is public by design.** The public status page (`/status`) reads `/api/status/…`. These routes disclose component health with the error codes of failed probes, replica counts, the public hostnames and ports, the deployment mode, the application version and the titles of upcoming public events (instant calls excluded). They disclose no personal data, no credential and no in-cluster address. The Kubernetes namespace, the in-cluster ports and the runtime version are only in the infrastructure map an administrator receives, and no answer carries the message of a failed check, only its error code. Each pod computes these answers at most once every few seconds and serves them to every request in between, so polling them does not multiply the queries and probes behind them. `/api/status/metrics` runs only PromQL queries from a fixed allowlist. The status page is on by default (`statusPageEnabled` in `app/prisma/schema.prisma`, see [Runtime settings](../configuration/runtime-settings.md#public-features)), and an administrator can turn it off (`app/src/lib/status-page.ts`). The page then answers 404, and so do `/api/status/infrastructure`, `/api/status/metrics` and `/api/status/postprod` for everyone except administrators. `/api/status` returns only the bridge and recorder readiness that the live room polls. See [Monitoring and health](../operations/monitoring.md).
- **The conference host admits only portal tokens.** With `jitsi-meet.enableAuth: true` and `jitsi-meet.enableGuests: false`, a room opened directly on the conference host admits no one without a valid JWT. An optional Ingress redirects the root of the conference host to the portal. Both are described in [Restricting direct access to the Jitsi host](jitsi-integration.md#restricting-direct-access-to-the-jitsi-host). Conference-level moderator rights follow the token's role through the Prosody modules and Jicofo settings that the chart and Docker Compose wire by default ([Server-side role enforcement](jitsi-integration.md#server-side-role-enforcement)).
- **The bridge sees media.** Each browser encrypts its media to the bridge. The bridge is a selective forwarding unit, so it handles the media in clear, and so do Jibri and the recorder bot. That is one reason they run inside the operator's own cluster ([Media path](jitsi-integration.md#media-path)).
- **Plaintext inside the namespace.** Traffic between the ingress and the portal, and between the jobs and the portal, is plain HTTP. The Redis URL that the chart composes (`redis://…`) is authenticated with a password but not encrypted. Redis carries chat messages and square presence in clear ([Live interaction](live-interaction.md#redis-availability)). PostgreSQL transport security depends on the `DATABASE_URL` the operator supplies.

## Authentication and authorization

The access model is owned by [Identity, access and tokens](identity-and-access.md). What matters for a security review:

| Caller | Credential | Travels as |
|---|---|---|
| Visitor | None | — |
| Guest | A typed name, plus a join-grant cookie on password-protected events | Request body, `join_granted_<eventId>` |
| Registrant | The personal access token | `?token=` on landing pages, then `Authorization: Bearer`. The `event_access_<eventId>` cookie ties the registrant's identity to the browser that registered |
| Moderator or speaker | The primary moderator token or a named grant | `?token=` on landing pages, then `Authorization: Bearer` |
| Staff | The `admin_session` cookie: an HS256 JWT signed with `APP_SECRET` | Cookie |
| Machine | `CRON_API_KEY`, plus an HMAC signature on the recording webhook | `x-api-key`, or `Authorization: Bearer` |

- **The middleware is not a security boundary for the API.** The matcher in `app/src/middleware.ts` excludes `/api`, `/_next`, `/_vercel` and every path with a file extension. Under `/{locale}/admin` it checks the signature and the role claim of `admin_session`, without reading the database. Route handlers enforce API access themselves. See [Where authorization is enforced](identity-and-access.md#where-authorization-is-enforced).
- **Staff roles are read again on every request.** The staff guards read the account row once per request, so deactivating an account or demoting it takes effect at once. A guard test, `app/src/lib/auth/staff-access.test.ts`, fails when an administration route or page declares no audience. It also fails when a route opens to organizers without being on its allowlist.
- **A token identifies a seat, not a person.** A forwarded link carries the seat with it. Actions that act as an author need a per-person identity ([Seats and people](identity-and-access.md#seats-and-people)).
- **Secrets are compared in constant time.** `constantTimeEqual()` in `app/src/lib/auth/moderator.ts` hashes both sides with SHA-256 and compares the digests with `timingSafeEqual`, so neither the content nor the length leaks through timing.
- **Jitsi trusts the portal's signature.** The portal signs an event-scoped HS256 JWT without the email address, and Prosody verifies it with the same secret ([The Jitsi JWT](identity-and-access.md#the-jitsi-jwt), [ADR-004](../adr/004-jitsi-jwt.md)).

## Request handling

### Route handlers only

Every mutation is a route handler under `app/src/app/api/**/route.ts`. The application has no Server Actions: no module declares `'use server'`. Pages are Server Components that read data. The decision is recorded in [ADR-002](../adr/002-nextjs-fullstack.md), and the route families are described in [API surface](api.md).

### Validation

- **JSON bodies.** Routes that accept a JSON body validate it with a Zod schema, either from `app/src/lib/validation/` or declared next to the route.
- **Single values.** A few routes take a single value, such as the instance API key (`ADMIN_API_KEY`) or a join password, and check it by hand.
- **Malformed JSON.** `parseJsonBody()` in `app/src/lib/api-handler.ts` turns malformed JSON into a 400 `INVALID_BODY`, and refuses a body over 10 MiB (`JSON_BODY_MAX_BYTES`) with 413 `PAYLOAD_TOO_LARGE` before reading it whole: from `Content-Length` when present, counting the bytes as they arrive otherwise. The public JSON routes of the live room go through it.
- **Size.** On ingress-nginx, the chart's Ingress caps request bodies at 30 MiB (`nginx.ingress.kubernetes.io/proxy-body-size: "30m"` under `ingress.annotations` in `infra/helm/pa-webinar/values.yaml`). The cap sits above the largest file the portal accepts through itself, a 25 MiB event material (`MATERIAL_FILE_MAX_BYTES` in `app/src/lib/validation/materials.ts`) plus the multipart framing, so every file an upload route allows gets past the ingress. Upload routes enforce their own, lower size caps: images, audio and documents on the asset upload route, and chat attachments. JSON routes keep the 10 MiB cap above, so the higher ingress limit serves only the uploads. Recordings and videos do not pass through the portal: they go straight to storage through signed URLs. When `ingress.className` is one of `ingress.nonNginxClassNames`, the chart drops every `nginx.ingress.kubernetes.io/*` annotation, so other controllers get no body cap from the chart.

### The error wrapper

Almost every handler is wrapped in `withErrorHandling()` (`app/src/lib/api-handler.ts`). The wrapper sends every thrown error through one mapper, `errorResponse()` in `app/src/lib/errors.ts`, then writes one log line and updates the HTTP metrics.

```mermaid
flowchart LR
  req["Request to /api/*<br/>(the middleware does not run)"]:::neutral --> wrap{"Handler wrapped in<br/>withErrorHandling?"}:::dark
  wrap -- "yes" --> checks["Checks inside the handler<br/>caller: staff guard, seat token,<br/>cron key or none<br/>rate limit<br/>body: Zod schema"]:::primary
  checks --> logic["Handler logic"]:::green
  logic --> ok["Response"]:::green
  checks -- "throws" --> err["errorResponse()<br/>AppError: its status and code<br/>Zod error: 422 with issues<br/>anything else: 500,<br/>generic body, error logged"]:::red
  logic -- "throws" --> err
  ok --> log["One JSON log line<br/>method, path, status, duration<br/>and the HTTP metrics"]:::teal
  err --> log
  wrap -- "no: SSE streams, probes,<br/>public read-only helpers" --> own["Builds its own responses<br/>no log line, no metrics"]:::amber

  classDef neutral fill:#EEF1F4,stroke:#5C6F82,color:#17324D
  classDef dark fill:#E8ECF1,stroke:#17324D,color:#17324D
  classDef primary fill:#E6F0FA,stroke:#0066CC,color:#17324D
  classDef teal fill:#E0F5F5,stroke:#00A3A3,color:#17324D
  classDef green fill:#E5F3EE,stroke:#008055,color:#17324D
  classDef amber fill:#FDF1E3,stroke:#CC7A00,color:#17324D
  classDef red fill:#FBE9EC,stroke:#D1344C,color:#17324D
```

What a caller can learn from an error:

- **`AppError` and its subclasses.** The response is the error's status with `{ error, code }`. `details` is included only for `VALIDATION_ERROR`, or for every error when `NODE_ENV=development`. `RateLimitError` adds `Retry-After`.
- **Prisma errors.** A unique-constraint violation becomes 409 `CONFLICT`, and a missing record becomes 404 `NOT_FOUND`.
- **Zod errors.** They become 422 `VALIDATION_ERROR` with the `issues` list, which echoes the offending paths and messages back to the caller.
- **Anything else.** The response is 500 `{ "error": "Internal server error", "code": "INTERNAL_ERROR" }`. The full error is logged on the server only.

### Routes without the wrapper

| Route | Kind | What differs |
|---|---|---|
| `/api/events/{param}/chat/stream`, `…/control/stream`, `…/live/stream` | Long-lived SSE streams | The chat stream maps its authorization errors through `errorResponse()` itself. None of the three writes the log line or the metrics |
| `/api/assets/{…}` | Streams file bytes | Its own plain-text 400, 404 and 502 responses |
| `/api/avatar`, `/api/avatar/photo/{id}`, `/api/jitsi-branding.json`, `/api/openapi.json` | Public, read-only, cacheable | They answer `Access-Control-Allow-Origin: *` |
| `/api/avatar/person/{id}` | Photo of an event's person | Public and cacheable only while the person is shown on a visible event page. Otherwise it answers staff only, with `Cache-Control: private, no-store` and no cross-origin headers ([Routes outside the wrapper](api.md#routes-outside-the-wrapper)) |
| `/api/ready` | Readiness probe | Its 503 body includes the database error message, and the route is reachable through the ingress |

A new route should use the wrapper. The conventions are in [Extending PA Webinar](../development/extending.md).

## CSRF stance

PA Webinar has no CSRF tokens, and it has no OAuth flow, so it has no OAuth `state` either. Staff sign in with the instance API key or a one-time sign-in link ([Staff sign-in](identity-and-access.md#staff-sign-in)). Protection against forged requests comes from what the browser says about where a request comes from, and from the way callers authenticate:

- **Requests from another site that change state are refused.** `withErrorHandling()` in `app/src/lib/api-handler.ts` wraps every route that changes state (the routes outside it answer only `GET`). For `POST`, `PUT`, `PATCH` and `DELETE` it answers `403` `CROSS_SITE_REQUEST`, before the route runs, when the browser marks the request `Sec-Fetch-Site: cross-site`, or when an `Origin` header is present and is neither the origin of `NEXT_PUBLIC_APP_URL` nor that of the host the request was sent to (its `Host` header, which a page on another site cannot choose; when `NEXT_PUBLIC_APP_URL` is `https`, only over `https`, but for a loopback address such as a port-forward). `Origin: null`, which sandboxed frames send, is refused. A request without `Origin` passes: browsers send it on every request of this kind, servers do not, and the services that call the portal (the recorder, its controller, the post-production worker, Jibri, Prosody, the captions gateway and the scheduled jobs) authenticate with headers. No route accepts browser requests that change state from another site; one that had to would say so in the route, not in the check. The cases are tested in `app/src/lib/api-handler.test.ts`.
- **JSON only from requests that declare it.** `parseJsonBody()` answers `415` `UNSUPPORTED_MEDIA_TYPE`, without reading the body, unless `Content-Type` is `application/json` or a `+json` type, and `readFormFile()` in `app/src/lib/uploads/multipart.ts` takes only `multipart/form-data`. A `text/plain` or URL-encoded body, which a page on another site can make a browser send without asking the portal first, is never read as JSON. The two routes whose body is optional read it the same way: event duplication answers `415`, and the start of post-production jobs (`leggiCorpoAvvio()` in `app/src/lib/ai/voice-consent.ts`) treats it as empty. The internal routes for services, which require `x-api-key`, read their JSON directly.

- **Headers the browser never adds on its own.** Seat tokens and machine keys travel in `Authorization` or `x-api-key` headers, which only the page's own script sets. Most routes that read a seat token accept it from `Authorization: Bearer` and, when that header is missing, from `?token=`. The portal's own pages use the query form only on magic-link landing pages and on the chat stream. The shared extractor, `extractModeratorToken()` in `app/src/lib/auth/moderator.ts`, logs a one-time warning when an API call uses it. Either way, a forged request can carry a token only if the attacker already has it.
- **`SameSite=Lax` on every cookie.** `admin_session`, `event_access_<eventId>` and `join_granted_<eventId>` are all `SameSite=Lax` and `HttpOnly`, and `Secure` in production. Browsers leave them off cross-site subrequests and cross-site `POST`, `PUT` and `DELETE` requests. They do send them on top-level `GET` navigations. Because the attribute is set explicitly, the grace period some browsers grant to cookies without a `SameSite` attribute does not apply. The cookies are listed in the [cookie inventory](identity-and-access.md#cookie-inventory).
- **No CORS on the API.** API responses carry no CORS headers, except the four public read-only routes above. Another origin can neither read API responses nor get a preflighted request, such as one with a JSON content type, past the browser.

```mermaid
flowchart TB
  forged["A page on another origin makes<br/>the browser send a request to the portal"]:::ext
  forged --> how{"How does the route<br/>authenticate its caller?"}:::dark
  how -- "Bearer seat token,<br/>x-api-key" --> s1["Never attached by the browser:<br/>the forged request carries nothing"]:::green
  how -- "nothing:<br/>public route" --> s2["No ambient authority to borrow;<br/>rate limits and validation apply"]:::neutral
  how -- "cookie: admin_session,<br/>event_access_*, join_granted_*" --> site{"Same site as the portal?<br/>same registrable domain"}:::dark
  site -- "no: cross-site" --> nav{"Top-level GET<br/>navigation?"}:::dark
  nav -- "no: POST form, fetch,<br/>PUT, DELETE, frame, image" --> s3["SameSite=Lax:<br/>the cookie is not sent"]:::green
  nav -- "yes" --> s4["The cookie is sent:<br/>a GET must never change state"]:::amber
  site -- "yes: a sibling host,<br/>for example the conference host" --> s5["The cookie is sent, and so is the<br/>sibling's Origin: a POST, PUT, PATCH<br/>or DELETE is refused with 403<br/>before the route runs. A GET is not<br/>checked and must not change state"]:::amber

  classDef ext fill:#EEF1F4,stroke:#5C6F82,color:#17324D
  classDef dark fill:#E8ECF1,stroke:#17324D,color:#17324D
  classDef neutral fill:#FFFFFF,stroke:#5C6F82,color:#17324D,stroke-dasharray:4 3
  classDef green fill:#E5F3EE,stroke:#008055,color:#17324D
  classDef amber fill:#FDF1E3,stroke:#CC7A00,color:#17324D
  classDef red fill:#FBE9EC,stroke:#D1344C,color:#17324D,stroke-width:2px
```

What this means in practice:

- **A host on the portal's registrable domain no longer reaches its mutations.** Browsers decide `SameSite` by the registrable domain, not by the exact host, so a page on a sibling host (in the recommended layout, the conference host) makes requests that carry staff and event cookies. The ones that change state carry the sibling's `Origin` and are refused; a form `POST` or a `text/plain` `fetch` would not be read as JSON either. Its `GET` requests reach the portal with the cookies, as from any page: still host nothing on the portal's domain that runs content you do not control.
- **A cookie-authenticated `GET` must never change state.** This is a rule for developers: top-level cross-site navigations carry `SameSite=Lax` cookies.
- **The material open count takes only preflighted requests.** `POST /api/events/{slug}/materials/{id}/opened` needs no credential, so a page on another origin could otherwise make its visitors' browsers inflate the count. The route counts only a request that declares `Content-Type: application/json`, which needs a preflight the API does not answer, and answers anything else with `204` without counting ([Materials](live-interaction.md#materials)).
- **Do not add CORS at the edge.** An ingress or gateway that answers `/api` with a permissive `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials` would remove the read protection.
- **Portal pages cannot be framed.** `frame-ancestors 'none'` and `X-Frame-Options: DENY` stop clickjacking. Embedding portal pages in another site is not supported.
- **Server-side integrations are unaffected.** They authenticate with headers, not cookies. A browser integration on another origin cannot use a staff session at all.

## Browser security headers

`applySecurityHeaders()` in `app/src/middleware.ts` sets the headers below on every response that passes through the middleware. That means page responses under `/{locale}/…`. API responses, `/_next` assets, public files and the redirects the middleware issues carry none of them. `/api/assets/{…}` sets its own `X-Content-Type-Options: nosniff` ([Uploaded files](#uploaded-files)).

| Header | Value, in short |
|---|---|
| `Content-Security-Policy` | Built per request: a fresh nonce with `'strict-dynamic'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` and `form-action 'self'`. Frames are limited to the portal and the conference host. `style-src` keeps `'unsafe-inline'`. The directive values are in [Content Security Policy](../SECURITY-CSP.md#content-security-policy-directives) |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin`, so a page URL carrying `?token=` is never sent in full to another origin |
| `Permissions-Policy` | Camera, microphone and screen capture for the portal and the conference host only. Geolocation off |

Consequences worth knowing:

- **Development builds are looser.** When `NODE_ENV` is not `production`, `script-src` also allows `'unsafe-eval'`, which the development server needs.
- **`includeSubDomains` reaches every host under the portal's name.** That includes a conference host such as `meet.webinar.example.com`. The `preload` token has no effect until the operator submits the domain to the browsers' preload list.
- **External images are blocked.** Markdown descriptions may reference images on other hosts, and the sanitizer keeps them, but `img-src` blocks them on the page. Upload the image instead.
- **Headers on other responses are the ingress's job.** HSTS or other headers on API responses and static files come from the ingress, if anything sets them.

The complete policy, the nonce mechanics, the storage-host mapping and a test plan are in [Content Security Policy](../SECURITY-CSP.md).

## Content sanitization

### Markdown

Event descriptions and AI summaries are written in Markdown and rendered by `renderMarkdown()` in `app/src/components/ui/markdown.tsx`. The function runs `marked` (GitHub-flavored, with line breaks), then DOMPurify (`isomorphic-dompurify`). The authors are staff and holders of a moderator link (the primary link or a named `MODERATOR` grant) for descriptions, and the AI pipeline and staff for summaries. Every visitor sees the result, so the sanitizer is what stands between an author and the visitors' browsers.

- **Tags.** Only headings, paragraphs and line breaks, emphasis (`strong`, `em`, `u`, `s`, `del`, `ins`), lists, `blockquote`, `pre` and `code`, links, images, `figure` and `figcaption`, and tables survive. Anything else is removed, including `script`, `style`, `iframe`, `form`, `svg`, `embed` and `details`.
- **Attributes.** The allowlist is `href`, `title`, `alt`, `src`, `target`, `rel` and `class`. A hook keeps `href` only on `<a>` and `src` only on `<img>`. `style`, `id` and event-handler attributes are removed. DOMPurify's default still lets `data-*` attributes through, and they are inert.
- **Links.** Every link gets `target="_blank"` and `rel="noopener noreferrer"`, whatever the author wrote, which prevents reverse tabnabbing.
- **URI schemes.** DOMPurify's default check applies. A `javascript:`, `vbscript:` or `data:` link loses its `href`, and the link text remains. `data:` URIs stay allowed on images, as DOMPurify allows by default. The default list also admits link schemes such as `mailto:` and `tel:`.

### Chat text

`linkifyChat()` in `app/src/lib/chat/linkify.tsx` renders chat messages as React text nodes, so no HTML in a message is ever interpreted. Only `http://` and `https://` URLs become links, which open in a new tab with `rel="noopener noreferrer nofollow"`.

### Administrator-authored HTML

Four site settings are written into pages as raw HTML, **without sanitization**:

- `customHomeHtml`, when the home page mode is custom (`app/src/app/[locale]/page.tsx`);
- `privacyPolicy`, the privacy notice;
- `termsAndConditions`, the terms and conditions (`/terms`);
- `accessibility`, the accessibility statement.

The last three are rendered through `app/src/components/layout/legal-document-page.tsx`. The site settings form also renders the privacy notice and the terms being edited as a raw preview, in the administrator's own browser (`app/src/components/admin/site-settings/pages-tab.tsx`). Only administrators can change site settings (`/api/admin/settings` requires an administrator session). The CSP is the backstop: in browsers that support `'strict-dynamic'`, a `<script>` element or inline event handler in that HTML carries no nonce and does not run. Markup and inline styles do render. Treat these fields as code: whoever holds an administrator session decides what every visitor's home page contains.

Two other values reach the page as markup, and both are constrained:

- `primaryColor` must match `^#[0-9A-Fa-f]{6}$` before it is written into a `<style>` element.
- The event page's JSON-LD block escapes every `<`, so its content cannot close the `<script>` element.

### Uploaded files

- **Administration assets.** Images, audio and documents (logos, covers, waiting-room audio, materials) are sent through the portal to `/api/admin/assets/upload-url`. The route checks each file against a per-type MIME allowlist and size cap. It then verifies that the content's magic bytes match the declared type (`contentMatchesDeclaredMime` in `app/src/lib/utils/mime-sniff.ts`). The image allowlist includes SVG, which is why serving forces a download for it (below).
- **Chat attachments.** Only a moderator, a speaker or a registrant can upload one. Guests cannot. Attachments are limited to images and PDF, checked against their magic bytes, capped at 10 MiB (`app/src/lib/chat/attachments.ts`) and rate-limited per sender.
- **Event materials uploaded from the room.** A moderator (the primary moderator link or a named `MODERATOR` grant, not a speaker) can upload a file from the room's materials panel through `POST /api/events/{slug}/materials/upload`. The portal receives the file and writes it to storage itself. It applies the same MIME allowlist and magic-byte check as the document asset type (`MATERIAL_FILE_MIME_TYPES` in `app/src/lib/validation/materials.ts`) and caps a file at 25 MiB. It allows 10 uploads per minute per IP address and event, and it refuses a new file once the event holds 50 material files or 500 MiB of them (`MATERIAL_FILES_PER_EVENT_*`). The older route `POST /api/events/{id}/files` still exists and hands out a signed upload URL without inspecting the content, but no page calls it.
- **Profile photos.** A registrant, in a browser that has opened the entry link from a registration email, can upload one photo from the waiting room through `POST /api/events/{slug}/profile-photo`. Named grants and the shared moderator link cannot: staff choose a grant's address, so holding its link does not prove it. The server reads at most 150,000 bytes of the body as it streams in, accepts only JPEG, PNG and WebP, recognized by their magic bytes (`sniffImageType` in `app/src/lib/profile-photo.ts`), never SVG, and refuses an image larger than 4096×4096 pixels before decoding it. It then re-encodes every upload with sharp as a 256×256 JPEG, first frame only, without metadata (`normalizePhoto`), so what it stores and serves is always an image it produced. The portal loads sharp, a native module, only when it processes an upload. It allows 10 uploads per hour per email address. The photo is stored in the database and served by `/api/avatar/photo/{id}` with the stored type, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`, so it cannot run as a document. The address is a random UUID, unauthenticated because the conference on another origin loads it, and every participant receives it in the conference ([Avatars](identity-and-access.md#avatars)).
- **Serving.** `/api/assets/{…}` serves only keys under `assets/`, and refuses `..`, backslashes and absolute paths. It streams each object through a read URL valid for 10 minutes, which it never shows the client. It always sends `X-Content-Type-Options: nosniff`. For SVG, HTML, XML and unknown binary types it forces `Content-Disposition: attachment`, so an uploaded file cannot run as a same-origin document. Chat attachments get `Cache-Control: private, max-age=60`, and other assets are cached as immutable.
- **No malware scanning.** No component scans uploaded files for malware.

## Data protection at rest

### Encryption of personal fields

The portal encrypts personal fields itself, with AES-256-GCM under `PII_ENCRYPTION_KEY` (`app/src/lib/crypto/pii.ts`), before writing them to PostgreSQL. The encrypted fields include:

- the names and email addresses of registrants, named grants, invitations and staff accounts;
- address-book names;
- chat messages and attachment names;
- queued emails (recipient and body);
- the participant list of a composite recording and the names on multitrack audio tracks;
- AI transcripts and summaries held in the database.

The authoritative column list is the data inventory in [Privacy and data protection](../GDPR.md). The storage format and the reading rules are in [Encrypted fields](data-model.md#encrypted-fields).

The threat this addresses is a copy of the database: a dump, a backup, a replica, a stolen volume or read-only SQL access. It does not address:

- **A compromised portal.** Anyone who controls the portal process or reads the application Secret holds the key.
- **Fields stored in plaintext on purpose.** Examples are Q&A author names, free-text answers and the admin audit log's IP addresses. They are listed in [Plaintext fields worth knowing](data-model.md#plaintext-fields-worth-knowing).
- **Data in transit inside the cluster.** Redis messages and SSE streams carry plaintext.
- **Object storage.** See below.

### The key

- **Shape.** `PII_ENCRYPTION_KEY` must be 64 hexadecimal characters.
- **Weak keys fail closed.** A missing key, or one that is not 64 hexadecimal characters once surrounding whitespace is trimmed, is refused in every environment, and so is a malformed `PII_ENCRYPTION_KEY_PREVIOUS`. In production (`NODE_ENV=production`), a key that is a short block repeated to length is also refused, unless `ALLOW_INSECURE_PII_KEY=true`, which only `docker-compose.yml` sets. Every repository placeholder has that repeated shape. When the key is refused, every encrypt and decrypt raises `PiiKeyError` (`getKey()` in `app/src/lib/crypto/pii.ts`), and nothing is written with a public key. The guard is described in [Security policy](../../SECURITY.md#guards-against-weak-keys).
- **Custody is the operator's.** Losing the key makes every encrypted value unreadable, so back it up together with every database backup, and store the two apart ([Data model](data-model.md#encrypted-fields)).
- **Rotation.** The portal writes with the current key and reads with it and, during a rotation, with `PII_ENCRYPTION_KEY_PREVIOUS`, and `POST /api/internal/pii-reencrypt` encrypts the stored values again with the current key. The phases, which keep every replica able to read what the others write during a rolling restart, and the backups that still need the old key, are in [Rotating the personal-data key](../install/checklists.md#rotating-the-personal-data-key).
- **Keep the key away from the database.** The PostgreSQL subchart mounts its password Secret in full inside the database container. Set `secrets.datastoreSecretName` so that the datastore passwords live in their own Secret, away from the key ([Secrets in a Helm installation](../../SECURITY.md#secrets-in-a-helm-installation)).

### Keyed email hashes

Duplicate detection and lookups by address use `hashEmail()`: an HMAC-SHA-256 of the normalized address, keyed with `APP_SECRET`. A leaked database alone therefore does not let anyone test guessed addresses against the hashes. When `APP_SECRET` is unset, the function falls back to an unkeyed SHA-256. In production, `app/src/instrumentation.ts` stops start-up for a short `APP_SECRET` but only logs an error for a missing one. Signing sessions and cookies still fails without it, so a missing secret shows up at once, but deployment checks should catch it first. Details are in [Keyed email hash](data-model.md#keyed-email-hash).

### Object storage

Recordings, per-participant audio tracks, AI artifacts stored as objects, uploaded files and chat attachments live in object storage. The application does not encrypt object contents and sets no server-side-encryption option. Confidentiality at rest relies on the storage provider. Azure Blob Storage, Amazon S3 and Google Cloud Storage encrypt at rest by default. A MinIO or other S3-compatible store must be configured for it. The containers are meant to be private: the portal hands out short-lived signed URLs and never makes an object public. Providers, key layout and deletion ownership are in [Object storage](../configuration/storage.md).

## Secrets map

This is the security view: what each secret protects, what a leak gives an attacker, and which workloads hold it. The complete list of secret keys and where to set them is in [Configuration reference](../CONFIGURATION.md). The effect of changing each signing key is in [Keys behind the credentials](identity-and-access.md#keys-behind-the-credentials).

| Secret | Protects | A leak lets an attacker | Held by |
|---|---|---|---|
| `APP_SECRET` | Signs `admin_session`, `event_access_*` and `join_granted_*` (HS256). Keys the email hash | Mint an administrator session and any event cookie. Test guessed addresses against stored hashes | Portal |
| `PII_ENCRYPTION_KEY` | Personal fields | Read every encrypted field in a copy of the database | Portal |
| `JITSI_JWT_SECRET` (Prosody's `JWT_APP_SECRET`) | Jitsi JWTs, and, through a derived key, the signature of Prosody's occupants notifications | Join any conference, with any role claim. Report forged occupants to the portal, which decides whose voice is recorded and transcribed | Portal, Prosody |
| `ADMIN_API_KEY` | Sign-in with the instance API key | Sign in as an administrator | Portal |
| `CRON_API_KEY` | `/api/internal/*`, `/api/cron/*`, `/api/metrics`, the recording webhook | Run scheduled and internal operations, claim recordings (which returns a Jitsi token for the room), obtain presigned storage URLs and read metrics (unless `METRICS_API_KEY` is set), on the internal address only | Portal, every job, JVB scaler, recorder controller and bot, AI orchestrator and worker, Jibri, Prometheus, the live captions gateway |
| `RECORDING_WEBHOOK_SECRET` | Recording webhook signatures | Sign forged webhook bodies (the cron key is still required) | Portal, Jibri |
| `DATABASE_URL` and the PostgreSQL passwords | The database | Read and write every row. Encrypted fields stay encrypted | Portal and its migration container, PostgreSQL |
| Redis password | Redis | Read live chat and presence in plaintext, and inject messages into live streams | Portal, Redis |
| Storage credentials | Object storage | Read or delete recordings, tracks, AI artifacts and uploads | Portal only |
| `SMTP_PASSWORD` | The mail relay | Send mail as the installation | Portal |
| Hugging Face token (`postprod.worker.hfTokenSecret`) | Model downloads | Use the account's access to gated models | AI worker |
| Hidden-domain XMPP account (`recorder.xmppSecretName`) | The recorder bot's Prosody login | Join conferences as a participant that clients do not show | Recorder bot, Prosody, and Jibri when the account is the Jibri recorder account (the usual setup: `<release>-jitsi-meet-jibri-secret-recorder`, keys `JIBRI_RECORDER_USER` and `JIBRI_RECORDER_PASSWORD`) |

Only the portal pod, including its `db-migrate` init container, loads the whole application Secret (`envFrom` in `templates/deployment.yaml`). Every other chart workload receives single keys through `secretKeyRef`. Secret modes and the development placeholders are covered in [Security policy](../../SECURITY.md#secrets).

## Rate limits and abuse controls

### How the limiter works

`rateLimit(key, { limit, windowMs })` and `sharedRateLimit(key, { limit, windowMs })` in `app/src/lib/rate-limit.ts`:

- **Fixed windows.** A window starts with the first request for a key, and the counter resets when the window ends.
- **Shared counts where a guess is the attack.** `sharedRateLimit` counts in Redis, once for every replica: the instance-key sign-in, the staff sign-in link and its check, the second sign-in step, and the data-subject routes (export, erasure, consents, removal from a recording, corrections from **My data**, the address-book opt-out). The Redis key is `rl:` and an HMAC of the limiter key under `APP_SECRET`, so whoever reads Redis cannot recover an address or an email hash from it by trying them all, and it expires with the window. It uses plain commands (`SET … PX … NX`, `INCR`, `PTTL` in a `MULTI`, `PEXPIRE` for a count left without expiry), no script, so a managed Redis that refuses scripts does not stop sign-in. Without Redis the count is the pod's. With Redis configured but not answering within a second, the count falls back to the pod's memory and a warning, without the key, goes to the log: a sign-in that waited on Redis would lock staff out, the instance key included, when the key exists for emergencies. The cases are tested in `app/src/lib/rate-limit-shared.test.ts`.
- **IPv6 networks.** The instance-key sign-in and the staff sign-in link count an IPv6 client by its /64 as well as by its address, so rotating addresses inside one /64 does not multiply the attempts. Someone who holds a wider allocation (a /56 from a home provider, a /48 from a hosting provider) has many /64s and is limited per /64.
- **Per-process state for the rest.** `rateLimit` counts in an in-memory `Map` in each pod: cooldowns per registration, sender or voter in the room, where an approximate limit is enough. The chart runs two portal replicas by default and lets the HPA scale them from 2 to 6 (`app.replicaCount` and `autoscaling` in `values.yaml`). Each of these limits is therefore multiplied by the number of pods, and a restart resets it.
- **Bounded memory.** Each process keeps about 50,000 keys at most. The excess is trimmed at most once a minute, oldest first, which resets those counters.
- **Response.** Exceeding a limit usually returns 429 `RATE_LIMIT`, with `Retry-After` on most routes. A few per-voter limits (poll vote, agenda reactions) omit the header. The exceptions to the 429:
  - the address-book opt-out answers 422 `VALIDATION_ERROR`;
  - the per-address limits of the staff sign-in link request drop the email silently and still answer 202, so they do not reveal whether an account exists;
  - the per-address limits of the data-subject export and erasure requests also drop the email silently and still answer 200.

### How a client is identified

Most limits are per IP address. `getClientIp()` in `app/src/lib/rate-limit.ts` reads only `X-Forwarded-For`, and counts its entries from the right, because each proxy appends the address it received the connection from:

- with `TRUSTED_PROXY_HOPS` unset or `0` (the default), it takes the last entry, the one the ingress wrote. This suits the ingress-nginx and Traefik defaults, which replace the header;
- with `TRUSTED_PROXY_HOPS=N`, it takes the (N+1)-th entry from the right. Set `1` behind one load balancer or WAF that appends to the header when the ingress keeps that header and appends to it too (ingress-nginx with `compute-full-forwarded-for: true`, Traefik with `forwardedHeaders.trustedIPs`), and when Google Cloud's Application Load Balancer is itself the ingress (GKE Ingress), because it appends two entries. With the ingress-nginx and Traefik defaults the ingress replaces the header, so `0` stays the value and `1` does not recover the client's address. When the header has fewer entries, it takes the first.

`X-Real-IP`, `CF-Connecting-IP` and `Forwarded` are never read. A chosen entry that is not an IP address maps to the shared key `unknown`, never to the string itself, and so does a request without the header, so all such requests share one counter.

**Match `TRUSTED_PROXY_HOPS` to the proxy chain.** With an ingress that appends, a value that is too high makes the chosen entry one the client wrote, so the client can choose its own key and escape every per-IP limit. A value that is too low makes every client share the counter of the last proxy. The per-setup values are in [Configuration reference](../CONFIGURATION.md#client-address-and-rate-limits), and the chart documents the setting under `app.env` in `values.yaml`.

**Expose the portal only behind an ingress.** Exposing the portal's Service directly (a `NodePort`, or a `LoadBalancer` Service) is never safe, whatever the setting: the client then writes the whole header.

Other limits are keyed by the registration, the chat sender, the event or an email hash, so they hold whatever the address.

### Reference limits

The values below come from the route files. To list every call site with its values, run `grep -rniE "(sharedR|r)ateLimit\(" app/src/app/api app/src/lib/gdpr`. Limits marked *shared* count once for every replica.

| Action | Route | Keyed by | Limit |
|---|---|---|---|
| Sign-in with the instance API key | `POST /api/admin/login` | IP / IPv6 /64 | 5 / 20 per minute, *shared* |
| Staff sign-in link request | `POST /api/staff/login-link` | IP / address with the network (the IP, or the /64 for IPv6) / address alone | 5 per minute / 3 per 10 minutes / 20 per hour, *shared* |
| Staff sign-in link check | `POST /api/staff/login-link/verify` | IP | 10 per minute, *shared* |
| Second sign-in step: code check | `POST /api/staff/mfa/verify` | IP / account | 10 / 5 per minute, *shared* |
| Second sign-in step: setup, turning off, new recovery codes | `PUT /api/staff/mfa/setup`, `DELETE /api/staff/mfa`, `POST /api/staff/mfa/recovery-codes` | account | 5 per minute, *shared* |
| Event and instant-call creation | `POST /api/events`, `POST /api/events/instant` | IP | 5 and 10 per minute |
| Registration. With invitation-only registration, this call can also resend the link of an address that is already registered | `POST /api/events/{slug}/registrations` | IP | 10 per minute |
| Personal link resend | `POST …/registrations/resend` | IP | 5 per minute |
| Join password | `POST …/verify-password` | IP and event | 10 per minute |
| Guest Jitsi token, including a personal link opened in another browser | `POST …/jitsi/token` | IP | `GUEST_JWT_RATE_LIMIT_PER_MINUTE` (default 120 per minute) × `ROOM_RATE_LIMIT_MULTIPLIER` |
| Call session opening | `POST …/sessions` | IP | 30 per minute × `ROOM_RATE_LIMIT_MULTIPLIER` |
| Chat message / attachment | `POST …/chat`, `POST …/chat/attachment` | Event and sender | 30 / 10 per minute |
| Chat typing signal | `POST …/chat/typing` | Event and sender / event | 40 per minute / 10 per second; past the second limit the signal is accepted and not published |
| Q&A question | `POST …/questions` | Registration, named grant, or the guest's browser id and event (IP when a guest sends no browser id) / IP and event, for guests with a browser id | 1 per 30 seconds / 60 per minute × `ROOM_RATE_LIMIT_MULTIPLIER` |
| Q&A upvote | `POST …/questions/{id}/upvote` | IP and event, for browser ids / voter (registration or browser id) | 300 × `ROOM_RATE_LIMIT_MULTIPLIER` / 10 per minute |
| Poll vote | `POST …/polls/{id}/vote` | IP and event / voter | 60 × `ROOM_RATE_LIMIT_MULTIPLIER` / 10 per minute |
| Profile photo upload | `POST …/profile-photo` | Email hash | 10 per hour |
| Call seat claim | `POST …/seats` | Hash of the room token | 12 per 10 minutes |
| Material opening count | `POST …/materials/{id}/opened` | Material and the hash of a room token valid for the event, otherwise material and IP | 1 per 10 minutes; past it the request still answers 204 and is not counted |
| Square presence ping | `POST …/garden/ping` | IP | 600 per minute × `ROOM_RATE_LIMIT_MULTIPLIER` |
| Data-subject export or erasure request | `POST /api/gdpr/export/request`, `POST /api/gdpr/erasure/request` | IP / email hash | 5 / 3 per hour, *shared* |
| Export download, erasure confirmation | `GET /api/gdpr/export`, `POST /api/gdpr/erasure` | IP | 10 per hour, *shared* |
| Withdrawal or giving of a consent, confirmation of an address-book tick | `POST /api/gdpr/consents` | IP | 30 per hour, *shared* |
| Correction, nickname or deletion of one registration from **My data** | `POST /api/gdpr/registrations/edit`, `POST /api/gdpr/registrations/nickname`, `POST /api/gdpr/registrations/cancel` | IP / email hash for the codes checked / email hash for the codes sent, and each code | 30 / 10 per hour; 5 codes per hour, 5 attempts per code, *shared* |
| Reading the consents in force from the room | `POST …/consents/in-force` | IP | 300 per minute × `ROOM_RATE_LIMIT_MULTIPLIER` |
| Address-book opt-out | `POST /api/rubrica/opt-out` | IP | 10 per minute, *shared* |
| Link-preview image | `GET /api/og/event/{slug}` | IP | 60 per minute |

The entry route of the registration emails, `GET …/registrations/enter`, has no rate limit. It answers a valid, an invalid and an unknown token in the same way, with a redirect, and sets its cookie only for a valid signature; for a link signed with `proof`, only in the browser that already holds the registration's cookie ([Identity, access and tokens](identity-and-access.md#registrants)). A `proof` link opened in the browser whose cookie came from the form also confirms an address-book tick waiting on that registration ([ADR-011](../adr/011-person-rubrica.md#a-tick-after-a-withdrawal)). A link signed with `sig` confirms nothing and does not read the existing cookie, because it sets that cookie itself.

The guest limit is generous because many participants may join from behind one corporate NAT at the same moment. To change it on the chart, add the variable to `app.env`, which is rendered into the portal's ConfigMap.

The per-IP limits of what happens in the room fit an office: a few people behind one address. When the audience is in one place and reaches the internet through its Wi-Fi, a whole room shares one address. `ROOM_RATE_LIMIT_MULTIPLIER` (default `1`, at most `100`, `app/src/lib/room-rate-limit.ts`) multiplies these limits together, as marked in the table: guest Jitsi tokens, call session opening, Q&A questions and upvotes, poll votes and the square, and also reactions, agenda reactions, the word cloud, presence, raised hands and their lowering, attendance, peak reports (the per-IP limit, and the per-reporter one of a reporter without a token), ratings, questionnaire answers and the reading of the consents in force. Some per-IP limits on the way into the room stay as they are on purpose: registration, because each one sends an email (an on-site audience registers beforehand or enters as guests); the join password, a guard against guessing; the registration lookup, a guard against guessing tokens; and the cap on raised hands written to the room's journal, a guard against invented ones, so at such an event the journal, and the AI summary that reads it, count fewer raised hands than there were. On a password-protected event every guest also goes through the join password's limit, so an on-site audience enters slowly there. Speaker reports come only from moderators. The multiplier applies to the whole installation, not to one event, and lives in the portal's configuration: on the chart, a change restarts the app pods, so set it before such an event and back to `1` after it. It also multiplies what one abusive address can do, and where the identity is an id the browser chooses (guest votes, questions and ratings), the per-IP limit is the main brake on stuffing. Limits keyed by registration, sender or voter do not change.

### Other abuse controls

- **No account enumeration on staff sign-in.** `POST /api/staff/login-link` answers 202 whether or not the address belongs to an active account; only its per-IP limit answers 429. The account lookup happens after the response is sent ([The one-time email link](identity-and-access.md#the-one-time-email-link)).
- **No registration enumeration on resend.** The resend route answers the same way whether or not the address is registered ([Email and calendar](email.md)).
- **Guest tokens only while `LIVE`.** A guest receives a Jitsi token only while the event is `LIVE` (`POST …/jitsi/token`). An administrator can turn guest access off for scheduled events (`guestAccessEnabled`, answered with 403 `GUEST_ACCESS_DISABLED`), and an invitation-only event (`accessMode` `INVITATION`) refuses guests the same way; instant calls stay open to anyone with the link. On a password-protected event, a guest also needs the `join_granted_<eventId>` cookie before a token is issued. Guests cannot upload chat attachments.
- **Join passwords are hashed.** They are stored as scrypt hashes and never returned by the API ([Hashed secrets and stored tokens](data-model.md#hashed-secrets-and-stored-tokens)).
- **Ingress limits are the only shared limit.** The chart's default values set no ingress rate limit. `infra/helm/pa-webinar/values-production.yaml` shows one example (`limit-rps`, `limit-burst-multiplier` and `limit-connections`). An ingress limit is the only limit that holds across replicas. Choose its values from real live-room traffic: each participant keeps several long-lived connections open, and a tight limit drops them. Sizing guidance is in [Infrastructure](../INFRASTRUCTURE.md).

## Service-to-service trust

### One machine key

- **Where it is accepted.** `CRON_API_KEY` is checked by `assertCronApiKey()` in `app/src/lib/auth/cron.ts`, as `x-api-key`, on every `/api/cron/*` and `/api/internal/*` route. `/api/metrics` and `POST /api/webhooks/recording` accept it as `Authorization: Bearer`.
- **It fails closed.** On the internal address, when the variable is unset, all of these routes answer 401; through the ingress they answer 404 first.
- **Holders.** The holders are listed in the [secrets map](#secrets-map) and in [Machine credentials](identity-and-access.md#machine-credentials).
- **They answer only on an internal address.** The public ingress reaches these routes, but `assertInternalAddress()` answers `404` before the key is read when the request came through the ingress (it carries `X-Real-IP`, which ingress-nginx and Traefik set on every request they forward) or names the public host (the host of `NEXT_PUBLIC_APP_URL` in `Host`, in any entry of `X-Forwarded-Host` or in `Forwarded`). Every chart workload that calls them uses the portal's Service address (`pa-webinar.internalUrl` in `templates/_helpers.tpl`), and Prometheus scrapes the pod. The check reads headers: behind another ingress controller that sets no `X-Real-IP` and forwards a host the client chose, only the key is left, and a caller inside the cluster can always reach the routes with the key. `ALLOW_INTERNAL_ROUTES_ON_PUBLIC_HOST=true` turns it off for a caller that can reach only the public address; refusing the prefixes on the ingress or a gateway in front of it remains possible.
- **The metrics have a key of their own.** `METRICS_API_KEY`, when set, is the only key `/api/metrics` accepts, and it opens nothing else.

### Recording webhook

- **With `RECORDING_WEBHOOK_SECRET` set,** the webhook requires the bearer key and an `X-Webhook-Signature: sha256=<hex>` header. The header carries an HMAC-SHA-256 of the raw body, compared in constant time (`app/src/lib/auth/webhook-signature.ts`).
- **Without the secret,** the bearer key alone is enough, and the portal logs a one-time warning.
- **The signature carries no timestamp or nonce.** It proves that the body came from a holder of the secret, but it does not prevent a captured request from being replayed.

The finalize contract is in [Webhook authentication](recording.md#webhook-authentication).

### The recorder claim model

- **Start.** The recorder controller starts a recorder Job that knows only its `RECORDING_ID` and `CRON_API_KEY`.
- **Claim.** At start-up the bot claims the recording from the portal. At that moment the portal mints its Jitsi token: role `member`, lifetime tied to the event's remaining time plus a margin, capped at six hours.
- **Uploads.** The portal issues a write URL for each upload.
- **Hidden domain.** When the hidden Prosody domain is enabled, the Job also receives the hidden-domain XMPP user and password through `secretKeyRef`.
- **Controller powers.** The controller holds the machine key and a namespaced role that can create Jobs. Its `/dispatch` endpoint takes no credential, but it only triggers a reconciliation that asks the portal what to do.

See [The claim model](recording.md#the-claim-model), [Trust boundaries](recording.md#trust-boundaries) and [The hidden domain for the recorder bot](jitsi-integration.md#the-hidden-domain-for-the-recorder-bot).

### Presigned storage URLs

Storage credentials never leave the portal. The Jibri finalize script, the recorder bot and the AI worker ask the portal for presigned upload and download URLs, authenticating with the machine key. Each URL covers one object and expires. These URLs do not bind the content type: on S3 the signature covers only the host, so the type the caller sends is not checked against it.

Staff browsers that upload a video receive an upload plan for one object whose key the server chooses (`publications/<year>/<uuid>.<ext>`), valid for 60 minutes. A single-request S3 upload (`s3-put`) also signs the `Content-Type`, so the object cannot arrive with a different type. The multipart completion and abort routes accept only keys of that shape, and an abort never deletes a completed object ([Browser upload of videos](../configuration/storage.md#5-browser-upload-of-videos)).

### Outbound requests

| Request | Who chooses the URL | Guard |
|---|---|---|
| Release SBOM, `GET /api/changelog/{version}/sbom` | The caller chooses only the version. It must exist in the application's own release list with an SBOM. The repository comes from the `githubUrl` site setting | The route accepts only `https://github.com/<owner>/<repo>` (`app/src/lib/changelog/repo.ts`). It stops after 8 seconds and caches the trimmed summary per repository and version |
| Event poster for link previews, `GET /api/og/event/{slug}` | Staff, through the event's cover image | Only `http` and `https`. Relative paths and the portal's own host are fetched over loopback. Literal loopback, private and link-local addresses, including the cloud metadata range, are refused, and so are the suffixes `.local`, `.internal`, `.svc`, `.cluster.local` and `.localdomain` (`app/src/lib/og-card.ts`). No redirects, PNG or JPEG only, 4 MB, 4 seconds. The check reads the host name as written and does not resolve it, so a public name that resolves to a private address is not caught |
| AI engines: the worker's calls to vLLM and to the CPU translation engine | The operator, through `AI_VLLM_BASE_URL` and `AI_MT_BASE_URL` | Inside the cluster only: an IP address must be private or loopback, in GKE's default Service range on a cluster that uses it, or in a range of `AI_INTERNAL_CIDRS`, and a name must resolve only to such addresses. The portal refuses to start in production with an address outside it, and the worker checks the engine a job calls before it sends anything; `AI_ALLOW_EXTERNAL_ENDPOINT=true` accepts an external engine on purpose. With `networkPolicy.enabled` the worker pods have their own policy ([Data sovereignty](../POSTPROD.md#data-sovereignty)) |
| `SERVICE_INVENTORY_URL`, `PROMETHEUS_URL`, the bridge and Jibri health URLs | The operator, through environment variables | Trusted configuration |

## Runtime hardening

### Pod security

| Workload | User | Root filesystem | Seccomp | Capabilities | Kubernetes API token |
|---|---|---|---|---|---|
| Portal and its `db-migrate` init container | Non-root, UID 1001 | Read-only, with writable `emptyDir` volumes for `/tmp` and `.next/cache` | `RuntimeDefault` | All dropped, no privilege escalation | Not mounted |
| Scheduled jobs that call the portal | Non-root | Read-only | `RuntimeDefault` | All dropped | Not mounted |
| JVB scaler, AI orchestrator | Non-root, UID 1001 | Read-only | `RuntimeDefault` | All dropped | Mounted, with a namespaced Role |
| Recorder controller | Non-root, UID 1000 | Read-only | `RuntimeDefault` | All dropped | Mounted, with a namespaced Role |
| Recorder bot | Non-root, UID 1000 | Writable, for the headless browser | `RuntimeDefault` | All dropped | Not mounted |
| AI worker | Non-root, UID 10001 | Read-only | `RuntimeDefault` | All dropped | Not mounted |
| In-cluster PostgreSQL and Redis | Non-root | Read-only | Subchart defaults | All dropped | Subchart defaults |
| Jitsi web, Prosody, Jicofo, JVB, Jibri | Upstream image defaults | Not restricted | Not set | Not dropped. Jibri adds `SYS_ADMIN` | Not set by this chart |
| Configuration reload hook (post-install and post-upgrade, `configReloadHook.enabled`) | Image default | Not restricted | Not set | Not dropped | Mounted, with a namespaced Role |

The portal's settings are `app.securityContext.pod` and `app.securityContext.container` in `infra/helm/pa-webinar/values.yaml`. The Jitsi subchart pods follow upstream defaults, and the chart sets no security context for them. JVB publishes its media port as a `hostPort`.

### Kubernetes API access

The workloads below get a Role in the release namespace, and none gets a ClusterRole. The rules are in the chart templates `cronjob-jvb-scaler.yaml`, `recorder-controller.yaml`, `cronjob-postprod-orchestrator.yaml` and `web-config-reload-hook.yaml`.

| Workload | Can |
|---|---|
| JVB scaler | Read Deployments and StatefulSets, patch their `scale`, list pods, and create `pods/exec` |
| Recorder controller | Read CronJobs, create and delete Jobs, read pods and pod logs |
| AI orchestrator | Read CronJobs, create and delete Jobs. With `postprod.vllm.autoscale`, also read Deployments and scale them |
| Configuration reload hook | Read and patch Deployments |

Two of these grants reach further than their purpose:

- **`pods/exec` cannot be narrowed by label.** The scaler execs into the bridge pods to read their statistics. RBAC can restrict a grant by `resourceNames` but not by label, and the bridge pod names are generated, so the grant reaches every pod in the namespace, including the portal, whose environment holds every secret.
- **Creating Jobs means creating pods.** A Job can mount any Secret in the namespace.

**Install the release in a namespace of its own,** and treat these service accounts as being as sensitive as the Secrets in that namespace.

### NetworkPolicy

`networkPolicy.enabled` is `false` by default, and it needs a CNI that enforces policies ([Deploying with Helm](../DEPLOYMENT.md#networkpolicy), [Infrastructure](../INFRASTRUCTURE.md#network-policies)). When enabled, `templates/networkpolicy.yaml` renders a default-deny policy for the portal pods only: it selects the release's pods that carry no `app.kubernetes.io/component` label, or, when `app.podLabels` gives the portal pods that label, the pods with that value.

The other pods of the release are deliberately not selected by it: the JVB scaler, the recorder controller and bots, the AI orchestrator, and the configuration reload hook. They talk to the Kubernetes API, the bridges and the GPU pool, which the policy does not describe, so their own traffic is not restricted. The scheduled jobs that only call the application (`<fullname>-cronjobs`: DNS and the application's port out, nothing in), the database backup job (`<fullname>-backup`, with the in-cluster database: DNS and PostgreSQL out, nothing in), the Jibri pods (`<fullname>-jibri`, incoming traffic only: the health API on port 2222 from the portal pods), the AI worker pods, the live captions pods and the CPU translation engine have policies of their own ([Data sovereignty](../POSTPROD.md#data-sovereignty)).

- **Ingress** to the portal port (3000) is allowed from:
  - the ingress controller's namespaces (`networkPolicy.ingress.fromNamespaceSelectors`) and `networkPolicy.ingress.fromPodSelectors`. When both lists are empty, any source may reach the port;
  - every pod that carries the release's selector labels, which admits the scheduled jobs, the scaler, the controller and the AI jobs;
  - the Jibri pods, when Jibri is enabled, for the end-of-recording upload;
  - the Prosody pods, when the chart installs Jitsi (`jitsi.enabled`), for the occupants module's signed notifications;
  - the live captions pods, when captions are enabled, for the room context and the transcript sentences;
  - the monitoring namespace, when `networkPolicy.ingress.allowMonitoring` is on (the default);
  - any rule in `networkPolicy.ingress.extraRules`.
- **Egress** is allowed for:
  - DNS, PostgreSQL and Redis;
  - the in-cluster Jitsi pods on the ports in `networkPolicy.egress.jitsi.ports`: Prosody (5222, 5280), the bridge REST API (8080) and the Jibri health API (2222);
  - the recorder controller, when it is enabled;
  - the ingress controller's namespaces on its container ports (`networkPolicy.egress.ingressController`, 443 and 8443 by default), for calls to the portal's and the conference's public host names;
  - SMTP (`networkPolicy.egress.smtpPort`);
  - TCP 443 to any address except the ranges in `networkPolicy.egress.httpsExcept`. The default excludes `169.254.0.0/16`, which keeps the cloud metadata endpoints out of reach;
  - any rule in `networkPolicy.egress.extraRules`.

What the defaults leave out:

- **An in-cluster Prometheus.** The portal's PromQL proxy (`PROMETHEUS_URL`) needs an egress rule, for example to the monitoring namespace on port 9090, in `networkPolicy.egress.extraRules`.
- **Per-participant recorder bots.** The controller replaces the pod labels of the Jobs it creates, so bot pods do not carry the release's selector labels, and the policy drops their calls to the portal. Admit them with a `networkPolicy.ingress.extraRules` entry ([Before enabling the NetworkPolicy](background-jobs.md#before-enabling-the-networkpolicy)).

When the in-cluster Redis is enabled, the Bitnami Redis subchart renders its own NetworkPolicy, which admits port 6379 from any source, whatever `networkPolicy.enabled` is set to.

## Logging

### What the application writes

- **One line per API request.** `withErrorHandling()` writes a JSON line for each request with `level`, `method`, `path`, `status` and `duration_ms`. It records no query string, no headers, no body and no IP address.
- **Unhandled errors.** They are logged whole on the server (`console.error` in `errorResponse()`). Other modules log warnings with a prefix, such as `[email]` or `[cron/email-outbox]`.
- **The rule and its limit.** No IP addresses and no personal data in application logs. It is a coding rule upheld by code review, not a filter. An error message that quotes input reaches the log unchanged. For example, a permanent SMTP failure is logged with the relay's message, which can include the recipient address.

### Credentials in URLs

- **A token in a request path.** The application log records the request path. One public route carries a credential in its path: `GET /api/events/{slug}/registrations/{accessToken}`. The interface does not call it, but OpenAPI documents it. The request wrapper replaces that segment with `:token` before it writes the application log and the `route` label of the HTTP metrics (`redactPath()` in `app/src/lib/api-handler.ts`). Ingress access logs still record the full path.
- **Tokens in query strings.** A `?token=`, whether on a magic-link landing page, on the chat stream or on an API call that uses the query form, never reaches the application log, which records the path only. Ingress access logs, however, normally record the full request line, query string included. Treat ingress logs as containing credentials, or configure their format to drop query strings.

### Audit trails

- **Administrative writes.** They are recorded in `admin_audit_logs` (model `AdminAuditLog`): actor, action, target, client IP address as reported by the proxy headers, and user agent ([Audit actor format](identity-and-access.md#audit-actor-format)). Besides the staff writes, the register records:
  - failed sign-ins with the instance key (`ADMIN_LOGIN_FAILED`), with the reason and never the key that was tried. They need no authentication, so their rows are bounded by sources and time, not by requests: in each minute, each replica keeps one row per source (an IPv4 address, or an IPv6 /64) with the first address seen and the count of its failures, for up to 100 sources; the failures of any further source are counted in one row without an address (`reason: over_limit`). One writer per replica stores them, one row at a time: a new row at once, later counts every five seconds. When a write fails, the round stops and the next one waits twice as long, up to a minute; a count still unwritten ten minutes after its minute began is dropped, with one log line. The sign-in answers without waiting for the writer, so the counts of the last seconds before a replica stops may be missing. Besides the limit per address, the sign-in has a looser limit per IPv6 /64, which counts only the attempts the per-address limit lets through;
  - publication and withdrawal of the video, of the transcript and of the report, with each value before and after; a video file appears only as present or absent, never by its address;
  - changes made through a moderator link, such as editing the event, deleting the video or editing the event glossary, with the seat that made them and never the token;
  - each retention run that removed something (`RETENTION_PURGE`, `AI_RETENTION_PURGE`), with the counts only;
  - each pass of a personal-data key rotation (`PII_KEY_REENCRYPT`), with the number of values encrypted again and whether the pass reached the end;
  - each approval of AI outputs for the public and each withdrawal (`AI_OUTPUT_APPROVE`, `AI_OUTPUT_APPROVAL_WITHDRAW`), with the outputs touched;
  - the second sign-in step of the staff: each wrong code (`STAFF_MFA_FAILED`, with the kind of attempt), each setup (`STAFF_MFA_ENABLED`), each turning off (`STAFF_MFA_DISABLED`), reset by an administrator (`STAFF_MFA_RESET`) and replacement of the recovery codes (`STAFF_RECOVERY_CODES_REPLACED`). The sign-in row (`STAFF_LOGIN`) says which second step was used;
  - the life of each AI job: start (`POSTPROD_JOB_STARTED`) and one outcome (`POSTPROD_JOB_DONE` or `POSTPROD_JOB_FAILED`, never with the error text). A recording job's outcome names the model and version of the output that completed it; an event job (report, text translation, removal from a recording) is done when its result is delivered, and the delivery records it with the model. Human corrections of AI outputs are recorded by the editors that save them.
- **Retention of the register.** The GDPR cleanup deletes rows older than `AUDIT_LOG_RETENTION_DAYS` (default 365; `0` keeps them) and empties the IP address and the user agent after `AUDIT_LOG_PERSONAL_DATA_RETENTION_DAYS` (default 90). A row is never deleted before its personal fields are emptied: the longer of the two periods applies. The transcript edits and redactions (`POSTPROD_TRANSCRIPT_EDIT`, `POSTPROD_TRANSCRIPT_REDACT`) of a recording that still exists are kept: the transcript editor counts them to tell a machine text from one a person corrected before the original was kept. On an installation upgraded from a release that kept every row, the first cleanup run after the upgrade deletes the rows older than the period: set the variable before upgrading if the register must stay longer.
- **GDPR operations.** Deletions, exports and consents are recorded per event, with counts and no personal data, in `gdpr_audit_logs` (model `GdprAuditLog`). The withdrawal of an address-book entry with no registrations has a row with no event.

The privacy view of both is in [Privacy and data protection](../GDPR.md).

### Retention

The application sets no log retention. Container logs and ingress logs are kept for as long as the operator's logging stack keeps them. The log policy for operators is in [Monitoring and health](../operations/monitoring.md).

## Known gaps

This is the platform's risk register: the risks that remain in an installation that follows the documentation. Likelihood and impact are the project's estimate for a typical installation (low, medium, high); the treatment says what reduces the risk today and what is planned; the residual risk is what is left. An administration copies the rows into its own register and rates them again for its installation. Items with a planned fix are on the [roadmap](../ROADMAP.md); the others are design limits.

| Risk | Likelihood | Impact | Treatment | Residual |
|---|---|---|---|---|
| **Chat attachments have no per-request authorization.** Whoever has an attachment's link can open it, even after the event has closed | Low | Medium | Unguessable address; deletion on moderation and at retention. Planned: see the roadmap's [Later](../ROADMAP.md#later) section and its [known limitations](../ROADMAP.md#known-limitations-of-shipped-features) | Low |
| **Most rate limits are per pod.** Sign-in and the data-subject requests count across replicas; the cooldowns in the room and on registrations count in each pod ([How the limiter works](#how-the-limiter-works)) | Medium | Low | Cross-replica limits where an account or personal data is at stake. Planned: [Distributed rate limiting](../ROADMAP.md#later) | Low |
| **Per-IP keys trust a hop count, and whole IPv6 addresses.** A request that bypasses the front proxy can choose its client address; a client with an IPv6 `/64` can rotate addresses and escape the per-IP limits that do not also count the /64 ([How a client is identified](#how-a-client-is-identified)) | Low | Low | `TRUSTED_PROXY_HOPS` matched to the real chain; the /64 counted where it matters. Planned: the roadmap's [Later](../ROADMAP.md#later) section | Low |
| **Material files are public by URL.** A material's visibility filters the public lists only; `/api/assets/…` serves an uploaded file to anyone who has its URL, in every phase ([Uploaded files](#uploaded-files)) | Low | Medium | Unguessable keys | Medium |
| **Guest chat identifiers encode the client address** in messages written before the keyed hash ([Privacy and data protection](../GDPR.md#known-limitations)) | Low | Low | New messages store a keyed hash; old ones go at event retention | Low |
| **One machine key opens every internal route.** They answer only on an internal address, but any pod that can reach the portal and holds the key can call all of them ([One machine key](#one-machine-key)) | Low | High | Internal-address check; `METRICS_API_KEY` for Prometheus; network policies; rotation ([Secrets rotation](../install/checklists.md#secrets-rotation)) | Medium |
| **The recording webhook signature has no replay protection** | Low | Low | The bearer key and the HMAC; the route answers only on an internal address | Low |
| **Administrator HTML is not sanitized** ([Administrator-authored HTML](#administrator-authored-html)) | Low | High | Only administrators write it; the CSP limits what injected markup can do ([Content Security Policy](../SECURITY-CSP.md)) | Low |
| **Most security headers cover page responses only.** API responses and static files get HSTS and `nosniff`, and JSON responses a policy that loads nothing ([Security headers and CSP](../SECURITY-CSP.md#scope-which-responses-carry-the-headers)); the conference host's HSTS comes from the ingress controller | Low | Low | HSTS checked by `verify-install.sh` on both public hosts | Low |
| **The chart's network policies cover part of the release.** They cover the portal pods and, with their own policies, the scheduled jobs that only call the application, the database backup job, the Jibri pods (incoming traffic), the post-production workers, the live-captions pods and the CPU translation engine. The JVB scaler, the recorder controller and bots, the AI orchestrator, the configuration reload hook, the Jitsi web, Prosody, Jicofo and bridge pods and coturn run without one, and `networkPolicy.enabled` is off by default ([NetworkPolicy](#networkpolicy)) | Medium | Medium | Turn `networkPolicy.enabled` on with a CNI that enforces it. Planned: [Network policies on by default](../ROADMAP.md#later) | Medium |
| **Role enforcement in the conference depends on the Jitsi wiring.** An external Jitsi, or values that replace the chart's Prosody modules or volumes, must provide the same wiring, and on Compose a participant can hold the moderator role for a moment after joining ([Server-side role enforcement](jitsi-integration.md#server-side-role-enforcement)) | Low | Medium | The chart and Compose wire token-based roles by default | Low |
| **Organization names are public.** `GET /api/organizations/suggestions` needs no credential and has no rate limit; for any two-letter prefix it returns up to ten distinct organization names that registrants typed, across all events | High | Low | Names of organizations only, no people | Low |
| **No malware scanning** of uploaded files | Medium | Medium | Type and size limits; files served with `nosniff` and from storage, never executed by the portal | Medium |
| **A leaked personal-data key** (`PII_ENCRYPTION_KEY`) with a copy of the database exposes the encrypted fields; a rotation protects the data written afterwards, not the copies already taken | Low | High | The key kept out of the database and of backups' plaintext; access to the database and its backups restricted; [rotation](../install/checklists.md#rotating-the-personal-data-key) when a leak is suspected | Medium |
| **`APP_SECRET` cannot be changed on an installation that holds data.** It signs sessions and emailed links and keys the stored email hashes and the chat identifiers of guests, so a leak lets its holder forge them, a staff session for any account whose identifier is known, second step included, and, with a copy of the database, link those pseudonymous identifiers back to email addresses and client IP addresses ([Secrets rotation](../install/checklists.md#secrets-rotation)) | Low | High | Kept in a Secret, never logged; staff sessions re-read the account on every request, so a deactivated account is refused even with a forged cookie, though the other accounts are not protected; the [incident playbook](../operations/incident-response.md#a-key-is-exposed). Planned: [Rotating `APP_SECRET`](../ROADMAP.md#later) | Medium |

How to respond when one of these risks materializes is in [Incident response](../operations/incident-response.md).

## Related pages

- [Identity, access and tokens](identity-and-access.md)
- [How PA Webinar extends Jitsi Meet](jitsi-integration.md)
- [Recording: composite video and per-speaker audio](recording.md)
- [Live interaction and realtime](live-interaction.md)
- [Data model](data-model.md)
- [API surface](api.md)
- [Scheduled and background jobs](background-jobs.md)
- [Content Security Policy](../SECURITY-CSP.md)
- [Security policy](../../SECURITY.md)
- [Privacy and data protection](../GDPR.md)
- [Configuration reference](../CONFIGURATION.md) and [Object storage](../configuration/storage.md)
- [Deploying with Helm](../DEPLOYMENT.md) and [Infrastructure](../INFRASTRUCTURE.md)
- [Monitoring and health](../operations/monitoring.md)
- Decisions: [ADR-002](../adr/002-nextjs-fullstack.md), [ADR-003](../adr/003-moderator-magic-links.md), [ADR-004](../adr/004-jitsi-jwt.md), [ADR-009](../adr/009-admin-session.md), [ADR-014](../adr/014-organizer-role.md), [ADR-015](../adr/015-named-administrators.md)
