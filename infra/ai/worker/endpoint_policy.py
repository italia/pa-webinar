# SPDX-License-Identifier: EUPL-1.2
# SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

"""The AI engines a job may call: inside the cluster only.

The portal sends the language-model and translation-engine addresses with
each job (``providerHints.llmBaseUrl``, ``providerHints.mtBaseUrl``). Before
a job that calls an engine starts, the worker checks the address of that
engine: an IP address must be loopback or private, in the default Service
range of GKE on a cluster that uses it, or in a range of ``AI_INTERNAL_CIDRS`` (the cluster's own
ranges outside the private ones); a name must resolve only to such addresses
(a Service name resolves to its ClusterIP; an ExternalName Service, or
``metadata.google.internal``, resolves outside and is refused). Link-local
addresses never pass, ``AI_INTERNAL_CIDRS`` or not: they hold the cloud
metadata service. A name that does not resolve now is not refused here: the call to
the engine fails on its own, and the job is retried.

A refusal is a configuration error, not a passing failure: the job ends
FAILED at once, without retries that would wake the GPU pool again.
``AI_ALLOW_EXTERNAL_ENDPOINT=true`` in the worker's environment turns the
check off, as it does in the portal's. The rules are the same as
``app/src/lib/ai/endpoint-policy.ts``.
"""

from __future__ import annotations

import functools
import ipaddress
import os
import socket
from typing import Callable, Iterable, List, Optional
from urllib.parse import urlsplit

INTERNAL_NETWORKS = [
    ipaddress.ip_network(n)
    for n in (
        "127.0.0.0/8",
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        # Carrier-grade NAT space, used for pod and Service ranges by some clusters.
        "100.64.0.0/10",
        "::1/128",
        "fc00::/7",
    )
]

# GKE's default Service range, a Google-owned block GKE gives ClusterIPs from
# unless the cluster has its own range. It counts as inside only on a cluster
# that uses it, which the address of the API Service (KUBERNETES_SERVICE_HOST,
# set in every pod) tells: elsewhere it is a public address like any other.
GKE_SERVICE_NETWORK = ipaddress.ip_network("34.118.224.0/20")

# The engines each job kind calls (main.run_one). Kinds not listed call none.
LLM_KINDS = frozenset({"TRANSCRIBE", "TRANSCRIBE_MULTITRACK", "SUMMARIZE", "TRANSLATE", "REPORT"})
MT_KINDS = frozenset({"TRANSLATE_TEXT"})


class ExternalEndpointError(RuntimeError):
    """An AI engine address that leaves the cluster."""


def _as_ip(host: str) -> Optional[ipaddress._BaseAddress]:
    """The host as an IP address, including the numeric IPv4 forms that the
    resolver accepts (``3405803781``, ``0x7f.1``), or None for a name."""
    plain = host.split("%", 1)[0]
    try:
        return ipaddress.ip_address(plain)
    except ValueError:
        pass
    try:
        return ipaddress.IPv4Address(socket.inet_aton(plain))
    except OSError:
        return None


def _uses_gke_service_range(api_host: Optional[str]) -> bool:
    try:
        ip = ipaddress.ip_address((api_host or "").strip())
    except ValueError:
        return False
    return ip in GKE_SERVICE_NETWORK


def cluster_networks(value: Optional[str], api_host: Optional[str] = None) -> tuple:
    """GKE's default Service range on a cluster whose API Service (``api_host``)
    is in it, and the ranges in ``AI_INTERNAL_CIDRS`` (comma-separated). An
    entry that is not a range is a configuration error."""
    networks = [GKE_SERVICE_NETWORK] if _uses_gke_service_range(api_host) else []
    for entry in (value or "").split(","):
        entry = entry.strip()
        if not entry:
            continue
        try:
            networks.append(ipaddress.ip_network(entry, strict=False))
        except ValueError:
            raise ExternalEndpointError(
                f"AI_INTERNAL_CIDRS has {entry}, which is not an address range"
            ) from None
    return tuple(networks)


def is_internal_address(address: str, extra: Iterable = ()) -> bool:
    ip = _as_ip(address)
    if ip is None:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if ip.is_link_local:
        return False
    return any(ip in net for net in INTERNAL_NETWORKS) or any(ip in net for net in extra)


def _resolve(host: str) -> List[str]:
    return [info[4][0] for info in socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)]


def endpoint_problem(
    url: str,
    resolve: Callable[[str], Iterable[str]] = _resolve,
    extra: Iterable = (),
) -> Optional[str]:
    """Why ``url`` leaves the cluster, or None when it does not, or cannot be told now."""
    try:
        parts = urlsplit(url)
        host = parts.hostname
    except ValueError:
        return "is not a valid URL"
    if parts.scheme not in ("http", "https") or not host:
        return "is not an http or https URL"
    if _as_ip(host) is not None:
        return None if is_internal_address(host, extra) else f"points to {host}, outside the cluster"
    try:
        addresses = list(resolve(host))
    except OSError:
        return None
    outside = [a for a in addresses if not is_internal_address(a, extra)]
    if outside:
        return f"names {host}, which resolves outside the cluster ({outside[0]})"
    return None


@functools.lru_cache(maxsize=16)
def _cached_problem(url: str, extra: tuple) -> Optional[str]:
    return endpoint_problem(url, _resolve, extra)


def check_job(
    kind: str,
    hints: object,
    resolve: Optional[Callable[[str], Iterable[str]]] = None,
) -> None:
    """Raise ExternalEndpointError when an engine this job calls leaves the cluster."""
    if os.environ.get("AI_ALLOW_EXTERNAL_ENDPOINT", "").strip().lower() == "true":
        return
    fields = (["llmBaseUrl"] if kind in LLM_KINDS else []) + (["mtBaseUrl"] if kind in MT_KINDS else [])
    if not fields:
        return
    extra = cluster_networks(
        os.environ.get("AI_INTERNAL_CIDRS"), os.environ.get("KUBERNETES_SERVICE_HOST")
    )
    for field in fields:
        url = getattr(hints, field, None)
        if not url:
            continue
        problem = endpoint_problem(url, resolve, extra) if resolve else _cached_problem(url, extra)
        if problem:
            raise ExternalEndpointError(
                f"{field} {problem}; AI engines must run inside the cluster "
                "(AI_INTERNAL_CIDRS lists the cluster's public ranges; "
                "AI_ALLOW_EXTERNAL_ENDPOINT=true accepts an external engine)"
            )
