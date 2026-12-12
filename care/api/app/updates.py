"""In-process broadcast of calendar data changes, pushed to clients over SSE.

Channels are keyed per user. Route handlers run in a thread pool, so publishing hands the update to
each subscriber's event loop thread-safely. A multi-instance deployment would swap this for
Postgres LISTEN/NOTIFY without changing the clients.
"""

import asyncio
import re
import threading
from collections.abc import Callable
from typing import Any

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

_lock = threading.Lock()
_channels: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Queue]]] = {}


def subscribe(user_id: str) -> tuple[asyncio.Queue, Callable[[], None]]:
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()
    entry = (loop, queue)
    with _lock:
        _channels.setdefault(user_id, set()).add(entry)

    def unsubscribe() -> None:
        with _lock:
            listeners = _channels.get(user_id)
            if listeners is not None:
                listeners.discard(entry)
                if not listeners:
                    _channels.pop(user_id, None)

    return queue, unsubscribe


def publish(user_id: str, update: dict[str, Any]) -> None:
    """update: {"kind": "events" | "expenses", "start"?: YYYY-MM-DD, "end"?: YYYY-MM-DD}"""
    with _lock:
        listeners = list(_channels.get(user_id, ()))
    for loop, queue in listeners:
        try:
            loop.call_soon_threadsafe(queue.put_nowait, update)
        except RuntimeError:
            # A closed stream must not fail the mutation that triggered it.
            pass


def date_bounds(dates: list[Any] | None) -> dict[str, str]:
    valid = [d for d in (dates or []) if isinstance(d, str) and _DATE.match(d)]
    if not valid:
        return {}
    return {"start": min(valid), "end": max(valid)}


def publish_events_changed(user_id: str, events: list[Any] | None) -> None:
    dates = [event.get("date") for event in (events or []) if isinstance(event, dict)]
    publish(user_id, {"kind": "events", **date_bounds(dates)})
