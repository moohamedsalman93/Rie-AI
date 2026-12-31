"""Local two-voice benchmark. Usage: python -m speaker_id.check_overlap reference.wav owner.wav other.wav"""
import argparse
import base64
from pathlib import Path
import tempfile
import time
import wave

import numpy as np

from app.owner_voice import OwnerStream, STEP, separator
from speaker_id.enroll import enroll_speaker_from_arrays
from speaker_id.service import SpeakerVerificationService


def load(path):
    with wave.open(str(path), 'rb') as f:
        if (f.getnchannels(), f.getsampwidth(), f.getframerate()) != (1, 2, STEP):
            raise ValueError("Expected mono 16 kHz PCM16")
        x = np.frombuffer(f.readframes(f.getnframes()), '<i2').astype(np.float32) / 32768
    return x * (0.055 / max(1e-6, np.sqrt(np.mean(x*x))))


def evaluate(label, verifier, a, b):
    stream = OwnerStream(verifier, separator())
    passed = 0
    ratios = []
    times = []
    for start in range(0, len(a) - STEP + 1, STEP):
        mix = (a+b)[start:start+STEP]
        data = base64.b64encode(np.clip(mix*32768, -32768, 32767).astype('<i2'))
        t = time.perf_counter()
        packets = stream.feed(data)
        times.append(time.perf_counter()-t)
        for packet in packets:
            if packet is None:
                continue
            passed += 1
            y = np.frombuffer(base64.b64decode(packet), '<i2').astype(float)
            refs = np.column_stack([a[start-STEP:start], b[start-STEP:start]])
            weights = np.linalg.lstsq(refs, y, rcond=None)[0]
            if label == 'mix':
                ratios.append(round(float(20 * np.log10((abs(weights[0])+1e-9)/(abs(weights[1])+1e-9))), 1))
    print(label, "accepted", passed, "/", len(times)-1, "mean seconds", round(np.mean(times[1:]), 3),
          "relative suppression dB", ratios, flush=True)


def main():
    parser = argparse.ArgumentParser()
    for key in ("reference", "owner", "other"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        profile = Path(folder)/"profile.json"
        verifier = SpeakerVerificationService(profile)
        enroll_speaker_from_arrays([(load(args.reference), STEP)], profile_path=profile,
                                   model=verifier.ensure_model_loaded(), save_to_samples_dir=False)
        a, b = load(args.owner), load(args.other)
        n = min(len(a),len(b))
        if n < STEP*3:
            raise ValueError("Provide at least three seconds per speaker")
        a, b = a[:n], b[:n]
        evaluate("mix", verifier, a, b)
        evaluate("owner", verifier, a, b*0)
        evaluate("other", verifier, a*0, b)


if __name__ == "__main__":
    main()
