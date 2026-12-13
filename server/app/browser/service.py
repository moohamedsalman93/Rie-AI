"""
BrowserService facade for Rie.
Manages isolated per-chat browser sessions (keyed by thread_id) sharing a single
persistent browser context so login cookies are shared while tabs/pages/DOM refs
stay completely isolated between chats.
"""
import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Dict, List, Optional, Set

from app.browser.models import (
    BrowserSession,
    BrowserSessionState,
    InteractionMode,
    Snapshot,
    ActionResult,
    ExtractResult,
    BrowserContext,
)
from app.browser.providers.base import (
    BrowserProvider,
    ServerUnavailableError,
    ProviderUnavailableError,
    StaleTargetError,
    TargetNotFoundError,
    SessionLostError,
)
from app.browser.providers.camofox import CamoFoxProvider
from app.browser.runtime_manager import runtime_manager
from app.runtime_context import get_current_thread_id

logger = logging.getLogger(__name__)

DEFAULT_THREAD_KEY = "__default__"


class BrowserSessionRequiredError(Exception):
    """Raised when a browser action tool is invoked without an active browser session."""
    pass


@dataclass
class _ChatSessionEntry:
    """Isolated runtime state for a single chat thread's browser page."""
    thread_id: str
    session: Optional[BrowserSession] = None
    state: BrowserSessionState = BrowserSessionState.CLOSED
    active_tab_id: Optional[str] = None
    current_url: Optional[str] = None
    current_title: Optional[str] = None
    active_snapshot_id: Optional[str] = None
    dom_generation: int = 0
    last_snapshot_generation: int = 0
    valid_refs: Set[str] = field(default_factory=set)
    headless: bool = True
    history: List[dict] = field(default_factory=list)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    screenshot_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def invalidate_dom(self) -> None:
        self.dom_generation += 1
        self.valid_refs.clear()
        self.active_snapshot_id = None

    def record_navigation(self, url: Optional[str], title: Optional[str] = None) -> None:
        clean_url = (url or "").strip()
        if not clean_url or clean_url == "about:blank":
            return
        ts = datetime.now(timezone.utc).isoformat()
        clean_title = title or clean_url
        if self.history and self.history[-1].get("url") == clean_url:
            if title and not self.history[-1].get("title"):
                self.history[-1]["title"] = title
            elif title and self.history[-1].get("title") == clean_url and title != clean_url:
                self.history[-1]["title"] = title
            else:
                return
        else:
            self.history.append({
                "url": clean_url,
                "title": clean_title,
                "timestamp": ts,
            })
            if len(self.history) > 50:
                self.history = self.history[-50:]
        try:
            from app.database import add_browser_history_entry
            add_browser_history_entry(self.thread_id, clean_url, clean_title, ts)
        except Exception as e:
            logger.debug(f"Failed to persist browser history for thread '{self.thread_id}': {e}")

    def is_active(self) -> bool:
        return self.state == BrowserSessionState.ACTIVE and self.session is not None


class BrowserService:
    """Singleton facade managing per-chat browser sessions over a shared provider context."""

    def __init__(self, provider: Optional[BrowserProvider] = None):
        self.provider: BrowserProvider = provider or CamoFoxProvider()
        self._sessions: Dict[str, _ChatSessionEntry] = {}
        self._global_lock: asyncio.Lock = asyncio.Lock()
        self._interaction_mode: InteractionMode = InteractionMode.DESKTOP

    def _resolve_thread_id(self, thread_id: Optional[str] = None) -> str:
        tid = (thread_id or get_current_thread_id() or "").strip()
        return tid if tid else DEFAULT_THREAD_KEY

    def _get_entry(self, thread_id: Optional[str] = None) -> Optional[_ChatSessionEntry]:
        return self._sessions.get(self._resolve_thread_id(thread_id))

    def _load_persisted_history(self, thread_id: str) -> List[dict]:
        """Load persisted browser history (newest-first) from SQLite."""
        try:
            from app.database import get_browser_history
            return get_browser_history(thread_id, limit=50)
        except Exception as e:
            logger.debug(f"Failed to load persisted browser history for thread '{thread_id}': {e}")
            return []

    def _get_or_create_entry(self, thread_id: Optional[str] = None) -> _ChatSessionEntry:
        key = self._resolve_thread_id(thread_id)
        entry = self._sessions.get(key)
        if entry is None:
            persisted = self._load_persisted_history(key)
            entry = _ChatSessionEntry(thread_id=key, history=list(reversed(persisted)))
            self._sessions[key] = entry
        return entry

    # Backwards-compatible properties targeting the current thread context
    @property
    def _session(self) -> Optional[BrowserSession]:
        entry = self._get_entry()
        return entry.session if entry else None

    @property
    def state(self) -> BrowserSessionState:
        entry = self._get_entry()
        return entry.state if entry else BrowserSessionState.CLOSED

    @property
    def interaction_mode(self) -> InteractionMode:
        return self._interaction_mode

    @property
    def context(self) -> BrowserContext:
        """Returns the BrowserContext for the current thread."""
        return self.get_context()

    def get_context(self, thread_id: Optional[str] = None) -> BrowserContext:
        entry = self._get_entry(thread_id)
        if not entry:
            return BrowserContext(
                session_id="",
                active_tab_id=None,
                current_url=None,
                current_title=None,
                snapshot_id=None,
                dom_generation=0,
                interaction_mode=self._interaction_mode,
                state=BrowserSessionState.CLOSED,
            )
        return BrowserContext(
            session_id=entry.session.session_id if entry.session else "",
            active_tab_id=entry.active_tab_id,
            current_url=entry.current_url,
            current_title=entry.current_title,
            snapshot_id=entry.active_snapshot_id,
            dom_generation=entry.dom_generation,
            interaction_mode=self._interaction_mode,
            state=entry.state,
        )

    def get_session_info(self, thread_id: Optional[str] = None) -> dict:
        """Return active session status dict for a specific chat thread, including persisted history."""
        key = self._resolve_thread_id(thread_id)
        entry = self._sessions.get(key)
        active = bool(entry and entry.is_active())
        if active and entry:
            history_list = list(reversed(entry.history))
        else:
            history_list = self._load_persisted_history(key)
        return {
            "active": active,
            "thread_id": key if key != DEFAULT_THREAD_KEY else None,
            "state": entry.state.value if entry else BrowserSessionState.CLOSED.value,
            "url": entry.current_url if active and entry else None,
            "title": entry.current_title if active and entry else None,
            "interaction_mode": self._interaction_mode.value,
            "headless": entry.headless if active and entry else getattr(self.provider, "_headless", True),
            "history_count": len(history_list),
            "history": history_list,
            "active_session_count": sum(1 for e in self._sessions.values() if e.is_active()),
        }

    def list_active_sessions(self) -> List[dict]:
        return [
            {
                "thread_id": key,
                "url": entry.current_url,
                "title": entry.current_title,
                "session_id": entry.session.session_id if entry.session else None,
                "headless": entry.headless,
                "history_count": len(entry.history),
                "history": list(reversed(entry.history)),
            }
            for key, entry in self._sessions.items()
            if entry.is_active()
        ]

    async def reassign_session(self, source_thread_id: str, target_thread_id: str) -> dict:
        """
        Force-attach (move or swap) an active browser session from source_thread_id
        to target_thread_id so the user can switch which session a chat controls.
        """
        src_key = (source_thread_id or "").strip() or DEFAULT_THREAD_KEY
        dst_key = (target_thread_id or "").strip() or DEFAULT_THREAD_KEY

        async with self._global_lock:
            src_entry = self._sessions.get(src_key)
            if not src_entry or not src_entry.is_active():
                raise BrowserSessionRequiredError(f"No active browser session found for '{src_key}'.")

            if src_key == dst_key:
                return self.get_session_info(dst_key)

            dst_entry = self._sessions.get(dst_key)
            is_swap = bool(dst_entry and dst_entry.is_active())
            if is_swap:
                # Swap sessions so neither chat loses its browsing history
                src_entry.thread_id = dst_key
                dst_entry.thread_id = src_key
                self._sessions[dst_key] = src_entry
                self._sessions[src_key] = dst_entry
                logger.info(f"Swapped browser sessions between '{src_key}' and '{dst_key}'.")
            else:
                self._sessions.pop(src_key, None)
                src_entry.thread_id = dst_key
                self._sessions[dst_key] = src_entry
                logger.info(f"Reassigned browser session from '{src_key}' to '{dst_key}'.")

            try:
                from app.database import move_or_swap_browser_history
                move_or_swap_browser_history(src_key, dst_key, swap=is_swap)
            except Exception as e:
                logger.debug(f"Failed to sync persisted history during reassign: {e}")

            return self.get_session_info(dst_key)

    def set_interaction_mode(self, mode: InteractionMode) -> None:
        """Switch active interaction mode between BROWSER and DESKTOP."""
        self._interaction_mode = mode
        logger.info(f"InteractionMode set to: {mode.value}")

    def has_active_session(self, thread_id: Optional[str] = None) -> bool:
        """Return True if the specified (or current) chat has an ACTIVE browser session."""
        entry = self._get_entry(thread_id)
        return bool(entry and entry.is_active())

    def _handle_process_crash(self, entry: _ChatSessionEntry, exc: Exception) -> None:
        """Safely handle browser runtime process crashes without replaying mutating actions."""
        logger.error(f"Browser runtime failure detected (thread={entry.thread_id}): {exc}")
        entry.session = None
        entry.state = BrowserSessionState.CLOSED
        entry.current_url = None
        entry.current_title = None
        entry.active_tab_id = None
        entry.invalidate_dom()
        self._sessions.pop(entry.thread_id, None)
        raise SessionLostError(
            f"Browser server runtime process lost or unreachable ({exc}). Session closed safely. "
            f"Do NOT replay mutating actions automatically. Call 'browser_open()' to re-establish session."
        )

    async def open_browser(
        self,
        url: Optional[str] = None,
        profile: Optional[str] = None,
        headless: Optional[bool] = None,
        thread_id: Optional[str] = None,
    ) -> ActionResult:
        """Open (or reuse) this chat's isolated browser page and optionally navigate to URL."""
        key = self._resolve_thread_id(thread_id)
        entry = self._get_or_create_entry(key)
        async with entry.lock:
            from app.config import settings
            settings.reload()
            configured_mode = settings.CAMOFOX_HEADLESS_MODE
            if configured_mode == "headless":
                effective_headless = True
            elif configured_mode == "normal":
                effective_headless = False
            else:
                effective_headless = headless if headless is not None else False

            if entry.is_active():
                other_active = any(
                    k != key and e.is_active() for k, e in self._sessions.items()
                )
                current_headless = getattr(self.provider, "_headless", None)
                if not other_active and current_headless is not None and current_headless != effective_headless:
                    logger.info(f"Switching browser session headless mode to {effective_headless} (thread={key})...")
                    try:
                        await self.provider.close_session(entry.session.session_id)
                    except Exception as e:
                        logger.warning(f"Error closing old session during mode switch: {e}")
                    entry.session = None
                    entry.state = BrowserSessionState.CLOSED

            if not entry.is_active():
                async with self._global_lock:
                    logger.info(f"Ensuring browser runtime readiness for thread '{key}'...")
                    await runtime_manager.ensure_running()
                    logger.info(f"Creating isolated browser page for thread '{key}' (headless={effective_headless})...")
                    try:
                        entry.session = await self.provider.create_session(
                            profile="default",
                            headless=effective_headless,
                        )
                    except (ProviderUnavailableError, ServerUnavailableError) as e:
                        self._handle_process_crash(entry, e)
                entry.state = BrowserSessionState.ACTIVE
                entry.active_tab_id = getattr(entry.session, "active_tab_id", None)
                entry.headless = bool(getattr(self.provider, "_headless", effective_headless))
                try:
                    from app.browser.telemetry import telemetry_tracer
                    telemetry_tracer.record_session_start(
                        session_id=entry.session.session_id,
                        profile=f"chat:{key}",
                        provider=getattr(entry.session, "provider_name", "camofox"),
                    )
                except Exception as e:
                    logger.debug(f"Telemetry session start record error: {e}")

            self._interaction_mode = InteractionMode.BROWSER
            entry.invalidate_dom()

            if url:
                prev_url = entry.current_url
                try:
                    res = await self.provider.navigate(entry.session.session_id, url)
                except (ProviderUnavailableError, ServerUnavailableError) as e:
                    self._handle_process_crash(entry, e)
                entry.current_url = res.url or url
                entry.current_title = res.title
                entry.record_navigation(entry.current_url, entry.current_title)
                if entry.session:
                    entry.session.active_url = entry.current_url
                if res.active_tab_id:
                    entry.active_tab_id = res.active_tab_id
                res.navigation_occurred = bool(prev_url and prev_url != entry.current_url)
                res.dom_changed = True
                return res

            return ActionResult(
                success=True,
                url=entry.current_url,
                title=entry.current_title,
                message="Browser session opened and active for this chat.",
                dom_changed=True,
                active_tab_id=entry.active_tab_id,
            )

    async def navigate(self, url: str, thread_id: Optional[str] = None) -> ActionResult:
        """Navigate this chat's active tab to target URL."""
        entry = self._require_entry("browser_navigate", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_navigate")
            entry.invalidate_dom()
            try:
                res = await self.provider.navigate(entry.session.session_id, url)
            except (ProviderUnavailableError, ServerUnavailableError) as e:
                self._handle_process_crash(entry, e)
            entry.current_url = res.url or url
            entry.current_title = res.title
            entry.record_navigation(entry.current_url, entry.current_title)
            if entry.session:
                entry.session.active_url = entry.current_url
            if res.active_tab_id:
                entry.active_tab_id = res.active_tab_id
            res.navigation_occurred = True
            res.dom_changed = True
            self._interaction_mode = InteractionMode.BROWSER
            return res

    async def snapshot(self, interactive_only: bool = True, thread_id: Optional[str] = None) -> Snapshot:
        """Take accessible DOM snapshot of this chat's active tab."""
        entry = self._require_entry("browser_snapshot", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_snapshot")
            self._interaction_mode = InteractionMode.BROWSER
            try:
                snap = await self.provider.snapshot(entry.session.session_id, interactive_only=interactive_only)
            except (ProviderUnavailableError, ServerUnavailableError) as e:
                self._handle_process_crash(entry, e)

            entry.dom_generation += 1
            entry.last_snapshot_generation = entry.dom_generation
            snap.snapshot_id = f"snap-gen-{entry.dom_generation}"
            entry.active_snapshot_id = snap.snapshot_id
            entry.valid_refs = {el.ref for el in snap.elements}

            if snap.url:
                entry.current_url = snap.url
            if snap.title:
                entry.current_title = snap.title
            entry.record_navigation(entry.current_url, entry.current_title)
            return snap

    async def click(self, target: str, thread_id: Optional[str] = None) -> ActionResult:
        """Click element on this chat's active tab."""
        entry = self._require_entry("browser_click", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_click")
            self._validate_target_ref(entry, target)
            self._interaction_mode = InteractionMode.BROWSER
            prev_url = entry.current_url
            prev_tab = entry.active_tab_id

            try:
                res = await self.provider.click(entry.session.session_id, target=target)
            except (ProviderUnavailableError, ServerUnavailableError) as e:
                self._handle_process_crash(entry, e)
            entry.invalidate_dom()

            if res.url and res.url != prev_url:
                res.navigation_occurred = True
                entry.current_url = res.url
            if res.title:
                entry.current_title = res.title
            if res.url and res.url != prev_url:
                entry.record_navigation(entry.current_url, entry.current_title)
            if res.new_tab_opened or (res.active_tab_id and res.active_tab_id != prev_tab):
                res.previous_tab_id = prev_tab
                if res.active_tab_id:
                    entry.active_tab_id = res.active_tab_id
            res.dom_changed = True
            return res

    async def type_text(self, target: str, text: str, clear_first: bool = True, thread_id: Optional[str] = None) -> ActionResult:
        """Type text into targeted input element in this chat's tab."""
        entry = self._require_entry("browser_type", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_type")
            self._validate_target_ref(entry, target)
            self._interaction_mode = InteractionMode.BROWSER
            try:
                res = await self.provider.type_text(entry.session.session_id, target=target, text=text, clear_first=clear_first)
            except (ProviderUnavailableError, ServerUnavailableError) as e:
                self._handle_process_crash(entry, e)
            entry.invalidate_dom()
            if res.url:
                entry.current_url = res.url
            if res.title:
                entry.current_title = res.title
            res.dom_changed = True
            return res

    async def scroll(self, direction: str = "down", amount: int = 500, thread_id: Optional[str] = None) -> ActionResult:
        """Scroll this chat's active tab."""
        entry = self._require_entry("browser_scroll", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_scroll")
            self._interaction_mode = InteractionMode.BROWSER
            try:
                res = await self.provider.scroll(entry.session.session_id, direction=direction, amount=amount)
            except (ProviderUnavailableError, ServerUnavailableError) as e:
                self._handle_process_crash(entry, e)
            entry.invalidate_dom()
            return res

    async def tabs(self, action: str, tab_id: Optional[str] = None, thread_id: Optional[str] = None) -> ActionResult:
        """Manage browser tabs for this chat."""
        entry = self._require_entry("browser_tabs", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_tabs")
            self._interaction_mode = InteractionMode.BROWSER
            prev_tab = entry.active_tab_id
            try:
                res = await self.provider.manage_tabs(entry.session.session_id, action=action, tab_id=tab_id)
            except (ProviderUnavailableError, ServerUnavailableError) as e:
                self._handle_process_crash(entry, e)
            if action in ("switch", "select") and tab_id and res.success:
                entry.active_tab_id = tab_id
            entry.invalidate_dom()
            res.previous_tab_id = prev_tab
            res.active_tab_id = entry.active_tab_id
            if res.url:
                entry.current_url = res.url
            return res

    async def extract(self, query: Optional[str] = None, thread_id: Optional[str] = None) -> ExtractResult:
        """Extract readability text or structured content from this chat's tab."""
        entry = self._require_entry("browser_extract", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_extract")
            self._interaction_mode = InteractionMode.BROWSER
            ext = await self.provider.extract_content(entry.session.session_id, query=query, tab_id=entry.active_tab_id)
            if not ext.url:
                ext.url = entry.current_url or ""
            if not ext.title:
                ext.title = entry.current_title
            return ext

    async def screenshot(
        self,
        full_page: bool = False,
        format: str = "jpeg",
        quality: int = 75,
        thread_id: Optional[str] = None,
    ) -> bytes:
        """Capture screenshot of this chat's active tab."""
        entry = self._get_entry(thread_id)
        if not entry or not entry.is_active():
            return b""
        async with entry.screenshot_lock:
            if not entry.is_active():
                return b""
            self._interaction_mode = InteractionMode.BROWSER
            return await self.provider.capture_screenshot(
                entry.session.session_id,
                full_page=full_page,
                format=format,
                quality=quality,
            )

    async def extract_form_fields(self, thread_id: Optional[str] = None) -> dict:
        """Extract all form fields across this chat's active page in a single call."""
        entry = self._require_entry("browser_job_extract_form", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_job_extract_form")
            self._interaction_mode = InteractionMode.BROWSER
            return await self.provider.extract_form_fields(entry.session.session_id)

    async def bulk_autofill_form(self, field_data: dict, thread_id: Optional[str] = None) -> dict:
        """Bulk inject form field values into DOM in a single pass."""
        entry = self._require_entry("browser_job_bulk_autofill", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_job_bulk_autofill")
            self._interaction_mode = InteractionMode.BROWSER
            entry.invalidate_dom()
            return await self.provider.bulk_autofill_form(entry.session.session_id, field_data)

    async def upload_file(self, target: str, file_path: str, thread_id: Optional[str] = None) -> ActionResult:
        """Upload/inject a file into a targeted file input element."""
        entry = self._require_entry("browser_upload_file", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_upload_file")
            self._interaction_mode = InteractionMode.BROWSER
            entry.invalidate_dom()
            return await self.provider.upload_file(entry.session.session_id, target=target, file_path=file_path)

    async def click_at_coords(self, x: int, y: int, thread_id: Optional[str] = None) -> ActionResult:
        """Click at absolute pixel coordinates on this chat's tab."""
        entry = self._require_entry("browser_click_at_coords", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_click_at_coords")
            self._interaction_mode = InteractionMode.BROWSER
            entry.invalidate_dom()
            res = await getattr(self.provider, "click_at_coords", lambda s, x, y: None)(entry.session.session_id, x, y)
            if res:
                entry.current_url = res.url or entry.current_url
                entry.current_title = res.title or entry.current_title
                entry.record_navigation(entry.current_url, entry.current_title)
            return res or ActionResult(success=False, message="click_at_coords not implemented")

    async def scroll_page(self, delta_x: int, delta_y: int, thread_id: Optional[str] = None) -> ActionResult:
        """Scroll this chat's page by delta offsets."""
        entry = self._require_entry("browser_scroll_page", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_scroll_page")
            self._interaction_mode = InteractionMode.BROWSER
            return await getattr(self.provider, "scroll_page", lambda s, dx, dy: None)(entry.session.session_id, delta_x, delta_y) or ActionResult(success=False, message="scroll_page not implemented")

    async def send_keyboard_input(self, text: str, thread_id: Optional[str] = None) -> ActionResult:
        """Send keyboard typing or key press to this chat's page."""
        entry = self._require_entry("browser_send_keyboard_input", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_send_keyboard_input")
            self._interaction_mode = InteractionMode.BROWSER
            entry.invalidate_dom()
            return await getattr(self.provider, "send_keyboard_input", lambda s, t: None)(entry.session.session_id, text) or ActionResult(success=False, message="send_keyboard_input not implemented")

    async def resize_viewport(self, width: int, height: int, thread_id: Optional[str] = None) -> ActionResult:
        """Resize this chat's page viewport dynamically."""
        entry = self._require_entry("browser_resize_viewport", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_resize_viewport")
            return await getattr(self.provider, "resize_viewport", lambda s, w, h: None)(entry.session.session_id, width, height) or ActionResult(success=False, message="resize_viewport not implemented")

    async def go_back(self, thread_id: Optional[str] = None) -> ActionResult:
        """Navigate back in this chat's page history."""
        entry = self._require_entry("browser_go_back", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_go_back")
            self._interaction_mode = InteractionMode.BROWSER
            entry.invalidate_dom()
            res = await getattr(self.provider, "go_back", lambda s: None)(entry.session.session_id)
            if res and res.success:
                entry.current_url = res.url or entry.current_url
                entry.current_title = res.title or entry.current_title
                entry.record_navigation(entry.current_url, entry.current_title)
            return res or ActionResult(success=False, message="go_back not implemented")

    async def go_forward(self, thread_id: Optional[str] = None) -> ActionResult:
        """Navigate forward in this chat's page history."""
        entry = self._require_entry("browser_go_forward", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_go_forward")
            self._interaction_mode = InteractionMode.BROWSER
            entry.invalidate_dom()
            res = await getattr(self.provider, "go_forward", lambda s: None)(entry.session.session_id)
            if res and res.success:
                entry.current_url = res.url or entry.current_url
                entry.current_title = res.title or entry.current_title
                entry.record_navigation(entry.current_url, entry.current_title)
            return res or ActionResult(success=False, message="go_forward not implemented")

    async def inject_cookies(self, cookies: list, thread_id: Optional[str] = None) -> ActionResult:
        """Inject cookies into the shared browser context."""
        entry = self._require_entry("browser_inject_cookies", thread_id)
        async with entry.lock:
            self._ensure_entry_active(entry, "browser_inject_cookies")
            self._interaction_mode = InteractionMode.BROWSER
            res = await getattr(self.provider, "inject_cookies", lambda s, c: None)(entry.session.session_id, cookies)
            return res or ActionResult(success=False, message="inject_cookies not implemented on provider")

    async def get_cookies(self, urls: Optional[list] = None, thread_id: Optional[str] = None) -> list:
        """Get cookies from the shared browser context."""
        entry = self._get_entry(thread_id)
        if not entry or not entry.is_active():
            return []
        async with entry.lock:
            if not entry.is_active():
                return []
            return await getattr(self.provider, "get_cookies", lambda s, u: [])(entry.session.session_id, urls)

    async def close_browser(self, thread_id: Optional[str] = None) -> ActionResult:
        """Close the browser session for the specified (or current) chat thread."""
        key = self._resolve_thread_id(thread_id)
        entry = self._sessions.get(key)
        if not entry or not entry.is_active():
            self._sessions.pop(key, None)
            return ActionResult(success=True, message="Browser was already closed for this chat.")

        async with entry.lock:
            if not entry.is_active():
                self._sessions.pop(key, None)
                return ActionResult(success=True, message="Browser was already closed for this chat.")

            session_id = entry.session.session_id
            try:
                await self.provider.close_session(session_id)
            except Exception as e:
                logger.warning(f"Error during close_session (thread={key}): {e}")

            try:
                from app.browser.telemetry import telemetry_tracer
                telemetry_tracer.record_session_close(session_id, reason="normal_teardown")
            except Exception:
                pass

            entry.session = None
            entry.state = BrowserSessionState.CLOSED
            entry.current_url = None
            entry.current_title = None
            entry.active_tab_id = None
            entry.active_snapshot_id = None
            entry.dom_generation = 0
            entry.last_snapshot_generation = 0
            entry.valid_refs.clear()
            self._sessions.pop(key, None)

            if not any(e.is_active() for e in self._sessions.values()):
                self._interaction_mode = InteractionMode.DESKTOP

            return ActionResult(success=True, message="Browser session closed successfully.")

    def _require_entry(self, tool_name: str, thread_id: Optional[str] = None) -> _ChatSessionEntry:
        entry = self._get_entry(thread_id)
        if not entry or not entry.is_active():
            raise BrowserSessionRequiredError(
                f"No active browser session exists for this chat. Invoking '{tool_name}' requires an open browser. "
                f"Call 'browser_open(url=...)' first to start a browser session."
            )
        return entry

    def _ensure_entry_active(self, entry: _ChatSessionEntry, tool_name: str) -> None:
        if not entry.is_active():
            raise BrowserSessionRequiredError(
                f"No active browser session exists for this chat. Invoking '{tool_name}' requires an open browser. "
                f"Call 'browser_open(url=...)' first to start a browser session."
            )

    def _validate_target_ref(self, entry: _ChatSessionEntry, target: str) -> None:
        """Raise StaleTargetError if target is a ref from an outdated DOM generation."""
        if target.startswith("ref-"):
            if entry.last_snapshot_generation < entry.dom_generation or target not in entry.valid_refs:
                raise StaleTargetError(
                    f"Element reference '{target}' belongs to DOM generation {entry.last_snapshot_generation}; "
                    f"current page generation is {entry.dom_generation}. Call 'browser_snapshot()' before interacting."
                )


# Global BrowserService singleton instance
browser_service = BrowserService()
