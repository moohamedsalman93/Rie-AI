from unittest.mock import patch
from types import SimpleNamespace

from app.agent import AgentManager, TaskExecutionAccountingMiddleware


def test_new_run_resets_only_its_thread():
    budget = TaskExecutionAccountingMiddleware()
    old = budget.get_or_create_context("a")
    old.step_number = 15
    other = budget.get_or_create_context("b")
    with patch("langgraph.config.get_config", return_value={"configurable": {"thread_id": "a"}}):
        budget.before_agent({}, None)
    current = budget.get_or_create_context("a")
    assert current.step_number == 0
    assert current.task_id != old.task_id
    assert budget.get_or_create_context("b") is other


def test_model_profile_precedes_family_default():
    model = SimpleNamespace(profile={"max_input_tokens": 8192})
    manager = SimpleNamespace(_resolve_provider=lambda: "rie")
    assert AgentManager.get_model_context_window(manager, model) == 8192
