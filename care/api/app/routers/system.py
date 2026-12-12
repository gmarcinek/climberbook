import asyncio
import json
from datetime import UTC, datetime

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from app import updates
from app.auth import CurrentUser
from app.db import query_one
from app.serialize import iso_timestamp

router = APIRouter()

# Azure drops idle connections after ~4 minutes.
PING_INTERVAL_SECONDS = 25


@router.get("/api/health")
def health():
    return {"status": "ok", "timestamp": iso_timestamp(datetime.now(UTC))}


@router.get("/api/db/health")
def db_health():
    query_one("select 1")
    return {"status": "ok", "database": "ok", "timestamp": iso_timestamp(datetime.now(UTC))}


@router.get("/api/care/updates")
async def care_updates(request: Request, user_id: CurrentUser):
    """SSE stream with calendar change notifications for the signed-in user."""
    queue, unsubscribe = updates.subscribe(user_id)

    async def stream():
        try:
            yield ": connected\n\n"
            while not await request.is_disconnected():
                try:
                    update = await asyncio.wait_for(queue.get(), PING_INTERVAL_SECONDS)
                    yield f"data: {json.dumps(update, separators=(',', ':'))}\n\n"
                except TimeoutError:
                    yield ": ping\n\n"
        finally:
            unsubscribe()

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "Connection": "keep-alive"},
    )
