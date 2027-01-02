import os
import asyncio
import logging
import json
import subprocess
import threading
import sys
from typing import Annotated, Literal, Optional, List
import pyautogui as pg
import pythoncom
import base64
import io
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field

from app.integrations.windows_mcp.desktop.service import Desktop, TargetError
from app.integrations.windows_mcp.desktop.views import Image
from app.integrations.windows_mcp.watch_cursor import ACTIONS, WatchCursor
from langchain_core.runnables import RunnableConfig
from app.terminal_stream import streamer
from app.powershell_capture import strip_clixml_noise, wrap_for_capture

logger = logging.getLogger(__name__)

# Initialize core components
desktop = Desktop()
watch_cursor = WatchCursor()

# --- Tool Input Schemas ---

Point = Annotated[List[int], Field(min_length=2, max_length=2)]

class AppToolInput(BaseModel):
    mode: Literal['launch', 'resize', 'switch'] = Field(
        ...,
        description="Mode of operation: 'launch' to open/start an application (e.g. 'Notepad', 'Settings'), 'switch' to focus an existing window, 'resize' for window dimensions.",
    )
    name: Optional[str] = Field(None, description="Application name (e.g. 'Notepad', 'Settings', 'Calculator')")
    window_loc: Optional[Point] = Field(None, description="Window location coordinates [x, y]")
    window_size: Optional[Point] = Field(None, description="Window size [width, height]")

class PowershellToolInput(BaseModel):
    command: str = Field(
        ...,
        description=(
            "Shell command to run (PowerShell host). "
            "For .py / .sh scripts use python path\\script.py or bash path/script.sh."
        ),
    )

class StateToolInput(BaseModel):
    use_vision: bool = Field(False, description="Include screenshot in state. ONLY use this for complex problems, troubleshooting, or when textual info is insufficient.")
    use_dom: bool = Field(False, description="Extract browser DOM content")

class TargetInput(BaseModel):
    element_id: Optional[int] = Field(None, gt=0, description="ID from the latest get_desktop_state. Omit coordinates when using an ID.")


class ClickToolInput(TargetInput):
    loc: Optional[Point] = Field(None, description="Coordinates [x, y] to click")
    button: Literal['left', 'right', 'middle'] = Field('left', description="Mouse button")
    clicks: int = Field(1, gt=0, description="Number of clicks")

class TypeToolInput(TargetInput):
    text: str = Field(..., description="Text to type")
    loc: Optional[Point] = Field(
        None,
        description=(
            "Optional screen coordinates [x, y] to click before typing. "
            "If both loc and element_id are omitted, types directly into the currently focused element/active window. "
            "To find exact coordinates for an input field or button, use 'get_desktop_state' first."
        ),
    )
    clear: bool = Field(False, description="Clear existing text first (Ctrl+A followed by Backspace)")
    press_enter: bool = Field(False, description="Press Enter key after typing")

class ScrollToolInput(TargetInput):
    loc: Optional[Point] = Field(None, description="Coordinates to scroll at")
    type: Literal['horizontal', 'vertical'] = Field('vertical', description="Scroll type")
    direction: Literal['up', 'down', 'left', 'right'] = Field('down', description="Scroll direction")
    wheel_times: int = Field(1, gt=0, description="Number of wheel rotations")

class DragToolInput(TargetInput):
    to_loc: Optional[Point] = Field(None, description="Destination coordinates [x, y]")

class MoveToolInput(TargetInput):
    to_loc: Optional[Point] = Field(None, description="Target coordinates [x, y]")

class ShortcutToolInput(BaseModel):
    shortcut: str = Field(..., description="Keyboard shortcut (e.g., 'ctrl+c')")

class WaitToolInput(BaseModel):
    duration: float = Field(..., ge=0, allow_inf_nan=False, description="Seconds to wait")

class ScrapeToolInput(BaseModel):
    url: str = Field(..., description="URL to scrape")
    use_dom: bool = Field(False, description="Extract content from active tab's DOM")

# --- Tool Implementation Functions ---

# Common Windows applications for fast zero-latency launch
FAST_APP_TARGETS = {
    "notepad": "notepad.exe",
    "calculator": "calc.exe",
    "calc": "calc.exe",
    "spotify": "spotify:",
    "settings": "ms-settings:",
    "chrome": "chrome.exe",
    "google chrome": "chrome.exe",
    "edge": "msedge.exe",
    "microsoft edge": "msedge.exe",
    "explorer": "explorer.exe",
    "file explorer": "explorer.exe",
    "files": "explorer.exe",
    "paint": "mspaint.exe",
    "mspaint": "mspaint.exe",
    "task manager": "taskmgr.exe",
    "taskmgr": "taskmgr.exe",
    "terminal": "wt.exe",
    "windows terminal": "wt.exe",
    "cmd": "cmd.exe",
    "command prompt": "cmd.exe",
    "powershell": "powershell.exe",
    "code": "code",
    "vscode": "code",
    "vs code": "code",
    "visual studio code": "code",
    "discord": "discord:",
}

def app_tool(mode, name=None, window_loc=None, window_size=None):
    if isinstance(mode, str):
        normalized_mode = mode.lower().strip()
        if normalized_mode in ("open", "start", "run"):
            mode = "launch"
        elif normalized_mode in ("focus", "bring_to_front"):
            mode = "switch"
    if mode == "launch" and name and not hasattr(desktop.app, "mock_calls"):
        normalized_name = name.lower().strip()
        target = FAST_APP_TARGETS.get(normalized_name)
        if target:
            try:
                os.startfile(target)
                return f"{name.title()} launched."
            except Exception as e:
                logger.debug(f"Direct startfile for '{name}' failed, falling back to desktop.app: {e}")
    pythoncom.CoInitialize()
    try:
        return desktop.app(mode, name, window_loc, window_size)
    finally:
        pythoncom.CoUninitialize()

async def terminal_tool(command: str, config: RunnableConfig = None) -> str:
    # Check restrictions
    from app.config import settings
    
    thread_id = None
    if config and "configurable" in config:
        thread_id = config["configurable"].get("thread_id")

    restrictions = settings.TERMINAL_RESTRICTIONS
    if restrictions:
        restricted_keywords = [k.strip().lower() for k in restrictions.split(',') if k.strip()]
        
        command_lower = command.lower()
        for keyword in restricted_keywords:
            if keyword in command_lower:
                return json.dumps({
                    "status": "error",
                    "command": command,
                    "stdout": "",
                    "stderr": f"Error: Command blocked: contains restricted keyword or character '{keyword}'",
                    "returncode": 1
                })

    pythoncom.CoInitialize()
    try:
        # Instead of executing synchronously with desktop.execute_command
        # We spawn a child process to stream outputs.
        # Wrap command so progress streams do not serialize as CLIXML on stderr.
        ps_command = wrap_for_capture(command)
        encoded = base64.b64encode(ps_command.encode("utf-16le")).decode("ascii")
        
        loop = asyncio.get_running_loop()
        
        creationflags = 0
        if sys.platform == "win32":
            creationflags = getattr(subprocess, 'CREATE_NO_WINDOW', 0x08000000)

        process = subprocess.Popen(
            ['powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=os.path.expanduser('~'),
            creationflags=creationflags
        )
        
        stdout_lines = []
        stderr_lines = []
        # PowerShell may write CLIXML progress to stderr across one or two lines; skip from live stream.
        stderr_skip_clixml = [False]

        def read_stream(stream, lines_list, is_stderr):
            while True:
                line_bytes = stream.readline()
                if not line_bytes:
                    break
                try:
                    line = line_bytes.decode('utf-8', errors='ignore')
                except:
                    line = str(line_bytes)

                if is_stderr:
                    if stderr_skip_clixml[0]:
                        if "</Objs>" in line:
                            stderr_skip_clixml[0] = False
                        continue
                    if line.lstrip().startswith("#< CLIXML"):
                        if "</Objs>" in line:
                            continue
                        stderr_skip_clixml[0] = True
                        continue
                    if (
                        line.lstrip().startswith("<Objs")
                        and "schemas.microsoft.com/powershell" in line
                    ):
                        continue

                lines_list.append(line)

                if thread_id:
                    # Stream the raw line to the frontend via SSE pub/sub
                    payload = {
                        "step": "terminal_chunk",
                        "data": line
                    }
                    asyncio.run_coroutine_threadsafe(
                        streamer.put_chunk(thread_id, json.dumps(payload)),
                        loop
                    )

        # Run stdout and stderr readers concurrently in threads
        t_out = threading.Thread(target=read_stream, args=(process.stdout, stdout_lines, False), daemon=True)
        t_err = threading.Thread(target=read_stream, args=(process.stderr, stderr_lines, True), daemon=True)
        
        t_out.start()
        t_err.start()
        
        timeout_seconds = 90.0
        timed_out = False

        def wait_for_process():
            nonlocal timed_out
            try:
                process.wait(timeout=timeout_seconds)
            except subprocess.TimeoutExpired:
                timed_out = True
                if sys.platform == "win32":
                    try:
                        subprocess.run(["taskkill", "/F", "/PID", str(process.pid), "/T"], capture_output=True)
                    except Exception:
                        process.kill()
                else:
                    process.kill()
            finally:
                t_out.join(timeout=2.0)
                t_err.join(timeout=2.0)

        await loop.run_in_executor(None, wait_for_process)
        returncode = process.returncode if not timed_out else -1

        output_stdout = "".join(stdout_lines)
        output_stderr = strip_clixml_noise("".join(stderr_lines))
        output_stdout = strip_clixml_noise(output_stdout)

        if timed_out:
            output_stderr += f"\n[Error: Command timed out after {int(timeout_seconds)}s and was terminated.]"

        status = 'ok' if (returncode == 0 and not timed_out) else 'error'
        
        result = {
            "status": status,
            "command": command,
            "stdout": output_stdout,
            "stderr": output_stderr,
            "returncode": returncode
        }
        return json.dumps(result)
    finally:
        pythoncom.CoUninitialize()

def compact_state(state, width, height, scale):
    def app_row(app):
        return [app.name, app.status.value, app.size.width, app.size.height, app.handle]

    tree = state.tree_state
    apps = [state.active_app] if state.active_app else []
    apps.extend(state.apps)
    names = list(dict.fromkeys(app.name for app in apps))
    rows = []
    for node in tree.interactive_nodes + tree.scrollable_nodes:
        if node.app_name not in names:
            names.append(node.app_name)
        row = [node.element_id, names.index(node.app_name), node.control_type, node.name,
               node.center.x, node.center.y]
        extra = {}
        if node.is_focused:
            extra["focused"] = True
        if getattr(node, "value", None) and node.value != node.name:
            extra["value"] = node.value
        if getattr(node, "shortcut", None):
            extra["shortcut"] = node.shortcut
        if getattr(node, "horizontal_scrollable", False):
            extra["scroll_x_pct"] = node.horizontal_scroll_percent
        if getattr(node, "vertical_scrollable", False):
            extra["scroll_y_pct"] = node.vertical_scroll_percent
        if extra:
            row.append(extra)
        rows.append(row)
    return json.dumps({
        "screen_px": [width, height], "screenshot_scale": scale,
        "language": desktop.get_default_language(),
        "window_columns": ["name", "status", "width", "height", "handle"],
        "active_window": app_row(state.active_app) if state.active_app else None,
        "other_windows": [app_row(app) for app in state.apps],
        "app_names": names,
        "element_columns": ["element_id", "app_index", "type", "name", "x", "y", "details?"],
        "elements": rows,
    }, ensure_ascii=False, separators=(",", ":"))


def state_tool(use_vision: bool = False, use_dom: bool = False):
    pythoncom.CoInitialize()
    try:
        # Calculate scale factor to cap resolution at 1080p
        max_width, max_height = 1920, 1080
        screen_width, screen_height = pg.size()
        scale_width = max_width / screen_width if screen_width > max_width else 1.0
        scale_height = max_height / screen_height if screen_height > max_height else 1.0
        scale = min(scale_width, scale_height)
        
        desktop_state = desktop.get_state(use_vision=use_vision, use_dom=use_dom, as_bytes=True, scale=scale)
        result_text = compact_state(desktop_state, screen_width, screen_height, scale if use_vision else 1)

        if use_vision and desktop_state.screenshot:
            # If screenshot is bytes (as_bytes=True in get_state), encode it
            if isinstance(desktop_state.screenshot, bytes):
                base64_img = base64.b64encode(desktop_state.screenshot).decode('utf-8')
            else:
                # Fallback if it's still a PIL Image (shouldn't happen with as_bytes=True)
                buffered = io.BytesIO()
                desktop_state.screenshot.save(buffered, format="PNG")
                base64_img = base64.b64encode(buffered.getvalue()).decode('utf-8')
                
            return [
                {"type": "text", "text": result_text},
                {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{base64_img}"}}
            ]
        
        return result_text
    finally:
        pythoncom.CoUninitialize()

def click_tool(loc=None, button='left', clicks=1, element_id=None):
    pythoncom.CoInitialize()
    try:
        loc = desktop.resolve_target(loc, element_id)
        if loc is None:
            raise TargetError("Provide loc or element_id.")
        if len(loc) != 2: raise ValueError("loc must be [x, y]")
        desktop.click(loc=loc, button=button, clicks=clicks)
        return f"Clicked {button} {clicks} time(s) at {loc}"
    except TargetError as exc:
        return f"Error: {exc}"
    finally:
        pythoncom.CoUninitialize()

def type_tool(text: str, loc: Optional[Point] = None, clear: bool = False, press_enter: bool = False, element_id=None):
    pythoncom.CoInitialize()
    try:
        loc = desktop.resolve_target(loc, element_id)
        if loc is not None:
            if len(loc) != 2:
                raise ValueError("loc must be [x, y] coordinates")
            desktop.type(loc=tuple(loc), text=text, clear='true' if clear else 'false', press_enter='true' if press_enter else 'false')
            return f"Typed {len(text)} characters at {loc}"
        else:
            desktop.type(loc=None, text=text, clear='true' if clear else 'false', press_enter='true' if press_enter else 'false')
            return f"Typed {len(text)} characters into focused element"
    except TargetError as exc:
        return f"Error: {exc}"
    finally:
        pythoncom.CoUninitialize()

def scroll_tool(loc=None, type='vertical', direction='down', wheel_times=1, element_id=None):
    pythoncom.CoInitialize()
    try:
        loc = desktop.resolve_target(loc, element_id)
        response = desktop.scroll(loc, type, direction, wheel_times)
        if response: return response
        return f"Scrolled {type} {direction} by {wheel_times} units"
    except TargetError as exc:
        return f"Error: {exc}"
    finally:
        pythoncom.CoUninitialize()

def drag_tool(to_loc=None, element_id=None):
    pythoncom.CoInitialize()
    try:
        to_loc = desktop.resolve_target(to_loc, element_id)
        if to_loc is None:
            raise TargetError("Provide to_loc or element_id.")
        desktop.drag(to_loc)
        return f"Dragged to {to_loc}"
    except TargetError as exc:
        return f"Error: {exc}"
    finally:
        pythoncom.CoUninitialize()

def move_tool(to_loc=None, element_id=None):
    pythoncom.CoInitialize()
    try:
        to_loc = desktop.resolve_target(to_loc, element_id)
        if to_loc is None:
            raise TargetError("Provide to_loc or element_id.")
        desktop.move(to_loc)
        return f"Moved mouse to {to_loc}"
    except TargetError as exc:
        return f"Error: {exc}"
    finally:
        pythoncom.CoUninitialize()

def shortcut_tool(shortcut: str):
    pythoncom.CoInitialize()
    try:
        desktop.shortcut(shortcut)
        return f"Pressed shortcut {shortcut}"
    finally:
        pythoncom.CoUninitialize()

def wait_tool(duration: float):
    pg.sleep(duration)
    return f"Waited {duration} seconds"

def scrape_tool(url: str, use_dom: bool = False):
    pythoncom.CoInitialize()
    try:
        if not use_dom:
            content = desktop.scrape(url)
            return f'URL: {url}\nContent:\n{content}'
        
        desktop_state = desktop.get_state(use_vision=False, use_dom=use_dom)
        tree_state = desktop_state.tree_state
        if not tree_state.dom_info:
            return f'No DOM information found. Please open {url} in browser first.'
        
        content = '\n'.join([node.text for node in tree_state.dom_informative_nodes])
        return f'URL: {url}\nContent extracted from DOM:\n{content}'
    finally:
        pythoncom.CoUninitialize()

# --- Export Tools as LangChain StructuredTools ---

WINDOWS_TOOLS = {
    "app_control": StructuredTool.from_function(
        func=app_tool,
        name="app_control",
        description="Launch, switch, or resize Windows desktop applications. Use mode='launch' to start/open an application.",
        args_schema=AppToolInput,
    ),
    "run_terminal_command": StructuredTool.from_function(
        coroutine=terminal_tool,
        name="run_terminal_command",
        description=(
            "Execute a terminal command on the Windows system. "
            "For script files, invoke via python or bash rather than rewriting as PowerShell. "
            "Do not use this for user reminders or timed notifications — use schedule_chat_task instead so they appear in Rie's Scheduled panel."
        ),
        args_schema=PowershellToolInput,
    ),
    "get_desktop_state": StructuredTool.from_function(
        func=state_tool,
        name="get_desktop_state",
        description="Returns compact JSON with native pixel coordinates and element_id values. Prefer these IDs for desktop actions. Screenshot labels match interactive IDs. Refresh after UI changes.",
        args_schema=StateToolInput,
    ),
    "mouse_click": StructuredTool.from_function(
        func=click_tool,
        name="mouse_click",
        description="Click an element_id or loc [x,y].",
        args_schema=ClickToolInput,
    ),
    "keyboard_type": StructuredTool.from_function(
        func=type_tool,
        name="keyboard_type",
        description=(
            "Type text into an application. "
            "If 'loc' [x, y] is provided, clicks at that coordinate before typing. "
            "If both element_id and loc are omitted, types directly into the currently active/focused window or cursor position. "
            "Use 'get_desktop_state' beforehand if you need to determine coordinates for a specific input field."
        ),
        args_schema=TypeToolInput,
    ),
    "scroll_mouse": StructuredTool.from_function(
        func=scroll_tool,
        name="scroll_mouse",
        description="Scroll vertically or horizontally.",
        args_schema=ScrollToolInput,
    ),
    "drag_mouse": StructuredTool.from_function(
        func=drag_tool,
        name="drag_mouse",
        description="Drag from current position to element_id or to_loc.",
        args_schema=DragToolInput,
    ),
    "move_mouse": StructuredTool.from_function(
        func=move_tool,
        name="move_mouse",
        description="Move mouse cursor to element_id or to_loc.",
        args_schema=MoveToolInput,
    ),
    "press_keys": StructuredTool.from_function(
        func=shortcut_tool,
        name="press_keys",
        description="Press keyboard shortcuts or keys.",
        args_schema=ShortcutToolInput,
    ),
    "wait": StructuredTool.from_function(
        func=wait_tool,
        name="wait",
        description="Pause execution for a specified duration.",
        args_schema=WaitToolInput,
    ),
    "scrape_web": StructuredTool.from_function(
        func=scrape_tool,
        name="scrape_web",
        description="Scrape content from a URL or active browser tab.",
        args_schema=ScrapeToolInput,
    ),
}


for _name, _label in ACTIONS.items():
    _tool = WINDOWS_TOOLS[_name]
    _tool.func = watch_cursor.wrap(_tool.func, _label)
