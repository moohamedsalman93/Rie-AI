import asyncio
from unittest.mock import Mock

import pytest

from app import personal
from app.chroma_store import ChromaStore
from app.scheduler import scheduler_manager


@pytest.fixture
def local(tmp_path, monkeypatch):
    monkeypatch.setattr(personal, "get_db_path", lambda: tmp_path / "settings.db")
    store = ChromaStore.__new__(ChromaStore)
    store._client = None
    store._fallback_path = tmp_path / "facts.sqlite"
    monkeypatch.setattr(personal.memory_store, "_store", store)
    return store


def test_learning_correction_and_deletion(local):
    personal.learn_statement("My name is Ana")
    assert personal.overview()["facts"] == []
    personal.configure(personal.Preferences(learn=True))
    personal.learn_statement("My name is Ana")
    personal.learn_statement("My name is Bea")
    personal.learn_statement("I prefer my secret token")
    facts = personal.overview()["facts"]
    assert len(facts) == 1 and facts[0]["content"] == "My name is Bea"
    personal.correct(facts[0]["key"], personal.Fact(content="Call me Bee"))
    assert personal.overview()["facts"][0]["content"] == "Call me Bee"
    personal.forget(facts[0]["key"])
    assert personal.overview()["facts"] == []


def test_daily_claim(local, monkeypatch):
    add = Mock()
    monkeypatch.setattr(scheduler_manager, "add_task", add)
    monkeypatch.setattr(personal, "create_thread", lambda title: "test")
    asyncio.run(personal.daily_check())
    add.assert_not_called()
    personal.configure(personal.Preferences(daily=True, time="00:00"))
    asyncio.run(personal.daily_check())
    asyncio.run(personal.daily_check())
    add.assert_called_once()
    assert add.call_args.args[1].tzinfo is not None


def test_history_opt_in_and_scope(local):
    with personal.closing(personal.connect()) as db, db:
        db.executescript("""
            CREATE TABLE threads(id TEXT,thread_type TEXT);
            CREATE TABLE messages(id INTEGER PRIMARY KEY,thread_id TEXT,role TEXT,content TEXT,created_at TEXT);
            INSERT INTO threads VALUES('a','main'), ('b','main'), ('c','subagent');
            INSERT INTO messages VALUES
            (1,'a','user','Orchid launch is Friday','2026-01-01'),
            (2,'b','user','Orchid current thread','2026-01-02'),
            (3,'a','assistant','Orchid wrong role','2026-01-03'),
            (4,'c','user','Orchid subagent','2026-01-04'),
            (5,'a','user','Orchid secret','2026-01-05');
        """)
    assert personal.prior_context("Orchid", "b") == []
    personal.configure(personal.Preferences(history=True))
    assert personal.prior_context("Orchid", "b") == ["- Earlier chat (2026-01-01): Orchid launch is Friday"]


def test_scheduled_approval_handoff(monkeypatch):
    from app import scheduler
    status, notify = Mock(), Mock()
    monkeypatch.setattr(scheduler, "update_scheduled_task_status", status)
    monkeypatch.setattr(scheduler, "insert_schedule_notification", notify)
    monkeypatch.setattr(scheduler, "save_message", Mock())
    assert scheduler.hand_off_approval({"__interrupt__": ["review"]}, "task", "thread", "analysis_inform")
    status.assert_called_once_with("task", "awaiting_approval")
    notify.assert_called_once()
    assert not scheduler.hand_off_approval({"messages": []}, "task", "thread", "analysis_inform")
