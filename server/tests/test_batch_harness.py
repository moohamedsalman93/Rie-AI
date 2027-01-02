import asyncio
import json
from unittest.mock import patch

import pytest

from app.batched_executor import build_batch_tool
from app.error_classifier import failure_detail


@pytest.fixture(autouse=True)
def isolate_batch():
    with patch("app.batched_executor.trajectory_store.record_event"), patch(
        "app.batched_executor.hitl_manager.is_approval_required", return_value=None
    ):
        yield


def test_batch_uses_its_own_late_bound_tools():
    registry = {}
    first = build_batch_tool(registry)
    registry["read"] = lambda: "first"
    second = build_batch_tool({"read": lambda: "second"})
    for batch, expected in [(first, "first"), (second, "second")]:
        result = json.loads(asyncio.run(batch.ainvoke({
            "steps": [{"step_id": "one", "tool_name": "read"}]
        })))
        assert result["plan_id"]
        assert result["overall_status"] == "completed"
        assert result["step_results"][0]["output"] == expected


@pytest.mark.parametrize("bad_tool", ["missing", "broken"])
@pytest.mark.parametrize("stop", [True, False])
def test_batch_reports_failure_even_when_continuing(bad_tool, stop):
    batch = build_batch_tool({"broken": lambda: {"error": "invalid input"}, "read": lambda: "ok"})
    raw = asyncio.run(batch.ainvoke({
        "plan_id": "check",
        "stop_on_error": stop,
        "steps": [
            {"step_id": "one", "tool_name": bad_tool},
            {"step_id": "two", "tool_name": "read"},
        ],
    }))
    result = json.loads(raw)
    assert result["plan_id"] == "check"
    assert result["overall_status"] == "failed"
    assert result["completed_steps"] == (0 if stop else 1)
    assert failure_detail(raw).startswith("Step one failed")
