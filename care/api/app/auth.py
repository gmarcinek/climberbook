"""Authentication: Microsoft Entra External ID (OIDC code flow) as a backend-for-frontend.

The browser only holds a signed, httpOnly session cookie with the care user id; tokens never reach
JavaScript. In "dev" mode the user id comes from the X-Care-User-Id header or CARE_DEV_USER_ID.
"""

import re
import uuid
from typing import Annotated
from urllib.parse import urlencode

from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import RedirectResponse

from app.config import get_settings
from app.db import query_one
from app.errors import CareError

router = APIRouter()

_UUID = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I
)
_oauth: OAuth | None = None


def _client():
    global _oauth
    settings = get_settings()
    if not (
        settings.entra_care_openid_configuration_url
        and settings.entra_care_client_id
        and settings.entra_care_client_secret
    ):
        raise CareError("Logowanie Entra nie jest skonfigurowane.", 503)
    if _oauth is None:
        _oauth = OAuth()
        _oauth.register(
            name="entra",
            server_metadata_url=settings.entra_care_openid_configuration_url,
            client_id=settings.entra_care_client_id,
            client_secret=settings.entra_care_client_secret,
            client_kwargs={"scope": "openid profile email offline_access"},
        )
    return _oauth.entra


def _safe_return_to(value: str | None) -> str:
    # Only same-site paths, never protocol-relative or absolute URLs.
    if value and value.startswith("/") and not value.startswith("//"):
        return value
    return "/"


def resolve_entra_user(oid: str, email: str | None, display_name: str | None) -> str | None:
    """Maps an Entra account to care.users by its immutable oid.

    The first sign-in links an existing account with the same e-mail once; afterwards only the oid
    counts, so a changed e-mail cannot take over another account.
    """
    row = query_one("select id from care.users where entra_oid = %s", [oid])
    if row:
        return str(row["id"])
    if email:
        row = query_one(
            """
            update care.users set entra_oid = %s, updated_at = now()
            where lower(email) = lower(%s) and entra_oid is null
            returning id
            """,
            [oid, email],
        )
        if row:
            return str(row["id"])
    if email and get_settings().care_allow_signup:
        row = query_one(
            """
            insert into care.users (id, email, display_name, entra_oid)
            values (%s, %s, %s, %s)
            returning id
            """,
            [str(uuid.uuid4()), email.strip().lower(), (display_name or "").strip(), oid],
        )
        return str(row["id"]) if row else None
    return None


@router.get("/auth/login")
async def login(request: Request, returnTo: str | None = None):
    settings = get_settings()
    request.session["return_to"] = _safe_return_to(returnTo)
    redirect_uri = f"{settings.care_public_url.rstrip('/')}/auth/callback"
    return await _client().authorize_redirect(request, redirect_uri)


@router.get("/auth/callback")
async def callback(request: Request):
    token = await _client().authorize_access_token(request)
    claims = token.get("userinfo") or {}
    oid = claims.get("oid") or claims.get("sub")
    if not oid:
        raise CareError("Token Entra nie zawiera identyfikatora użytkownika.", 401)
    email = claims.get("email") or claims.get("preferred_username")
    user_id = await run_in_threadpool(resolve_entra_user, oid, email, claims.get("name"))
    return_to = _safe_return_to(request.session.pop("return_to", None))
    request.session.clear()
    if not user_id:
        return RedirectResponse("/login?error=not-invited", status_code=302)
    request.session["uid"] = user_id
    return RedirectResponse(return_to, status_code=302)


@router.get("/auth/logout")
async def logout(request: Request):
    request.session.clear()
    settings = get_settings()
    target = f"{settings.care_public_url.rstrip('/')}/login"
    if settings.care_auth_mode == "oidc":
        metadata = await _client().load_server_metadata()
        end_session = metadata.get("end_session_endpoint")
        if end_session:
            target = f"{end_session}?{urlencode({'post_logout_redirect_uri': target})}"
    return RedirectResponse(target, status_code=302)


def _require_existing_user(user_id: str) -> str:
    if not _UUID.match(user_id) or not query_one(
        "select 1 from care.users where id = %s", [user_id]
    ):
        raise CareError("Sesja użytkownika jest nieprawidłowa.", 401)
    return user_id


async def current_user_id(
    request: Request,
    x_care_user_id: Annotated[str | None, Header()] = None,
) -> str:
    settings = get_settings()
    if settings.care_auth_mode == "dev":
        user_id = (x_care_user_id or settings.care_dev_user_id or "").strip()
        if not user_id and settings.care_env == "local":
            # Local docker/dev runs act as the oldest account unless CARE_DEV_USER_ID is set.
            row = await run_in_threadpool(
                query_one, "select id::text as id from care.users order by created_at, id limit 1"
            )
            user_id = row["id"] if row else ""
        if not user_id:
            raise CareError("Wymagany jest nagłówek X-Care-User-Id z UUID.", 401)
    else:
        user_id = request.session.get("uid") or ""
        if not user_id:
            raise CareError("Wymagane jest zalogowanie.", 401)
    return await run_in_threadpool(_require_existing_user, user_id)


CurrentUser = Annotated[str, Depends(current_user_id)]
