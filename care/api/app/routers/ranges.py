"""Care event ranges, timeline start, care plan and wards.

Port of app/api/care/{events,ranges,timeline-start} and app/api/alternating-care/{plan,wards}.
"""

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from app import updates
from app.auth import CurrentUser
from app.errors import CareError
from app.repositories import ranges, ranges_people
from app.repositories.ranges import CareEventValidationError
from app.repositories.ranges_js import MISSING, get, parse_request_json

router = APIRouter()
logger = logging.getLogger(__name__)


async def _raw_body(request: Request) -> bytes:
    return await request.body()


RawBody = Annotated[bytes, Depends(_raw_body)]


def _param(request: Request, key: str) -> str | None:
    """URLSearchParams.get: the first value, an empty string when present without a value."""
    values = request.query_params.getlist(key)
    return values[0] if values else None


@contextmanager
def _handled(failure_message: str, log_message: str) -> Iterator[None]:
    """Validation errors become 400, anything else the route's generic 500 (like the TS catch)."""
    try:
        yield
    except CareEventValidationError as error:
        raise CareError(error.message, 400) from error
    except CareError:
        raise
    except Exception as error:
        logger.exception(log_message)
        raise CareError(failure_message, 500) from error


def _date_bounds_of(payload: Any, key: str) -> dict[str, str]:
    """dateBounds(payload?.[key]); a non-array value throws on `.filter` like in TypeScript."""
    values = get(payload, key) if payload is not None else None
    if values is None or values is MISSING:
        return {}
    if not isinstance(values, list):
        raise TypeError(f"{key}.filter is not a function")
    return updates.date_bounds(values)


# --- /api/care/events (legacy, no update notifications) ---

EVENTS_FAILED = "Nie udało się przetworzyć wydarzeń kalendarza."
RANGES_FAILED = "Nie udało się przetworzyć zakresów kalendarza."
TOGGLE_FAILED = "Nie udało się zaktualizować zakresu."
ID_AND_DATE_REQUIRED = "ID i data wydarzenia są wymagane."


@router.get("/api/care/events")
def list_events(request: Request, user_id: CurrentUser):
    with _handled(EVENTS_FAILED, "Care events API failed"):
        events = ranges.list_care_events(
            user_id, _param(request, "groupId"), _param(request, "type")
        )
    return {"events": events}


@router.post("/api/care/events")
def create_events(user_id: CurrentUser, raw: RawBody):
    with _handled(EVENTS_FAILED, "Care events API failed"):
        events = ranges.create_care_events_from_projection(user_id, parse_request_json(raw))
    return JSONResponse({"events": events}, status_code=201)


@router.delete("/api/care/events")
def delete_event(request: Request, user_id: CurrentUser):
    event_id, day = _param(request, "id"), _param(request, "date")
    if not event_id or not day:
        raise CareError(ID_AND_DATE_REQUIRED, 400)
    with _handled(EVENTS_FAILED, "Care events API failed"):
        ranges.delete_projected_care_event(user_id, event_id, day)
        events = ranges.list_care_events(user_id)
    return {"events": events}


@router.post("/api/care/events/toggle")
def toggle_events(user_id: CurrentUser, raw: RawBody):
    with _handled(TOGGLE_FAILED, "Care event toggle failed"):
        events = ranges.toggle_care_event_dates(user_id, parse_request_json(raw))
    return {"events": events}


# --- /api/care/ranges ---


@router.get("/api/care/ranges")
def list_ranges(request: Request, user_id: CurrentUser):
    with _handled(RANGES_FAILED, "Care ranges API failed"):
        events = ranges.list_care_events(
            user_id,
            _param(request, "groupId"),
            _param(request, "type"),
            _param(request, "start"),
            _param(request, "end"),
        )
    return {"events": events}


@router.post("/api/care/ranges")
def create_ranges(user_id: CurrentUser, raw: RawBody):
    with _handled(RANGES_FAILED, "Care ranges API failed"):
        payload = parse_request_json(raw)
        events = ranges.create_care_events_from_projection(user_id, payload)
        updates.publish_events_changed(user_id, get(payload, "events"))
    return JSONResponse({"events": events}, status_code=201)


@router.delete("/api/care/ranges")
def delete_range_day(request: Request, user_id: CurrentUser):
    event_id, day = _param(request, "id"), _param(request, "date")
    if not event_id or not day:
        raise CareError(ID_AND_DATE_REQUIRED, 400)
    with _handled(RANGES_FAILED, "Care ranges API failed"):
        ranges.delete_projected_care_event(user_id, event_id, day)
        updates.publish(user_id, {"kind": "events", "start": day, "end": day})
        events = ranges.list_care_events(user_id)
    return {"events": events}


@router.post("/api/care/ranges/assign")
def assign_ranges(user_id: CurrentUser, raw: RawBody):
    with _handled("Nie udało się zapisać opieki.", "Care range assign failed"):
        payload = parse_request_json(raw)
        events = ranges.assign_care_dates(user_id, payload)
        updates.publish(user_id, {"kind": "events", **_date_bounds_of(payload, "dates")})
    return {"events": events}


@router.post("/api/care/ranges/clear")
def clear_ranges(user_id: CurrentUser, raw: RawBody):
    with _handled("Nie udało się usunąć opieki.", "Care range clear failed"):
        payload = parse_request_json(raw)
        result = ranges.clear_care_range(user_id, payload)
        fields = payload if isinstance(payload, dict) else {}
        bounds = updates.date_bounds([fields.get("start"), fields.get("end")])
        updates.publish(user_id, {"kind": "events", **bounds})
    return result


@router.post("/api/care/ranges/toggle")
def toggle_ranges(user_id: CurrentUser, raw: RawBody):
    with _handled(TOGGLE_FAILED, "Care range toggle failed"):
        payload = parse_request_json(raw)
        events = ranges.toggle_care_event_dates(user_id, payload)
        updates.publish(user_id, {"kind": "events", **_date_bounds_of(payload, "dates")})
    return {"events": events}


# --- /api/care/timeline-start ---


@router.get("/api/care/timeline-start")
def timeline_start(user_id: CurrentUser):
    """Oldest date with any care range or confirmed photo; lets the timeline stop paging."""
    with _handled("Nie udało się odczytać historii.", "Care timeline start failed"):
        earliest = ranges.timeline_start(user_id)
    return {"earliest": earliest}


# --- /api/alternating-care/plan (errors other than validation are unhandled, as in TS) ---


@router.get("/api/alternating-care/plan")
def get_plan(user_id: CurrentUser):
    return {"plan": ranges_people.get_plan(user_id)}


@router.put("/api/alternating-care/plan")
def put_plan(user_id: CurrentUser, raw: RawBody):
    body = parse_request_json(raw)
    try:
        ranges_people.save_plan(user_id, body)
    except (ranges_people.PlanValidationError, CareEventValidationError) as error:
        raise CareError(error.message, 400) from error
    return {"ok": True}


# --- /api/alternating-care/wards ---


@router.get("/api/alternating-care/wards")
def list_wards(user_id: CurrentUser):
    return {"wards": ranges_people.list_wards(user_id)}


@router.put("/api/alternating-care/wards")
def put_ward(user_id: CurrentUser, raw: RawBody):
    body = parse_request_json(raw)
    try:
        ward = ranges_people.save_ward(user_id, body)
    except ranges_people.PlanValidationError as error:
        raise CareError(error.message, 400) from error
    except ranges_people.WardNotFoundError as error:
        raise CareError("Nie znaleziono podopiecznego.", 404) from error
    return {"ward": ward}


@router.delete("/api/alternating-care/wards")
def delete_ward(request: Request, user_id: CurrentUser):
    ward_id = _param(request, "id")
    if not ward_id or not ranges_people.WARD_UUID.fullmatch(ward_id):
        raise CareError("Brak identyfikatora podopiecznego.", 400)
    ranges_people.delete_ward(user_id, ward_id)
    return {"ok": True}
