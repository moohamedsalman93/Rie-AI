import base64
import io
import threading
import wave
from unittest.mock import Mock, patch

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.owner_voice import STEP, OwnerStream
from app.security import verify_app_token
from app.speaker_routes import router, speaker_verification_service


@pytest.fixture
def client():
    app = FastAPI()
    app.dependency_overrides[verify_app_token] = lambda: None
    app.include_router(router)
    return TestClient(app)


def recording(samples, rate=16000):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", ""))
        wav.writeframes(samples)
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def test_owner_test_uses_local_stream_and_never_returns_audio(client):
    # The live stream emits None after an accepted block. It must not count
    # as speech. Include a partial final block to exercise the silence flush.
    stream = OwnerStream(Mock(), Mock())
    selected = np.full(STEP, 0.1, dtype=np.float32)
    stream.select = Mock(side_effect=[selected, None, selected])
    body = {"only_my_voice": True, "audio": recording(b"\x00\x10" * (STEP * 2 + STEP // 2))}
    with patch.object(OwnerStream, "open", return_value=stream), patch.object(
        speaker_verification_service, "verify_base64_pcm"
    ) as raw:
        result = client.post("/api/speaker/verify", json=body)
    assert result.status_code == 200
    assert result.json() == {
        "only_my_voice": True, "is_user": True, "accepted_blocks": 2,
        "total_blocks": 3, "quiet": False,
    }
    raw.assert_not_called()


def test_owner_test_empty_signal_and_worker_thread(client):
    event_thread = []
    worker_thread = []

    async def auth():
        event_thread.append(threading.get_ident())

    def open_stream():
        worker_thread.append(threading.get_ident())
        return OwnerStream(Mock(), Mock())

    client.app.dependency_overrides[verify_app_token] = auth
    with patch.object(OwnerStream, "open", side_effect=open_stream):
        body = {"only_my_voice": True, "audio": recording(bytes(2 * STEP))}
        result = client.post("/api/speaker/verify", json=body)
    assert event_thread and worker_thread and event_thread != worker_thread
    assert result.json()["quiet"] is True
    assert result.json()["accepted_blocks"] == 0
    assert result.json()["total_blocks"] == 1


@pytest.mark.parametrize("audio", ["bad@", recording(b"\0\0"), recording(bytes(2 * STEP), 44100)],
                         ids=["base64", "too-short", "sample-rate"])
def test_invalid_owner_test_does_not_start_model(client, audio):
    with patch.object(OwnerStream, "open") as load:
        result = client.post("/api/speaker/verify", json={"only_my_voice": True, "audio": audio})
    assert result.status_code == 422
    load.assert_not_called()


def test_standard_verification_is_unchanged(client):
    with patch.object(OwnerStream, "open") as load, patch.object(
        speaker_verification_service, "verify_base64_pcm", return_value={"score": 0.7}
    ):
        result = client.post("/api/speaker/verify", json={"audio": "AAAA"})
    assert result.json() == {"score": 0.7}
    load.assert_not_called()
