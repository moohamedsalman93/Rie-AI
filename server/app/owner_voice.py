"""Local 16 kHz two-source extraction. Never return the original microphone buffer."""
import base64
import hashlib
import os
from functools import lru_cache
from pathlib import Path
import threading

import numpy as np

NAME = "conv_tasnet_libri2mix_int8.onnx"
SHA = "08079e59e8840a310f931c80c58a9837658cf3bbb099b04213cab899c26fdd5b"
URL = "https://huggingface.co/Mazino0/conv-tasnet-onnx/resolve/main/" + NAME
MODEL = Path(os.getenv("LOCALAPPDATA") or Path.home()) / "Rie-AI" / "models" / NAME
STEP = 16000
WINDOW = 17280
LOOKAHEAD = 640
_lock = threading.Lock()


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


@lru_cache(maxsize=1)
def separator():
    import onnxruntime as ort
    import requests
    with _lock:
        if not MODEL.exists() or digest(MODEL) != SHA:
            MODEL.parent.mkdir(parents=True, exist_ok=True)
            temp = MODEL.with_suffix(".download")
            try:
                with requests.get(URL, stream=True, timeout=(10, 120)) as response:
                    response.raise_for_status()
                    with temp.open("wb") as stream:
                        for block in response.iter_content(1024 * 1024):
                            stream.write(block)
                            if stream.tell() > 31161307:
                                raise ValueError("Invalid separator size")
                if digest(temp) != SHA:
                    raise ValueError("Invalid separator checksum")
                temp.replace(MODEL)
            finally:
                temp.unlink(missing_ok=True)
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = min(3, os.cpu_count() or 1)
        return ort.InferenceSession(str(MODEL), sess_options=opts, providers=["CPUExecutionProvider"])


# Symmetric FIR for the separator's 8 kHz input and CAM++'s 16 kHz output.
_fir = np.sinc(0.46 * np.arange(-32, 33)) * np.hamming(65)
FIR = (_fir / _fir.sum()).astype(np.float32)


def enrollment_vector(model, samples):
    """Match the frequency range and duration of live verification windows."""
    filtered = np.convolve(samples, FIR, "same")
    vectors = []
    for start in range(0, len(filtered) - STEP + 1, STEP // 2):
        block = filtered[start:start + STEP]
        if rms(block) >= 0.002:
            vectors.append(model.extract_embedding_from_samples(block, STEP))
    if not vectors:
        return model.extract_embedding_from_samples(filtered, STEP)
    return np.mean(vectors, axis=0)


def separate(model, window):
    mixture = np.convolve(window, FIR, "same")[::2].copy()
    output = model.run(None, {"mixture": mixture[None, :]})[0]
    if output.shape != (1, 2, WINDOW // 2) or not np.isfinite(output).all():
        raise ValueError("Invalid separator output")
    signals = np.zeros((2, WINDOW), dtype=np.float32)
    signals[:, ::2] = output[0]
    signals = np.stack([np.convolve(x, 2 * FIR, "same") for x in signals])
    # The ONNX decoder has arbitrary output gain. Suppress shared spectral
    # energy before verification and restore input loudness without clipping.
    taper = np.hanning(512).astype(np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(signals, 512, axis=1)[:, ::128]
    spectra = np.fft.rfft(frames * taper)
    power = np.abs(spectra) ** 2
    mask = power / (power.sum(axis=0) + 1e-12)
    cleaned = np.fft.irfft(spectra * mask ** 2) * taper
    signals.fill(0)
    for idx in range(cleaned.shape[1]):
        signals[:, idx * 128:idx * 128 + 512] += cleaned[:, idx, :]
    gain = min(rms(window) / max(rms(signals) * 1.414, 1e-6),
               0.98 / max(float(np.abs(signals).max()), 1e-6))
    return signals * gain


def rms(samples):
    return float(np.sqrt(np.mean(samples ** 2)))


class OwnerStream:
    def __init__(self, verifier, model):
        self.verifier = verifier
        self.model = model
        self.reset()

    @classmethod
    def open(cls):
        from speaker_id.service import speaker_verification_service as verifier
        verifier.ensure_profile_loaded()
        return cls(verifier, separator())

    def reset(self):
        self.queue = bytearray()
        self.history = np.zeros(WINDOW - STEP - LOOKAHEAD, dtype=np.float32)
        self.active = False
        self.last_decision = None

    def feed(self, encoded):
        self.last_decision = None
        if len(encoded) > 65536:
            raise ValueError("Oversize audio packet")
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) % 2:
            raise ValueError("Invalid PCM")
        self.queue.extend(raw)
        output = []
        while len(self.queue) >= 2 * (STEP + LOOKAHEAD):
            new = np.frombuffer(self.queue[:2 * (STEP + LOOKAHEAD)], dtype="<i2").astype(np.float32) / 32768
            del self.queue[:2 * STEP]
            window = np.concatenate((self.history, new))
            self.history = window[STEP:-LOOKAHEAD].copy()
            selected = self.select(window)
            if selected is None:
                # End an authorized utterance without sending room sound.
                if self.active:
                    output.append(None)
                self.active = False
                continue
            self.active = True
            self.last_decision = "verified"
            # Bring quiet verified voices above the upstream activity detector.
            # Apply gain to the selected source only, never to the room mix.
            gain = min(8.0, max(1.0, 0.055 / max(rms(selected), 1e-6)))
            pcm = np.clip(selected * (32768 * gain), -32768, 32767).astype("<i2")
            output.append(base64.b64encode(pcm.tobytes()).decode("ascii"))
        return output

    def select(self, window):
        region = slice(-STEP - LOOKAHEAD, -LOOKAHEAD)
        original = window[region]
        if not np.any(original):
            self.last_decision = "silent"
            return None
        if rms(original) < 0.002:
            self.last_decision = "quiet"
            return None
        self.last_decision = "unmatched"
        sources = separate(self.model, window)
        candidates = []
        for audio in sources[:, region]:
            if rms(audio) < 0.002:
                continue
            result = self.verifier.verify_samples(audio.copy(), 16000, separated=True)
            score = float(result["score"])
            if not np.isfinite(score):
                return None
            candidates.append((score, result["is_user"], audio))
        candidates.sort(key=lambda item: item[0], reverse=True)
        if not candidates:
            return None
        score, owner, audio = candidates[0]
        threshold = max(0.55, self.verifier.user_threshold)
        if score < max(0.42, threshold - 0.12):
            return None
        secondary_match = len(candidates) > 1 and candidates[1][1]
        close_scores = len(candidates) > 1 and score - candidates[1][0] < 0.12
        # Separation can remove identity cues or split one voice across both
        # outputs. Use full-band evidence only for a dominant, highly
        # correlated source. Never send the original microphone signal.
        dominant = len(candidates) == 1 or rms(candidates[1][2]) * 4 <= rms(audio)
        a = audio - audio.mean()
        b = original - original.mean()
        similarity = abs(float(np.dot(a, b))) / max(float(np.linalg.norm(a) * np.linalg.norm(b)), 1e-9)
        if close_scores and (secondary_match or not dominant or similarity < 0.85):
            self.last_decision = "ambiguous"
            return None
        if not dominant or similarity < 0.85:
            return audio if owner and score >= threshold and not secondary_match else None
        if not owner or score < threshold or secondary_match or close_scores:
            check = self.verifier.verify_samples(original.copy(), 16000)
            if not check["is_user"] or not threshold <= float(check["score"]) <= 1.0:
                return None

        # A separator can put consecutive speakers on the same output.
        # Do not let an owner match authorize a different voice in the tail.
        for part, source in zip(np.split(original, 2), np.split(audio, 2)):
            if rms(source) < 0.002:
                continue
            check = self.verifier.verify_samples(part.copy(), 16000)
            if not self.verifier.unknown_threshold <= float(check["score"]) <= 1.0:
                self.last_decision = "ambiguous"
                return None
        return audio
