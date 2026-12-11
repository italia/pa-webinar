# SPDX-License-Identifier: EUPL-1.2
# SPDX-FileCopyrightText: 2026 Dipartimento per la Trasformazione Digitale

"""AI marking done by the worker (AI Act, Art. 50): blob metadata on the
upload and the watermark switch that needs a declared reason."""

import logging

from . import client as cli
from . import main


AZURE = "https://acct.blob.core.windows.net/c/postprod/x.vtt?sv=2024&sig=abc"
S3 = "https://s3.example.org/bucket/postprod/x.vtt?X-Amz-Signature=abc"


def test_azure_upload_of_an_ai_output_carries_the_metadata():
    headers = cli._put_headers(AZURE, "text/vtt", ai_generated=True)
    assert headers[cli.AZURE_AI_METADATA_HEADER] == "true"
    assert headers["x-ms-blob-type"] == "BlockBlob"


def test_no_metadata_without_the_flag_or_on_s3():
    assert cli.AZURE_AI_METADATA_HEADER not in cli._put_headers(AZURE, "application/json")
    # An unsigned x-amz-meta-* header would break the presigned S3 PUT.
    assert cli._put_headers(S3, "text/vtt", ai_generated=True) == {"content-type": "text/vtt"}


def test_watermark_stays_on_without_a_declared_reason(monkeypatch, caplog):
    monkeypatch.delenv("AI_WATERMARK", raising=False)
    monkeypatch.delenv("AI_WATERMARK_OFF_REASON", raising=False)
    assert main.watermark_enabled() is True

    monkeypatch.setenv("AI_WATERMARK", "0")
    with caplog.at_level(logging.WARNING, logger="postprod-worker"):
        assert main.watermark_enabled() is True
    assert "AI_WATERMARK_OFF_REASON" in caplog.text

    monkeypatch.setenv("AI_WATERMARK_OFF_REASON", "   ")
    assert main.watermark_enabled() is True


def test_watermark_off_with_a_declared_reason(monkeypatch):
    monkeypatch.setenv("AI_WATERMARK", "0")
    monkeypatch.setenv("AI_WATERMARK_OFF_REASON", "dubbed audio is not published")
    assert main.watermark_enabled() is False
