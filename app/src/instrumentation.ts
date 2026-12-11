// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * Next.js instrumentation hook — runs once at server startup.
 * Used to validate that required environment variables are present.
 *
 * @see https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
 */

const MIN_APP_SECRET_BYTES = 32;

export async function register() {
  const required = [
    'APP_SECRET',
    'DATABASE_URL',
    'JITSI_JWT_SECRET',
    'NEXT_PUBLIC_JITSI_DOMAIN',
  ];

  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    console.error(
      `[pa-webinar] Missing required environment variables: ${missing.join(', ')}. ` +
        'The application may not function correctly.',
    );
  }

  const appSecret = process.env.APP_SECRET;
  if (appSecret && appSecret.length < MIN_APP_SECRET_BYTES) {
    const msg =
      `[pa-webinar] APP_SECRET is too short (${appSecret.length} bytes, ` +
      `minimum ${MIN_APP_SECRET_BYTES}). Short HS256 keys are brute-forceable.`;
    if (process.env.NODE_ENV === 'production') {
      // Fatal in production — refuse to start with a weak signing key.
      throw new Error(msg);
    }
    console.warn(msg + ' Allowed in non-production only.');
  }

  // The AI engines must run inside the cluster: the worker sends them
  // transcripts. An address known to be outside is fatal in production, as a
  // weak signing key is; one that cannot be checked now is only reported.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { checkAiEndpoints } = await import('./lib/ai/endpoint-policy');
    const { outside, unverified } = await checkAiEndpoints();
    if (unverified.length > 0) {
      console.warn(
        `[pa-webinar] AI engine address not checked: ${unverified.join('; ')}. ` +
          'The worker checks it again before each job.',
      );
    }
    if (outside.length > 0) {
      const msg =
        `[pa-webinar] AI engines must run inside the cluster: ${outside.join('; ')}. ` +
        'When the engine runs in the cluster on public addresses, list the ' +
        "cluster's ranges in AI_INTERNAL_CIDRS; set AI_ALLOW_EXTERNAL_ENDPOINT=true " +
        'to send transcripts to an engine outside it on purpose.';
      if (process.env.NODE_ENV === 'production') throw new Error(msg);
      console.warn(msg + ' Allowed in non-production only.');
    }
  }

  const recommended = ['CRON_API_KEY', 'ADMIN_API_KEY', 'SMTP_HOST'];
  const missingRecommended = recommended.filter((key) => !process.env[key]);

  if (missingRecommended.length > 0) {
    console.warn(
      `[pa-webinar] Missing recommended environment variables: ${missingRecommended.join(', ')}.`,
    );
  }
}
