import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock

import camoufox
import pytest
from camoufox import addons

from app import database
from app.browser import runtime_manager
from app.browser.profile_manager import BrowserProfileManager
from app.browser.providers import camofox


@pytest.fixture
def browser_launch(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "get_db_path", lambda: tmp_path / "settings.db")
    monkeypatch.setattr(addons, "ADDONS_DIR", tmp_path / "addons")
    monkeypatch.setattr(camofox, "profile_manager", BrowserProfileManager(tmp_path / "profiles"))
    monkeypatch.setattr(camofox, "_is_proactor_loop", lambda: True)

    context = SimpleNamespace(pages=[SimpleNamespace(url="about:blank")])
    context_manager = MagicMock()
    context_manager.__aenter__.return_value = context
    launcher = Mock(return_value=context_manager)
    monkeypatch.setattr(camoufox, "AsyncCamoufox", launcher)
    return camofox.CamoFoxProvider, launcher


@pytest.mark.parametrize(
    ("cached", "excluded"), [(False, False), (True, False), (True, True)]
)
def test_bundled_camoufox_starts_with_local_files(browser_launch, tmp_path, monkeypatch, cached, excluded):
    executable = tmp_path / "camoufox.exe"
    executable.touch()
    executable.with_name("application.ini").write_text("[App]\nVersion=152.0.4-beta.28\n", encoding="utf-8")
    monkeypatch.setattr(runtime_manager, "get_bundled_camoufox_executable", lambda: executable)

    ublock = tmp_path / "addons" / addons.DefaultAddons.UBO.name
    if cached:
        ublock.mkdir(parents=True)
        (ublock / "manifest.json").write_text("{}", encoding="utf-8")

    provider_type, launcher = browser_launch
    custom_addon = str(tmp_path / "custom-addon")
    provided_exclusions = [addons.DefaultAddons.UBO] if excluded else []
    provider = provider_type(addons=[custom_addon], exclude_addons=provided_exclusions)
    asyncio.run(provider.create_session(headless=True))

    options = launcher.call_args.kwargs
    assert options["executable_path"] == str(executable)
    assert options["ff_version"] == 152
    assert addons.DefaultAddons.UBO in options["exclude_addons"]
    assert options["addons"][0] == custom_addon
    assert (str(ublock) in options["addons"]) == (cached and not excluded)


def test_camoufox_honors_explicit_executable_and_version(browser_launch, tmp_path, monkeypatch):
    provider_type, launcher = browser_launch
    find_bundled = Mock(side_effect=AssertionError("Explicit executable should take precedence"))
    monkeypatch.setattr(runtime_manager, "get_bundled_camoufox_executable", find_bundled)
    executable = tmp_path / "custom.exe"
    executable.touch()
    provider = provider_type(executable_path=executable, ff_version=148)
    asyncio.run(provider.create_session(headless=True))

    options = launcher.call_args.kwargs
    assert options["executable_path"] == str(executable)
    assert options["ff_version"] == 148
