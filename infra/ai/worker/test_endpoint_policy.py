# SPDX-License-Identifier: EUPL-1.2
# SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

from types import SimpleNamespace

import pytest

from worker import endpoint_policy as ep


def no_dns(host):
    raise AssertionError(f"resolved {host}")


@pytest.mark.parametrize(
    "url",
    [
        "http://pa-webinar-vllm:8000/v1",
        "http://pa-webinar-vllm.ai.svc:8000/v1",
        "http://pa-webinar-vllm.ai.svc.cluster.local:8000/v1",
        "http://host.docker.internal:11434/v1",
        "http://localhost:8000/v1",
        "http://127.0.0.1:8000/v1",
        "http://10.0.12.7:8000/v1",
        "http://172.20.0.5:8080/v1",
        "http://192.168.1.10:8000/v1",
        "http://100.64.3.2:8000/v1",
        "http://[::1]:8000/v1",
        "http://[fd12:3456::7]:8000/v1",
        "http://[::ffff:10.0.0.7]:8000/v1",
    ],
)
def test_cluster_addresses_pass_without_dns(url):
    assert ep.endpoint_problem(url, no_dns) is None


@pytest.mark.parametrize(
    "url",
    [
        "https://203.0.113.5/v1",
        "http://169.254.169.254/latest",
        "http://[2001:db8::1]/v1",
        "http://[::ffff:203.0.113.5]/v1",
        "http://0.0.0.0:8000/v1",
        "ftp://pa-webinar-vllm/v1",
        "not a url",
    ],
)
def test_outside_or_malformed_addresses_fail(url):
    assert ep.endpoint_problem(url, no_dns) is not None


def test_a_dotted_name_passes_only_when_every_address_is_inside():
    # <service>.<namespace>: the search domains of the pod resolve it.
    assert ep.endpoint_problem("http://vllm.ai:8000/v1", lambda h: ["10.0.40.12"]) is None
    problem = ep.endpoint_problem(
        "https://api.example.com/v1", lambda h: ["10.0.0.1", "203.0.113.9"]
    )
    assert problem and "outside the cluster" in problem
    assert ep.endpoint_problem("https://api.example.com/v1", lambda h: []) is not None


def test_a_name_that_does_not_resolve_cannot_be_checked():
    def fail(host):
        raise OSError("no such host")

    problem = ep.endpoint_problem("http://vllm.example.org/v1", fail)
    assert problem and "does not resolve" in problem


def test_look_alike_names_are_not_cluster_names():
    for host in ("svc.example.com", "localhost.example.com", "cluster.local.example.com"):
        assert not ep.is_internal_name(host)


def test_check_hints_refuses_an_external_engine(monkeypatch):
    monkeypatch.delenv("AI_ALLOW_EXTERNAL_ENDPOINT", raising=False)
    hints = SimpleNamespace(llmBaseUrl="https://203.0.113.5/v1", mtBaseUrl=None)
    with pytest.raises(ep.ExternalEndpointError, match="llmBaseUrl"):
        ep.check_hints(hints, no_dns)
    hints = SimpleNamespace(llmBaseUrl=None, mtBaseUrl="http://198.51.100.4:8080/v1")
    with pytest.raises(ep.ExternalEndpointError, match="mtBaseUrl"):
        ep.check_hints(hints, no_dns)
    ep.check_hints(SimpleNamespace(llmBaseUrl="http://pa-webinar-vllm:8000/v1", mtBaseUrl=None), no_dns)
    ep.check_hints(SimpleNamespace(llmBaseUrl=None, mtBaseUrl=None), no_dns)


def test_check_hints_accepts_an_external_engine_when_declared(monkeypatch):
    monkeypatch.setenv("AI_ALLOW_EXTERNAL_ENDPOINT", "true")
    ep.check_hints(SimpleNamespace(llmBaseUrl="https://203.0.113.5/v1", mtBaseUrl=None), no_dns)
