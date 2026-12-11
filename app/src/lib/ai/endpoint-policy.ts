// SPDX-License-Identifier: EUPL-1.2
// SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

/**
 * The AI engines run inside the cluster: checked when the application starts.
 *
 * The worker receives the language-model and translation-engine addresses
 * from the application with each job (`AI_VLLM_BASE_URL`, `AI_MT_BASE_URL`),
 * and sends them transcripts and event texts. An IP address passes when it
 * is loopback, private, carrier-grade NAT or IPv6 unique-local, in the
 * default Service range of GKE on a cluster that uses it, or in a range of
 * `AI_INTERNAL_CIDRS` (the cluster's own ranges outside the private ones);
 * a name passes when every
 * address it resolves to does, as a Service name resolves to its ClusterIP.
 * A name that resolves outside is refused whatever its suffix: an
 * ExternalName Service, or `metadata.google.internal`. Link-local addresses
 * never pass, `AI_INTERNAL_CIDRS` or not: they hold the cloud metadata
 * service. `AI_ALLOW_EXTERNAL_ENDPOINT=true` accepts an external engine on
 * purpose.
 *
 * A name that does not resolve at start-up cannot be told apart from an
 * engine not deployed yet: it is reported, not refused. The worker checks
 * the addresses again before each job that calls an engine, with the same
 * rules (`infra/ai/worker/endpoint_policy.py`).
 */

import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/** The variables that name an AI engine. */
export const AI_ENDPOINT_VARIABLES = ['AI_VLLM_BASE_URL', 'AI_MT_BASE_URL'] as const;

const RESOLVE_WAIT_MS = 5000;

/**
 * GKE's default Service range: a Google-owned block GKE gives ClusterIPs
 * from unless the cluster was created with its own range. It counts as
 * inside only on a cluster that uses it, which the address of the API
 * Service (`KUBERNETES_SERVICE_HOST`, set in every pod) tells: elsewhere it
 * is a public address like any other.
 */
const GKE_SERVICE_RANGE = '34.118.224.0/20';

function usesGkeServiceRange(apiHost: string | undefined): boolean {
  const gke = new BlockList();
  gke.addSubnet('34.118.224.0', 20, 'ipv4');
  const host = apiHost?.trim() ?? '';
  return isIP(host) === 4 && gke.check(host, 'ipv4');
}

/**
 * The ranges inside the cluster besides the private ones: GKE's default
 * Service range on a cluster whose API Service (`apiHost`) is in it, and
 * those in `AI_INTERNAL_CIDRS` (comma-separated, for clusters whose pods or
 * Services use public addresses privately), with the entries that are not a
 * range.
 */
export function clusterRanges(
  value: string | undefined,
  apiHost: string | undefined = process.env.KUBERNETES_SERVICE_HOST
): {
  ranges: BlockList;
  invalid: string[];
} {
  const ranges = new BlockList();
  const invalid: string[] = [];
  const own = usesGkeServiceRange(apiHost) ? [GKE_SERVICE_RANGE] : [];
  for (const entry of [...own, ...(value ?? '').split(',')]) {
    const range = entry.trim();
    if (!range) continue;
    const [network = '', bits = '', ...rest] = range.split('/');
    const kind = isIP(network);
    const prefix = Number(bits);
    if (
      !kind ||
      rest.length > 0 ||
      !/^\d{1,3}$/.test(bits) ||
      prefix > (kind === 4 ? 32 : 128)
    ) {
      invalid.push(range);
      continue;
    }
    ranges.addSubnet(network, prefix, kind === 4 ? 'ipv4' : 'ipv6');
  }
  return { ranges, invalid };
}

const DEFAULT_RANGES = clusterRanges(undefined).ranges;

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

function inClusterIpv4(address: string, ranges: BlockList): boolean {
  const parts = ipv4Parts(address);
  if (!parts) return false;
  if (parts[0] === 169 && parts[1] === 254) return false;
  return internalIpv4(parts) || ranges.check(address, 'ipv4');
}

/**
 * Loopback, private, carrier-grade NAT, IPv6 unique-local or in one of the
 * cluster's `ranges`: never link-local.
 */
export function isInternalAddress(
  address: string,
  ranges: BlockList = DEFAULT_RANGES
): boolean {
  const plain = address
    .replace(/^\[|\]$/g, '')
    .split('%')[0]!
    .toLowerCase();
  const kind = isIP(plain);
  if (kind === 4) return inClusterIpv4(plain, ranges);
  if (kind !== 6) return false;
  const mapped = /^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(plain)?.[1];
  if (mapped) return inClusterIpv4(mapped, ranges);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(plain);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1]!, 16);
    const lo = parseInt(mappedHex[2]!, 16);
    return inClusterIpv4([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'), ranges);
  }
  if (plain === '::1') return true;
  const first = plain.startsWith('::') ? 0 : parseInt(plain.split(':')[0]!, 16);
  if ((first & 0xffc0) === 0xfe80) return false;
  return (first & 0xfe00) === 0xfc00 || ranges.check(plain, 'ipv6');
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

/** What the check found for one address. */
export type EndpointVerdict = { outside: string } | { unverified: string } | null;

/** Whether `value` leaves the cluster, cannot be told now, or stays inside (null). */
export async function endpointProblem(
  value: string,
  resolve: Resolve = resolveAll,
  ranges: BlockList = DEFAULT_RANGES
): Promise<EndpointVerdict> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { outside: 'is not a valid URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return { outside: 'is not an http or https URL' };
  // URL normalises numeric hosts: 3405803781 and 0xcb.0.113.5 come out dotted.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    return isInternalAddress(host, ranges)
      ? null
      : { outside: `points to ${host}, outside the cluster` };
  }
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    return { unverified: `names ${host}, which does not resolve now` };
  }
  if (addresses.length === 0) {
    return { unverified: `names ${host}, which does not resolve now` };
  }
  const outside = addresses.find((address) => !isInternalAddress(address, ranges));
  return outside
    ? { outside: `names ${host}, which resolves outside the cluster (${outside})` }
    : null;
}

/** The AI engine variables that leave the cluster, and those that cannot be checked now. */
export async function checkAiEndpoints(
  env: Record<string, string | undefined> = process.env,
  resolve: Resolve = resolveAll
): Promise<{ outside: string[]; unverified: string[] }> {
  const found = { outside: [] as string[], unverified: [] as string[] };
  if (env.AI_ALLOW_EXTERNAL_ENDPOINT?.trim().toLowerCase() === 'true') return found;
  const { ranges, invalid } = clusterRanges(
    env.AI_INTERNAL_CIDRS,
    env.KUBERNETES_SERVICE_HOST
  );
  for (const range of invalid) {
    found.outside.push(`AI_INTERNAL_CIDRS has ${range}, which is not an address range`);
  }
  for (const name of AI_ENDPOINT_VARIABLES) {
    const value = env[name]?.trim();
    if (!value) continue;
    const verdict = await endpointProblem(value, resolve, ranges);
    if (verdict && 'outside' in verdict) found.outside.push(`${name} ${verdict.outside}`);
    if (verdict && 'unverified' in verdict)
      found.unverified.push(`${name} ${verdict.unverified}`);
  }
  return found;
}
