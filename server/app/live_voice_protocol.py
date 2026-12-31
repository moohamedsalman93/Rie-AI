"""Wire-format helpers shared by the voice bridge and its protocol tests."""
import asyncio
import json
from uuid import uuid4


class OwnerAudioBuffer:
    """Keep the socket reader independent of CPU-bound speaker extraction.

    Mute invalidates in-flight matches. Overload only discards queued frames:
    otherwise a filter slower than the buffer length can never send a match.
    """

    # Allow one short command to finish during CPU contention. Keep a hard
    # limit on both the base64 PCM16 payload (~5 s at 16 kHz) and frame count.
    MAX_PENDING = 210 * 1024

    def __init__(self, stream):
        self.stream = stream
        self.pending = asyncio.Queue(maxsize=192)
        self.size = 0
        self.generation = 0
        self.overruns = 0

    def end(self):
        self.generation += 1
        self._clear_pending()

    def _clear_pending(self):
        while not self.pending.empty():
            self.pending.get_nowait()
        self.size = 0
        self.pending.put_nowait(None)

    def push(self, data):
        if not isinstance(data, str) or len(data) > 65536:
            raise ValueError("Invalid microphone frame")
        if self.pending.full() or self.size + len(data) > self.MAX_PENDING:
            self.overruns += 1
            self._clear_pending()
        self.pending.put_nowait(data)
        self.size += len(data)

    async def packets(self, report=None):
        while True:
            data = await self.pending.get()
            if data is None:
                self.stream.reset()
                yield None
                continue
            self.size -= len(data)
            generation = self.generation
            results = await asyncio.to_thread(self.stream.feed, data)
            if generation != self.generation:
                continue
            for packet in results:
                if generation != self.generation:
                    break
                yield packet
            # A rejected window can produce no audio at all. Report it too.
            if report and generation == self.generation:
                decision = self.stream.last_decision
                if isinstance(decision, str):
                    await report(decision)


class VoiceTranscripts:
    """Convert independent transcription deltas into stable, replaceable snapshots."""

    def __init__(self):
        self.pending = {}

    def append(self, role, text):
        if not text:
            return None
        item = self.pending.setdefault(role, {
            "type": "transcript", "id": f"voice-{uuid4().hex}",
            "role": role, "text": "", "isPartial": True,
        })
        item["text"] += text
        return dict(item)

    def finish(self, role, interrupted=False):
        item = self.pending.pop(role, None)
        if not item:
            return None
        item.update(isPartial=False, interrupted=interrupted)
        return item


def tool_result_status(result):
    """The existing dispatcher returns both plain strings and JSON error strings."""
    if isinstance(result, str):
        try:
            payload = json.loads(result)
        except (ValueError, TypeError):
            payload = result
    else:
        payload = result
    if isinstance(payload, dict):
        if payload.get("error") or payload.get("success") is False or payload.get("status") in ("error", "failed"):
            return "failed"
    if isinstance(payload, str) and payload.lower().startswith(("error", "failed", "could not")):
        return "failed"
    return "completed"
