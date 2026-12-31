"""Local personal memory controls and opt-in recurring assistant routine."""
import hashlib
import logging
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.database import get_db_path, create_thread
from app.memory import memory_store

router = APIRouter(prefix="/personal")
NS = ("users", "default_user")
logger = logging.getLogger(__name__)


class Preferences(BaseModel):
    learn: bool = False
    history: bool = False
    daily: bool = False
    time: str = Field(default="09:00", pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    task: str = Field(default="Review my upcoming reminders and priorities and suggest my next steps.", min_length=1, max_length=1200)


class Fact(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    category: str = Field(default="general", min_length=1, max_length=64)


def connect():
    db = sqlite3.connect(get_db_path())
    db.execute("CREATE TABLE IF NOT EXISTS assistant_preferences (id INTEGER PRIMARY KEY, settings TEXT, last_day TEXT)")
    return db


def preferences():
    with closing(connect()) as db:
        row = db.execute("SELECT settings FROM assistant_preferences WHERE id=1").fetchone()
    return Preferences.model_validate_json(row[0]) if row else Preferences()


@router.get("")
def overview():
    store = memory_store.get_store_sync()
    return {"settings": preferences(), "facts": store.entries(NS)}


@router.put("/settings")
def configure(options: Preferences):
    if not options.task.strip():
        raise HTTPException(422, "Enter a daily task")
    with closing(connect()) as db, db:
        db.execute("INSERT INTO assistant_preferences(id,settings) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings", (options.model_dump_json(),))
    return options


@router.put("/facts/{key}")
def correct(key: str, fact: Fact):
    store = memory_store.get_store_sync()
    if not fact.content.strip() or not fact.category.strip():
        raise HTTPException(422, "Empty memory")
    if not store.get(NS, key):
        raise HTTPException(404, "Memory no longer exists")
    store.put(NS, key, fact.model_dump())
    return {"ok": True}


@router.delete("/facts/{key}")
def forget(key: str):
    if not memory_store.get_store_sync().delete(NS, key):
        raise HTTPException(409, "Could not delete memory")
    return {"ok": True}


def profile_slot(text):
    for key, pattern in (
        ("name", r"(?:my name is|call me) [\w '-]{1,60}"),
        ("city", r"i live in [\w ,'-]{1,80}"),
        ("timezone", r"my time ?zone is [\w /+:-]{1,40}"),
        ("favorite", r"my favou?rite ([\w -]{1,32}?) is [^.!?\n]{1,80}"),
        ("preference", r"i prefer [^.!?\n]{1,140}"),
    ):
        match = re.fullmatch(pattern, text.strip().rstrip("."), re.I)
        if match:
            if key == "favorite":
                return key + "-" + match.group(1).casefold()
            if key == "preference":
                return hashlib.sha256(text.casefold().encode()).hexdigest()
            return key
    return None


def learn_statement(text):
    try:
        if not text or len(text) > 180 or re.search(r"password|secret|token|api.?key|credit card|\d{6}|do not|don't|forget", text, re.I):
            return
        slot = profile_slot(text)
        if slot and preferences().learn:
            memory_store.get_store_sync().put(NS, "profile-" + slot, {"content": text.strip(), "category": "preferences" if slot not in ("name", "city", "timezone") else "identity"})
    except Exception:
        logger.exception("Could not update personal profile")


async def daily_check():
    """Claim once per local day, including after an app restart."""
    from app.scheduler import scheduler_manager
    now = datetime.now().astimezone()
    day = now.date().isoformat()
    with closing(connect()) as db, db:
        row = db.execute("SELECT settings FROM assistant_preferences WHERE id=1 AND last_day IS NOT ?", (day,)).fetchone()
        if not row:
            return
        options = Preferences.model_validate_json(row[0])
        if not options.daily or now.strftime("%H:%M") < options.time:
            return
        if not db.execute("UPDATE assistant_preferences SET last_day=? WHERE id=1 AND last_day IS NOT ? AND settings=?", (day, day, row[0])).rowcount:
            return
    try:
        thread = create_thread("Daily assistant · " + day)
        scheduler_manager.add_task(options.task, datetime.now().astimezone() + timedelta(seconds=3), thread,
                                   intent="analysis_inform", title="Daily assistant")
    except Exception:
        with closing(connect()) as db, db:
            db.execute("UPDATE assistant_preferences SET last_day=NULL WHERE id=1 AND last_day=?", (day,))
        raise


def prior_context(query, thread_id):
    """Rank a bounded set of earlier local user messages without duplicating history."""
    if not thread_id or not preferences().history:
        return []
    ignored = set("about after again before could does from have into last please remember said tell that them there these this what when where which with would your".split())
    def terms(value):
        return set(re.findall(r"\w{4,}", value.casefold())) - ignored

    keywords = terms(query)
    if not keywords:
        return []
    with closing(connect()) as db:
        rows = db.execute("""
            SELECT m.content, m.created_at FROM messages m JOIN threads t ON t.id=m.thread_id
            WHERE m.role='user' AND m.thread_id<>? AND t.thread_type='main'
              AND length(m.content) BETWEEN 8 AND 500 AND m.content NOT LIKE '[Scheduled%'
            ORDER BY m.id DESC LIMIT 300
        """, (thread_id,)).fetchall()
    matches = {}
    for text, date in rows:
        if re.search(r"password|secret|token|api.?key|credit card|\d{6}|forget|don't remember", text, re.I):
            continue
        overlap = len(terms(text) & keywords)
        if overlap and text not in matches:
            matches[text] = (overlap, date)
    ranked = sorted(matches, key=matches.get, reverse=True)
    return [f"- Earlier chat ({matches[text][1][:10]}): {text}" for text in ranked[:3]]
