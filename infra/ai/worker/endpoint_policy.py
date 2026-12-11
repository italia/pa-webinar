# SPDX-License-Identifier: EUPL-1.2
# SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

"""The AI engines a job may call: inside the cluster only.

The portal sends the language-model and translation-engine addresses with
each job (``providerHints.llmBaseUrl``, ``providerHints.mtBaseUrl``). The
portal refuses to start when one of them leaves the cluster, and the worker
checks them again before it sends any transcript: an address passes when it
is a loopback or private IP address, a cluster name (a single label, or a
name ending in ``.svc``, ``.cluster.local``, ``.internal`` or
``.localhost``), or a name that resolves only to such addresses. Link-local
addresses do not pass: they hold the cloud metadata service.

``AI_ALLOW_EXTERNAL_ENDPOINT=true`` in the worker's environment turns the
check off, as it does in the portal's. The rules are the same as
``app/src/lib/ai/endpoint-policy.ts``.
"""

from __future__ import annotations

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

CLUSTER_SUFFIXES = (".svc", ".cluster.local", ".internal", ".localhost")


class ExternalEndpointError(RuntimeError):
    """An AI engine address that leaves the cluster."""


def is_internal_address(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return any(ip in net for net in INTERNAL_NETWORKS)


def is_internal_name(host: str) -> bool:
    name = host.lower().rstrip(".")
    if name == "localhost" or "." not in name:
        return True
    return name.endswith(CLUSTER_SUFFIXES)


def _resolve(host: str) -> List[str]:
    return [info[4][0] for info in socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)]


def endpoint_problem(
    url: str, resolve: Callable[[str], Iterable[str]] = _resolve
) -> Optional[str]:
    """Why ``url`` is not an address inside the cluster, or None."""
    try:
        parts = urlsplit(url)
        host = parts.hostname
    except ValueError:
        return "is not a valid URL"
    if parts.scheme not in ("http", "https") or not host:
        return "is not an http or https URL"
    try:
        ipaddress.ip_address(host.split("%", 1)[0])
        literal = True
    except ValueError:
        literal = False
    if literal:
        return None if is_internal_address(host) else f"points to {host}, outside the cluster"
    if is_internal_name(host):
        return None
    try:
        addresses = list(resolve(host))
    except OSError:
        return f"names {host}, which does not resolve, so it cannot be checked"
    outside = [a for a in addresses if not is_internal_address(a)]
    if not addresses or outside:
        return f"names {host}, which resolves outside the cluster"
    return None


def check_hints(hints: object, resolve: Callable[[str], Iterable[str]] = _resolve) -> None:
    """Raise ExternalEndpointError when a job's engine address leaves the cluster."""
    if os.environ.get("AI_ALLOW_EXTERNAL_ENDPOINT", "").strip().lower() == "true":
        return
    for field in ("llmBaseUrl", "mtBaseUrl"):
        url = getattr(hints, field, None)
        if not url:
            continue
        problem = endpoint_problem(url, resolve)
        if problem:
            raise ExternalEndpointError(
                f"{field} {problem}; AI engines must run inside the cluster "
                "(AI_ALLOW_EXTERNAL_ENDPOINT=true accepts it)"
            )
