import base64
from unittest.mock import Mock

import numpy as np
import pytest

from app.owner_voice import LOOKAHEAD, STEP, WINDOW, OwnerStream


def packet(n):
    return base64.b64encode(np.full(n, 7000, dtype="<i2").tobytes()).decode()


def stream(scores):
    verifier = Mock(user_threshold=0.5)
    verifier.verify_samples.side_effect = [
        {"score": score, "is_user": score >= 0.5} for score in scores
    ]
    model = Mock()
    model.run.return_value = [np.array([[[0.125] * (WINDOW // 2), [0.0625] * (WINDOW // 2)]], dtype=np.float32)]
    return OwnerStream(verifier, model)


def test_recheck_each_block_and_switch_output_order():
    s = stream([0.8, 0.1, 0.2, 0.7, 0.2, 0.3])
    assert s.feed(packet(STEP)) == []
    first, = s.feed(packet(LOOKAHEAD))
    second, = s.feed(packet(STEP))
    for packet_data, index in [(first, 0), (second, 3)]:
        verified = s.verifier.verify_samples.call_args_list[index].args[0]
        sent = np.frombuffer(base64.b64decode(packet_data), dtype="<i2") / 32768
        # Verified quiet audio can receive a uniform gain, never mixed-in input.
        gain = np.dot(sent, verified) / np.dot(verified, verified)
        assert 0.99 <= gain <= 8.01
        assert np.allclose(sent, verified * gain, atol=2 / 32768)
        assert packet_data != packet(STEP)
    assert s.feed(packet(STEP)) == [None]
    assert s.verifier.verify_samples.call_count == 6


@pytest.mark.parametrize("scores", [[0.1, 0.2], [0.7, 0.6], [0.56, 0.49], [0.52, 0], [float("nan"), 0.8]])
def test_no_ambiguous_audio(scores):
    assert stream(scores).feed(packet(STEP + LOOKAHEAD)) == []


def test_reset_and_inference_error_do_not_release_raw_pcm():
    s = stream([])
    s.feed(packet(STEP))
    s.reset()
    assert s.feed(packet(LOOKAHEAD)) == []
    s.model.run.side_effect = RuntimeError("offline")
    with pytest.raises(RuntimeError):
        s.feed(packet(STEP))


@pytest.mark.parametrize("full_score,tail_score,accept", [
    (0.78, 0.62, True), (0.29, 0.62, False), (0.78, 0.19, False),
])
def test_dominant_source_uses_local_corroboration(monkeypatch, full_score, tail_score, accept):
    window = np.sin(np.arange(WINDOW, dtype=np.float32) * 0.12) * 0.1
    separated = np.stack((window * 0.8, window * 0.1))
    monkeypatch.setattr("app.owner_voice.separate", lambda *args: separated)
    s = stream([0.48, 0.17, full_score, 0.67, tail_score])
    s.verifier.unknown_threshold = 0.32
    result = s.select(window)
    assert (result is not None) is accept
    if accept:
        assert np.shares_memory(result, separated)
        assert not np.shares_memory(result, window)


def test_distinguish_no_mic_signal_from_rejected_voice():
    s = stream([0.1, 0.2])
    assert not s.feed(base64.b64encode(bytes(2 * (STEP + LOOKAHEAD))))
    assert s.last_decision == "silent"
    s.model.run.assert_not_called()
    assert not s.feed(packet(STEP))
    assert s.last_decision == "unmatched"


def test_faint_residual_needs_independent_full_band_match(monkeypatch):
    window = np.sin(np.arange(WINDOW, dtype=np.float32) * 0.12) * 0.1
    sources = np.stack((window * 0.9, window * 0.12))
    monkeypatch.setattr("app.owner_voice.separate", lambda *args: sources)
    s = stream([0.50, 0.40, 0.76, 0.53, 0.72])
    s.verifier.unknown_threshold = 0.32
    assert np.shares_memory(s.select(window), sources)
    assert stream([0.50, 0.40, 0.20]).select(window) is None
    # Two substantial voices with the same scores are still ambiguous.
    sources[1] *= 5
    assert stream([0.50, 0.40]).select(window) is None
