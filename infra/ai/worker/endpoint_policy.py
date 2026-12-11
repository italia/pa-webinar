# SPDX-License-Identifier: EUPL-1.2
# SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

"""The AI engines a job may call: inside the cluster only.

The portal sends the language-model and translation-engine addresses with
each job (``providerHints.llmBaseUrl``, ``providerHints.mtBaseUrl``). Before
a job that calls an engine starts, the worker checks the address of that
engine: an IP address must be loopback or private, and a name must resolve
only to such addresses (a Service name resolves to its ClusterIP; an
ExternalName Service, or ``metadata.google.internal``, resolves outside and
is refused). Link-local addresses do not pass: they hold the cloud metadata
service. A name that does not resolve now is not refused here: the call to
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


def is_internal_address(address: str) -> bool:
    ip = _as_ip(address)
    if ip is None:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return any(ip in net for net in INTERNAL_NETWORKS)


def _resolve(host: str) -> List[str]:
    return [info[4][0] for info in socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)]


def endpoint_problem(
    url: str, resolve: Callable[[str], Iterable[str]] = _resolve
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
        return None if is_internal_address(host) else f"points to {host}, outside the cluster"
    try:
        addresses = list(resolve(host))
    except OSError:
        return None
    outside = [a for a in addresses if not is_internal_address(a)]
    if outside:
        return f"names {host}, which resolves outside the cluster ({outside[0]})"
    return None


@functools.lru_cache(maxsize=16)
def _cached_problem(url: str) -> Optional[str]:
    return endpoint_problem(url)


def check_job(
    kind: str,
    hints: object,
    resolve: Optional[Callable[[str], Iterable[str]]] = None,
) -> None:
    """Raise ExternalEndpointError when an engine this job calls leaves the cluster."""
    if os.environ.get("AI_ALLOW_EXTERNAL_ENDPOINT", "").strip().lower() == "true":
        return
    fields = (["llmBaseUrl"] if kind in LLM_KINDS else []) + (["mtBaseUrl"] if kind in MT_KINDS else [])
    for field in fields:
        url = getattr(hints, field, None)
        if not url:
            continue
        problem = endpoint_problem(url, resolve) if resolve else _cached_problem(url)
        if problem:
            raise ExternalEndpointError(
                f"{field} {problem}; AI engines must run inside the cluster "
                "(AI_ALLOW_EXTERNAL_ENDPOINT=true accepts it)"
            )
