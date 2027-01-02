from unittest.mock import patch

import pytest
from pydantic import ValidationError

from app import windows_tools as tools
from app.error_classifier import classify_tool_error
from app.integrations.windows_mcp.desktop import service


@pytest.mark.parametrize("name,args", [
    ("mouse_click", {"loc": [1]}),
    ("mouse_click", {"loc": [1, 2], "clicks": 0}),
    ("keyboard_type", {"text": "x", "loc": [1, 2, 3]}),
    ("scroll_mouse", {"wheel_times": -1}),
    ("wait", {"duration": -1}),
])
def test_reject_bad_input(name, args):
    with pytest.raises(ValidationError):
        tools.WINDOWS_TOOLS[name].args_schema.model_validate(args)


def test_unicode_and_private_result():
    with patch.object(service, "pg") as pg, patch.object(service, "uia") as ui:
        result = tools.type_tool("A\u00e9\U0001f642\r\n")
        pg.write.assert_called_once_with("A", _pause=False)
        assert [ord(c.args[0]) for c in ui.SendUnicodeChar.call_args_list] == [233, 0xd83d, 0xde42]
        pg.press.assert_called_once_with("enter")
        assert "A" not in result


@pytest.mark.parametrize("direction,delta", [("left", -240), ("right", 240)])
def test_horizontal_scroll(direction, delta):
    with patch.object(service, "pg"), patch.object(service, "win32api") as api:
        tools.scroll_tool(type="horizontal", direction=direction, wheel_times=2)
        api.mouse_event.assert_called_once_with(0x1000, 0, 0, delta, 0)


def test_shortcut_validation_before_input():
    with patch.object(service.pg, "hotkey") as hotkey:
        tools.shortcut_tool("Control + Shift + S")
        hotkey.assert_called_once_with("ctrl", "shift", "s")
        with pytest.raises(ValueError):
            tools.shortcut_tool("ctrl+unknownkey")
        hotkey.assert_called_once()


@pytest.mark.parametrize("name", ["mouse_click", "keyboard_type", "press_keys", "drag_mouse", "app_control", "scroll_mouse"])
def test_no_replay(name):
    assert not classify_tool_error(name, error=TimeoutError()).retry_recommended

def test_badge_stops_on_exception():
    from app.integrations.windows_mcp.watch_cursor import WatchCursor
    cursor = WatchCursor()
    with patch.object(cursor, "_run"):
        with pytest.raises(RuntimeError):
            with cursor.activity("Thinking"):
                with cursor.activity("Clicking"):
                    assert list(cursor.active.values()) == ["Thinking", "Clicking"]
                assert list(cursor.active.values()) == ["Thinking"]
                raise RuntimeError()
    assert not cursor.active


def test_thinking_only_after_desktop_tool():
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from langchain_core.messages import ToolMessage, AIMessage
    from app.agent import TaskExecutionAccountingMiddleware
    with patch.object(tools.watch_cursor, "activity") as activity, patch(
        "app.agent.trajectory_store.record_event"
    ):
        for name in ("internet_search", "get_desktop_state"):
            request = SimpleNamespace(model="test", messages=[
                ToolMessage(content="done", name=name, tool_call_id="a")
            ])
            handler = AsyncMock(return_value=SimpleNamespace(result=[AIMessage(content="ok")]))
            asyncio.run(TaskExecutionAccountingMiddleware().awrap_model_call(request, handler))
            assert activity.call_count == int(name == "get_desktop_state")
        activity.assert_called_once_with("Thinking")


def test_resize_before_first_snapshot():
    from types import SimpleNamespace
    desktop = service.Desktop.__new__(service.Desktop)
    desktop.desktop_state = None
    window = SimpleNamespace(handle=42, name="Editor", status=service.Status.NORMAL)
    with patch.object(desktop, "get_active_app", return_value=window), patch.object(
        service.uia, "ControlFromHandle"
    ) as control:
        desktop.app("resize", size=(800, 600), loc=(10, 20))
        control.assert_called_once_with(42)
        control.return_value.MoveWindow.assert_called_once_with(10, 20, 800, 600)
    with patch.object(desktop, "get_active_app", return_value=None):
        assert desktop.resize_app() == ("No active app found", 1)


def test_switch_before_first_snapshot():
    from types import SimpleNamespace
    desktop = service.Desktop.__new__(service.Desktop)
    desktop.desktop_state = None
    window = SimpleNamespace(handle=42, name="Editor")
    with patch.object(desktop, "get_apps", return_value=[window]), patch.object(
        service.uia, "IsIconic", return_value=False
    ), patch.object(desktop, "bring_window_to_top") as focus:
        desktop.app("switch", name="Editor")
        focus.assert_called_once_with(42)

def test_cancel_stops_worker_without_blocking_next_request():
    import asyncio
    from contextvars import copy_context
    from app.integrations.windows_mcp.input_gate import gate, DesktopStopped

    with pytest.raises(asyncio.CancelledError):
        with gate.request():
            worker = copy_context()
            raise asyncio.CancelledError()
    with pytest.raises(DesktopStopped):
        worker.run(gate.check)
    with gate.request():
        gate.check()


def test_cursor_effects_use_client_accent():
    from app.integrations.windows_mcp import watch_cursor as ui
    assert ui.GREEN == ui.ImageColor.getrgb(ui.tokens["accent"])
    assert ui.marker("pointer", 0).getbbox()


def test_desktop_context_counts_images_without_encoding_base64():
    from types import SimpleNamespace
    from langchain_core.messages import ToolMessage
    from app.agent import ContextProjectionMiddleware, PromptCompositionDiagnosticMiddleware

    def screen(key, size):
        return ToolMessage(name="get_desktop_state", tool_call_id=key, content=[
            {"type": "text", "text": "Editor"},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + "A" * size}},
        ])

    old, new = screen("a", 750000), screen("b", 100)
    messages = ContextProjectionMiddleware._project_messages([old, new])
    assert messages[0].content == "Editor"
    assert messages[1] is new and isinstance(old.content, list)
    def estimate(items):
        return PromptCompositionDiagnosticMiddleware._calculate_breakdown(SimpleNamespace(messages=items))
    assert estimate([old])["tool_tokens"] == estimate([new])["tool_tokens"]
    result = estimate(messages)
    assert result["estimated_image_tokens"] == 1024
    assert 1024 < result["tool_tokens"] < 1100


def test_annotated_desktop_preserves_screen_origin():
    from PIL import Image
    from types import SimpleNamespace
    from app.integrations.windows_mcp.tree.service import Tree
    tree = Tree.__new__(Tree)
    tree.desktop = SimpleNamespace(get_screenshot=lambda: Image.new("RGB", (200, 120)))
    node = SimpleNamespace(bounding_box=SimpleNamespace(left=40, top=60, right=80, bottom=100))
    with patch("app.integrations.windows_mcp.tree.service.random.randint", return_value=0x123456):
        image = tree.get_annotated_screenshot([node], scale=0.5)
    assert image.size == (100, 60)
    assert image.getpixel((20, 30)) == (18, 52, 86)


@pytest.mark.parametrize("name,method,args", [
    ("mouse_click", "click", {}),
    ("keyboard_type", "type", {"text": "example"}),
    ("scroll_mouse", "scroll", {}),
    ("drag_mouse", "drag", {}),
    ("move_mouse", "move", {}),
])
def test_element_action(name, method, args):
    from types import SimpleNamespace as NS
    node = NS(element_id=17, runtime_id=(3, 7), center=NS(x=51, y=72),
              bounding_box=NS(width=20, height=40))
    state = NS(active_app=NS(handle=4), tree_state=NS(interactive_nodes=[node], scrollable_nodes=[]))
    with patch.object(tools.desktop, "desktop_state", state), patch.object(
        tools.desktop, method, return_value=None
    ) as action, patch.object(service.uia, "ControlFromPoint") as hit, patch.object(
        service.uia, "GetForegroundWindow", return_value=4
    ) as focus, patch.object(tools.watch_cursor, "activity"):
        control = hit.return_value
        control.IsEnabled = True
        control.IsOffscreen = False
        control.GetRuntimeId.return_value = [3, 7]
        tool = tools.WINDOWS_TOOLS[name]
        result = tool.invoke(dict(args, element_id=17))
        assert not result.startswith("Error:")
        action.assert_called_once()
        assert list(action.call_args.kwargs.get("loc") or action.call_args.args[0]) == [51, 72]
        assert tool.invoke(dict(args, element_id=99)).startswith("Error:")
        control.GetRuntimeId.return_value = [3, 8]
        control.GetParentControl.return_value = None
        assert tool.invoke(dict(args, element_id=17)).startswith("Error:")
        focus.return_value = 5
        assert tool.invoke(dict(args, element_id=17)).startswith("Error:")
        action.assert_called_once()


def test_click_rejects_missing_or_ambiguous_target():
    with patch.object(tools.desktop, "click") as click:
        assert tools.click_tool().startswith("Error:")
        assert tools.click_tool(loc=[1, 2], element_id=1).startswith("Error:")
        click.assert_not_called()
        tools.click_tool(loc=[1, 2])
        click.assert_called_once_with(loc=[1, 2], button="left", clicks=1)
