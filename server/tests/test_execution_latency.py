import asyncio
import json
import threading
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from langchain_core.messages import AIMessage
from app.agent import TaskExecutionAccountingMiddleware
from app.batched_executor import BatchedExecutor, BatchedPlanInput
from app.error_classifier import classify_tool_error


@pytest.mark.parametrize("output", [
    "Set timeout to 30 seconds", "Search result 503", "id 14294",
    '{"status":"ok","message":"connection refused"}',
    '{"results":[{"content":"HTTP 429"}]}',
])
def test_successful_output_is_not_retried(output):
    assert not classify_tool_error("internet_search", output=output).retry_recommended


def test_explicit_errors():
    assert classify_tool_error("internet_search", output='{"error":"HTTP 429"}').retry_recommended
    assert classify_tool_error("internet_search", error=TimeoutError()).retry_recommended
    assert not classify_tool_error("internet_search", output="Error: id 15034").retry_recommended
    for name in ("run_terminal_command", "execute_batched_plan"):
        assert not classify_tool_error(name, error=TimeoutError()).retry_recommended


timeout = json.dumps(dict(status="error", returncode=-1, stderr="Command timed out after 90s"))


def test_terminal_timeout_returns_once():
    handler = AsyncMock(return_value=timeout)
    request = SimpleNamespace(tool_call={"name": "run_terminal_command", "args": {}})
    with patch("app.agent.trajectory_store.record_event") as record, patch(
        "app.agent.hitl_manager.is_approval_required", return_value=None
    ), patch("asyncio.sleep", new_callable=AsyncMock) as sleep:
        result = asyncio.run(TaskExecutionAccountingMiddleware().awrap_tool_call(request, handler))
    assert result == timeout
    handler.assert_awaited_once()
    sleep.assert_not_awaited()
    assert [call.args[0].event_type for call in record.call_args_list] == ["tool.started", "tool.failed"]


def test_batch_stops_without_replaying_terminal():
    calls = []
    def terminal():
        calls.append(threading.get_ident())
        return timeout
    executor = BatchedExecutor({"run_terminal_command": terminal})
    plan = BatchedPlanInput(steps=[dict(step_id=str(i), tool_name="run_terminal_command") for i in range(2)])
    with patch("app.batched_executor.trajectory_store.record_event"), patch(
        "app.batched_executor.hitl_manager.is_approval_required", return_value=None
    ):
        result = asyncio.run(executor.execute_plan(plan))
    assert result["overall_status"] == "failed"
    assert len(calls) == 1 and calls[0] != threading.get_ident()


def test_model_tool_dispatch_is_not_task_completion():
    msg = AIMessage(content="", tool_calls=[dict(name="lookup", args={}, id="a")])
    handler = AsyncMock(return_value=SimpleNamespace(result=[msg]))
    with patch("app.agent.trajectory_store.record_event") as record:
        asyncio.run(TaskExecutionAccountingMiddleware().awrap_model_call(SimpleNamespace(model="test"), handler))
    events = [call.args[0] for call in record.call_args_list]
    assert events[-1].event_type == "model.completed"
    assert events[-1].metadata["tool_calls_count"] == 1


def test_grace_call_cannot_dispatch_more_tools_or_repeat():
    middleware = TaskExecutionAccountingMiddleware(max_steps=0)
    request = SimpleNamespace(model="test", system_message=None, override=lambda **kw: SimpleNamespace(**kw))
    msg = AIMessage(content="", tool_calls=[dict(name="lookup", args={}, id="a")])
    handler = AsyncMock(return_value=SimpleNamespace(result=[msg]))
    with patch("app.agent.trajectory_store.record_event"):
        for _ in range(2):
            result = asyncio.run(middleware.awrap_model_call(request, handler))
            assert not result.result[0].tool_calls
            assert "step limit" in result.result[0].content
    handler.assert_awaited_once()
    assert handler.await_args.args[0].tools == []
