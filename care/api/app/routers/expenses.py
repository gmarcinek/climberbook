"""Care expenses and expense series (port of app/api/care/expenses and expense-series routes)."""

import json
import logging
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response

from app import updates
from app.auth import CurrentUser
from app.errors import CareError
from app.repositories import expenses as repo

router = APIRouter()
logger = logging.getLogger(__name__)


def _reject_constant(value: str) -> Any:
    raise ValueError(f"Unexpected token {value}")


async def _json_body(request: Request) -> Any:
    """request.json() of the Next handlers: invalid JSON ends in the generic 500 error."""
    text = (await request.body()).decode("utf-8", errors="replace").removeprefix("\ufeff")
    try:
        return json.loads(text, parse_constant=_reject_constant)
    except ValueError as error:
        logger.error("Care expenses API failed: %s", error)
        raise CareError(repo.GENERIC_ERROR, 500) from error


JsonBody = Annotated[Any, Depends(_json_body)]


@contextmanager
def _expense_errors() -> Iterator[None]:
    try:
        yield
    except CareError:
        raise
    except Exception as error:
        logger.exception("Care expenses API failed")
        raise CareError(repo.GENERIC_ERROR, 500) from error


def _param(request: Request, key: str) -> str | None:
    """URLSearchParams.get: the first value or null."""
    values = request.query_params.getlist(key)
    return values[0] if values else None


def _changed(user_id: str) -> None:
    updates.publish(user_id, {"kind": "expenses"})


@router.get("/api/care/expenses")
def list_expenses(user_id: CurrentUser, request: Request):
    with _expense_errors():
        expenses = repo.list_care_expenses(
            user_id,
            group_id=_param(request, "groupId"),
            photo_id=_param(request, "photoId"),
            start=_param(request, "start"),
            end=_param(request, "end"),
        )
    return {"expenses": expenses}


@router.post("/api/care/expenses")
def create_expense(user_id: CurrentUser, body: JsonBody):
    with _expense_errors():
        expense = repo.create_care_expense(user_id, body)
    _changed(user_id)
    return JSONResponse({"expense": expense}, status_code=201)


# Body: { groupId | photoId, expenses: [...] } — replaces the expense list of one event or one
# photo (used by the event and photo forms). Declared before /{expense_id}.
@router.put("/api/care/expenses/sync")
def sync_expenses(user_id: CurrentUser, body: JsonBody):
    with _expense_errors():
        expenses = repo.sync_care_expenses(user_id, body)
    _changed(user_id)
    return {"expenses": expenses}


@router.put("/api/care/expenses/{expense_id}")
def update_expense(user_id: CurrentUser, expense_id: str, body: JsonBody):
    with _expense_errors():
        expense = repo.update_care_expense(user_id, expense_id, body)
    _changed(user_id)
    return {"expense": expense}


@router.delete("/api/care/expenses/{expense_id}")
def delete_expense(user_id: CurrentUser, expense_id: str, request: Request):
    with _expense_errors():
        repo.delete_care_expense(user_id, expense_id, _param(request, "code"))
    _changed(user_id)
    return Response(status_code=204)


@router.get("/api/care/expense-series")
def list_series(user_id: CurrentUser):
    with _expense_errors():
        series = repo.list_care_expense_series(user_id)
    return {"series": series}


@router.post("/api/care/expense-series")
def create_series(user_id: CurrentUser, body: JsonBody):
    with _expense_errors():
        series = repo.create_care_expense_series(user_id, body)
    _changed(user_id)
    return JSONResponse({"series": series}, status_code=201)


@router.put("/api/care/expense-series/{series_id}")
def update_series(user_id: CurrentUser, series_id: str, body: JsonBody):
    with _expense_errors():
        series = repo.update_care_expense_series(user_id, series_id, body)
    _changed(user_id)
    return {"series": series}


@router.delete("/api/care/expense-series/{series_id}")
def delete_series(user_id: CurrentUser, series_id: str):
    with _expense_errors():
        repo.delete_care_expense_series(user_id, series_id)
    _changed(user_id)
    return Response(status_code=204)
