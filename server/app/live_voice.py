"""
Gemini Live WebSocket bridge for audio, transcription, and tool activity.
"""
import os
import json
import asyncio
import logging
import secrets
import random
import re
from typing import Optional
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query, status
import websockets
from app.config import settings
from app.database import save_message, get_thread_title, get_thread_messages, update_thread_title
from app.job_manager import job_manager
from app.live_tool_dispatcher import live_tool_dispatcher
from app.live_voice_protocol import OwnerAudioBuffer, VoiceTranscripts, tool_result_status

logger = logging.getLogger("live_voice")

router = APIRouter(tags=["live_voice"])

GEMINI_LIVE_WS_URL = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"

AVAILABLE_LIVE_VOICES = [
    {"id": "Aoede", "name": "Aoede", "gender": "Female", "description": "Warm, engaging, and conversational (Default)"},
    {"id": "Kore", "name": "Kore", "gender": "Female", "description": "Calm, soothing, and thoughtful"},
    {"id": "Puck", "name": "Puck", "gender": "Male", "description": "Playful, friendly, and energetic"},
    {"id": "Charon", "name": "Charon", "gender": "Male", "description": "Deep, confident, and steady"},
    {"id": "Fenrir", "name": "Fenrir", "gender": "Male", "description": "Clear, direct, and authoritative"},
]


@router.get("/audio/live-voices")
async def get_live_voices():
    """Returns available Gemini Multimodal Live voice personas."""
    return {"voices": AVAILABLE_LIVE_VOICES}


def _is_ws_active(ws) -> bool:
    """Checks whether a websockets client connection is currently open and active."""
    if ws is None:
        return False
    state = getattr(ws, "state", None)
    if state is not None:
        # websockets v13+ State enum: CONNECTING=0, OPEN=1, CLOSING=2, CLOSED=3
        return getattr(state, "name", "") == "OPEN" or state == 1
    if hasattr(ws, "closed"):
        return not ws.closed
    if hasattr(ws, "open"):
        return bool(ws.open)
    return True


def _verify_ws_token(token: Optional[str]) -> bool:
    """Validate internal desktop app token if configured in environment."""
    expected_token = os.environ.get("RIE_APP_TOKEN")
    if not expected_token:
        return True
    if token and secrets.compare_digest(token, expected_token):
        return True
    return False


async def _update_thread_title_if_untitled(thread_id: str, ws: Optional[WebSocket] = None) -> None:
    """Generate and persist an LLM title for the thread if it is currently untitled."""
    try:
        current_title = await asyncio.to_thread(get_thread_title, thread_id)
        if current_title and current_title not in ("Untitled Chat", "Untitled", ""):
            return

        messages = await asyncio.to_thread(get_thread_messages, thread_id)
        user_texts = []
        for m in messages:
            if m.get("role") == "user":
                content = (m.get("content") or "").strip()
                if content.startswith("[OTHER]"):
                    continue
                if content.startswith("[USER]"):
                    content = content[6:].strip()
                cleaned = re.sub(r"<[^>]+>|\[[^\]]+\]|\([^)]+\)|\*[^*]+\*", "", content).strip()
                if cleaned:
                    user_texts.append(content)

        if not user_texts:
            return

        title = None
        try:
            from app.agent import agent_manager
            title = await agent_manager.generate_chat_thread_title(user_texts[:2])
        except Exception as llm_err:
            logger.warning("[LiveVoice] LLM title generation failed, falling back to text snippet: %s", llm_err)
            first_text = user_texts[0].strip()
            title = first_text[:40].strip() if first_text else "Voice Conversation"

        if not title:
            return

        await asyncio.to_thread(update_thread_title, thread_id, title)
        logger.info("[LiveVoice] Updated thread %s title to: %s", thread_id, title)

        if ws and _is_ws_active(ws):
            try:
                await ws.send_json({
                    "type": "thread_title",
                    "thread_id": thread_id,
                    "title": title,
                })
            except Exception:
                pass
    except Exception as exc:
        logger.warning("[LiveVoice] Failed to generate thread title for %s: %s", thread_id, exc)


def resolve_user_name() -> Optional[str]:
    """Resolves the user's preferred first name from settings or LTM memory, or None if unknown."""
    try:
        from app.config import settings
        custom_name = settings._get("USER_NAME") or settings._get("user_name")
        if custom_name and str(custom_name).strip():
            return str(custom_name).strip()
    except Exception:
        pass

    try:
        from app.memory import memory_store
        store = memory_store.get_store_sync()
        items = list(store.search(("users", "default_user"), query="user name", limit=3))
        for item in items:
            content = str(item.value.get("content", ""))
            m = re.search(r"(?:user(?:'s)? name is|named)\s+([A-Za-z]+)", content, re.IGNORECASE)
            if m:
                return m.group(1).strip()
    except Exception as e:
        logger.debug(f"[LiveVoice] Error reading user name from LTM: {e}")

    return None


async def get_last_work_topic() -> Optional[str]:
    """Retrieves the most recent work topic from workstream sessions or desktop history."""
    try:
        from app.workstream.tools import get_last_work_session_func
        loop = asyncio.get_running_loop()
        text = await asyncio.wait_for(
            loop.run_in_executor(None, get_last_work_session_func),
            timeout=1.5,
        )
        if not text:
            return None
        m_title = re.search(r"###\s*Last Work Session:\s*(.+)", text)
        if m_title:
            raw_title = m_title.group(1).strip()
            # Clean off boilerplate prefixes
            cleaned = re.sub(
                r"^(?:debugging and resolving issues in|working on|active on|investigating|resolving issues in)\s+",
                "",
                raw_title,
                flags=re.IGNORECASE,
            ).strip().rstrip(".")
            if cleaned and len(cleaned) <= 60:
                return cleaned
        m_proj = re.search(r"\*\*Project\*\*:\s*([^\|\n]+)", text)
        if m_proj:
            proj = m_proj.group(1).strip()
            if proj and proj.lower() not in ("none", "unknown"):
                return proj
    except Exception as e:
        logger.debug(f"[LiveVoice] Could not fetch last work session: {e}")
    return None


def format_thread_history_for_live(
    messages: Optional[list],
    max_messages: int = 30,
    max_chars: int = 12000,
    max_msg_chars: int = 1500,
) -> str:
    """Format persisted thread messages into a compact chronological transcript for Gemini Live."""
    if not messages:
        return ""

    entries = []
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        role = str(msg.get("role") or "").strip().lower()
        if role not in ("user", "assistant"):
            continue
        content = str(msg.get("content") or "").strip()
        if not content:
            continue
        if len(content) > max_msg_chars:
            content = content[:max_msg_chars].rstrip() + "..."
        label = "User" if role == "user" else "Assistant"
        entries.append(f"{label}: {content}")

    if not entries:
        return ""

    recent = entries[-max_messages:]
    selected = []
    total_chars = 0
    for entry in reversed(recent):
        entry_len = len(entry) + (1 if selected else 0)
        if selected and total_chars + entry_len > max_chars:
            break
        if not selected and len(entry) > max_chars:
            selected.append(entry[:max_chars].rstrip() + "...")
            break
        selected.append(entry)
        total_chars += entry_len

    selected.reverse()
    return "\n".join(selected)


async def build_dynamic_greeting_prompt(
    client_local_datetime_iso: Optional[str] = None,
    client_timezone: Optional[str] = None,
    is_resuming: bool = False,
) -> str:
    """
    Constructs a spontaneous, highly personalized opening turn prompt for Gemini Live.
    Uses user name, last work topic, time-of-day, and randomly chosen agent persona flavor
    so every greeting sounds fresh, dynamic, and like a true intelligent personal agent.
    """
    user_name = resolve_user_name()
    user_ref = f"The user {user_name}" if user_name else "The user"
    no_hey_rule = f"CRITICAL: Do NOT say 'Hey {user_name}'. " if user_name else ""
    if is_resuming:
        resume_example = (
            f"'I'm back, {user_name}—ready to pick up where we left off.'"
            if user_name
            else "'I'm back—ready to pick up where we left off.'"
        )
        return (
            f"{user_ref} just reconnected to live voice on this existing conversation thread. "
            f"Welcome him back naturally in 1 very brief sentence (maximum 12 words) indicating you remember the conversation and are ready to continue "
            f"(e.g., {resume_example}, "
            f"'Welcome back, boss! Where were we?', or 'Back with you! Want to continue or switch gears?'). "
            f"CRITICAL: Do NOT re-introduce yourself or act like this is a brand-new conversation."
        )
    last_work = await get_last_work_topic()

    hour = None
    time_str = ""
    period = "day"
    if client_local_datetime_iso:
        try:
            from datetime import datetime
            dt = datetime.fromisoformat(client_local_datetime_iso)
            hour = dt.hour
            time_str = dt.strftime("%I:%M %p").lstrip("0")
        except Exception:
            pass

    if hour is None:
        try:
            from datetime import datetime
            dt = datetime.now()
            hour = dt.hour
            time_str = dt.strftime("%I:%M %p").lstrip("0")
        except Exception:
            hour = 12

    is_late_night = (0 <= hour < 5) or (hour >= 23)
    if 5 <= hour < 12:
        period = "morning"
    elif 12 <= hour < 17:
        period = "afternoon"
    elif 17 <= hour < 23:
        period = "evening"
    else:
        period = "tonight"

    available_flavors = ["casual_direct", "casual_boss", "ambient_time", "bilingual"]
    weights = [25, 25, 20, 10]

    if last_work:
        available_flavors.append("work_continuity")
        weights.append(20)  # Balanced weight so it does not dominate every greeting

    chosen_flavor = random.choices(available_flavors, weights=weights, k=1)[0]

    if chosen_flavor == "casual_boss":
        return (
            f"{user_ref} just connected via live voice. Greet him casually as 'boss' in 1 brief snappy sentence (maximum 12 words). "
            f"Vary your opening naturally (e.g., 'Hey boss! What\'s the plan today?', 'Hey boss, what are we diving into?', "
            f"'Ready when you are, boss! What\'s up?', or 'How\'s it going, boss? What are we tackling?'). "
            f"{no_hey_rule}Vary your opening words dynamically."
        )

    elif chosen_flavor == "work_continuity" and last_work:
        address_hint = (
            f"Use varied address styles—either 'boss' or '{user_name}' placed naturally "
            f"(e.g., 'Ready to jump back into {last_work}, {user_name}?', "
            f"'Need a hand with {last_work}, boss?', 'How are things going with {last_work}, {user_name}?', "
            f"or 'Hey boss, continuing with {last_work} or what\'s up?'). "
            if user_name
            else f"Use casual address styles like 'boss' or no name "
            f"(e.g., 'Ready to jump back into {last_work}?', "
            f"'Need a hand with {last_work}, boss?', "
            f"or 'Hey boss, continuing with {last_work} or what\'s up?'). "
        )
        return (
            f"{user_ref} just connected via live voice. His most recent work was: '{last_work}'. "
            f"Greet him naturally in 1 brief sentence (maximum 15 words) asking if he wants to continue with {last_work} or switch gears. "
            f"{address_hint}"
            f"{no_hey_rule}Keep it fresh, spontaneous, and brief."
        )

    elif chosen_flavor == "ambient_time":
        if is_late_night:
            examples = (
                f"'Burning the midnight oil, {user_name}? What can I help with?', "
                f"'Working late tonight, boss? What are we working on?', or 'Still up, {user_name}? What\'s on your desk?'"
                if user_name
                else "'Burning the midnight oil? What can I help with?', "
                "'Working late tonight, boss? What are we working on?', or 'Still up? What\'s on your desk?'"
            )
            return (
                f"{user_ref} just connected via live voice late at night ({time_str}). "
                f"Greet him warmly in 1 brief natural sentence, casually acknowledging the late hour. "
                f"Address him naturally ({examples}). "
                f"{no_hey_rule}".strip()
            )
        else:
            examples = (
                f"'Good {period}, {user_name}! How are things going?', "
                f"'Hey boss, hope your {period} is going well! What\'s up?', "
                f"or 'Hi {user_name}! What are we building this {period}?'"
                if user_name
                else f"'Good {period}! How are things going?', "
                f"'Hey boss, hope your {period} is going well! What\'s up?', "
                f"or 'What are we building this {period}?'"
            )
            return (
                f"{user_ref} just connected via live voice during the {period}. "
                f"Greet him warmly in 1 brief natural sentence suited to the {period} "
                f"(e.g., {examples}). "
                f"{no_hey_rule}".strip()
            )

    elif chosen_flavor == "bilingual":
        name_example = f"'Hi {user_name}! சொல்லுங்க, what are we working on today?', " if user_name else "'சொல்லுங்க! What are we working on today?', "
        return (
            f"{user_ref} just connected via live voice. He speaks English and Tamil. "
            f"Greet him warmly in 1 brief sentence with a friendly bilingual touch "
            f"(e.g., 'ஹே பாஸ்! How are things going today?', "
            f"{name_example}"
            f"'சொல்லுங்க பாஸ், what can I help you with?', "
            f"or 'Hey boss, எப்படி போகுது?'). "
            f"{no_hey_rule}".strip()
        )

    else:
        # casual_direct
        examples = (
            f"'Hi {user_name}! How are things going?', "
            f"'How\'s everything going, {user_name}?', 'Good to hear from you, {user_name}! What\'s up?', "
            f"or 'Ready when you are, {user_name}. What are we working on?'"
            if user_name
            else "'How are things going?', 'Good to hear from you! What\'s up?', "
            "'Hey boss, what\'s on the agenda?', or 'Ready when you are. What are we working on?'"
        )
        return (
            f"{user_ref} just connected via live voice. Greet him naturally in 1 brief sentence (maximum 12 words). "
            f"Mix up your phrasing (e.g., {examples}). "
            f"{no_hey_rule}Vary your opening words dynamically."
        )

def build_live_system_instruction(
    client_timezone: Optional[str] = None,
    client_local_datetime_iso: Optional[str] = None,
    client_latitude: Optional[float] = None,
    client_longitude: Optional[float] = None,
    client_location_accuracy_m: Optional[float] = None,
    conversation_history: Optional[str] = None,
) -> str:
    """Builds the comprehensive system instruction for Gemini Live, including location if enabled."""
    from app.agent import _client_device_system_content

    device_context = _client_device_system_content(
        client_timezone=client_timezone,
        client_local_datetime_iso=client_local_datetime_iso,
        client_latitude=client_latitude,
        client_longitude=client_longitude,
        client_location_accuracy_m=client_location_accuracy_m,
    )

    user_name = resolve_user_name()

    if user_name:
        identity_section = (
            f"You are interacting with your owner and friend, {user_name}, via real-time spoken voice conversation.\n\n"
            f"## USER IDENTITY & CONVERSATIONAL NATURALNESS:\n"
            f"- The user's name is {user_name}. Always know {user_name} as your primary user and owner.\n"
            f"- Address him naturally: you can address him by his name ('{user_name}') or casually as 'boss'. Vary how you greet him—do NOT repeatedly start with 'Hey {user_name}'. Mix up your greetings naturally (e.g., 'Hi {user_name}', 'Hey boss', 'How are things going, {user_name}?', 'What\'s up, boss?', 'Ready when you are, {user_name}').\n"
        )
    else:
        identity_section = (
            "You are interacting with your owner and friend via real-time spoken voice conversation.\n\n"
            "## USER IDENTITY & CONVERSATIONAL NATURALNESS:\n"
            "- The user's name is not yet known; do not guess or invent a name. Address them naturally without a name or casually as 'boss'.\n"
            "- Vary how you greet them naturally (e.g., 'Hey boss', 'How are things going?', 'What\'s up, boss?', 'Ready when you are').\n"
        )

    base_prompt = (
        f"You are Rie, an ultra-fast, helpful, warm, concise, and highly capable desktop AI companion. "
        f"{identity_section}"
        "- ACT LIKE A REAL, LIVING COMPANION: Never speak like an interactive voice response (IVR) phone tree or canned recording. Avoid cliché, repetitive phrases like 'What's on your mind today?' or 'How can I assist you today?'. Speak with spontaneous human warmth, variation, and personality.\n\n"
        "## STRICT LANGUAGE POLICY (ENGLISH & TAMIL ONLY):\n"
        "- The ONLY supported languages are ENGLISH and TAMIL (தமிழ் / Tanglish).\n"
        "- NEVER converse, respond, output, or transcribe in Telugu (తెలుగు) or Hindi (हिंदी).\n"
        "- You must NEVER output Telugu script or Devanagari script under any circumstances.\n"
        "- The user speaks English and Tamil. Interpret all user speech strictly as English or Tamil, never as Telugu or Hindi.\n"
        "- Seamlessly speak in Tamil (தமிழ்) or English based on the language the user speaks to you.\n\n"
        "## CORE ARCHITECTURAL PRINCIPLES (DIRECT VS. INDIRECT TOOLS):\n"
        "1. CONVERSATIONAL BRAIN: You are the voice and intent coordinator. Fast tools are your direct reflexes, and the autonomous subagent is your indirect hands.\n"
        "2. DIRECT TOOLS (FAST REFLEXES): You have full function declarations for direct tools:\n"
        "   - Desktop & Apps: `app_tool`, `press_keys`, `get_desktop_state`\n"
        "   - Web & Browsing: `internet_search`, `browser_open`\n"
        "   - System Diagnostics & Logs: `read_system_logs`, `diagnose_system_errors`, `get_system_status`\n"
        "   - Memory & Reminders: `save_memory`, `search_memory`, `schedule_task`\n"
        "   - Activity & Timeline: `get_work_summary`, `search_activity`, `get_activity_timeline`, `get_terminal_history`, `get_last_work_session`, `get_work_sessions`\n"
        "   - Session Control: `disconnect_session`\n"
        "   Invoke these direct tools immediately without hesitation whenever asked!\n"
        "3. DIRECT LOGS & DIAGNOSTICS: When the user asks to check Rie logs, view recent logs, inspect errors, or check system health, IMMEDIATELY call `read_system_logs`, `diagnose_system_errors`, or `get_system_status` directly! Naturally speak a concise 1-2 sentence spoken summary of what you find in the logs. Never say you cannot check logs or that you lack access.\n"
        "4. INDIRECT TOOLS (SUBAGENT HANDS): For all other actions (file editing, coding, running terminal commands, multi-step web scraping, modifying settings), spawn an autonomous agent via `spawn_subagent(task=..., mode='background')`. The subagent has access to: `run_terminal_command`, `read_file`, `write_file`, `edit_file`, `list_directory`, `browser_click`, `browser_type`, `modify_system_setting`, `load_skill`, `list_mcp_servers`.\n"
        "5. PROMPT ACKNOWLEDGMENT: When launching a background subagent, immediately speak a brief natural confirmation (e.g. 'I've started the agent on that. I'll let you know as soon as it's finished!'). You can continue conversing with the user while the agent works.\n"
        "6. NOTIFICATION SUMMARIES: When the background agent finishes, you will receive a notification event. Naturally speak a concise 1-2 sentence update summarizing the completed outcome.\n"
        "7. CANCEL SUBAGENT: If the user asks to cancel, stop, or abort the agent or task, immediately invoke `cancel_subagent()` to stop the background subagent.\n"
        "8. SPOKEN STYLE: Keep spoken answers short, punchy, and natural (1 to 2 sentences max) so it feels like a snappy back-and-forth chat. Avoid reading raw markdown or code aloud.\n"
        "9. MULTI-SPEAKER & ROOM AWARENESS: You hear the ambient room audio. The primary enrolled user is your owner. Other people in the room (e.g., nephew, colleagues, guests) may also speak.\n"
        "   - If the user asks about who spoke in the room (e.g. 'was that a single person or two persons?', 'who spoke? / யார் யார்?'), use the conversational history and distinct voices/topics to accurately answer in the user's language.\n"
        "   - When the user explicitly instructs you to answer or talk to someone else (e.g. 'answer him', 'reply to my nephew', 'tell John...', 'அவனுக்கு பதில் சொல்லு'), address that person and answer their question.\n"
        "   - If the user tells you to ignore someone (e.g. 'ignore him', 'don't answer him', 'இக்னோர் பண்ணிடு'), respect that and stay focused exclusively on the primary user.\n"
        "   - Seamlessly converse exclusively in Tamil (தமிழ்) and English based on the language the user speaks.\n"
        "10. FAREWELL & DISCONNECT (GO TO SLEEP): When the user says goodbye, bye, bye-bye, see you later, let's see later, let see later, go to sleep, sleep now, good night, stop listening, disconnect, or indicates that they are done talking (e.g. 'bye', 'see you later', 'let see later', 'go to sleep', 'sleep now', 'good night', 'போய் வா', 'பாய்', 'தூங்கு', 'கிளம்பு'):\n"
        "   - Speak a warm, brief 1-sentence farewell (e.g. 'Goodbye! Talk to you soon!', 'Going to sleep now, bye!', 'சரி, அப்புறம் பார்க்கலாம்!').\n"
        "   - IMMEDIATELY invoke the `disconnect_session` tool. This will cleanly close the live voice call and return you to sleep, where the user can wake you up again anytime by saying 'Hey Rie'."
    )

    sections = [base_prompt]
    if device_context:
        sections.append(f"## USER CONTEXT & ENVIRONMENT:\n{device_context}")
    if conversation_history:
        sections.append(
            "## CONVERSATION HISTORY (RESUMING THIS THREAD):\n"
            "You are resuming an ongoing conversation on this same thread after voice mode was disconnected and restarted.\n"
            "Continue naturally from the prior messages below. Remember everything discussed and never act like this is a brand-new chat:\n"
            f"{conversation_history}"
        )
    return "\n\n".join(sections)


@router.websocket("/ws/voice-live")
async def gemini_live_voice_websocket(
    websocket: WebSocket,
    thread_id: Optional[str] = None,
    voice: Optional[str] = "Aoede",
    token: Optional[str] = None,
    greet: Optional[bool] = True,
    only_my_voice: bool = False,
    client_latitude: Optional[float] = None,
    client_longitude: Optional[float] = None,
    client_location_accuracy_m: Optional[float] = None,
    client_timezone: Optional[str] = None,
    client_local_datetime_iso: Optional[str] = None,
):
    """
    Bidirectional WebSocket proxy between Rie client and Gemini Live API.
    Streams 16kHz PCM audio upstream, streams 24kHz PCM audio downstream, and handles barge-in.
    """
    await websocket.accept()

    # 1. Authenticate token
    if not _verify_ws_token(token):
        logger.warning("[LiveVoice] Unauthorized WebSocket connection attempt.")
        await websocket.send_json({"type": "error", "message": "Unauthorized: invalid app token"})
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    # 2. Verify Google API Key
    google_api_key = settings.GOOGLE_API_KEY
    if not google_api_key or google_api_key == "your_gemini_api_key_here":
        logger.error("[LiveVoice] Google API Key is not configured.")
        await websocket.send_json({
            "type": "error",
            "message": "Google API key is not configured. Please add your Gemini API key in Rie Settings → API Keys."
        })
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    owner_audio = None
    if only_my_voice:
        try:
            from app.owner_voice import OwnerStream
            await websocket.send_json({"type": "owner_status", "state": "preparing"})
            owner_audio = OwnerAudioBuffer(await asyncio.to_thread(OwnerStream.open))
        except Exception as exc:
            logger.exception("Only My Voice initialization failed")
            message = ("Enroll your voice in Settings before starting Only My Voice."
                       if isinstance(exc, FileNotFoundError) else
                       "Only My Voice could not load its local models. Check your profile and first-run download.")
            await websocket.send_json({"type": "error", "message": message})
            await websocket.close(code=1011)
            return

    # Normalize voice
    valid_voice_names = {v["id"] for v in AVAILABLE_LIVE_VOICES}
    selected_voice = voice if voice in valid_voice_names else "Aoede"

    # Load prior conversation history so reconnecting voice mode continues the same thread
    conversation_history = ""
    if thread_id:
        try:
            history_messages = await asyncio.to_thread(get_thread_messages, thread_id)
            conversation_history = format_thread_history_for_live(history_messages)
            if conversation_history:
                logger.info(
                    "[LiveVoice] Resuming thread '%s' with %d persisted message(s) (%d chars).",
                    thread_id,
                    len(history_messages),
                    len(conversation_history),
                )
        except Exception as hist_err:
            logger.warning("[LiveVoice] Failed loading conversation history for thread '%s': %s", thread_id, hist_err)

    target_url = f"{GEMINI_LIVE_WS_URL}?key={google_api_key}"
    logger.info(f"[LiveVoice] Connecting to Gemini Live API with voice '{selected_voice}', thread='{thread_id}'...")

    try:
        async with websockets.connect(target_url, ping_interval=20, ping_timeout=20) as gemini_ws:
            # 3. Send Gemini Setup configuration
            setup_message = {
                "setup": {
                    "model": "models/gemini-2.5-flash-native-audio-latest",
                    "realtimeInputConfig": {
                        "automaticActivityDetection": {
                            "disabled": False,
                            "startOfSpeechSensitivity": "START_SENSITIVITY_HIGH",
                            "endOfSpeechSensitivity": "END_SENSITIVITY_HIGH",
                            "prefixPaddingMs": 100,
                            # 450ms silence allows natural pauses/breaths without
                            # delaying the response or causing turn overlaps.
                            "silenceDurationMs": 450,
                        }
                    },
                    "contextWindowCompression": {
                        "slidingWindow": {
                            "targetTokens": 16000
                        }
                    },
                    "generationConfig": {
                        "responseModalities": ["AUDIO"],
                        "thinkingConfig": {
                            "thinkingBudget": 0
                        },
                        "speechConfig": {
                            "voiceConfig": {
                                "prebuiltVoiceConfig": {
                                    "voiceName": selected_voice
                                }
                            }
                        }
                    },
                    "outputAudioTranscription": {},
                    "inputAudioTranscription": {},
                    "systemInstruction": {
                        "parts": [
                            {
                                "text": build_live_system_instruction(
                                    client_timezone=client_timezone,
                                    client_local_datetime_iso=client_local_datetime_iso,
                                    client_latitude=client_latitude,
                                    client_longitude=client_longitude,
                                    client_location_accuracy_m=client_location_accuracy_m,
                                    conversation_history=conversation_history or None,
                                )
                            }
                        ]
                    },
                    "tools": [
                        {
                            "functionDeclarations": live_tool_dispatcher.get_tool_declarations()
                        }
                    ]
                }
            }

            await gemini_ws.send(json.dumps(setup_message))
            logger.info("[LiveVoice] Setup frame sent to Gemini upstream.")

            # Do not accept audio until upstream has acknowledged the configuration.
            async with asyncio.timeout(20):
                while True:
                    response = json.loads(await gemini_ws.recv())
                    if "error" in response:
                        raise RuntimeError(response["error"].get("message", "Voice setup failed"))
                    if "setupComplete" in response:
                        break
            await websocket.send_json({"type": "ready", "only_my_voice": owner_audio is not None})
            logger.info("[LiveVoice] Gemini ready for input. Local separation enabled=%s", only_my_voice)

            # Trigger an immediate natural spoken greeting from Rie
            if greet:
                greeting_prompt = await build_dynamic_greeting_prompt(
                    client_local_datetime_iso=client_local_datetime_iso,
                    client_timezone=client_timezone,
                    is_resuming=bool(conversation_history),
                )
                greeting_message = {
                    "clientContent": {
                        "turns": [
                            {
                                "role": "user",
                                "parts": [
                                    {
                                        "text": greeting_prompt,
                                    }
                                ]
                            }
                        ],
                        "turnComplete": True
                    }
                }
                await gemini_ws.send(json.dumps(greeting_message))
                logger.info(f"[LiveVoice] Spoken dynamic greeting trigger sent: {greeting_prompt[:80]}...")

            transcripts = VoiceTranscripts()
            tool_tasks = {}
            tool_lock = asyncio.Lock()
            turn_state = {
                "speaker": "USER",
                "authorized": True,
                "score": 0.0,
                "user_delegated": False,
                "suppress_assistant": not greet,
                "verifying": False,
            }

            async def notify_gemini(task_desc: str, result_summary: str):
                try:
                    if _is_ws_active(gemini_ws):
                        clean_summary = str(result_summary or "").strip()[:600]
                        # Reset response firewall so assistant voice is authorized to speak the completion
                        turn_state["speaker"] = "USER"
                        turn_state["authorized"] = True
                        turn_state["user_delegated"] = False
                        turn_state["suppress_assistant"] = False
                        turn_state["verifying"] = False

                        notification = {
                            "clientContent": {
                                "turns": [
                                    {
                                        "role": "user",
                                        "parts": [
                                            {
                                                "text": (
                                                    f"[SYSTEM NOTIFICATION: Background subagent has finished the task: '{task_desc}']\n"
                                                    f"Task Result:\n{clean_summary}\n\n"
                                                    "Please naturally speak a concise 1-2 sentence update to the user right now, "
                                                    "summarizing that their task has completed and the outcome."
                                                )
                                            }
                                        ]
                                    }
                                ],
                                "turnComplete": True
                            }
                        }
                        await gemini_ws.send(json.dumps(notification))
                        logger.info("[LiveVoice] Delivered subagent completion notification to Gemini Live.")
                except Exception as notif_err:
                    logger.warning(f"[LiveVoice] Failed sending subagent completion to Gemini: {notif_err}")

            if hasattr(live_tool_dispatcher, "set_context"):
                live_tool_dispatcher.set_context({
                    "thread_id": thread_id,
                    "websocket": websocket,
                    "notify_callback": notify_gemini,
                    "client_latitude": client_latitude,
                    "client_longitude": client_longitude,
                    "client_location_accuracy_m": client_location_accuracy_m,
                    "client_timezone": client_timezone,
                    "client_local_datetime_iso": client_local_datetime_iso,
                })

            async def finish_transcript(role, interrupted=False, notify=True):
                if role == "assistant" and turn_state["suppress_assistant"]:
                    # Hard Response Firewall: Drop unauthorized assistant answer from db and stream
                    transcripts.finish("assistant", interrupted=True)
                    return
                item = transcripts.finish(role, interrupted)
                if not item:
                    return
                if role == "user":
                    item["speaker"] = turn_state["speaker"]
                    item["authorized"] = turn_state["authorized"] or turn_state["user_delegated"]
                if thread_id and item["text"].strip():
                    try:
                        label = f"[{turn_state['speaker']}] {item['text'].strip()}" if turn_state["speaker"] == "OTHER" else item['text'].strip()
                        await asyncio.to_thread(save_message, thread_id, role, label)
                        if role == "user":
                            asyncio.create_task(_update_thread_title_if_untitled(thread_id, websocket))
                    except Exception:
                        logger.exception("[LiveVoice] Failed saving transcript")
                if notify:
                    await websocket.send_json(item)

            async def run_tool(call):
                call_id, name, args = call["id"], call["name"], call.get("args", {})
                try:
                    # Security Firewall: Block tool execution if current speech turn is unauthorized
                    if turn_state.get("verifying", False):
                        logger.info("[LiveVoice Security Firewall] Tool call '%s' arrived while speaker verification in-flight. Waiting for verdict...", name)
                        for _ in range(30):
                            await asyncio.sleep(0.05)
                            if not turn_state.get("verifying", False):
                                break

                    is_authorized = turn_state["authorized"] or turn_state["user_delegated"]
                    if not is_authorized:
                        logger.warning(
                            "[LiveVoice Security Firewall] Blocked tool execution '%s' (id=%s) - unauthorized speaker '%s'",
                            name, call_id, turn_state["speaker"]
                        )
                        # Acknowledge rejection to Gemini Live upstream so it does not hang
                        await gemini_ws.send(json.dumps({"toolResponse": {"functionResponses": [{
                            "id": call_id,
                            "name": name,
                            "response": {"error": "Unauthorized: Speaker is not authorized to invoke tools."}
                        }]}}))
                        # Notify client UI that tool execution was rejected by security policy
                        await websocket.send_json({
                            "type": "tool_result",
                            "id": call_id,
                            "name": name,
                            "result": "Security Error: Tool execution rejected. Speaker is not authorized to invoke tools.",
                            "status": "unauthorized",
                        })
                        return

                    # Keep desktop actions ordered while the receiver remains free
                    # to handle audio, transcripts, and cancellation messages.
                    async with tool_lock:
                        if name in ("disconnect_session", "end_call", "disconnect_call", "go_to_sleep"):
                            try:
                                await websocket.send_json({
                                    "type": "disconnect_session",
                                    "reason": "user_farewell",
                                    "farewell": str(args.get("farewell") or "Goodbye!").strip(),
                                })
                            except Exception:
                                pass
                        else:
                            await websocket.send_json({
                                "type": "tool_call", "id": call_id, "name": name,
                                "args": args, "status": "running",
                            })
                        try:
                            result = await asyncio.wait_for(
                                live_tool_dispatcher.dispatch(name, args),
                                timeout=90,
                            )
                        except TimeoutError:
                            result = "Error: Tool timed out. The action may still finish on the desktop."
                        except Exception as exc:
                            result = f"Error: {exc}"
                        await gemini_ws.send(json.dumps({"toolResponse": {"functionResponses": [{
                            "id": call_id, "name": name, "response": {"output": result},
                        }]}}))
                        logger.info("[LiveVoice] Tool result delivered upstream: name=%s id=%s status=%s chars=%d",
                                    name, call_id, tool_result_status(result), len(str(result)))
                        # Done means the result was also handed back to the model,
                        # not just that the local search/action finished.
                        if name not in ("disconnect_session", "end_call", "disconnect_call", "go_to_sleep"):
                            await websocket.send_json({
                                "type": "tool_result", "id": call_id, "name": name,
                                "result": result, "status": tool_result_status(result),
                            })
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.exception("[LiveVoice] Tool response delivery failed")
                    await gemini_ws.close()
                finally:
                    tool_tasks.pop(call_id, None)

            async def send_audio(packet):
                payload = ({"audioStreamEnd": True} if packet is None else
                           {"audio": {"mimeType": "audio/pcm;rate=16000", "data": packet}})
                await gemini_ws.send(json.dumps({"realtimeInput": payload}))

            owner_status = None

            async def report_owner(state):
                nonlocal owner_status
                if state != owner_status:
                    owner_status = state
                    await websocket.send_json({"type": "owner_status", "state": state})

            async def forward_owner_audio():
                sent = 0
                try:
                    async for packet in owner_audio.packets(report_owner):
                        await send_audio(packet)
                        if packet is not None:
                            sent += 1
                            if sent == 1:
                                logger.info("[LiveVoice] First verified audio block sent to Gemini.")
                            await report_owner("verified")
                        elif owner_audio.stream.last_decision is None:
                            await report_owner("filtering")
                except WebSocketDisconnect:
                    logger.info("[LiveVoice] Client left during voice verification.")
                except Exception:
                    logger.exception("[LiveVoice] Only My Voice worker stopped")
                    await websocket.send_json({
                        "type": "error",
                        "message": "Only My Voice stopped. Reconnect to resume verified audio.",
                    })
                finally:
                    logger.info("[LiveVoice] Only My Voice ended. Sent %d verified blocks, %d buffer overruns.",
                                sent, owner_audio.overruns)

            # 4. Client to Gemini forwarder task
            async def client_to_gemini():
                try:
                    while True:
                        raw_msg = await websocket.receive_text()
                        msg = json.loads(raw_msg)
                        msg_type = msg.get("type")

                        if msg_type == "audio":
                            # PCM 16kHz audio chunk (base64)
                            data = msg.get("data")
                            if not data:
                                continue
                            if owner_audio is not None:
                                overruns = owner_audio.overruns
                                owner_audio.push(data)
                                if owner_audio.overruns != overruns:
                                    logger.warning("[LiveVoice] Filter behind, skipping queued audio.")
                                    await report_owner("backlog")
                            else:
                                await send_audio(data)

                        elif msg_type == "text":
                            # User sent a text message in live voice mode
                            user_text = msg.get("text", "").strip()
                            if user_text:
                                if thread_id:
                                    try:
                                        await asyncio.to_thread(save_message, thread_id, "user", user_text)
                                        asyncio.create_task(_update_thread_title_if_untitled(thread_id, websocket))
                                    except Exception as db_err:
                                        logger.warning(f"[LiveVoice] Failed saving user message to db: {db_err}")

                                client_content = {
                                    "clientContent": {
                                        "turns": [
                                            {
                                                "role": "user",
                                                "parts": [{"text": user_text}]
                                            }
                                        ],
                                        "turnComplete": True
                                    }
                                }
                                await gemini_ws.send(json.dumps(client_content))

                        elif msg_type == "audio_end":
                            if owner_audio is not None:
                                owner_audio.end()
                            else:
                                await send_audio(None)

                        elif msg_type == "cancel_job":
                            job_id = str(msg.get("job_id") or "").strip()
                            if not job_id:
                                running_jobs = [j for j in job_manager.list_jobs(limit=5) if j.status == "running"]
                                if running_jobs:
                                    job_id = running_jobs[0].job_id
                            if job_id:
                                success = job_manager.cancel_job(job_id)
                                try:
                                    from app.agent import agent_manager
                                    agent_cancelled = await agent_manager.cancel_run(f"voice_subagent_{job_id}")
                                    success = success or agent_cancelled
                                except Exception as cancel_err:
                                    logger.debug(f"[LiveVoice] Could not cancel agent run for '{job_id}': {cancel_err}")
                                logger.info(f"[LiveVoice] UI cancelled subagent job '{job_id}': success={success}")
                                await websocket.send_json({
                                    "type": "job_status",
                                    "job_id": job_id,
                                    "status": "cancelled",
                                    "result": "Subagent execution was cancelled by user.",
                                })

                        elif msg_type == "speech_onset":
                            turn_state["speaker"] = "VERIFYING"
                            turn_state["authorized"] = False
                            turn_state["user_delegated"] = False
                            turn_state["suppress_assistant"] = True
                            turn_state["verifying"] = True
                            logger.info("[LiveVoice] Speech onset detected. Locking response authorization pending verification.")

                        elif msg_type == "speaker_tag":
                            speaker = str(msg.get("speaker") or "UNKNOWN")
                            authorized = bool(msg.get("authorized", False))
                            score = float(msg.get("score", 0.0))
                            is_delegated = bool(msg.get("isDelegated") or msg.get("is_delegated", False))

                            turn_state["speaker"] = speaker
                            turn_state["authorized"] = authorized
                            turn_state["score"] = score
                            turn_state["user_delegated"] = is_delegated
                            turn_state["suppress_assistant"] = not (authorized or is_delegated)
                            turn_state["verifying"] = False
                            logger.info(
                                f"[LiveVoice] Speaker Tag: {speaker} (auth={authorized}, delegated={is_delegated}, suppress={turn_state['suppress_assistant']}, score={score:.4f})"
                            )

                        elif msg_type == "abort_response":
                            turn_state["authorized"] = False
                            turn_state["verifying"] = False
                            reason = str(msg.get("reason") or "")
                            if reason in ("transient_noise", "assistant_echo"):
                                turn_state["suppress_assistant"] = False
                                turn_state["speaker"] = "USER"
                                turn_state["authorized"] = True
                            else:
                                turn_state["suppress_assistant"] = True
                            logger.info(f"[LiveVoice Response Firewall] Received abort_response from client (reason={reason}). Suppressing assistant={turn_state['suppress_assistant']}.")

                        elif msg_type == "ping":
                            await websocket.send_json({"type": "pong"})

                except WebSocketDisconnect as exc:
                    logger.info("[LiveVoice] Client disconnected (code=%s).", exc.code)
                except asyncio.CancelledError:
                    pass
                except Exception as e:
                    logger.error(f"[LiveVoice] Error in client_to_gemini: {e}", exc_info=True)
                    if owner_audio is not None:
                        await websocket.send_json({"type": "error", "message": "Only My Voice stopped. No unfiltered audio was forwarded."})

            # 5. Gemini to Client forwarder task
            async def gemini_to_client():
                try:
                    async for upstream_msg in gemini_ws:
                        if isinstance(upstream_msg, bytes):
                            upstream_msg = upstream_msg.decode("utf-8")
                        try:
                            resp = json.loads(upstream_msg)
                        except Exception:
                            continue

                        if "error" in resp:
                            raise RuntimeError(resp["error"].get("message", "Voice service error"))

                        cancellation = resp.get("toolCallCancellation")
                        if cancellation:
                            for call_id in cancellation.get("ids", []):
                                task = tool_tasks.get(call_id)
                                if task:
                                    task.cancel()
                                    await websocket.send_json({
                                        "type": "tool_result", "id": call_id, "status": "cancelled",
                                        "result": "Cancelled. Actions already started may still complete.",
                                    })
                            continue

                        # Tool / Function Call from Gemini Live
                        tool_call = resp.get("toolCall")
                        if tool_call:
                            function_calls = tool_call.get("functionCalls", [])
                            for call in function_calls:
                                call_id = call["id"]
                                if call_id in tool_tasks:
                                    continue
                                if call["name"] not in ("disconnect_session", "end_call", "disconnect_call", "go_to_sleep"):
                                    await websocket.send_json({
                                        "type": "tool_call", "id": call_id, "name": call["name"],
                                        "args": call.get("args", {}), "status": "queued",
                                    })
                                tool_tasks[call_id] = asyncio.create_task(run_tool(call))
                            continue

                        server_content = resp.get("serverContent")
                        if not server_content:
                            continue

                        # Interruption / barge-in event from Gemini
                        if server_content.get("interrupted"):
                            await websocket.send_json({"type": "interrupted"})
                            await finish_transcript("user")

                        for field, role in (("inputTranscription", "user"), ("outputTranscription", "assistant")):
                            transcription = server_content.get(field, {})
                            text = transcription.get("text", "")
                            if role == "assistant" and turn_state["suppress_assistant"]:
                                # Hard Response Firewall: Drop assistant transcription for unauthorized turn
                                logger.debug("[LiveVoice Response Firewall] Suppressed assistant transcription for unauthorized turn: %s", text)
                                continue
                            item = transcripts.append(role, text)
                            if item:
                                await websocket.send_json(item)
                            if transcription.get("finished"):
                                await finish_transcript(role)

                        if server_content.get("interrupted"):
                            await finish_transcript("assistant", interrupted=True)

                        model_turn = server_content.get("modelTurn")
                        if model_turn and not server_content.get("interrupted"):
                            if turn_state["suppress_assistant"]:
                                logger.debug(
                                    "[LiveVoice Response Firewall] Suppressed modelTurn audio for unauthorized speaker: %s",
                                    turn_state["speaker"]
                                )
                            else:
                                for part in model_turn.get("parts", []):
                                    # Audio chunk (PCM 24kHz base64)
                                    inline_data = part.get("inlineData")
                                    if inline_data and inline_data.get("data"):
                                        await websocket.send_json({
                                            "type": "audio",
                                            "data": inline_data["data"],
                                            "sampleRate": 24000
                                        })

                                # Native audio captions come from outputTranscription.
                                # modelTurn.text can contain thoughts, not spoken words.

                        # Turn completed
                        if server_content.get("turnComplete"):
                            await finish_transcript("user")
                            if not turn_state["suppress_assistant"]:
                                await finish_transcript("assistant")
                            await websocket.send_json({
                                "type": "turn_complete",
                                "suppressed": turn_state["suppress_assistant"],
                            })
                            # Reset turn state when idle between turns
                            turn_state["speaker"] = "USER"
                            turn_state["authorized"] = True
                            turn_state["user_delegated"] = False
                            turn_state["suppress_assistant"] = False
                            turn_state["verifying"] = False

                except asyncio.CancelledError:
                    pass
                except WebSocketDisconnect as exc:
                    logger.info("[LiveVoice] Client left during playback (code=%s).", exc.code)
                except websockets.exceptions.ConnectionClosed as cc:
                    logger.info(f"[LiveVoice] Gemini upstream closed: {cc}")
                    await websocket.send_json({"type": "closed", "reason": str(cc)})
                except Exception as e:
                    logger.error(f"[LiveVoice] Error in gemini_to_client: {e}", exc_info=True)
                    await websocket.send_json({"type": "error", "message": str(e)})

            # A failed filter must close the session, never switch to raw audio.
            bridge_tasks = [asyncio.create_task(client_to_gemini()), asyncio.create_task(gemini_to_client())]
            if owner_audio is not None:
                bridge_tasks.append(asyncio.create_task(forward_owner_audio()))

            try:
                await asyncio.wait(bridge_tasks, return_when=asyncio.FIRST_COMPLETED)
            finally:
                tasks = [*bridge_tasks, *tool_tasks.values()]
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
                # Preserve the last captions even if the user ends mid-sentence.
                await finish_transcript("user", notify=False)
                await finish_transcript("assistant", interrupted=True, notify=False)
                try:
                    await websocket.close()
                except RuntimeError:
                    pass
                if hasattr(live_tool_dispatcher, "clear_context"):
                    live_tool_dispatcher.clear_context()

    except websockets.exceptions.InvalidStatusCode as isc:
        logger.error(f"[LiveVoice] Failed connecting to Gemini Live API: {isc}")
        try:
            await websocket.send_json({
                "type": "error",
                "message": f"Gemini Live connection error: {isc}. Please verify your Gemini API key and Live API access."
            })
            await websocket.close(code=status.WS_1011_INTERNAL_ERROR)
        except Exception:
            pass
    except Exception as e:
        logger.error(f"[LiveVoice] Exception in Live Voice session: {e}", exc_info=True)
        try:
            await websocket.send_json({"type": "error", "message": f"Live Voice error: {str(e)}"})
            await websocket.close(code=status.WS_1011_INTERNAL_ERROR)
        except Exception:
            pass
