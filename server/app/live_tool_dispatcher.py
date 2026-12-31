"""
First-Class Tool Dispatcher for Gemini Live Voice Sessions.
Exposes Rie's unified tool layer (Camoufox browser, Windows desktop automation,
PowerShell commands, media shortcuts, and web search) to Gemini Live function calling.
"""
import asyncio
import contextvars
import json
import logging
import uuid
from typing import Dict, Any, List, Optional, Callable, Awaitable

from app.browser.service import browser_service
import sys
if sys.platform == "win32":
    from app.windows_tools import app_tool, shortcut_tool, state_tool
from app.tools import internet_search

logger = logging.getLogger("live_tool_dispatcher")

_current_live_context: contextvars.ContextVar[Optional[Dict[str, Any]]] = contextvars.ContextVar("_current_live_context", default=None)

def set_live_context(ctx: Dict[str, Any]) -> contextvars.Token:
    """Sets the ambient context for the active live voice session."""
    return _current_live_context.set(ctx)

def reset_live_context(token: contextvars.Token) -> None:
    """Resets the ambient context for the active live voice session."""
    try:
        _current_live_context.reset(token)
    except Exception:
        pass

def get_live_context() -> Dict[str, Any]:
    """Retrieves the ambient context for the active live voice session."""
    return _current_live_context.get() or {}

from app.job_manager import job_manager

# Gemini Live Function Declarations (Tiered Fast-Tools + Autonomous Subagent Spawner)
LIVE_TOOL_DECLARATIONS = [
    {
        "name": "spawn_subagent",
        "description": (
            "Spawns Rie's autonomous execution agent (The Hands) to perform complex tasks using indirect tools. "
            "Call this for actions outside direct tools, such as: "
            "1) Shell & Terminal: 'run_terminal_command'. "
            "2) Filesystem & Code: 'read_file', 'write_file', 'edit_file', 'list_directory'. "
            "3) Deep browser automation: 'browser_navigate', 'browser_click', 'browser_type', 'browser_extract'. "
            "4) Settings management: 'modify_system_setting', 'rollback_system_setting'. "
            "5) Skills & MCP: 'load_skill', 'read_knowledge_asset', 'list_mcp_servers'. "
            "Use mode='background' (default) for long-running workflows so you can continue talking with the user. "
            "Use mode='foreground' only for quick synchronous checks under 10 seconds."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "task": {
                    "type": "STRING",
                    "description": "Clear and comprehensive prompt of what the agent should accomplish, inspect, or produce."
                },
                "mode": {
                    "type": "STRING",
                    "enum": ["background", "foreground"],
                    "description": "Execution mode: 'background' (default, returns job_id immediately and notifies on completion) or 'foreground' (waits for result)."
                }
            },
            "required": ["task"]
        }
    },
    {
        "name": "cancel_subagent",
        "description": "Cancels an active background subagent task or workflow when the user requests to stop, abort, or cancel.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "job_id": {
                    "type": "STRING",
                    "description": "Optional specific job ID (e.g. 'job_123456'). If omitted, cancels the most recent active running subagent."
                }
            }
        }
    },
    {
        "name": "disconnect_session",
        "description": (
            "Disconnects and ends the active live voice session / call. "
            "Call this tool immediately whenever the user says goodbye, bye, bye-bye, see you later, let's see later, "
            "let see later, go to sleep, sleep now, good night, stop listening, disconnect, or indicates that they are done talking "
            "(e.g. 'bye', 'see you later', 'let see later', 'go to sleep', 'sleep now', 'good night', 'போய் வா', 'பாய்', 'தூங்கு', 'கிளம்பு'). "
            "Always speak a friendly, brief 1-sentence farewell (e.g. 'Goodbye! Talk to you later.' or 'Going to sleep now, bye!' "
            "or in Tamil 'சரி, அப்புறம் பார்க்கலாம்!') before or when calling this tool."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "farewell": {
                    "type": "STRING",
                    "description": "Optional brief polite sign-off or goodbye phrase spoken to user."
                }
            }
        }
    },
    {
        "name": "app_tool",
        "description": (
            "Launches or switches to a Windows desktop application. "
            "Examples of application names: 'Spotify', 'Notepad', 'Calculator', 'Chrome', 'Discord', 'VS Code', 'Explorer', 'Settings'."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "mode": {
                    "type": "STRING",
                    "description": "Either 'launch' to open/start an app, or 'switch' to focus an existing window."
                },
                "name": {
                    "type": "STRING",
                    "description": "The name of the desktop application (e.g. 'Notepad', 'Spotify', 'Calculator')."
                }
            },
            "required": ["mode", "name"]
        }
    },
    {
        "name": "press_keys",
        "description": (
            "Presses keyboard shortcuts or multimedia control keys. "
            "Media keys: 'playpause' (media play/pause), 'nexttrack', 'prevtrack', 'volumeup' (volume up), 'volumedown' (volume down), 'volumemute' (mute). "
            "Shortcuts: 'ctrl+c', 'ctrl+v', 'alt+tab', 'space', 'enter'."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "keys": {
                    "type": "STRING",
                    "description": "Key combo or media key name (e.g. 'playpause', 'volumeup', 'volumedown', 'ctrl+c')."
                }
            },
            "required": ["keys"]
        }
    },
    {
        "name": "internet_search",
        "description": (
            "Searches the web in real-time for up-to-date facts, current news, sports scores, weather, stock prices, or quick facts. "
            "Returns top search result snippets."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "query": {
                    "type": "STRING",
                    "description": "Search query keywords."
                }
            },
            "required": ["query"]
        }
    },
    {
        "name": "browser_open",
        "description": (
            "Opens the web browser on the desktop and navigates to the given URL. "
            "Use this when the user asks to open a website, watch a video on YouTube, or search for something in the browser."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "url": {
                    "type": "STRING",
                    "description": "Full URL to open, e.g. 'https://youtube.com', 'https://google.com', 'https://github.com'."
                }
            },
            "required": ["url"]
        }
    },
    {
        "name": "save_memory",
        "description": (
            "Saves a user fact, preference, or context into long-term memory across sessions. "
            "Examples: user's name, preferences, favorite tech stack, birthday, project details."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "fact": {
                    "type": "STRING",
                    "description": "The fact, preference, or information to remember."
                },
                "category": {
                    "type": "STRING",
                    "description": "Category for the memory (e.g. 'personal', 'preference', 'work', 'project')."
                }
            },
            "required": ["fact"]
        }
    },
    {
        "name": "search_memory",
        "description": (
            "Searches long-term memory for previously remembered user facts, preferences, or personal context."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "query": {
                    "type": "STRING",
                    "description": "Query to search memories for."
                }
            },
            "required": ["query"]
        }
    },
    {
        "name": "schedule_task",
        "description": (
            "Schedules a reminder or timed check in Rie. Specify the time in ISO 8601 format."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "run_at_iso": {
                    "type": "STRING",
                    "description": "When the task or reminder should trigger in ISO 8601 format (e.g. '2026-09-25T14:00:00+05:30')."
                },
                "task_text": {
                    "type": "STRING",
                    "description": "Description of the reminder or task."
                },
                "intent": {
                    "type": "STRING",
                    "description": "Either 'reminder' (notify user), 'analysis_silent', or 'analysis_inform'."
                }
            },
            "required": ["run_at_iso", "task_text"]
        }
    },
    {
        "name": "get_desktop_state",
        "description": "Inspects the user's desktop to see what applications and windows are currently open.",
        "parameters": {
            "type": "OBJECT",
            "properties": {}
        }
    },
    {
        "name": "get_work_summary",
        "description": (
            "Summarizes the user's desktop activity and work completed during a specific timeframe "
            "(e.g. 'today', 'yesterday', 'this_morning', 'last_hour', 'last_7_days'). "
            "Returns total active time, application breakdown, recent terminal commands, and top files or windows."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "timeframe": {
                    "type": "STRING",
                    "description": "Timeframe to summarize (e.g. 'today', 'yesterday', 'last_hour', 'this_morning'). Defaults to 'today'."
                }
            }
        }
    },
    {
        "name": "search_activity",
        "description": (
            "Searches through past desktop activity, window titles, files worked on, visited websites, executed terminal commands, and copied clipboard snippets."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "query": {
                    "type": "STRING",
                    "description": "Keyword or topic to search for in past activity."
                },
                "timeframe": {
                    "type": "STRING",
                    "description": "Optional timeframe constraint (e.g. 'today', 'yesterday', 'last_7_days')."
                }
            },
            "required": ["query"]
        }
    },
    {
        "name": "get_activity_timeline",
        "description": (
            "Retrieves a chronological sequence of desktop window switches, terminal commands, and tasks over a given timeframe (e.g. 'today', 'yesterday', 'last_hour')."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "timeframe": {
                    "type": "STRING",
                    "description": "Timeframe to retrieve timeline for. Defaults to 'today'."
                },
                "app_name": {
                    "type": "STRING",
                    "description": "Optional app or shell filter (e.g. 'terminal', 'PowerShell', 'Git Bash', 'CMD', 'Code')."
                },
                "limit": {
                    "type": "INTEGER",
                    "description": "Maximum events to return (default: 50)."
                }
            }
        }
    },
    {
        "name": "get_terminal_history",
        "description": (
            "Retrieves executed terminal/shell commands from PowerShell, CMD, and Git Bash. "
            "Answers 'what commands did I run?', 'what was the last test I ran?', 'what project was I working on in the terminal?', or 'what failed commands did I execute?'."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "timeframe": {
                    "type": "STRING",
                    "description": "Timeframe to query commands for (e.g. 'today', 'yesterday', 'last_hour'). Defaults to 'today'."
                },
                "query": {
                    "type": "STRING",
                    "description": "Optional command keyword filter (e.g. 'pytest', 'test', 'git', 'npm', 'poetry')."
                },
                "cwd": {
                    "type": "STRING",
                    "description": "Optional working directory or project folder filter."
                },
                "failed_only": {
                    "type": "BOOLEAN",
                    "description": "If true, only returns commands that failed (exit code != 0)."
                },
                "limit": {
                    "type": "INTEGER",
                    "description": "Maximum number of commands to return (default: 30)."
                }
            }
        }
    },
    {
        "name": "get_last_work_session",
        "description": (
            "Retrieves the user's most recent work session, including active project, git branch, modified files, terminal commands, and narrative summary. "
            "Use this tool when the user asks: 'Where did I leave off?', 'Continue what I was doing', 'Continue my work', or 'What was I doing before stepping away?'."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "project": {
                    "type": "STRING",
                    "description": "Optional project filter (e.g. 'Rie-AI')."
                }
            }
        }
    },
    {
        "name": "get_work_sessions",
        "description": (
            "Retrieves semantic work sessions clustered and synthesized from past desktop, browser, IDE, and terminal activity. "
            "Use this tool when the user asks: 'What was I working on yesterday?', 'What did I do this morning?', 'What was I doing when I worked on Workstream?'."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "timeframe": {
                    "type": "STRING",
                    "description": "Timeframe to retrieve sessions for (e.g. 'yesterday', 'today', 'last_7_days')."
                },
                "project": {
                    "type": "STRING",
                    "description": "Optional project name filter."
                },
                "topic": {
                    "type": "STRING",
                    "description": "Optional topic or feature filter (e.g. 'terminal tracking', 'live_tool_dispatcher')."
                },
                "limit": {
                    "type": "INTEGER",
                    "description": "Maximum number of sessions to return."
                }
            }
        }
    },
    {
        "name": "read_system_logs",
        "description": (
            "Reads recent backend debug logs from Rie with optional severity filtering (ALL, ERROR, WARNING, INFO) "
            "and keyword search. Use this directly when the user asks to check Rie logs, inspect recent logs, or find a log entry."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "lines": {
                    "type": "INTEGER",
                    "description": "Number of recent log lines to retrieve (default: 25, max: 50)."
                },
                "level": {
                    "type": "STRING",
                    "enum": ["ALL", "ERROR", "WARNING", "INFO"],
                    "description": "Severity level filter. Defaults to 'ALL'."
                },
                "search_query": {
                    "type": "STRING",
                    "description": "Optional keyword or error string to filter log lines."
                }
            }
        }
    },
    {
        "name": "diagnose_system_errors",
        "description": (
            "Diagnoses system error spikes, warning counts, and failing components in Rie's backend logs over a recent time window. "
            "Use this directly when the user asks 'Are there any errors in the log?', 'What went wrong?', or 'Diagnose system errors'."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "window_minutes": {
                    "type": "INTEGER",
                    "description": "Time window in minutes to evaluate (default: 15)."
                }
            }
        }
    },
    {
        "name": "get_system_status",
        "description": (
            "Inspects Rie's operational modes, LLM provider states, tool health, and diagnostic summary. "
            "Use this directly when the user asks about system health, status, or whether capabilities are working."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "capability_name": {
                    "type": "STRING",
                    "description": "Optional specific capability or tool name to inspect."
                }
            }
        }
    }
]


class RieLiveToolDispatcher:
    """Dispatches Gemini Live function calls to Rie's internal subsystems."""

    def __init__(self):
        self._context_var: contextvars.ContextVar[Optional[Dict[str, Any]]] = contextvars.ContextVar(
            "rie_live_session_context", default=None
        )

    def set_context(self, ctx: Dict[str, Any]) -> None:
        self._context_var.set(ctx)

    def clear_context(self) -> None:
        self._context_var.set(None)

    def get_context(self) -> Dict[str, Any]:
        return self._context_var.get() or {}

    def get_tool_declarations(self) -> List[Dict[str, Any]]:
        """Returns the function declarations list formatted for Gemini Live setup."""
        return LIVE_TOOL_DECLARATIONS

    async def dispatch(
        self,
        tool_name: str,
        args: Dict[str, Any],
        context: Optional[Dict[str, Any]] = None,
    ) -> str:
        """
        Executes the named tool with provided arguments and returns a concise, conversational result string.
        """
        logger.info(f"[LiveDispatcher] Dispatching tool='{tool_name}' with args={args}")
        ctx = context or self.get_context()
        try:
            # 1. Browser Tools
            if tool_name == "browser_open":
                url = args.get("url", "")
                # Always open visible browser (headless=False) so user can see it on desktop
                res = await browser_service.open_browser(url=url, headless=False)
                if not res.success:
                    return f"Error: {res.message or 'Could not open browser'}"
                return f"Browser opened successfully to {res.url or url}."

            elif tool_name == "browser_navigate":
                url = args.get("url", "")
                res = await browser_service.navigate(url=url)
                if not res.success:
                    return f"Error: {res.message or 'Navigation failed'}"
                return f"Navigated browser to {res.url or url}."

            elif tool_name == "browser_snapshot":
                interactive_only = args.get("interactive_only", True)
                snap = await browser_service.snapshot(interactive_only=interactive_only)
                elements_summary = ", ".join([f"{el.ref} ({el.role}): {el.name}" for el in snap.elements[:10] if el.name])
                return f"Webpage Title: {snap.title}. Elements: {elements_summary or 'None'}. Content: {snap.text[:300] if snap.text else 'N/A'}"

            elif tool_name == "browser_click":
                target = args.get("target", "")
                res = await browser_service.click(target=target)
                if res.success:
                    return f"Successfully clicked on '{target}'."
                return f"Could not click '{target}': {res.message}"

            elif tool_name == "browser_type":
                target = args.get("target", "")
                text = args.get("text", "")
                press_enter = args.get("press_enter", True)
                res = await browser_service.type_text(target=target, text=text)
                if res.success:
                    if press_enter:
                        submitted = await browser_service.send_keyboard_input("Enter")
                        if not submitted.success:
                            return f"Error: Text was entered but submission failed: {submitted.message}"
                    return f"Successfully typed into '{target}'."
                return f"Failed typing into '{target}': {res.message}"

            elif tool_name == "browser_scroll":
                direction = args.get("direction", "down")
                res = await browser_service.scroll(direction=direction)
                if not res.success:
                    return f"Error: {res.message or 'Scroll failed'}"
                return f"Scrolled page {direction}."

            elif tool_name == "browser_extract":
                query = args.get("query", "")
                res = await browser_service.extract(query=query)
                return f"Extracted info: {res.content[:400] if res.content else 'No matching information found.'}"

            elif tool_name == "browser_close":
                res = await browser_service.close_browser()
                if not res.success:
                    return f"Error: {res.message or 'Could not close browser'}"
                return res.message or "Browser closed."

            elif sys.platform != "win32" and tool_name in {"app_tool", "press_keys", "get_desktop_state"}:
                return "This desktop tool requires Windows."
            elif tool_name == "app_tool":
                mode = args.get("mode", "launch")
                name = args.get("name", "")
                loop = asyncio.get_running_loop()
                result = await loop.run_in_executor(None, app_tool, mode, name)
                return str(result)

            elif tool_name == "press_keys":
                keys = args.get("keys", "")
                loop = asyncio.get_running_loop()
                result = await loop.run_in_executor(None, shortcut_tool, keys)
                return f"Pressed keys '{keys}': {result}"

            elif tool_name == "get_desktop_state":
                loop = asyncio.get_running_loop()
                # The shared wrapper initializes COM on this worker thread and
                # formats the DesktopState dataclass correctly.
                return await loop.run_in_executor(None, state_tool, False, False)

            # 3. Web Search
            elif tool_name == "internet_search":
                query = args.get("query", "")
                loop = asyncio.get_running_loop()
                search_data = await loop.run_in_executor(None, internet_search, query)
                if search_data.get("error"):
                    return f"Error: {search_data['error']}"
                results = search_data.get("results", [])
                if not results:
                    return f"No search results found for query: '{query}'."
                summaries = []
                for r in results[:3]:
                    # Every provider normalizes snippets to `content`. Reading
                    # only provider-native fields silently drops the findings.
                    content = r.get("content") or r.get("snippet") or r.get("body") or ""
                    source = r.get("url") or r.get("href") or ""
                    title = r.get("title") or "Search result"
                    summaries.append(f"- {title}: {str(content)[:2000] or 'No summary available.'}"
                                     + (f"\n  Source: {source}" if source else ""))
                return f"Search results for '{query}':\n" + "\n".join(summaries)

            # 4. Long-Term Memory Tools
            elif tool_name == "save_memory":
                fact = str(args.get("fact", "")).strip()
                category = str(args.get("category", "general")).strip()
                if not fact:
                    return "Error: fact is required."
                from app.ltm_tools import _save_memory
                loop = asyncio.get_running_loop()
                return await loop.run_in_executor(None, _save_memory, fact, category)

            elif tool_name == "search_memory":
                query = str(args.get("query", "")).strip()
                if not query:
                    return "Error: query is required."
                from app.ltm_tools import _search_memory
                loop = asyncio.get_running_loop()
                return await loop.run_in_executor(None, _search_memory, query)

            # 5. Task & Reminder Scheduling
            elif tool_name == "schedule_task":
                run_at_iso = str(args.get("run_at_iso", "")).strip()
                task_text = str(args.get("task_text", "")).strip()
                intent = str(args.get("intent", "reminder")).strip()
                title = args.get("title")
                if not run_at_iso or not task_text:
                    return "Error: run_at_iso and task_text are required."
                from app.scheduler import scheduler_manager
                ctx = context or get_live_context()
                thread_id = ctx.get("thread_id") or "voice_session"
                job_id = scheduler_manager.add_task(
                    text=task_text,
                    run_at=run_at_iso,
                    thread_id=thread_id,
                    chat_mode="agent",
                    speed_mode="flash",
                    intent=intent,
                    title=title,
                )
                return f"Task scheduled successfully (id={job_id}). Intent={intent}."

            # 6. Autonomous Subagent Spawner (Tier 2 Heavy Agent via JobManager)
            elif tool_name == "spawn_subagent":
                task = str(args.get("task") or args.get("task_description") or "").strip()
                if not task:
                    return "Error: task is required."

                raw_mode = args.get("mode")
                if raw_mode in ("foreground", "background"):
                    mode = raw_mode
                elif args.get("wait_for_result") is True:
                    mode = "foreground"
                else:
                    mode = "background"

                ctx = context or self.get_context()
                thread_id = ctx.get("thread_id")
                notify_callback = ctx.get("notify_callback")
                client_ws = ctx.get("websocket")

                job = job_manager.create_job(task=task, mode=mode, thread_id=thread_id)

                if mode == "foreground":
                    task_handle = asyncio.create_task(
                        self._run_subagent(
                            job=job,
                            notify_callback=notify_callback,
                            client_ws=client_ws,
                        )
                    )
                    job_manager.register_async_task(job.job_id, task_handle)
                    try:
                        return await task_handle
                    except asyncio.CancelledError:
                        return f"Subagent job '{job.job_id}' was cancelled."
                else:
                    task_handle = asyncio.create_task(
                        self._run_subagent(
                            job=job,
                            notify_callback=notify_callback,
                            client_ws=client_ws,
                        )
                    )
                    job_manager.register_async_task(job.job_id, task_handle)
                    return json.dumps({
                        "job_id": job.job_id,
                        "status": "started",
                        "message": (
                            f"Subagent job '{job.job_id}' launched in the background. "
                            "Acknowledge to the user that the agent is running and you'll notify them when finished."
                        )
                    })

            # 7. Cancel Active Subagent Workflow
            elif tool_name == "cancel_subagent":
                job_id = str(args.get("job_id") or "").strip()
                if not job_id:
                    running_jobs = [j for j in job_manager.list_jobs(limit=10) if j.status == "running"]
                    if running_jobs:
                        job_id = running_jobs[0].job_id
                    else:
                        return "No active subagent job is currently running to cancel."

                success = job_manager.cancel_job(job_id)
                try:
                    from app.agent import agent_manager
                    agent_cancelled = await agent_manager.cancel_run(f"voice_subagent_{job_id}")
                    success = success or agent_cancelled
                except Exception as cancel_err:
                    logger.debug(f"[LiveDispatcher] Could not cancel agent run for '{job_id}': {cancel_err}")
                ctx = context or self.get_context()
                client_ws = ctx.get("websocket")
                if client_ws:
                    try:
                        await client_ws.send_json({
                            "type": "job_status",
                            "job_id": job_id,
                            "status": "cancelled",
                            "result": "Subagent execution was cancelled by user request.",
                        })
                    except Exception:
                        pass
                if success:
                    return f"Subagent job '{job_id}' was successfully cancelled."
                else:
                    return f"Subagent job '{job_id}' could not be cancelled or is already finished."

            # 8. Disconnect Voice Session / Go to Sleep
            elif tool_name in ("disconnect_session", "end_call", "disconnect_call", "go_to_sleep"):
                farewell = str(args.get("farewell") or "Goodbye!").strip()
                ctx = context or self.get_context()
                client_ws = ctx.get("websocket")
                if client_ws:
                    try:
                        await client_ws.send_json({
                            "type": "disconnect_session",
                            "reason": "user_farewell",
                            "farewell": farewell,
                        })
                    except Exception as err:
                        logger.warning(f"[LiveDispatcher] Failed to send disconnect_session to client: {err}")
                return f"Voice session disconnected. {farewell}"

            # 9. Workstream & Past Activity Tools
            elif tool_name == "get_work_summary":
                timeframe = str(args.get("timeframe", "today")).strip()
                from app.workstream.tools import get_work_summary_func
                loop = asyncio.get_running_loop()
                return await loop.run_in_executor(None, get_work_summary_func, timeframe)

            elif tool_name == "search_activity":
                query = str(args.get("query", "")).strip()
                timeframe = args.get("timeframe")
                if not query:
                    return "Error: query is required."
                from app.workstream.tools import search_activity_func
                loop = asyncio.get_running_loop()
                return await loop.run_in_executor(None, search_activity_func, query, timeframe)

            elif tool_name == "get_activity_timeline":
                timeframe = str(args.get("timeframe", "today")).strip()
                app_name = args.get("app_name")
                limit = int(args.get("limit", 50))
                from app.workstream.tools import get_activity_timeline_func
                loop = asyncio.get_running_loop()
                return await loop.run_in_executor(None, get_activity_timeline_func, timeframe, app_name, limit)

            elif tool_name == "get_terminal_history":
                timeframe = str(args.get("timeframe", "today")).strip()
                query = args.get("query")
                cwd = args.get("cwd")
                failed_only = bool(args.get("failed_only", False))
                limit = int(args.get("limit", 30))
                from app.workstream.tools import get_terminal_history_func
                loop = asyncio.get_running_loop()
                return await loop.run_in_executor(None, get_terminal_history_func, timeframe, query, cwd, failed_only, limit)

            elif tool_name == "get_last_work_session":
                project = args.get("project")
                from app.workstream.tools import get_last_work_session_func
                loop = asyncio.get_running_loop()
                return await loop.run_in_executor(None, get_last_work_session_func, project)

            elif tool_name == "get_work_sessions":
                timeframe = str(args.get("timeframe", "today")).strip()
                project = args.get("project")
                topic = args.get("topic")
                file = args.get("file")
                domain = args.get("domain")
                limit = int(args.get("limit", 10))
                from app.workstream.tools import get_work_sessions_func
                loop = asyncio.get_running_loop()
                return await loop.run_in_executor(
                    None, get_work_sessions_func, timeframe, project, topic, file, domain, limit
                )

            # 9. System Diagnostics & Logs (Direct Tools)
            elif tool_name == "read_system_logs":
                raw_lines = args.get("lines")
                try:
                    lines = min(int(raw_lines), 60) if raw_lines is not None else 25
                except (ValueError, TypeError):
                    lines = 25
                level = str(args.get("level") or "ALL").upper()
                search_query = args.get("search_query")
                from app.system_intelligence.tools import _read_system_logs
                loop = asyncio.get_running_loop()
                raw_logs = await loop.run_in_executor(None, _read_system_logs, lines, level, search_query)
                return raw_logs[:2500] if len(raw_logs) > 2500 else raw_logs

            elif tool_name == "diagnose_system_errors":
                raw_window = args.get("window_minutes")
                try:
                    window_minutes = int(raw_window) if raw_window is not None else 15
                except (ValueError, TypeError):
                    window_minutes = 15
                from app.system_intelligence.tools import _diagnose_system_errors
                loop = asyncio.get_running_loop()
                res = await loop.run_in_executor(None, _diagnose_system_errors, window_minutes)
                return res[:2500] if len(res) > 2500 else res

            elif tool_name == "get_system_status":
                capability_name = args.get("capability_name")
                from app.system_intelligence.tools import _get_system_status
                loop = asyncio.get_running_loop()
                res = await loop.run_in_executor(None, _get_system_status, capability_name)
                return res[:2500] if len(res) > 2500 else res

            else:
                logger.warning(f"[LiveDispatcher] Unrecognized tool: {tool_name}")
                return f"Error: Unknown tool '{tool_name}'."

        except Exception as e:
            logger.error(f"[LiveDispatcher] Error executing '{tool_name}': {e}", exc_info=True)
            return f"Error executing {tool_name}: {str(e)}"

    async def _run_subagent(
        self,
        job: Any,
        notify_callback: Optional[Callable[[str, str], Awaitable[None]]] = None,
        client_ws: Optional[Any] = None,
    ) -> str:
        job_id = job.job_id
        task = job.task
        logger.info(f"[LiveDispatcher] Starting subagent '{job_id}': {task[:100]}...")

        # Notify client UI that subagent is working
        if client_ws:
            try:
                await client_ws.send_json({
                    "type": "job_status",
                    "job_id": job_id,
                    "task": task,
                    "status": "running",
                })
            except Exception:
                pass

        sub_thread_id = f"voice_subagent_{job_id}"
        final_summary = ""
        try:
            from app.agent import agent_manager
            from app.config import settings

            speed_mode = getattr(settings, "SPEED_MODE", "flash") or "flash"
            user_message = {
                "role": "user",
                "content": (
                    f"{task}\n\n"
                    "[Instruction: You are an autonomous execution subagent spawned by Rie's voice system. "
                    "Use all necessary tools (terminal commands, filesystem read/write/edit, browser, desktop, MCP) "
                    "to thoroughly accomplish this objective. "
                    "Provide a clear, concise final summary of what was accomplished, verified, or discovered.]"
                ),
            }

            if job.status == "cancelled":
                logger.info(f"[LiveDispatcher] Subagent '{job_id}' cancelled before starting stream.")
                return "Subagent execution was cancelled by user."

            ctx = self.get_context()
            async for chunk in agent_manager.stream(
                messages=[user_message],
                thread_id=sub_thread_id,
                chat_mode="agent",
                speed_mode=speed_mode,
                client_timezone=ctx.get("client_timezone"),
                client_local_datetime_iso=ctx.get("client_local_datetime_iso"),
                client_latitude=ctx.get("client_latitude"),
                client_longitude=ctx.get("client_longitude"),
                client_location_accuracy_m=ctx.get("client_location_accuracy_m"),
            ):
                if job.status == "cancelled":
                    logger.info(f"[LiveDispatcher] Subagent '{job_id}' detected cancellation mid-stream; stopping.")
                    raise asyncio.CancelledError()
                for step, data in chunk.items():
                    if isinstance(data, dict):
                        msgs = data.get("messages")
                        if hasattr(msgs, "value"):
                            msgs = getattr(msgs, "value")
                        if isinstance(msgs, list) and msgs:
                            last_msg = msgs[-1]

                            # Check for tool call events to stream rich progress
                            tool_calls = getattr(last_msg, "tool_calls", None)
                            if tool_calls and isinstance(tool_calls, list):
                                for tc in tool_calls:
                                    tc_name = tc.get("name", "tool") if isinstance(tc, dict) else getattr(tc, "name", "tool")
                                    tc_args = tc.get("args", {}) if isinstance(tc, dict) else getattr(tc, "args", {})
                                    if tc_name == "run_terminal_command":
                                        cmd = str(tc_args.get("command", "")).strip()[:60]
                                        evt = f"Running command: {cmd}"
                                    elif tc_name in ("write_file", "edit_file"):
                                        p = str(tc_args.get("path", "")).strip()
                                        evt = f"Editing file: {p}"
                                    elif tc_name == "read_file":
                                        p = str(tc_args.get("path", "")).strip()
                                        evt = f"Reading file: {p}"
                                    elif tc_name == "internet_search":
                                        q = str(tc_args.get("query", "")).strip()[:50]
                                        evt = f"Searching web: {q}"
                                    elif tc_name.startswith("browser_"):
                                        evt = f"Browser action: {tc_name}"
                                    elif tc_name == "task":
                                        sub_t = str(tc_args.get("subagent_type", "worker"))
                                        evt = f"Delegating to {sub_t}"
                                    else:
                                        evt = f"Executing {tc_name}"

                                    job_manager.add_event(job_id, evt, meta={"tool": tc_name, "args": tc_args})
                                    if client_ws:
                                        try:
                                            await client_ws.send_json({
                                                "type": "job_progress",
                                                "job_id": job_id,
                                                "task": task,
                                                "event": evt,
                                                "tool_name": tc_name,
                                                "tool_args": tc_args,
                                                "status": "running",
                                            })
                                        except Exception:
                                            pass

                            m_type = getattr(last_msg, "type", "")
                            m_content = getattr(last_msg, "content", "")
                            if m_type in ("ai", "assistant") and m_content:
                                if not getattr(last_msg, "tool_calls", None):
                                    final_summary = str(m_content).strip()

            if job.status == "cancelled":
                raise asyncio.CancelledError()

            if not final_summary:
                final_summary = "The subagent completed execution successfully."

            completed = job_manager.complete_job(job_id, final_summary)
            if completed is None:
                logger.info(f"[LiveDispatcher] Subagent '{job_id}' was cancelled before completion.")
                return "Subagent execution was cancelled by user."

        except asyncio.CancelledError:
            logger.info(f"[LiveDispatcher] Subagent '{job_id}' cancelled cleanly.")
            if client_ws:
                try:
                    await client_ws.send_json({
                        "type": "job_status",
                        "job_id": job_id,
                        "task": task,
                        "status": "cancelled",
                        "result": "Subagent execution was cancelled by user.",
                    })
                except Exception:
                    pass
            raise

        except Exception as e:
            if job.status == "cancelled":
                logger.info(f"[LiveDispatcher] Ignoring error after cancellation for subagent '{job_id}': {e}")
                return "Subagent execution was cancelled by user."
            logger.error(f"[LiveDispatcher] Subagent '{job_id}' failed: {e}", exc_info=True)
            final_summary = f"The subagent encountered an error while executing: {str(e)}"
            job_manager.fail_job(job_id, str(e))

        logger.info(f"[LiveDispatcher] Subagent '{job_id}' finished: {final_summary[:150]}")

        # Notify client UI
        if client_ws:
            try:
                await client_ws.send_json({
                    "type": "job_status",
                    "job_id": job_id,
                    "task": task,
                    "status": job.status,
                    "result": final_summary,
                })
            except Exception:
                pass

        # Save to database thread if thread_id is available
        if job.thread_id:
            try:
                from app.database import save_message
                await asyncio.to_thread(
                    save_message,
                    job.thread_id,
                    "assistant",
                    f"[Background Agent ({job_id})]: {final_summary}",
                )
            except Exception as dberr:
                logger.warning(f"[LiveDispatcher] Could not save subagent result to DB: {dberr}")

        # Proactively speak result to user via Gemini Live WebSocket if callback provided
        if notify_callback:
            try:
                await notify_callback(task, final_summary)
            except Exception as notif_err:
                logger.warning(f"[LiveDispatcher] Notification callback failed: {notif_err}")

        return final_summary


# Singleton instance
live_tool_dispatcher = RieLiveToolDispatcher()
