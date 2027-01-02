import asyncio
import threading
import time
from contextlib import contextmanager
from contextvars import ContextVar


class DesktopStopped(Exception):
    pass


class InputGate:
    def __init__(self):
        self.cancelled = ContextVar("desktop_cancelled", default=None)
        self.ripple = None

    @contextmanager
    def request(self):
        # LangChain copies the context into synchronous tool worker threads.
        signal = threading.Event()
        token = self.cancelled.set(signal)
        try:
            yield
        except asyncio.CancelledError:
            signal.set()
            raise
        finally:
            self.cancelled.reset(token)

    def check(self, point=None):
        signal = self.cancelled.get()
        if signal and signal.is_set():
            raise DesktopStopped("Computer use stopped by user")

    def clicked(self, point):
        self.ripple = (tuple(point), time.monotonic())


gate = InputGate()
