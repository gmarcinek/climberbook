"""Care photos API (port of app/api/care/photos/**/route.ts)."""

import json
import logging
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from starlette.datastructures import UploadFile

from app.auth import CurrentUser
from app.errors import CareError
from app.repositories import photos as repo

router = APIRouter()
logger = logging.getLogger(__name__)

IMAGE_HEADERS = {
    "Cache-Control": "private, max-age=86400, immutable",
    "X-Content-Type-Options": "nosniff",
}
_FORM_TYPES = ("multipart/form-data", "application/x-www-form-urlencoded")


def _failed(error: Exception) -> JSONResponse:
    """carePhotoErrorResponse: unexpected errors become a generic 500."""
    logger.error("Care photos API failed", exc_info=error)
    return JSONResponse({"error": repo.GENERIC_ERROR}, status_code=500)


async def _run(function: Callable[[], Any]) -> Any:
    try:
        return await run_in_threadpool(function)
    except CareError:
        raise
    except Exception as error:
        return _failed(error)


def _reject_constant(_name: str) -> None:
    raise ValueError("not JSON")


async def _json_body(request: Request) -> Any:
    """request.json(): invalid JSON (including an empty body) is an unexpected error."""
    return json.loads(await request.body(), parse_constant=_reject_constant)


def _first(request: Request, name: str) -> str | None:
    """URLSearchParams.get returns the first value."""
    values = request.query_params.getlist(name)
    return values[0] if values else None


def _form_value(value: Any) -> Any:
    """FormData values: strings stay strings, uploaded files are opaque (not strings)."""
    return value if isinstance(value, str) else object()


@router.get("/api/care/photos/consent")
async def get_consent(user_id: CurrentUser):
    accepted = await _run(lambda: repo.has_photo_consent(user_id))
    if isinstance(accepted, Response):
        return accepted
    return {"accepted": accepted, "termsVersion": repo.PHOTO_TERMS_VERSION}


@router.post("/api/care/photos/consent")
async def accept_consent(request: Request, user_id: CurrentUser):
    try:
        body = await _json_body(request)
    except Exception as error:
        return _failed(error)
    if body is None:
        return _failed(TypeError("Cannot read properties of null (reading 'termsVersion')"))
    terms_version = body.get("termsVersion") if isinstance(body, dict) else None
    result = await _run(lambda: repo.accept_photo_terms(user_id, terms_version))
    if isinstance(result, Response):
        return result
    return {"accepted": True, "termsVersion": repo.PHOTO_TERMS_VERSION}


@router.get("/api/care/photos")
async def list_photos(request: Request, user_id: CurrentUser, background: BackgroundTasks):
    photos = await _run(
        lambda: repo.list_care_photos(
            user_id,
            status=_first(request, "status"),
            group_id=_first(request, "groupId"),
            start=_first(request, "start"),
            end=_first(request, "end"),
        )
    )
    if isinstance(photos, Response):
        return photos
    background.add_task(repo.backfill_places, user_id)
    return JSONResponse({"photos": photos})


# multipart/form-data: files[] plus optional groupId, description, proof and takenDates[] and
# metadata[] (one per file).
@router.post("/api/care/photos")
async def upload_photos(request: Request, user_id: CurrentUser):
    try:
        content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if content_type not in _FORM_TYPES:
            raise TypeError("Content-Type was not one of multipart/form-data or urlencoded.")
        form = await request.form(max_files=1000, max_fields=1000)
        files = [item for item in form.getlist("files") if isinstance(item, UploadFile)]
        contents = [await item.read() for item in files]
        group_id = form.get("groupId")
        description = form.get("description")
        taken_dates = [_form_value(item) for item in form.getlist("takenDates")]
        metadata = [_form_value(item) for item in form.getlist("metadata")]
        proof = form.get("proof") == "1"
    except Exception as error:
        return _failed(error)

    photos = await _run(
        lambda: repo.upload_care_photos(
            user_id,
            contents,
            group_id=None if group_id is None else _form_value(group_id),
            description=None if description is None else _form_value(description),
            taken_dates=taken_dates,
            metadata=metadata,
            proof=proof,
        )
    )
    if isinstance(photos, Response):
        return photos
    return JSONResponse({"photos": photos}, status_code=201)


# Bulk update, e.g. confirming every photo from the waiting room at once.
@router.patch("/api/care/photos")
async def update_photos(request: Request, user_id: CurrentUser):
    try:
        body = await _json_body(request)
    except Exception as error:
        return _failed(error)
    if body is None:
        return _failed(TypeError("Cannot read properties of null (reading 'ids')"))
    ids: list[str] = []
    changes: Any = {}
    if isinstance(body, dict):
        raw_ids = body.get("ids")
        if isinstance(raw_ids, list):
            ids = [item for item in raw_ids if isinstance(item, str)]
        changes = {key: value for key, value in body.items() if key != "ids"}
    photos = await _run(lambda: repo.update_care_photos(user_id, ids, changes))
    if isinstance(photos, Response):
        return photos
    return JSONResponse({"photos": photos})


@router.get("/api/care/photos/{photo_id}")
async def get_photo_image(photo_id: str, user_id: CurrentUser):
    image = await _run(lambda: repo.get_care_photo_image(user_id, photo_id))
    if isinstance(image, Response):
        return image
    if image is None:
        return Response(status_code=404)
    return Response(content=image, media_type="image/jpeg", headers=IMAGE_HEADERS)


@router.patch("/api/care/photos/{photo_id}")
async def update_photo(request: Request, photo_id: str, user_id: CurrentUser):
    if photo_id == "consent":
        return Response(status_code=405, headers={"Allow": "GET, POST"})
    try:
        body = await _json_body(request)
    except Exception as error:
        return _failed(error)
    photos = await _run(lambda: repo.update_care_photos(user_id, [photo_id], body))
    if isinstance(photos, Response):
        return photos
    if not photos:
        return Response(status_code=404)
    return JSONResponse({"photo": photos[0]})


@router.delete("/api/care/photos/{photo_id}")
async def delete_photo(photo_id: str, user_id: CurrentUser):
    if photo_id == "consent":
        return Response(status_code=405, headers={"Allow": "GET, POST"})
    result = await _run(lambda: repo.delete_care_photo(user_id, photo_id))
    if isinstance(result, Response):
        return result
    return Response(status_code=204)
