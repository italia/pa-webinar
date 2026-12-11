// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

import {
  createEventSchema,
  updateEventSchema,
  createInstantCallSchema,
  createRegistrationSchema,
  createQuestionSchema,
  updateQuestionSchema,
  upvoteQuestionSchema,
  jitsiTokenRequestSchema,
  consentWithdrawalSchema,
  consentsInForceSchema,
  createPollSchema,
  updatePollStatusSchema,
  pollVoteSchema,
  createMaterialSchema,
  createReminderSchema,
  createFeedbackSchema,
  createWordCloudRoundSchema,
  submitWordCloudSchema,
  timerActionSchema,
  sendReactionSchema,
} from '@/lib/validation/schemas';
import {
  MATERIAL_FILE_MAX_BYTES,
  MATERIAL_FILES_PER_EVENT_MAX,
  MATERIAL_FILES_PER_EVENT_MAX_BYTES,
  MATERIAL_VISIBILITIES,
  updateMaterialRoomSchema,
} from '@/lib/validation/materials';
import {
  movePresentationSchema,
  startPresentationSchema,
} from '@/lib/validation/presentation';

extendZodWithOpenApi(z);

const registry = new OpenAPIRegistry();

const bearerAuth = registry.registerComponent('securitySchemes', 'BearerAuth', {
  type: 'http',
  scheme: 'bearer',
  description:
    'METRICS_API_KEY for the metrics (CRON_API_KEY while it is unset). Internal routes answer only on the internal address',
});

const cookieAuth = registry.registerComponent('securitySchemes', 'AdminSession', {
  type: 'apiKey',
  in: 'cookie',
  name: 'admin_session',
  description: 'Admin JWT session cookie',
});

const moderatorToken = registry.registerComponent('securitySchemes', 'ModeratorToken', {
  type: 'apiKey',
  in: 'query',
  name: 'token',
  description: 'UUID moderator token for event management',
});

const paramSlugOrId = registry.registerComponent('parameters', 'eventParam', {
  name: 'param',
  in: 'path',
  required: true,
  schema: { type: 'string' },
  description: 'Event slug or UUID',
});

registry.registerPath({
  method: 'get',
  path: '/api/health',
  tags: ['System'],
  summary: 'Liveness probe',
  responses: { 200: { description: 'OK', content: { 'application/json': { schema: z.object({ status: z.string(), timestamp: z.string(), version: z.string() }) } } } },
});

registry.registerPath({
  method: 'get',
  path: '/api/ready',
  tags: ['System'],
  summary: 'Readiness probe (verifies DB schema)',
  responses: {
    200: { description: 'Ready' },
    503: { description: 'Not ready' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/metrics',
  tags: ['System'],
  summary: 'Prometheus metrics endpoint',
  security: [{ [bearerAuth.name]: [] }],
  responses: { 200: { description: 'Prometheus text exposition', content: { 'text/plain': { schema: z.string() } } } },
});

registry.registerPath({
  method: 'get',
  path: '/api/status',
  tags: ['Status'],
  summary: 'Public system status',
  description:
    'When the administration turns the status page off, callers other than an administrator ' +
    'receive only the video bridge and recorder readiness the live room needs ' +
    '(metrics.jvbStatus, jvbParticipants, jvbStale, jibriStatus).',
  responses: { 200: { description: 'System status with component health, metrics, upcoming events' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/status/infrastructure',
  tags: ['Status'],
  summary: 'Infrastructure map data',
  responses: {
    200: { description: 'Detailed infrastructure topology, service status, Prometheus data' },
    404: { description: 'Status page turned off by the administration (administrators still receive the data)' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/status/metrics',
  tags: ['Status'],
  summary: 'Public Prometheus metric queries (predefined)',
  request: { query: z.object({ metric: z.enum(['uptime', 'responseTime', 'participants', 'conferences', 'stress']), hours: z.string().optional() }) },
  responses: {
    200: { description: 'Time series data' },
    404: { description: 'Status page turned off by the administration (administrators still receive the data)' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events',
  tags: ['Events'],
  summary: 'List events (public or moderator view)',
  responses: { 200: { description: 'Array of event summaries' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events',
  tags: ['Events'],
  summary: 'Create a new event',
  security: [{ [cookieAuth.name]: [] }],
  request: { body: { content: { 'application/json': { schema: createEventSchema } } } },
  responses: {
    201: { description: 'Event created with moderator link' },
    409: { description: 'RECORDING_DESTINATION_NOT_COVERED: a reserved recording cannot be linked to an external video. An event that records and declares no destination starts reserved' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/instant',
  tags: ['Events'],
  summary: 'Create an instant live videocall',
  security: [{ [cookieAuth.name]: [] }],
  request: { body: { content: { 'application/json': { schema: createInstantCallSchema } } } },
  responses: { 201: { description: 'Instant call created with live room link' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/calendar',
  tags: ['Events'],
  summary: 'Calendar feed (JSON)',
  request: { query: z.object({ start: z.string().optional(), end: z.string().optional(), mode: z.enum(['public', 'admin']).optional() }) },
  responses: { 200: { description: 'Array of calendar events' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}',
  tags: ['Events'],
  summary: 'Get event detail',
  request: { params: z.object({ param: z.string() }) },
  responses: {
    200: { description: 'Public view of the event, or the full view with a moderator token' },
    404: { description: 'No such event, or, without a moderator token, an event with no public page' },
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/events/{param}',
  tags: ['Events'],
  summary: 'Update event',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: updateEventSchema } } } },
  responses: {
    200: { description: 'Updated event' },
    403: { description: 'The token is not valid for this event, or the field needs a staff session: the destination, who can take part, a new recording address' },
    409: { description: 'RECORDING_DESTINATION_NOT_COVERED: the change exposes a reserved recording (audience PUBLIC, an external video or a file outside the recordings storage), removes a declared destination, or widens it after the room has opened' },
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/events/{param}',
  tags: ['Events'],
  summary: 'Delete event',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Event deleted' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/registrations',
  tags: ['Registration'],
  summary: 'Register for an event',
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: createRegistrationSchema } } } },
  responses: {
    201: { description: 'Registration created with access token and join URL (public registration on)' },
    202: { description: 'Public registration off: the same body ({ eventSlug, delivery: "email" }) for every address. An invited address is registered, and an already registered one gets its link again; either way the personal link goes only to that mailbox. No access token, join URL or access cookie in the response' },
    409: { description: 'ALREADY_REGISTERED (public registration on only)' },
    422: { description: 'Validation failed, including a recording destination that changed while the form was open' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/registrations/enter',
  tags: ['Registration'],
  summary: 'Personal link from the email when public registration is off',
  request: {
    params: z.object({ param: z.string() }),
    query: z.object({ token: z.string(), sig: z.string(), lang: z.string().optional() }),
  },
  responses: {
    303: { description: 'Redirect to the live page with the token. With a valid signature it also sets the event access cookie that binds the browser to the registration' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/registrations/{accessToken}',
  tags: ['Registration'],
  summary: 'Lookup registration by access token',
  request: { params: z.object({ param: z.string(), accessToken: z.string() }) },
  responses: { 200: { description: 'Registration summary' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/jitsi/token',
  tags: ['Jitsi'],
  summary: 'Get Jitsi JWT for room join',
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: jitsiTokenRequestSchema } } } },
  responses: {
    200: { description: 'JWT token, room name, display name, role; for participants the nickname in use (null without one). `consentEmailRequired: true` on a seat without a registration, grant or account of its own: a consent from it counts only with `consentEmail`' },
    409: { description: 'CONFLICT: the event does not admit this entry now; or NICKNAME_TAKEN: the visit nickname is already in use, with a free `suggestion`' },
    422: { description: 'NICKNAME_INVALID: the visit nickname of a guest is not allowed, with the `reason`' },
    428: { description: 'ENTRY_ACKNOWLEDGEMENT_REQUIRED: a seat without a registration of its own did not tick the privacy notice and terms in force; the body carries `privacyPolicyVersion` and `termsVersion` to accept' },
    403: { description: 'Guest request refused: GUEST_ACCESS_DISABLED (guest access turned off, scheduled events only) or JOIN_PASSWORD_REQUIRED (password-protected event without the join grant cookie)' },
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/events/{param}/nickname',
  tags: ['Jitsi'],
  summary: 'Choose, check or remove a participant nickname',
  description:
    'A registrant, from the browser that registered (`Authorization: Bearer <accessToken>` and the event cookie), ' +
    'saves the nickname on the registration, or removes it with null. A guest or someone opening another ' +
    "person's link only checks it, and a guest only where guests may enter: their nickname lasts for the visit " +
    'and the token route takes it on entry (`nickname`, with `nicknameProof`, the room tokens of the visit). ' +
    'One word that starts with a letter, 2 to 24 characters, letters of a single script; no platform role ' +
    'words, nothing resembling the names of the hosts, unique in the event. Hosts keep their own name.',
  request: {
    params: z.object({ param: z.string() }),
    body: { content: { 'application/json': { schema: z.object({ nickname: z.string().max(100).nullable() }) } } },
  },
  responses: {
    200: { description: '`nickname` (canonical form, or null) and `saved`: whether it is stored on the registration' },
    403: { description: 'NICKNAMES_DISABLED (the event does not allow them), HOSTS_USE_THEIR_NAME, or a token not of this event' },
    409: { description: 'NICKNAME_TAKEN, with a free `suggestion` when there is one; EVENT_ENDED' },
    422: { description: 'NICKNAME_INVALID, with the `reason`: length, format, scripts, reserved or host' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/listen-only',
  tags: ['Jitsi'],
  summary: 'Declare the bridge endpoint of a listen-only participant',
  description:
    'The browser of a listen-only participant sends its bridge endpoint with its room token; only a token ' +
    'that carries listenOnly marks it. Moderators read the list in GET /api/events/{param}/seats (listenOnly).',
  request: {
    params: z.object({ param: z.string() }),
    body: { content: { 'application/json': { schema: z.object({ endpointId: z.string(), roomToken: z.string() }) } } },
  },
  responses: { 204: { description: 'Recorded, or nothing to record' }, 401: { description: 'Invalid room token' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/consents/withdraw',
  tags: ['Jitsi'],
  summary: 'Withdraw consents given for the event',
  description:
    'Withdraws the transcription consent and, with `recording: true`, the recording consent too. ' +
    'The caller proves its seats with the room tokens (Jitsi JWTs) the portal issued to it; ' +
    'tokens up to one day past expiry still count. The proofs stay, with the withdrawal time. ' +
    'A receipt goes to whoever holds the consents; a guest\'s page sends back `email`, the ' +
    'address given with the consent, used only if it matches the fingerprint on the proof. ' +
    'Where the event already has a recording with media, the withdrawal opens a removal request.',
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: consentWithdrawalSchema } } } },
  responses: {
    200: { description: '`withdrawn.recording` and `withdrawn.transcription`: whether there was a consent to withdraw' },
    401: { description: 'None of the room tokens is valid for this event' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/consents/in-force',
  tags: ['Jitsi'],
  summary: 'Read the consents in force for a seat',
  description:
    'Returns the consents that apply now, without issuing a new token. The caller proves its ' +
    'seats with the room tokens (Jitsi JWTs) the portal issued to it, oldest first; the last valid ' +
    'one is the seat in the conference. Tokens up to one day past expiry still count.',
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: consentsInForceSchema } } } },
  responses: {
    200: { description: '`recording`, `transcription` and the `recordingDestination` of the text in force' },
    401: { description: 'None of the room tokens is valid for this event' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/questions',
  tags: ['Q&A'],
  summary: 'List questions',
  description:
    'Callers without a registration token can pass their stable browser id as `?guestId=` ' +
    '(at most 100 characters): the response then marks the questions that id has upvoted ' +
    '(`hasUpvoted`) and reports `canUpvote: true`.',
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Questions array with upvote counts' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/questions',
  tags: ['Q&A'],
  summary: 'Submit a question',
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: createQuestionSchema } } } },
  responses: { 201: { description: 'Question created' } },
});

registry.registerPath({
  method: 'patch',
  path: '/api/events/{param}/questions/{id}',
  tags: ['Q&A'],
  summary: 'Update question status or written answer (moderator)',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string(), id: z.string() }), body: { content: { 'application/json': { schema: updateQuestionSchema } } } },
  responses: { 200: { description: 'Updated question' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/questions/{id}/upvote',
  tags: ['Q&A'],
  summary: 'Toggle upvote on a question',
  description:
    'One upvote per question per identity: a registration (`accessToken` in the body, or ' +
    '`?token=`) or a stable browser id (`guestId`) for guests, speakers and moderators. A ' +
    'browser-id upvote passes the same gate as reading the Q&A panel: a room token as ' +
    '`Authorization: Bearer`, or, without a token, only while the room is open to guests and ' +
    'the event has no join password. Limits: 10 per minute per identity, and 300 per minute ' +
    'per client address and event for browser-id upvotes (`NETWORK_RATE_LIMIT`).',
  request: {
    params: z.object({ param: z.string(), id: z.string() }),
    body: { content: { 'application/json': { schema: upvoteQuestionSchema } } },
  },
  responses: {
    200: { description: 'Upvote toggled: `{ upvoted, upvoteCount }`' },
    401: { description: 'No identity, or a guest outside the guest window' },
    403: { description: 'A token that does not belong to this event' },
    429: { description: 'Rate limited' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/polls',
  tags: ['Polls'],
  summary: 'List polls with vote tallies',
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Polls array' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/polls',
  tags: ['Polls'],
  summary: 'Create a poll (moderator)',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: createPollSchema } } } },
  responses: { 201: { description: 'Poll created' } },
});

registry.registerPath({
  method: 'patch',
  path: '/api/events/{param}/polls/{id}',
  tags: ['Polls'],
  summary: 'Update poll status (moderator)',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string(), id: z.string() }), body: { content: { 'application/json': { schema: updatePollStatusSchema } } } },
  responses: { 200: { description: 'Updated poll' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/polls/{id}/vote',
  tags: ['Polls'],
  summary: 'Cast vote on a poll',
  request: { params: z.object({ param: z.string(), id: z.string() }), body: { content: { 'application/json': { schema: pollVoteSchema } } } },
  responses: { 201: { description: 'Vote recorded' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/materials',
  tags: ['Materials'],
  summary: 'List event materials',
  description:
    'Public callers receive the materials whose visibility matches the current phase of the event: ' +
    'before the start only BEFORE; during the event ALWAYS and DURING; after it ALWAYS and AFTER ' +
    '(ALWAYS means in the live room and after the event, never before the start). ' +
    'A moderator token (Bearer) receives every material, each with its open count (`openCount`, ' +
    'never sent to the public); ' +
    'an admin session does not widen this list (the admin API lists everything). Only the list ' +
    'is filtered: an uploaded file stays reachable at its URL.',
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Materials array' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/materials',
  tags: ['Materials'],
  summary: 'Add a link material (moderator)',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: createMaterialSchema } } } },
  responses: { 201: { description: 'Material created' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/materials/upload',
  tags: ['Materials'],
  summary: 'Upload a file material (moderator, or speaker for a PDF)',
  description:
    'Multipart form with a `file` field and optional `title` (defaults to the file name) and ' +
    '`description`. Same types and size cap as the admin document upload: PDF, DOCX, PPTX, XLSX, TXT ' +
    `up to ${MATERIAL_FILE_MAX_BYTES / 1024 / 1024} MiB, checked against the file content. The file ` +
    'is stored in the files storage and served from /api/assets; the material is created with the ' +
    'optional `visibility` field (ALWAYS when omitted). ' +
    `An event holds at most ${MATERIAL_FILES_PER_EVENT_MAX} uploaded files and ` +
    `${MATERIAL_FILES_PER_EVENT_MAX_BYTES / 1024 / 1024} MiB in total. ` +
    'A speaker link may upload a PDF only, the document it is going to present (415 otherwise).',
  security: [{ [moderatorToken.name]: [] }],
  request: {
    params: z.object({ param: z.string() }),
    body: {
      content: {
        'multipart/form-data': {
          schema: z.object({
            file: z.string().openapi({ format: 'binary' }),
            title: z.string().max(300).optional(),
            description: z.string().max(500).optional(),
            visibility: z.enum(MATERIAL_VISIBILITIES).optional(),
          }),
        },
      },
    },
  },
  responses: {
    201: { description: 'Material created' },
    403: { description: 'Not a moderator or speaker token for this event' },
    411: { description: 'Content-Length missing' },
    409: { description: 'The event already holds the maximum number or size of uploaded files (MATERIALS_QUOTA_EXCEEDED)' },
    413: { description: 'File too large' },
    415: { description: 'File type not allowed or content does not match it' },
    429: { description: 'Too many uploads: per-minute limit, or the server is already receiving other files' },
    503: { description: 'Files storage not configured' },
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/events/{param}/materials/{id}',
  tags: ['Materials'],
  summary: 'Edit a material from the live room (moderator)',
  description:
    'Changes the title, description and/or visibility of a material; the address cannot be changed. ' +
    'An empty description removes it. Same authorization as deleting a material.',
  security: [{ [moderatorToken.name]: [] }],
  request: {
    params: z.object({ param: z.string(), id: z.guid() }),
    body: { content: { 'application/json': { schema: updateMaterialRoomSchema } } },
  },
  responses: {
    200: { description: 'The updated material, with its open count' },
    403: { description: 'Not a moderator token for this event' },
    404: { description: 'Material not found for this event' },
    422: { description: 'Validation failed' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/materials/{id}/opened',
  tags: ['Materials'],
  summary: 'Count an opening or download of a material',
  description:
    'Sent by the browser when a material link is clicked. Counted only if the caller could see the ' +
    'material in the list (same rules as GET /materials; the room token as Bearer is optional), ' +
    'at most once per caller and material every ten minutes. Requires Content-Type: application/json ' +
    '(an empty object as body). Opens by moderators and staff are not counted. Always answers 204, ' +
    'whether counted or not. The count is returned by GET /materials to moderators only.',
  request: { params: z.object({ param: z.string(), id: z.guid() }) },
  responses: { 204: { description: 'Received' } },
});

const presentationRead =
  'Readable by whoever is admitted to the live room, with the same rule as Q&A and polls: a ' +
  'moderator, speaker or registration token (Bearer), or no token while the room is open to ' +
  'guests (with the join-password cookie on a password-protected event).';
const presentationWrite =
  'Primary moderator link or a non-revoked named grant, moderator or speaker (Bearer). Every ' +
  'change bumps `version`, is announced on the live stream as a `presentation` snapshot ' +
  '(material id, page, version and `startedAt`, which changes when the presentation changes hands) ' +
  'and is written to the live action journal.';

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/presentation',
  tags: ['Presentation'],
  summary: 'The PDF presented in the live room',
  description:
    `${presentationRead} Returns \`{version, presentation}\`; \`presentation\` is null when nobody ` +
    'is presenting, otherwise it carries the material id and title, the current page, the page ' +
    'count once the presenter reported it, who presents, `yours` (the caller is the current ' +
    'presenter), `startedAt` and `fileUrl`, the route that serves the document.',
  request: { params: z.object({ param: z.string() }) },
  responses: {
    200: { description: 'Presentation state' },
    401: { description: 'No token and the room is not open to guests, or the join password is missing' },
    403: { description: 'A token that does not belong to this event' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/presentation',
  tags: ['Presentation'],
  summary: 'Present a PDF to the room (moderator or speaker)',
  description:
    `${presentationWrite} Replaces any presentation in progress. On the material already being ` +
    'presented it hands the presentation over to the caller ("Take over"), from the given page, ' +
    'keeping the known page count. With `expectedVersion` (the version of the state the caller ' +
    'was looking at) the take-over is conditional: if the presentation is no longer `materialId` at ' +
    'that version (another material was started, the presentation was stopped, someone else took ' +
    'over or turned a page) it answers 409 CONFLICT and changes nothing. Only an uploaded PDF among the ' +
    "event's materials can be presented, by a moderator or a speaker alike. Once the event is ENDED or " +
    'ARCHIVED the reads show no presentation.',
  security: [{ [moderatorToken.name]: [] }],
  request: {
    params: z.object({ param: z.string() }),
    body: { content: { 'application/json': { schema: startPresentationSchema } } },
  },
  responses: {
    200: { description: 'Presentation state' },
    403: { description: 'Not a moderator or speaker token for this event' },
    404: { description: 'Material not found or not visible to the caller' },
    409: {
      description:
        'The event is closed (EVENT_CLOSED), or a take-over found the presentation changed since `expectedVersion` (CONFLICT)',
    },
    422: { description: 'The material is not an uploaded PDF (NOT_PRESENTABLE)' },
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/events/{param}/presentation',
  tags: ['Presentation'],
  summary: 'Go to a page of the presented PDF (current presenter)',
  description:
    `${presentationWrite} Only the current presenter (the same named grant, or the primary link ` +
    'for a presentation started with it) may change page; anyone else gets 409 NOT_PRESENTER, so ' +
    'a page change still in flight from the previous presenter never moves the document after a ' +
    'take-over. `materialId` must be the material being presented, otherwise 409: ' +
    "a page change never moves a document someone else has just started. `pageCount` is the " +
    'number of pages counted by the presenter; past the last page the page is the last one.',
  security: [{ [moderatorToken.name]: [] }],
  request: {
    params: z.object({ param: z.string() }),
    body: { content: { 'application/json': { schema: movePresentationSchema } } },
  },
  responses: {
    200: { description: 'Presentation state' },
    403: { description: 'Not a moderator or speaker token for this event' },
    409: {
      description:
        'The presentation changed or ended (CONFLICT), the caller is not the current presenter (NOT_PRESENTER), or the event is closed (EVENT_CLOSED)',
    },
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/events/{param}/presentation',
  tags: ['Presentation'],
  summary: 'Stop presenting (moderator or speaker)',
  description:
    `${presentationWrite} With \`?materialId=\`, only that material is closed (409 if another one ` +
    'is being presented). Stopping when nothing is presented answers 200 with the current state.',
  security: [{ [moderatorToken.name]: [] }],
  request: {
    params: z.object({ param: z.string() }),
    query: z.object({ materialId: z.guid().optional() }),
  },
  responses: {
    200: { description: 'Presentation state' },
    403: { description: 'Not a moderator or speaker token for this event' },
    409: { description: 'Another material is being presented' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/presentation/file',
  tags: ['Presentation'],
  summary: 'The bytes of the presented PDF',
  description:
    `${presentationRead} Serves only the material being presented (\`m\`); any other id, or the ` +
    'same id once the presentation or the event ended, answers 404. The file is streamed from the files ' +
    'storage with `Cache-Control: private, no-store` and is never given a public address.',
  request: {
    params: z.object({ param: z.string() }),
    query: z.object({ m: z.guid() }),
  },
  responses: {
    200: { description: 'application/pdf' },
    401: { description: 'Not admitted to the room' },
    404: { description: 'Not the material being presented' },
    503: { description: 'Files storage not configured' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/feedback',
  tags: ['Feedback'],
  summary: 'Get feedback summary or list',
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Feedback summary with average rating and distribution' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/feedback',
  tags: ['Feedback'],
  summary: 'Submit event feedback',
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: createFeedbackSchema } } } },
  responses: { 201: { description: 'Feedback submitted' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/reactions',
  tags: ['Reactions'],
  summary: 'Send emoji reaction',
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: sendReactionSchema } } } },
  responses: { 200: { description: 'Reaction counted' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/reactions',
  tags: ['Reactions'],
  summary: 'Get reaction counts',
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Reaction counts by emoji' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/reminders',
  tags: ['Reminders'],
  summary: 'List reminders (moderator)',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Reminders array' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/reminders',
  tags: ['Reminders'],
  summary: 'Create a reminder (moderator)',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: createReminderSchema } } } },
  responses: { 201: { description: 'Reminder created' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/wordcloud',
  tags: ['WordCloud'],
  summary: 'Create a word cloud round (moderator)',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: createWordCloudRoundSchema } } } },
  responses: { 201: { description: 'Word cloud round started' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/wordcloud',
  tags: ['WordCloud'],
  summary: 'Get active word cloud round',
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Active round with word aggregates' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/wordcloud/{id}/submit',
  tags: ['WordCloud'],
  summary: 'Submit a word',
  request: { params: z.object({ param: z.string(), id: z.string() }), body: { content: { 'application/json': { schema: submitWordCloudSchema } } } },
  responses: { 201: { description: 'Word submitted' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/timer',
  tags: ['Timer'],
  summary: 'Get timer state',
  request: { params: z.object({ param: z.string() }) },
  responses: { 200: { description: 'Timer state' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/timer',
  tags: ['Timer'],
  summary: 'Control timer (moderator)',
  security: [{ [moderatorToken.name]: [] }],
  request: { params: z.object({ param: z.string() }), body: { content: { 'application/json': { schema: timerActionSchema } } } },
  responses: { 200: { description: 'Updated timer state' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/calendar.ics',
  tags: ['Events'],
  summary: 'Download iCal file for event',
  request: { params: z.object({ param: z.string() }) },
  responses: {
    200: { description: 'iCal file', content: { 'text/calendar': { schema: z.string() } } },
    404: { description: 'No such event, or an event with no public page' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/recording',
  tags: ['Recording'],
  summary: 'Redirect to recording URL',
  description:
    'Redirects to a short-lived signed URL of the video for whoever may see the recording ' +
    '(lib/recording/audience.ts): published inside the post-event window, to anyone or to ' +
    'registrants only (`recordingAudience`); the staff who organize the event, also before ' +
    'publication, with the read written to the GDPR log (lib/recording/content-access.ts); for an ' +
    'instant call, whoever holds its presence pass. A registrant is recognized by the event access ' +
    'cookie or the viewing cookie. Only a file of this event is signed: a storage address of ' +
    'another event answers 404.',
  request: { params: z.object({ param: z.string() }) },
  responses: {
    302: { description: 'Redirect to recording' },
    403: { description: 'Not published, or reserved to registrants' },
    404: { description: 'No recording' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/recording/presence',
  tags: ['Recording'],
  summary: 'Presence pass of an instant call',
  description:
    'Called by the room of whoever is in an instant call while it is recorded. With a room token ' +
    'of the call and the recording running, sets the `HttpOnly` cookie ' +
    '`rec_pass_<eventId>`, which expires with the call retention; after the call the ' +
    "call's link shows the recording to that browser (lib/recording/presence-pass.ts).",
  request: {
    params: z.object({ param: z.string() }),
    body: {
      content: {
        'application/json': { schema: z.object({ roomTokens: z.array(z.string()).min(1).max(50) }) },
      },
    },
  },
  responses: {
    204: { description: 'Pass set' },
    401: { description: 'No room token of this call (`ROOM_TOKEN_INVALID`)' },
    404: { description: 'Not an instant call' },
    409: { description: 'Room closed (`CALL_NOT_OPEN`) or not recording (`RECORDING_NOT_RUNNING`)' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/sessions/{id}/recording',
  tags: ['Recording'],
  summary: 'The recorded file of a call session',
  description:
    'For the staff who organize the event (lib/recording/content-access.ts): redirects to a ' +
    "short-lived signed URL of the session's file and writes the read to the GDPR log. An " +
    'administrator who does not organize the event gets 403 `RECORDING_CONTENT_ORGANIZER_ONLY`.',
  request: { params: z.object({ param: z.string(), id: z.string() }) },
  responses: {
    302: { description: 'Redirect to the file' },
    401: { description: 'No staff session' },
    403: { description: 'Not an organizer of the event' },
    404: { description: 'No such session or no file' },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/recording/access',
  tags: ['Recording'],
  summary: 'Personal viewing link of a recording reserved to registrants',
  description:
    'The link of the "recording available" email. With a valid viewing token of an existing ' +
    'registration it sets the `recording_access_<eventId>` cookie; it always redirects to the ' +
    'event page, in the language `lang` or the registration language.',
  request: {
    params: z.object({ param: z.string() }),
    query: z.object({ t: z.string(), lang: z.string().optional() }),
  },
  responses: { 303: { description: 'Redirect to the event page' }, 404: { description: 'Unknown event' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/events/{param}/recording/access',
  tags: ['Recording'],
  summary: 'Send the personal viewing link again',
  description:
    'For a published recording reserved to registrants, emails the personal viewing link to the ' +
    'registration with this address. Always answers the same, registered or not; limited per IP.',
  request: {
    params: z.object({ param: z.string() }),
    body: { content: { 'application/json': { schema: z.object({ email: z.string() }) } } },
  },
  responses: { 200: { description: 'Accepted' }, 429: { description: 'Too many requests' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/events/{param}/recording/slides',
  tags: ['Recording'],
  summary: 'The PDF of a slide shown beside the published recording',
  description:
    'No credential. Answers only while the concluded event page is public, shows the event ' +
    'materials and has its video published, and only for a material (`m`) whose pages the page ' +
    'shows beside the video: ' +
    'presented in the room during the recording, still an uploaded PDF of the event, visible after ' +
    'the event, with the synced slides switched on for that recording. Any other id answers 404. ' +
    'The file is streamed from the files storage with `Cache-Control: private, no-store`.',
  request: {
    params: z.object({ param: z.string() }),
    query: z.object({ m: z.guid() }),
  },
  responses: {
    200: { description: 'application/pdf' },
    404: { description: 'Not a slide shown beside the published video' },
    503: { description: 'Files storage not configured' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/admin/login',
  tags: ['Admin'],
  summary: 'Admin login',
  request: { body: { content: { 'application/json': { schema: z.object({ key: z.string() }) } } } },
  responses: { 200: { description: 'Login successful, sets admin_session cookie' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/admin/analytics',
  tags: ['Admin'],
  summary: 'Admin analytics dashboard data',
  security: [{ [cookieAuth.name]: [] }],
  responses: { 200: { description: 'Analytics overview, timeline, top events' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/admin/settings',
  tags: ['Admin'],
  summary: 'Get site settings',
  responses: { 200: { description: 'Site settings (redacted if not admin)' } },
});

registry.registerPath({
  method: 'put',
  path: '/api/admin/settings',
  tags: ['Admin'],
  summary: 'Update site settings',
  security: [{ [cookieAuth.name]: [] }],
  responses: { 200: { description: 'Updated settings' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/admin/metrics/query',
  tags: ['Admin'],
  summary: 'Prometheus PromQL proxy',
  security: [{ [cookieAuth.name]: [] }],
  request: { body: { content: { 'application/json': { schema: z.object({ query: z.string(), start: z.string().optional(), end: z.string().optional(), step: z.string().optional() }) } } } },
  responses: { 200: { description: 'Prometheus query result' } },
});

registry.registerPath({
  method: 'post',
  path: '/api/gdpr/export/request',
  tags: ['GDPR'],
  summary: 'Request a GDPR data-export link (Art. 15, step 1)',
  request: { body: { content: { 'application/json': { schema: z.object({ email: z.string().email(), locale: z.string().min(2).max(5).optional() }) } } } },
  responses: { 200: { description: 'Request accepted (an email is sent if the address matches a registration)' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/gdpr/export',
  tags: ['GDPR'],
  summary: 'Fulfil a GDPR data export via signed token (Art. 15, step 2)',
  description:
    'Also answers a person with no registrations left: the address-book entry and the consent ' +
    'proofs last longer than the registrations. The same goes for the proofs given in the room ' +
    'by someone who led an event, found through their named grants, staff account and email HMAC.',
  request: { query: z.object({ t: z.string() }) },
  responses: {
    200: {
      description: 'Exported personal data',
      content: {
        'application/json': {
          schema: z.object({
            data: z.array(z.record(z.string(), z.unknown())).openapi({
              description: 'One entry per registration, with its event and its live activity',
            }),
            addressBook: z
              .object({
                name: z.string().nullable(),
                email: z.string().nullable(),
                organization: z.string().nullable(),
                organizationRole: z.string().nullable(),
                organizationType: z.string().nullable(),
                optedIn: z.boolean(),
                optedInAt: z.iso.datetime().nullable(),
                optedOutAt: z.iso.datetime().nullable(),
                expiresAt: z.iso.datetime().nullable().openapi({
                  description: 'When the entry expires. Null when the person is not opted in',
                }),
                optOutToken: z.string().nullable().openapi({
                  description: 'Leaves the address book. Null when the person is not opted in',
                }),
              })
              .nullable()
              .openapi({ description: 'Address-book entry. Null when there is none' }),
            retainedConsentProofs: z
              .array(
                z.object({
                  id: z.guid().openapi({ description: 'The `proofId` of POST /api/gdpr/consents' }),
                  eventId: z.guid(),
                  kind: z.enum(['recording', 'transcription', 'publication']),
                  source: z.enum(['registration', 'room']),
                  role: z.enum(['registrant', 'guest', 'host']),
                  name: z.string().nullable(),
                  nameRemoved: z.boolean().openapi({
                    description: 'The person asked to remove the name from the proof',
                  }),
                  locale: z.string().nullable(),
                  textVersion: z.number().int().nullable(),
                  destination: z.enum(['PUBLIC', 'REGISTRANTS']).nullable(),
                  givenAt: z.iso.datetime(),
                  withdrawnAt: z.iso.datetime().nullable(),
                  retainedAt: z.iso.datetime(),
                  event: z.object({
                    title: z.record(z.string(), z.string()).openapi({
                      description: 'Title by language',
                    }),
                    startsAt: z.iso.datetime(),
                  }),
                })
              )
              .openapi({
                description:
                  'Consent proofs kept after their source was deleted, while the video or the ' +
                  'transcript stays published',
              }),
            roomConsentProofs: z
              .array(
                z.object({
                  eventId: z.guid(),
                  kind: z.enum(['recording', 'transcription', 'publication']),
                  role: z.enum(['guest', 'host']),
                  roomProofId: z.string().optional().openapi({
                    description:
                      'The `roomProofId` of POST /api/gdpr/consents. Only on the rows in force',
                  }),
                  name: z.string().nullable(),
                  locale: z.string().nullable(),
                  textVersion: z.number().int().nullable(),
                  destination: z.enum(['PUBLIC', 'REGISTRANTS']).nullable(),
                  givenAt: z.iso.datetime(),
                  withdrawnAt: z.iso.datetime().nullable(),
                  superseded: z.boolean().openapi({
                    description: 'A later consent replaced this one',
                  }),
                  event: z.object({
                    title: z.record(z.string(), z.string()).openapi({
                      description: 'Title by language',
                    }),
                    startsAt: z.iso.datetime(),
                  }),
                })
              )
              .openapi({
                description:
                  'Room proofs given without a registration: leading an event, or as a guest ' +
                  'with this address. Those of a registration arrive with the registration',
              }),
            roomRecordingRemoval: z
              .array(
                z.object({
                  eventId: z.guid(),
                  available: z.boolean(),
                  requests: z.array(
                    z.object({
                      status: z.enum(['OPEN', 'IN_PROGRESS', 'PROCESSING', 'CLOSED', 'REJECTED']),
                      createdAt: z.iso.datetime(),
                      closedAt: z.iso.datetime().nullable(),
                    })
                  ),
                })
              )
              .openapi({
                description:
                  'For the events of a guest\'s room proofs: whether a removal can be asked ' +
                  '(POST /api/gdpr/recording-removal with `eventId`) and the requests made',
              }),
            consentsToken: z.string().optional().openapi({
              description:
                'Token for POST /api/gdpr/consents. Missing when the person has no registrations, ' +
                'no kept proofs and no room proofs',
            }),
          }),
        },
      },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/gdpr/consents',
  tags: ['GDPR'],
  summary: 'Withdraw one consent (Art. 7.3), with the token the export returns',
  description:
    'Takes exactly one of `registrationId` (a registration that still exists), `proofId` ' +
    '(the proof kept after the registration was deleted) and `roomProofId` (a room proof in ' +
    'force given without a registration, with this address\'s fingerprint: withdrawn as from ' +
    'the room). With `proofId` or `roomProofId`, `consent` is `recording`, `transcription` or ' +
    '`publication`: future communications have no proof. A receipt goes to the address of ' +
    'whoever holds the consent, when it is stored; where the event already has a recording ' +
    'with media, a withdrawal opens a removal request.',
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .union([
              z
                .object({
                  token: z.string(),
                  registrationId: z.guid(),
                  consent: z.enum(['recording', 'transcription', 'publication', 'futureCommunications']),
                })
                .strict(),
              z
                .object({
                  token: z.string(),
                  proofId: z.guid(),
                  consent: z.enum(['recording', 'transcription', 'publication']),
                })
                .strict(),
              z
                .object({
                  token: z.string(),
                  roomProofId: z.string().openapi({ example: 'recording:<uuid>' }),
                  consent: z.enum(['recording', 'transcription', 'publication']),
                })
                .strict(),
            ])
            .openapi({}, { unionPreferredType: 'oneOf' }),
        },
      },
    },
  },
  responses: {
    200: {
      description:
        'Consent withdrawn. With `proofId`, `withdrawnProofIds` lists the kept proofs it ended: ' +
        'the same consent across the event, and what rides on it.',
    },
    401: { description: 'Invalid or expired token' },
    404: { description: 'No such registration or consent proof for this address' },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/gdpr/recording-removal',
  tags: ['GDPR'],
  summary: 'Ask not to appear in the recordings of an event (Art. 17), with the token the export returns',
  description:
    'Creates one removal request for each recording with media of the registration\'s event, ' +
    'unless the registration already has an open one. With `eventId` instead, the request covers ' +
    'the seats of the room proofs given without a registration with this address. Nothing is ' +
    'removed at once: the controller handles the request. The export reports whether a request ' +
    'can be made (`recordingRemoval.available` per registration, `roomRecordingRemoval` per ' +
    'event) and the status of those made.',
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .union([
              z.object({ token: z.string(), registrationId: z.guid() }).strict(),
              z.object({ token: z.string(), eventId: z.guid() }).strict(),
            ])
            .openapi({}, { unionPreferredType: 'oneOf' }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Requests created',
      content: { 'application/json': { schema: z.object({ requested: z.number().int().min(0) }) } },
    },
    401: { description: 'Invalid or expired token' },
    404: {
      description:
        'No such registration or room proof for this address, the event has no recording, ' +
        'or nothing ties the room proofs\' seats to it',
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/webhooks/recording',
  tags: ['Webhooks'],
  summary: 'Jibri recording finalize webhook',
  security: [{ [bearerAuth.name]: [] }],
  request: { body: { content: { 'application/json': { schema: z.object({ roomName: z.string(), recordingUrl: z.string().url() }) } } } },
  responses: { 200: { description: 'Recording URL stored' } },
});

registry.registerPath({
  method: 'get',
  path: '/api/organizations/suggestions',
  tags: ['Utilities'],
  summary: 'Organization name autocomplete',
  request: { query: z.object({ q: z.string() }) },
  responses: { 200: { description: 'Suggestions array' } },
});

const _paramRef = paramSlugOrId;

export function generateOpenApiSpec(): object {
  const generator = new OpenApiGeneratorV31(registry.definitions);

  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'pa-webinar API',
      // npm_package_version non esiste a runtime nel container: la versione
    // vera è quella iniettata dal build (il tag della release).
    version:
      process.env.NEXT_PUBLIC_BUILD_VERSION ||
      process.env.npm_package_version ||
      '0.0.0-dev',
      description: 'REST API for the pa-webinar public event platform. Supports event management, registration, live interaction (Q&A, polls, word cloud, reactions), recording, and administration.',
      license: { name: 'EUPL-1.2', url: 'https://opensource.org/licenses/EUPL-1.2' },
      contact: { name: 'GitHub', url: 'https://github.com/italia/pa-webinar' },
    },
    servers: [
      { url: process.env['NEXT_PUBLIC_APP_URL'] || 'http://localhost:3000', description: 'Current instance' },
    ],
    tags: [
      { name: 'System', description: 'Health checks, metrics, readiness' },
      { name: 'Status', description: 'Public status page data' },
      { name: 'Events', description: 'Event CRUD and listing' },
      { name: 'Registration', description: 'Participant registration' },
      { name: 'Jitsi', description: 'Jitsi JWT token generation' },
      { name: 'Q&A', description: 'Live Q&A with upvoting' },
      { name: 'Polls', description: 'Live polls with voting' },
      { name: 'Materials', description: 'Event materials and files' },
      { name: 'Feedback', description: 'Post-event feedback' },
      { name: 'Reactions', description: 'Live emoji reactions' },
      { name: 'Reminders', description: 'Email reminders' },
      { name: 'WordCloud', description: 'Live word cloud rounds' },
      { name: 'Timer', description: 'Server-side timer' },
      { name: 'Recording', description: 'Video recording management' },
      { name: 'Admin', description: 'Admin panel operations' },
      { name: 'GDPR', description: 'GDPR data export' },
      { name: 'Webhooks', description: 'External service webhooks' },
      { name: 'Utilities', description: 'Autocomplete and helpers' },
    ],
  });
}
