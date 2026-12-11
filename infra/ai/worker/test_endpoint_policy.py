# SPDX-License-Identifier: EUPL-1.2
# SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

from types import SimpleNamespace

import pytest

from worker import endpoint_policy as ep


def no_dns(host):
    raise AssertionError(f"resolved {host}")


def unresolvable(host):
    raise OSError("no such host")


def resolves_to(*addresses):
    return lambda host: list(addresses)


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:8000/v1",
        "http://10.0.12.7:8000/v1",
        "http://172.20.0.5:8080/v1",
        "http://192.168.1.10:8000/v1",
        "http://100.64.3.2:8000/v1",
        "http://[::1]:8000/v1",
        "http://[fd12:3456::7]:8000/v1",
        "http://[::ffff:10.0.0.7]:8000/v1",
        # Numeric IPv4 forms the resolver accepts.
        "http://167772167:8000/v1",
    ],
)
def test_internal_ip_addresses_pass_without_dns(url):
    assert ep.endpoint_problem(url, no_dns) is None


@pytest.mark.parametrize(
    "url",
    [
        "https://203.0.113.5/v1",
        "http://169.254.169.254/latest",
        "http://[fe80::1]/v1",
        "http://[2001:db8::1]/v1",
        "http://[::ffff:203.0.113.5]/v1",
        "http://0.0.0.0:8000/v1",
        # 203.0.113.5 written as one number, and in hex.
        "http://3405803781/v1",
        "http://0xcb.0x0.0x71.0x5/v1",
        "ftp://pa-webinar-vllm/v1",
        "not a url",
    ],
)
def test_outside_or_malformed_addresses_fail(url):
    assert ep.endpoint_problem(url, no_dns) is not None


@pytest.mark.parametrize(
    "host",
    [
        "pa-webinar-vllm",
        "vllm.ai",
        "pa-webinar-vllm.ai.svc.cluster.local",
        "localhost",
    ],
)
def test_names_pass_when_they_resolve_inside(host):
    assert ep.endpoint_problem(f"http://{host}:8000/v1", resolves_to("10.0.40.12")) is None


@pytest.mark.parametrize(
    "host",
    [
        # An ExternalName Service, and the cloud metadata name: cluster-shaped,
        # but they resolve outside.
        "llm.ai.svc.cluster.local",
        "metadata.google.internal",
        "api.example.com",
    ],
)
def test_names_fail_when_any_address_is_outside(host):
    problem = ep.endpoint_problem(
        f"http://{host}/v1", resolves_to("10.0.0.1", "169.254.169.254")
    )
    assert problem and "outside the cluster" in problem


def test_a_name_that_does_not_resolve_now_is_not_refused():
    # The call fails on its own and the job is retried.
    assert ep.endpoint_problem("http://pa-webinar-vllm:8000/v1", unresolvable) is None


def test_check_job_checks_only_the_engines_of_that_kind(monkeypatch):
    monkeypatch.delenv("AI_ALLOW_EXTERNAL_ENDPOINT", raising=False)
    hints = SimpleNamespace(llmBaseUrl="https://203.0.113.5/v1", mtBaseUrl="http://198.51.100.4:8080/v1")
    for kind in ("TRANSCRIBE", "TRANSCRIBE_MULTITRACK", "SUMMARIZE", "TRANSLATE", "REPORT"):
        with pytest.raises(ep.ExternalEndpointError, match="llmBaseUrl"):
            ep.check_job(kind, hints, no_dns)
    with pytest.raises(ep.ExternalEndpointError, match="mtBaseUrl"):
        ep.check_job("TRANSLATE_TEXT", hints, no_dns)
    for kind in ("DUB", "ARCHIVE", "REDACT", "SUBTITLE"):
        ep.check_job(kind, hints, no_dns)
    ep.check_job("SUMMARIZE", SimpleNamespace(llmBaseUrl=None, mtBaseUrl=None), no_dns)


def test_check_job_accepts_an_external_engine_when_declared(monkeypatch):
    monkeypatch.setenv("AI_ALLOW_EXTERNAL_ENDPOINT", "true")
    ep.check_job("SUMMARIZE", SimpleNamespace(llmBaseUrl="https://203.0.113.5/v1", mtBaseUrl=None), no_dns)


def test_a_refused_job_is_closed_without_retries(monkeypatch):
    from worker import main as mainmod

    calls = []

    class FakeApp:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def claim(self):
            return SimpleNamespace(
                jobId="job-1",
                kind="SUMMARIZE",
                recordingId="rec-1",
                attempts=1,
                providerHints=SimpleNamespace(llmBaseUrl="https://203.0.113.5/v1", mtBaseUrl=None),
            )

        def progress(self, job_id, status, **kwargs):
            calls.append((status, kwargs))
            return {}

    monkeypatch.delenv("AI_ALLOW_EXTERNAL_ENDPOINT", raising=False)
    monkeypatch.setattr(mainmod.cli, "AppClient", FakeApp)
    monkeypatch.setattr(mainmod, "run_summarize", lambda app, job: pytest.fail("the job ran"))
    assert mainmod.run_one() == 1
    status, kwargs = calls[-1]
    assert status == "FAILED"
    assert kwargs["retryable"] is False
    assert "llmBaseUrl" in kwargs["error"]
