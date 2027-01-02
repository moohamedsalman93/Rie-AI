"""Click-through Windows pointer badge. No input hooks or recorded cursor history."""
import ctypes
import inspect
import re
import sys
from pathlib import Path
from .input_gate import gate, DesktopStopped
import logging
import threading
import time
from contextlib import contextmanager
from functools import lru_cache, wraps

import win32api
import win32con
import win32gui
from PIL import Image, ImageColor, ImageDraw

OVERLAY_HANDLES = set()

ACTIONS = {
    "get_desktop_state": "Reading screen",
    "app_control": "Managing window",
    "mouse_click": "Clicking",
    "keyboard_type": "Typing",
    "scroll_mouse": "Scrolling",
    "drag_mouse": "Dragging",
    "move_mouse": "Moving",
    "press_keys": "Pressing keys",
}


# Share the same tokens and artwork as FloatingBubble.jsx, including frozen builds.
THEME = (Path(sys._MEIPASS) / "rie_theme" if hasattr(sys, "_MEIPASS")
         else Path(__file__).resolve().parents[4] / "client" / "src")
try:
    css = (THEME / "index.css").read_text(encoding="utf-8")
    tokens = dict(re.findall(r"--([\w-]+):\s*(#[\da-fA-F]{6})\s*;", css))
except OSError:
    tokens = {}

SURFACE = tokens.get("sidebar", "#121215")
ACCENT = tokens.get("accent", "#00D492")
GREEN = ImageColor.getrgb(ACCENT)


def paint(hwnd, image, point):
    pixels = image.convert("RGBa").tobytes("raw", "BGRa")
    create = ctypes.windll.gdi32.CreateBitmap
    create.restype = ctypes.c_void_p
    bitmap = create(image.width, image.height, 1, 32, pixels)
    if not bitmap:
        raise ctypes.WinError()
    dc = win32gui.CreateCompatibleDC(0)
    try:
        previous = win32gui.SelectObject(dc, bitmap)
        try:
            win32gui.UpdateLayeredWindow(hwnd, 0, point, image.size, dc, (0, 0),
                                         0, (0, 0, 255, 1), win32con.ULW_ALPHA)
        finally:
            win32gui.SelectObject(dc, previous)
    finally:
        win32gui.DeleteDC(dc)
        win32gui.DeleteObject(bitmap)


class WatchCursor:
    def __init__(self):
        self.lock = threading.Lock()
        self.active = {}
        self.worker = None

    @contextmanager
    def activity(self, label):
        token = object()
        with self.lock:
            self.active[token] = label
            if self.worker is None:
                self.worker = threading.Thread(target=self._run, daemon=True, name="RieCursor")
                self.worker.start()
        try:
            yield
        finally:
            with self.lock:
                self.active.pop(token, None)

    def wrap(self, func, label):
        @wraps(func)
        def tracked(*args, **kwargs):
            params = inspect.signature(func).bind(*args, **kwargs).arguments
            target = params.get("loc") or params.get("to_loc")
            if label == "Managing window":
                target = None
            try:
                with self.activity((label, tuple(target) if target else None)):
                    gate.check()
                    return func(*args, **kwargs)
            except DesktopStopped as exc:
                return f"Error: {exc}"
        return tracked

    def _run(self):
        action = True
        windows = []
        try:
            def create():
                flags = win32con.WS_EX_LAYERED | win32con.WS_EX_TOOLWINDOW | win32con.WS_EX_TOPMOST | 0x08000000
                flags |= win32con.WS_EX_TRANSPARENT
                hwnd = win32gui.CreateWindowEx(flags, "STATIC", "", win32con.WS_POPUP,
                                               0, 0, 1, 1, 0, 0, 0, None)
                windows.append(hwnd)
                OVERLAY_HANDLES.add(hwnd)
                ctypes.windll.user32.SetWindowDisplayAffinity(ctypes.c_void_p(hwnd), 0x11)
                return hwnd

            pointer, target_window, ripple = [create() for _ in range(3)]
            edges = [create() for _ in range(4)]
            displayed = {}

            def show(hwnd, image, point):
                old = displayed.get(hwnd)
                if not old or old[0] is not image:
                    paint(hwnd, image, point)
                elif old[1] != point:
                    win32gui.SetWindowPos(hwnd, 0, *point, 0, 0, win32con.SWP_NOSIZE |
                                          win32con.SWP_NOZORDER | win32con.SWP_NOACTIVATE)
                if not old:
                    win32gui.ShowWindow(hwnd, win32con.SW_SHOWNOACTIVATE)
                displayed[hwnd] = (image, point)

            def hide(hwnd):
                if displayed.pop(hwnd, None):
                    win32gui.ShowWindow(hwnd, win32con.SW_HIDE)

            last_bounds = None
            last_active = time.monotonic()
            while True:
                win32gui.PumpWaitingMessages()
                now = time.monotonic()
                with self.lock:
                    action = next(reversed(self.active.values()), None)
                    if action:
                        last_active = now
                    elif now - last_active > 0.45:
                        break
                # Avoid UI Automation probing our layered windows during capture.
                if isinstance(action, tuple) and action[0] == ACTIONS["get_desktop_state"]:
                    for hwnd in windows:
                        hide(hwnd)
                    last_bounds = None
                    time.sleep(0.02)
                    continue
                cursor = win32gui.GetCursorPos()
                monitor = win32api.MonitorFromPoint(cursor, 2)
                bounds = win32api.GetMonitorInfo(monitor)["Monitor"]
                left, top, right, bottom = bounds
                if bounds != last_bounds:
                    for hwnd, (img, pos) in zip(edges, border(bounds)):
                        show(hwnd, img, pos)
                    last_bounds = bounds
                label, target = action if isinstance(action, tuple) else (action, None)
                x, y = cursor
                if label:
                    show(pointer, marker("pointer", int(now * 8) % 8), (x-40, y-40))
                else:
                    hide(pointer)
                if target:
                    show(target_window, marker("target", 0), (target[0]-40, target[1]-40))
                else:
                    hide(target_window)
                click = gate.ripple
                if click and 0 <= now - click[1] < 0.4:
                    pos, start = click
                    show(ripple, marker("click", int((now-start)*20)), (pos[0]-40, pos[1]-40))
                else:
                    hide(ripple)
                time.sleep(1 / 45)
        except Exception:
            logging.getLogger(__name__).exception("Cursor overlay unavailable")
        finally:
            for hwnd in reversed(windows):
                OVERLAY_HANDLES.discard(hwnd)
                win32gui.DestroyWindow(hwnd)
            with self.lock:
                self.worker = None
                if self.active and not action:
                    self.worker = threading.Thread(target=self._run, daemon=True, name="RieCursor")
                    self.worker.start()


@lru_cache(maxsize=24)
def marker(kind, phase):
    image = Image.new("RGBA", (240, 240))
    draw = ImageDraw.Draw(image)
    if kind == "pointer":
        for radius in range(82, 0, -3):
            alpha = int((1-radius/83)**2 * (160 + 12 * abs(phase-4)))
            draw.ellipse((120-radius, 120-radius, 120+radius, 120+radius), fill=(*GREEN, alpha))
        draw.polygon([(120,120),(131,185),(146,164),(173,163)], ACCENT, SURFACE, 4)
    elif kind == "target":
        draw.rounded_rectangle((62,62,178,178), 33, (*GREEN,36), ACCENT, 5)
    else:
        r = 22 + 13*phase
        draw.ellipse((120-r,120-r,120+r,120+r), outline=(*GREEN,255-30*phase), width=7)
    return image.resize((80,80), Image.Resampling.LANCZOS)


def border(bounds):
    l, t, r, b = bounds
    strip = Image.new("RGBA", (r-l, 10))
    draw = ImageDraw.Draw(strip)
    for i in range(10):
        draw.line((0,i,r-l,i), fill=(*GREEN,int(150*(1-i/10)**3)))
    side = strip.transpose(Image.Transpose.ROTATE_90).resize((10,b-t))
    return [(strip,(l,t)), (strip.transpose(Image.Transpose.FLIP_TOP_BOTTOM),(l,b-10)),
            (side,(l,t)), (side.transpose(Image.Transpose.FLIP_LEFT_RIGHT),(r-10,t))]
