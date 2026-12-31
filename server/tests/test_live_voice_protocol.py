"""Exercise the real bridge with in-memory sockets; no API key or desktop actions."""
import asyncio
import base64
import importlib.util
import json
from pathlib import Path
import sys
import threading
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

from fastapi import WebSocketDisconnect
from app.live_voice_protocol import OwnerAudioBuffer, VoiceTranscripts, tool_result_status


class FakeSocket:
    def __init__(self):
        self.incoming = asyncio.Queue()
        self.outgoing = asyncio.Queue()
        self.sent = []

    async def accept(self):
        pass

    async def close(self, **kwargs):
        self.incoming.put_nowait(None)

    async def receive_text(self):
        item = await self.incoming.get()
        if item is None:
            raise WebSocketDisconnect()
        return json.dumps(item)

    async def recv(self):
        return await self.receive_text()

    async def send_json(self, item):
        self.sent.append(item)
        self.outgoing.put_nowait(item)

    async def send(self, text):
        await self.send_json(json.loads(text))

    def __aiter__(self):
        return self

    async def __anext__(self):
        item = await self.incoming.get()
        if item is None:
            raise StopAsyncIteration
        return json.dumps(item)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass

    async def event(self, kind):
        async with asyncio.timeout(3):
            while True:
                event = await self.outgoing.get()
                if event.get("type") == kind or kind in event:
                    return event


class TestVoiceProtocol(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client, self.upstream = FakeSocket(), FakeSocket()
        self.save = Mock()
        self.get_thread_messages = Mock(return_value=[])
        self.get_thread_title = Mock(return_value="Untitled Chat")
        self.update_thread_title = Mock()
        self.dispatcher = SimpleNamespace(get_tool_declarations=lambda: [], dispatch=AsyncMock(return_value="Opened"))
        modules = {}
        for name, attrs in {
            "app.config": {"settings": SimpleNamespace(GOOGLE_API_KEY="test-key")},
            "app.database": {
                "save_message": self.save,
                "get_thread_title": self.get_thread_title,
                "get_thread_messages": self.get_thread_messages,
                "update_thread_title": self.update_thread_title,
            },
            "app.live_tool_dispatcher": {"live_tool_dispatcher": self.dispatcher},
        }.items():
            module = ModuleType(name)
            module.__dict__.update(attrs)
            modules[name] = module
        # Load the real route with just its external dependencies replaced.
        spec = importlib.util.spec_from_file_location("voice_bridge_test", Path(__file__).parents[1] / "app/live_voice.py")
        self.bridge = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, modules):
            spec.loader.exec_module(self.bridge)
        self.connection_patch = patch.object(self.bridge.websockets, "connect", return_value=self.upstream)
        self.connection_patch.start()
        self.token_patch = patch.object(self.bridge, "_verify_ws_token", return_value=True)
        self.token_patch.start()
        self.task = asyncio.create_task(self.bridge.gemini_live_voice_websocket(self.client, "thread-one", "Aoede", None))
        self.setup = (await self.upstream.event("setup"))["setup"]

    async def asyncTearDown(self):
        self.client.incoming.put_nowait(None)
        if not self.task.done():
            # Also release tests that end before setup has completed.
            self.upstream.incoming.put_nowait({"setupComplete": {}})
        await asyncio.wait_for(self.task, timeout=3)
        self.connection_patch.stop()
        self.token_patch.stop()

    async def ready(self):
        self.upstream.incoming.put_nowait({"setupComplete": {}})
        await self.client.event("ready")

    def content(self, **content):
        self.upstream.incoming.put_nowait({"serverContent": content})

    async def test_setup_schema_and_readiness(self):
        self.assertIn("inputAudioTranscription", self.setup)
        self.assertIn("outputAudioTranscription", self.setup)
        self.assertNotIn("inputAudioTranscription", self.setup["generationConfig"])
        self.assertNotIn("outputAudioTranscription", self.setup["generationConfig"])
        self.assertEqual(self.client.sent, [])
        await self.ready()

    async def test_speech_detection_tolerates_natural_pauses(self):
        detection = self.setup["realtimeInputConfig"]["automaticActivityDetection"]
        self.assertFalse(detection["disabled"])
        self.assertEqual(detection.get("startOfSpeechSensitivity"), "START_SENSITIVITY_HIGH")
        self.assertEqual(detection.get("endOfSpeechSensitivity"), "END_SENSITIVITY_HIGH")
        self.assertEqual(detection["prefixPaddingMs"], 100)
        self.assertEqual(detection["silenceDurationMs"], 450)

    async def start_owner_session(self, filtered):
        await self.ready()
        self.client.incoming.put_nowait(None)
        await self.task
        self.client = FakeSocket()
        with patch("app.owner_voice.OwnerStream.open", return_value=filtered):
            self.task = asyncio.create_task(self.bridge.gemini_live_voice_websocket(
                self.client, only_my_voice=True))
            await self.upstream.event("setup")
            self.upstream.incoming.put_nowait({"setupComplete": {}})
            self.assertTrue((await self.client.event("ready"))["only_my_voice"])

    async def test_owner_mode_drops_room_audio_before_upstream(self):
        filtered = Mock()
        filtered.feed.side_effect = [[], ["clean"], [None]]
        await self.start_owner_session(filtered)
        for data in ("stranger", "overlap", "quiet"):
            self.client.incoming.put_nowait({"type": "audio", "data": data})
        first = await self.upstream.event("realtimeInput")
        self.assertEqual(first["realtimeInput"]["audio"]["data"], "clean")
        second = await self.upstream.event("realtimeInput")
        self.assertTrue(second["realtimeInput"]["audioStreamEnd"])
        self.client.incoming.put_nowait({"type": "audio_end"})
        await self.upstream.event("realtimeInput")
        filtered.reset.assert_called_once()

    async def test_slow_inference_does_not_block_ping_or_leak_a_muted_turn(self):
        started, release = threading.Event(), threading.Event()

        def verify(data):
            if data == "before-mute":
                started.set()
                if not release.wait(6):
                    raise TimeoutError("Socket stalled waiting for speaker verification")
            return ["verified-" + data]

        filtered = Mock()
        filtered.feed.side_effect = verify
        await self.start_owner_session(filtered)
        try:
            self.client.incoming.put_nowait({"type": "audio", "data": "before-mute"})
            self.assertTrue(await asyncio.to_thread(started.wait, 2))
            for _ in range(64):
                self.client.incoming.put_nowait({"type": "audio", "data": "pending"})
            self.client.incoming.put_nowait({"type": "audio_end"})
            self.client.incoming.put_nowait({"type": "ping"})
            await self.client.event("pong")
        finally:
            release.set()
        self.client.incoming.put_nowait({"type": "audio", "data": "new"})
        end = await self.upstream.event("realtimeInput")
        self.assertEqual(end["realtimeInput"], {"audioStreamEnd": True})
        audio = await self.upstream.event("realtimeInput")
        self.assertEqual(audio["realtimeInput"]["audio"]["data"], "verified-new")
        self.assertEqual(filtered.feed.call_count, 2)

    async def test_owner_mode_fails_closed_on_filter_failure(self):
        filtered = Mock()
        filtered.feed.side_effect = RuntimeError("Failed to verify")
        await self.start_owner_session(filtered)
        self.client.incoming.put_nowait({"type": "audio", "data": "room"})
        self.assertIn("Only My Voice", (await self.client.event("error"))["message"])
        await asyncio.wait_for(self.task, 3)
        self.assertFalse(any("realtimeInput" in item for item in self.upstream.sent))

    async def test_owner_overflow_keeps_inflight_match(self):
        started, release = threading.Event(), threading.Event()

        def slow_verify(frame):
            started.set()
            release.wait(4)
            return ["verified-" + frame]

        filtered = Mock()
        filtered.feed.side_effect = slow_verify
        buffer = OwnerAudioBuffer(filtered)
        packets = buffer.packets()
        buffer.push("first")
        first = asyncio.create_task(anext(packets))
        try:
            self.assertTrue(await asyncio.to_thread(started.wait, 2))
            for _ in range(3):
                buffer.push("a" * 60000)
            buffer.push("b" * 40000)
            self.assertEqual(buffer.overruns, 1)
        finally:
            release.set()
        self.assertEqual(await first, "verified-first")
        self.assertIsNone(await anext(packets))
        filtered.reset.assert_called_once()
        await packets.aclose()

    async def test_blocked_audio_reports_status_without_sending_audio(self):
        filtered = Mock(last_decision="unmatched")
        filtered.feed.return_value = []
        await self.start_owner_session(filtered)
        self.client.incoming.put_nowait({"type": "audio", "data": "room"})
        state = await self.client.event("owner_status")
        self.assertEqual(state["state"], "unmatched")
        self.assertFalse(any("realtimeInput" in item for item in self.upstream.sent))

    async def test_owner_backlog_discards_old_audio_and_resets_filter(self):
        filtered = Mock()
        filtered.feed.return_value = ["verified"]
        buffer = OwnerAudioBuffer(filtered)
        for _ in range(3):
            buffer.push("a" * 60000)
        buffer.push("b" * 40000)
        packets = buffer.packets()
        self.assertIsNone(await anext(packets))
        self.assertEqual(await anext(packets), "verified")
        filtered.reset.assert_called_once()
        filtered.feed.assert_called_once_with("b" * 40000)
        await packets.aclose()

    async def test_quiet_audio_and_silence_reach_upstream_unchanged(self):
        await self.ready()
        # +/-32 is approximately 0.001 full scale: real speech can be this quiet.
        for samples in [b"\x20\x00\xe0\xff" * 256, b"\x00\x00" * 256]:
            data = base64.b64encode(samples).decode("ascii")
            self.client.incoming.put_nowait({"type": "audio", "data": data})
            event = await self.upstream.event("realtimeInput")
            self.assertEqual(event["realtimeInput"], {
                "audio": {"mimeType": "audio/pcm;rate=16000", "data": data},
            })

    async def test_transcripts_accumulate_finalize_and_persist_once(self):
        await self.ready()
        self.content(inputTranscription={"text": "Open "})
        self.content(inputTranscription={"text": "the browser"})
        self.content(outputTranscription={"text": "Opening "}, modelTurn={"parts": [{"text": "private thought", "thought": True}]})
        self.content(outputTranscription={"text": "it now."}, turnComplete=True)
        await self.client.event("turn_complete")
        events = [event for event in self.client.sent if event["type"] == "transcript"]
        self.assertEqual(len({event["id"] for event in events}), 2)
        finals = [event for event in events if not event["isPartial"]]
        self.assertEqual([event["text"] for event in finals], ["Open the browser", "Opening it now."])
        self.assertEqual(self.save.call_count, 2)
        self.save.assert_any_call("thread-one", "user", "Open the browser")
        self.save.assert_any_call("thread-one", "assistant", "Opening it now.")

    async def test_tool_result_has_correlated_id_arguments_and_failure(self):
        self.dispatcher.dispatch.return_value = "Error: Browser unavailable"
        await self.ready()
        self.upstream.incoming.put_nowait({"toolCall": {"functionCalls": [{"id": "t1", "name": "browser_open", "args": {"url": "https://example.com"}}]}})
        result = await self.client.event("tool_result")
        self.assertEqual((result["id"], result["status"]), ("t1", "failed"))
        self.dispatcher.dispatch.assert_awaited_once_with("browser_open", {"url": "https://example.com"})
        response = await self.upstream.event("toolResponse")
        self.assertEqual(response["toolResponse"]["functionResponses"][0]["id"], "t1")

    async def test_slow_tool_does_not_block_interruption_or_cancellation(self):
        started = asyncio.Event()
        async def slow(*args):
            started.set()
            await asyncio.Future()
        self.dispatcher.dispatch.side_effect = slow
        await self.ready()
        self.content(outputTranscription={"text": "I will open it."})
        self.upstream.incoming.put_nowait({"toolCall": {"functionCalls": [{"id": "slow", "name": "browser_open", "args": {}}]}})
        await asyncio.wait_for(started.wait(), 3)
        self.content(interrupted=True, inputTranscription={"text": "Stop"})
        await self.client.event("interrupted")
        self.upstream.incoming.put_nowait({"toolCallCancellation": {"ids": ["slow"]}})
        result = await self.client.event("tool_result")
        self.assertEqual(result["status"], "cancelled")
        self.content(turnComplete=True)
        await self.client.event("turn_complete")
        self.assertTrue(any(event.get("interrupted") for event in self.client.sent))
        self.save.assert_any_call("thread-one", "user", "Stop")
        self.assertFalse(any("toolResponse" in event for event in self.upstream.sent))

    async def test_disconnect_flushes_unfinished_transcripts(self):
        await self.ready()
        self.content(inputTranscription={"text": "Remember this"})
        await self.client.event("transcript")
        self.client.incoming.put_nowait(None)
        await asyncio.wait_for(self.task, 3)
        self.save.assert_called_once_with("thread-one", "user", "Remember this")

    async def test_muting_ends_upstream_audio(self):
        await self.ready()
        self.client.incoming.put_nowait({"type": "audio_end"})
        event = await self.upstream.event("realtimeInput")
        self.assertTrue(event["realtimeInput"]["audioStreamEnd"])

    async def test_search_content_reaches_model_and_answer_reaches_muted_client(self):
        # Exercise the real search adapter too, with only the provider mocked.
        from tests.test_live_tool_dispatcher import TestLiveToolDispatcher
        adapter = TestLiveToolDispatcher()
        adapter.setUp()
        adapter.search.return_value = {"results": [{
            "title": "Museum hours", "content": "Example Museum opens at 9:30 AM.",
            "url": "https://example.com/museum",
        }]}
        self.dispatcher.dispatch.side_effect = adapter.dispatch
        await self.ready()
        self.client.incoming.put_nowait({"type": "audio_end"})
        await self.upstream.event("realtimeInput")
        self.content(outputTranscription={"text": "Searching now."}, turnComplete=True)
        await self.client.event("turn_complete")
        self.upstream.incoming.put_nowait({"toolCall": {"functionCalls": [{
            "id": "search", "name": "internet_search", "args": {"query": "museum hours"},
        }]}})
        await self.client.event("tool_result")
        response = await self.upstream.event("toolResponse")
        output = response["toolResponse"]["functionResponses"][0]["response"]["output"]
        self.assertIn("Example Museum opens at 9:30 AM.", output)
        self.assertIn("https://example.com/museum", output)
        # No new microphone packet or user prompt is needed to relay the answer.
        self.content(modelTurn={"parts": [{"inlineData": {"data": "AAAA"}}]},
                     outputTranscription={"text": "It opens at 9:30 AM."})
        self.content(turnComplete=True)
        self.assertEqual((await self.client.event("audio"))["data"], "AAAA")
        await self.client.event("turn_complete")
        self.save.assert_any_call("thread-one", "assistant", "It opens at 9:30 AM.")
        self.dispatcher.dispatch.assert_awaited_once()

    async def test_done_waits_until_tool_result_is_delivered_upstream(self):
        entered, release = asyncio.Event(), asyncio.Event()
        send = self.upstream.send
        async def delayed_send(text):
            if "toolResponse" in json.loads(text):
                entered.set()
                await release.wait()
            await send(text)
        self.upstream.send = delayed_send
        await self.ready()
        self.upstream.incoming.put_nowait({"toolCall": {"functionCalls": [{"id": "t1", "name": "internet_search", "args": {}}]}})
        await asyncio.wait_for(entered.wait(), 3)
        self.assertFalse(any(event.get("type") == "tool_result" for event in self.client.sent))
        release.set()
        self.assertEqual((await self.client.event("tool_result"))["status"], "completed")
        self.assertTrue(any("toolResponse" in event for event in self.upstream.sent))

    async def test_failed_delivery_is_not_marked_done(self):
        send = self.upstream.send
        async def fail_response(text):
            if "toolResponse" in json.loads(text):
                raise RuntimeError("Simulated connection failure")
            await send(text)
        self.upstream.send = fail_response
        await self.ready()
        self.upstream.incoming.put_nowait({"toolCall": {"functionCalls": [{"id": "t1", "name": "internet_search", "args": {}}]}})
        await asyncio.wait_for(self.task, 3)
        self.assertFalse(any(event.get("status") == "completed" for event in self.client.sent))

    async def test_disconnect_session_signals_client_and_responds_upstream(self):
        self.dispatcher.dispatch.return_value = "Voice session disconnected. Goodbye!"
        await self.ready()
        self.upstream.incoming.put_nowait({
            "toolCall": {
                "functionCalls": [{
                    "id": "dc_1",
                    "name": "disconnect_session",
                    "args": {"farewell": "Goodbye! See you soon."}
                }]
            }
        })
        dc_event = await self.client.event("disconnect_session")
        self.assertEqual(dc_event["type"], "disconnect_session")
        self.assertEqual(dc_event["reason"], "user_farewell")
        self.assertEqual(dc_event["farewell"], "Goodbye! See you soon.")
        resp = await self.upstream.event("toolResponse")
        self.assertIn("Voice session disconnected", resp["toolResponse"]["functionResponses"][0]["response"]["output"])
        self.assertFalse(any(e.get("type") in ("tool_call", "tool_result") for e in self.client.sent))



class TestVoiceHelpers(unittest.TestCase):
    def test_new_turn_gets_new_id(self):
        transcripts = VoiceTranscripts()
        first = transcripts.append("user", "Hello")
        transcripts.finish("user")
        second = transcripts.append("user", "Hello")
        self.assertNotEqual(first["id"], second["id"])

    def test_dispatcher_error_formats(self):
        for result in ["Error executing browser", "Could not click", "Failed typing", '{"success": false}', {"error": "offline"}]:
            self.assertEqual(tool_result_status(result), "failed")
        self.assertEqual(tool_result_status("Opened browser"), "completed")


class TestVoiceHistoryContinuation(unittest.IsolatedAsyncioTestCase):
    async def test_format_thread_history_filters_and_truncates(self):
        from app.live_voice import format_thread_history_for_live

        messages = [
            {"role": "system", "content": "ignored system note"},
            {"role": "user", "content": "   "},
            {"role": "user", "content": "Remember the codename is Falcon"},
            {"role": "assistant", "content": "Got it, codename Falcon."},
            {"role": "user", "content": "What was the codename again?"},
        ]
        formatted = format_thread_history_for_live(messages)
        self.assertNotIn("ignored system note", formatted)
        self.assertEqual(
            formatted,
            "User: Remember the codename is Falcon\n"
            "Assistant: Got it, codename Falcon.\n"
            "User: What was the codename again?",
        )

        # Truncates oldest entries when max_messages is exceeded
        last_two = format_thread_history_for_live(messages, max_messages=2)
        self.assertNotIn("Remember the codename is Falcon", last_two)
        self.assertIn("Got it, codename Falcon.", last_two)
        self.assertIn("What was the codename again?", last_two)

        # Truncates oldest entries when max_chars is exceeded while keeping newest
        tight = format_thread_history_for_live(messages, max_chars=45)
        self.assertIn("What was the codename again?", tight)
        self.assertNotIn("Remember the codename is Falcon", tight)

    async def test_system_instruction_and_greeting_resume_context(self):
        from app.live_voice import build_live_system_instruction, build_dynamic_greeting_prompt

        history = "User: Let's plan a trip to Kyoto.\nAssistant: Sure, when are you going?"
        prompt_with_history = build_live_system_instruction(conversation_history=history)
        self.assertIn("CONVERSATION HISTORY (RESUMING THIS THREAD)", prompt_with_history)
        self.assertIn(history, prompt_with_history)

        prompt_without_history = build_live_system_instruction()
        self.assertNotIn("CONVERSATION HISTORY (RESUMING THIS THREAD)", prompt_without_history)

        resume_greeting = await build_dynamic_greeting_prompt(is_resuming=True)
        self.assertIn("reconnected to live voice", resume_greeting)
        self.assertIn("existing conversation thread", resume_greeting)

    async def test_reconnect_injects_persisted_history_into_gemini_setup(self):
        client, upstream = FakeSocket(), FakeSocket()
        save = Mock()
        get_messages = Mock(return_value=[
            {"role": "user", "content": "My project is called Nova"},
            {"role": "assistant", "content": "Got it, Nova!"},
        ])
        dispatcher = SimpleNamespace(get_tool_declarations=lambda: [], dispatch=AsyncMock(return_value="ok"))
        modules = {
            "app.config": ModuleType("app.config"),
            "app.database": ModuleType("app.database"),
            "app.live_tool_dispatcher": ModuleType("app.live_tool_dispatcher"),
        }
        modules["app.config"].settings = SimpleNamespace(GOOGLE_API_KEY="test-key")
        modules["app.database"].save_message = save
        modules["app.database"].get_thread_title = Mock(return_value="Nova Project")
        modules["app.database"].get_thread_messages = get_messages
        modules["app.database"].update_thread_title = Mock()
        modules["app.live_tool_dispatcher"].live_tool_dispatcher = dispatcher

        spec = importlib.util.spec_from_file_location("voice_bridge_history_test", Path(__file__).parents[1] / "app/live_voice.py")
        bridge = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, modules):
            spec.loader.exec_module(bridge)

        with patch.object(bridge.websockets, "connect", return_value=upstream), \
             patch.object(bridge, "_verify_ws_token", return_value=True):
            task = asyncio.create_task(bridge.gemini_live_voice_websocket(client, "thread-resume", "Aoede", None))
            setup = (await upstream.event("setup"))["setup"]
            instruction = setup["systemInstruction"]["parts"][0]["text"]
            self.assertIn("CONVERSATION HISTORY (RESUMING THIS THREAD)", instruction)
            self.assertIn("User: My project is called Nova", instruction)
            self.assertIn("Assistant: Got it, Nova!", instruction)
            get_messages.assert_called_once_with("thread-resume")

            upstream.incoming.put_nowait({"setupComplete": {}})
            await client.event("ready")
            greeting = await upstream.event("clientContent")
            greeting_text = greeting["clientContent"]["turns"][0]["parts"][0]["text"]
            self.assertIn("existing conversation thread", greeting_text)

            client.incoming.put_nowait(None)
            await asyncio.wait_for(task, timeout=3)


if __name__ == "__main__":
    unittest.main()
