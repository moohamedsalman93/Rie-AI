# Speaker Identification Benchmark (Sherpa-ONNX)

Standalone offline speaker verification sandbox for Rie-AI.

## Architecture

```text
audio.wav (16kHz mono PCM)
       ↓
Sherpa-ONNX (wespeaker_en_voxceleb_CAM++.onnx)
       ↓
512-dim L2-normalized embedding
       ↓
Cosine similarity against enrolled USER profile
       ↓
┌─────────┬─────────┐
│  USER   │  OTHER  │
└─────────┴─────────┘
```

## Quick Commands

Run all commands from `app/server`:

### 1. Record Microphone Samples
Record genuine audio samples directly from your PC microphone (16kHz mono PCM WAV):
```bash
# Record 5 user samples (different sentences & natural conditions)
poetry run python -m speaker_id.record_samples user_01
poetry run python -m speaker_id.record_samples user_02
poetry run python -m speaker_id.record_samples user_03
poetry run python -m speaker_id.record_samples user_04
poetry run python -m speaker_id.record_samples user_05

# Record another person's voice (negative test samples)
poetry run python -m speaker_id.record_samples other_01
poetry run python -m speaker_id.record_samples other_02
poetry run python -m speaker_id.record_samples other_03
```

### 2. Enroll User Voice
Once you have recorded your voice samples, generate the enrolled profile:
```bash
poetry run python -m speaker_id.enroll
```
Or specify explicit files:
```bash
poetry run python -m speaker_id.enroll path/to/sample1.wav path/to/sample2.wav
```
This generates and saves the average embedding vector to `speaker_id/data/speaker_profile.json`.

### 3. Verify an Audio Sample
```bash
poetry run python -m speaker_id.verify speaker_id/samples/user_02.wav
```
Output:
```text
Speaker: USER
Score:   0.8730
File:    user_02.wav (5.04s)
Status:  MATCH (USER)
```

And for another person's voice:
```bash
poetry run python -m speaker_id.verify speaker_id/samples/other_01.wav
```
Output:
```text
Speaker: OTHER
Score:   0.4695
File:    other_01.wav (4.66s)
Status:  DIFFERENT SPEAKER (OTHER)
```

### 4. Run Benchmark Suite
Place multiple `user_*.wav` and `other_*.wav` files in `speaker_id/samples/` and run:
```bash
poetry run python -m speaker_id.benchmark
```
This produces the evaluation table, separation margin, and recommended threshold for your specific microphone and room environment.

### 5. Regenerate Synthetic Validation Audio
To re-test using Windows native TTS voices (David as USER, Zira as OTHER):
```bash
poetry run python -m speaker_id.generate_test_samples
```

## Only My Voice in live sessions

Enroll in the voice settings and choose **Only My Voice** under **Audio Privacy & Streaming**. Restart the voice session. Profiles created before this feature still work with the original embedding. Re-enroll to include a reference matched to the separator bandwidth.

The microphone and wake-word handoff go to the local Rie backend. The client requires a loopback URL and an explicit readiness acknowledgement. The backend loads the [31 MB quantized ONNX separator](https://huggingface.co/Mazino0/conv-tasnet-onnx), verifies its SHA-256, and caches it under Rie-AI/models in LOCALAPPDATA or the home directory. No microphone input is needed for the model download.

The separator estimates two sources from mono audio. Every second, Rie attenuates shared frequencies and checks the estimated voices against the enrolled profile. If the separator splits a single voice into a dominant stream and a faint residual with similar scores, Rie requires additional local verification of the original full-band signal. Only the separated stream can be transmitted. Muting discards queued and in-flight results. An unavailable model or missing profile blocks startup. Model failures stop the session.

Use **Speak to Test** with Only My Voice selected to count accepted blocks locally without starting a Gemini call. In a live call, **Voice sent** means the bridge sent verified audio upstream. **No mic signal** indicates digital silence, **No voice match** indicates a failed identity check, and **Filter catching up** indicates that queued frames had to be skipped.

This is a best-effort speech filter. A short phrase can be skipped, and residual voices can reach the provider, especially with multiple talkers, echoes, or similar voices. Voice matching alone cannot authorize sensitive actions. Use mute or leave voice mode for private conversations.

### Local evaluation

From the server directory, provide three different mono PCM16 WAV recordings at 16 kHz. Use a clean reference and a separate utterance from the same speaker, plus another speaker. Use at least three seconds per recording.

```powershell
python -m speaker_id.check_overlap reference.wav owner.wav other.wav
```

The benchmark uses a temporary profile and mixes the two utterances locally. It reports accepted blocks, processing time, and the ratio of fitted owner and interferer amplitudes in accepted blocks. This ratio is a diagnostic estimate and cannot establish confidentiality.
