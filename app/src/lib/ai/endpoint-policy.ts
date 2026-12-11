// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The AI engines run inside the cluster: checked when the application starts.
 *
 * The worker receives the language-model and translation-engine addresses
 * from the application with each job (`AI_VLLM_BASE_URL`, `AI_MT_BASE_URL`),
 * and sends them transcripts and event texts. An address passes when it is
 * a loopback or private IP address, a cluster name (a single label, or a
 * name ending in `.svc`, `.cluster.local`, `.internal` or `.localhost`), or
 * a name that resolves only to such addresses, as `<service>.<namespace>`
 * does through the pod's search domains. Link-local addresses do not pass:
 * they hold the cloud metadata service. `AI_ALLOW_EXTERNAL_ENDPOINT=true`
 * accepts an external engine on purpose.
 *
 * The worker checks the addresses again before each job, with the same
 * rules (`infra/ai/worker/endpoint_policy.py`).
 */

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** The variables that name an AI engine. */
export const AI_ENDPOINT_VARIABLES = ['AI_VLLM_BASE_URL', 'AI_MT_BASE_URL'] as const;

const CLUSTER_SUFFIXES = ['.svc', '.cluster.local', '.internal', '.localhost'];
const RESOLVE_WAIT_MS = 5000;

function ipv4Parts(address: string): number[] | null {
  const parts = address.split('.').map(Number);
  return parts.length === 4 &&
    parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    ? parts
    : null;
}

function internalIpv4([a = -1, b = -1]: number[]): boolean {
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    // Carrier-grade NAT space, used for pod and Service ranges by some clusters.
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** Loopback, private, carrier-grade NAT or IPv6 unique-local: never link-local. */
export function isInternalAddress(address: string): boolean {
  const plain = address
    .replace(/^\[|\]$/g, '')
    .split('%')[0]!
    .toLowerCase();
  const kind = isIP(plain);
  if (kind === 4) return internalIpv4(ipv4Parts(plain)!);
  if (kind !== 6) return false;
  const mapped = /^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(plain)?.[1];
  if (mapped) return internalIpv4(ipv4Parts(mapped) ?? []);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(plain);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1]!, 16);
    return internalIpv4([hi >> 8, hi & 255]);
  }
  if (plain === '::1') return true;
  const first = plain.startsWith('::') ? 0 : parseInt(plain.split(':')[0]!, 16);
  return (first & 0xfe00) === 0xfc00;
}

/** A name that only the cluster or the host resolves. */
export function isInternalName(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '');
  if (name === 'localhost' || !name.includes('.')) return true;
  return CLUSTER_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

type Resolve = (host: string) => Promise<string[]>;

const resolveAll: Resolve = async (host) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), RESOLVE_WAIT_MS);
  });
  try {
    const found = await Promise.race([lookup(host, { all: true }), timeout]);
    return found.map((entry) => entry.address);
  } finally {
    clearTimeout(timer);
  }
};

/** Why `value` is not an address inside the cluster, or null. */
export async function endpointProblem(
  value: string,
  resolve: Resolve = resolveAll
): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'is not a valid URL';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return 'is not an http or https URL';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    return isInternalAddress(host) ? null : `points to ${host}, outside the cluster`;
  }
  if (isInternalName(host)) return null;
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    return `names ${host}, which does not resolve, so it cannot be checked`;
  }
  if (addresses.length === 0 || !addresses.every(isInternalAddress)) {
    return `names ${host}, which resolves outside the cluster`;
  }
  return null;
}

/** One line for each AI engine variable that leaves the cluster. */
export async function checkAiEndpoints(
  env: Record<string, string | undefined> = process.env,
  resolve: Resolve = resolveAll
): Promise<string[]> {
  if (env.AI_ALLOW_EXTERNAL_ENDPOINT?.trim().toLowerCase() === 'true') return [];
  const problems: string[] = [];
  for (const name of AI_ENDPOINT_VARIABLES) {
    const value = env[name]?.trim();
    if (!value) continue;
    const problem = await endpointProblem(value, resolve);
    if (problem) problems.push(`${name} ${problem}`);
  }
  return problems;
}
