"""Alternating-care people settings: avatars, caregivers, data reset and platform account search."""

import re
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Body

from app.auth import CurrentUser
from app.db import query, query_one, transaction
from app.errors import CareError
from app.repositories import platform_social as social

router = APIRouter()

JsonBody = Annotated[Any, Body()]

MANUAL_SUBJECT = "other:manual"
MAX_AVATAR_LENGTH = 30_000
_AVATAR_DATA = re.compile(r"data:image/(jpeg|webp);base64,")
_CARE_COLOR = re.compile(r"#[0-9a-f]{6}", re.I)
_THEME_NAME = re.compile(r"[a-z][a-z0-9-]{0,31}")
# Light theme uses the color column; other themes live in theme_colors.
LIGHT_THEME = "light"


def _js_length(value: str) -> int:
    """String.length in JavaScript counts UTF-16 code units."""
    return len(value.encode("utf-16-le")) // 2


def _as_dict(payload: Any) -> dict[str, Any]:
    return payload if isinstance(payload, dict) else {}


def _trimmed(value: Any) -> str | None:
    return value.strip() if isinstance(value, str) else None


# --- avatars -------------------------------------------------------------------------------


@router.get("/api/alternating-care/avatars")
def get_avatars(user_id: CurrentUser):
    rows = query(
        """
        select subject_id, avatar_data
        from care.care_user_avatars
        where owner_user_id = %s
        """,
        [user_id],
    )
    avatars = {row["subject_id"]: row["avatar_data"] for row in rows}
    # The Next.js route falls back to the NextAuth social-login image; FastAPI has no NextAuth
    # session, so "own" is only the stored self avatar.
    return {"own": avatars.get(f"self:{user_id}"), "avatars": avatars}


@router.put("/api/alternating-care/avatars")
def put_avatar(user_id: CurrentUser, payload: JsonBody = None):
    body = _as_dict(payload)
    role = body.get("role")
    if role not in ("mine", "other"):
        raise CareError("Nieprawidłowa rola avatara.", 400)

    raw_subject = body.get("subjectId")
    subject = _trimmed(raw_subject)
    if role == "mine":
        subject_id = f"self:{user_id}"
    else:
        subject_id = f"other:{subject}" if subject else MANUAL_SUBJECT
    if isinstance(raw_subject, str) and _js_length(raw_subject) > 256:
        raise CareError("Identyfikator jest za długi.", 400)

    # A missing avatarData is invalid; only an explicit null deletes.
    avatar_data = body.get("avatarData", ...)
    if avatar_data is not None and (
        not isinstance(avatar_data, str)
        or not _AVATAR_DATA.match(avatar_data)
        or _js_length(avatar_data) > MAX_AVATAR_LENGTH
    ):
        raise CareError("Nieprawidłowy avatar.", 400)

    if avatar_data is None:
        query(
            "delete from care.care_user_avatars where owner_user_id = %s and subject_id = %s",
            [user_id, subject_id],
        )
    else:
        query(
            """
            insert into care.care_user_avatars(owner_user_id, subject_id, avatar_data)
            values (%s, %s, %s)
            on conflict (owner_user_id, subject_id)
            do update set avatar_data = excluded.avatar_data, updated_at = now()
            """,
            [user_id, subject_id, avatar_data],
        )
    return {"subjectId": subject_id, "avatarData": avatar_data}


# --- caregivers ----------------------------------------------------------------------------


def _to_caregiver(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "subjectId": row["subject_id"],
        "name": row["name"],
        "role": row["role"],
        "linkedUserId": row["linked_user_id"],
        "color": row["color"],
        "themeColors": row["theme_colors"] or {},
    }


@router.get("/api/alternating-care/caregivers")
def list_caregivers(user_id: CurrentUser):
    rows = query(
        """
        select id, subject_id, name, role, linked_user_id, color, theme_colors
        from care.care_caregivers
        where owner_user_id = %s
        order by created_at, name
        """,
        [user_id],
    )
    return {"caregivers": [_to_caregiver(row) for row in rows]}


@router.put("/api/alternating-care/caregivers")
def put_caregiver(user_id: CurrentUser, payload: JsonBody = None):
    body = _as_dict(payload)
    subject = _trimmed(body.get("subjectId"))
    is_self = subject == f"self:{user_id}"
    # Only the actor's own self subject is allowed (rejects e.g. `self:` from an anonymous render).
    if subject is not None and subject.startswith("self:") and not is_self:
        raise CareError("Nieprawidłowy identyfikator opiekuna.", 400)
    name = _trimmed(body.get("name")) or ("Ja" if is_self else "")
    role = _trimmed(body.get("role"))
    if not name or _js_length(name) > 120 or not role or _js_length(role) > 80:
        raise CareError("Podaj imię i rolę opiekuna.", 400)

    has_color = "color" in body
    color = body.get("color")
    if (
        has_color
        and color is not None
        and not (isinstance(color, str) and _CARE_COLOR.fullmatch(color))
    ):
        raise CareError("Nieprawidłowy kolor.", 400)
    theme = body.get("theme")
    if theme is None:
        theme = LIGHT_THEME
    if not isinstance(theme, str) or not _THEME_NAME.fullmatch(theme):
        raise CareError("Nieprawidłowy motyw.", 400)
    is_light_color = has_color and theme == LIGHT_THEME
    is_theme_color = has_color and theme != LIGHT_THEME

    caregiver_id = body.get("id") or str(uuid.uuid4())
    subject_id = subject or f"caregiver:{caregiver_id}"
    row = query_one(
        """
        insert into care.care_caregivers (
          id, owner_user_id, subject_id, name, role, linked_user_id, color, theme_colors
        )
        values (
          %(id)s, %(owner)s, %(subject)s, %(name)s, %(role)s, %(linked)s, %(light_color)s,
          case
            when %(is_theme)s::boolean and %(theme_color)s::text is not null
              then jsonb_build_object(%(theme)s::text, %(theme_color)s::text)
            else '{}'::jsonb
          end
        )
        on conflict (owner_user_id, subject_id)
        do update set
          name = excluded.name,
          role = excluded.role,
          linked_user_id = excluded.linked_user_id,
          color = case
            when %(is_light)s::boolean then excluded.color else care_caregivers.color
          end,
          theme_colors = case
            when not %(is_theme)s::boolean then care_caregivers.theme_colors
            when %(theme_color)s::text is null then care_caregivers.theme_colors - %(theme)s::text
            else care_caregivers.theme_colors
              || jsonb_build_object(%(theme)s::text, %(theme_color)s::text)
          end,
          updated_at = now()
        returning id, subject_id, name, role, linked_user_id, color, theme_colors
        """,
        {
            "id": caregiver_id,
            "owner": user_id,
            "subject": subject_id,
            "name": name,
            "role": role,
            "linked": body.get("linkedUserId") or None,
            "light_color": color if is_light_color else None,
            "is_light": is_light_color,
            "is_theme": is_theme_color,
            "theme": theme,
            "theme_color": color if is_theme_color else None,
        },
    )
    assert row is not None
    return {"caregiver": _to_caregiver(row)}


@router.delete("/api/alternating-care/caregivers")
def delete_caregiver(user_id: CurrentUser, id: str | None = None):
    if not id:
        raise CareError("Brak identyfikatora opiekuna.", 400)
    query(
        "delete from care.care_caregivers where owner_user_id = %s and id = %s",
        [user_id, id],
    )
    return {"ok": True}


# --- reset ---------------------------------------------------------------------------------


@router.delete("/api/alternating-care/reset")
def reset_care_data(user_id: CurrentUser):
    with transaction() as conn:
        conn.execute("delete from care.care_event_ranges where owner_user_id = %s", [user_id])
        conn.execute("delete from care.care_plans where owner_user_id = %s", [user_id])
    return {"ok": True}


# --- platform account search -----------------------------------------------------------------
# Caregivers link to care.users accounts (linkedUserId), so the picker searches them directly.
# Accounts that do not exist yet are added by e-mail invitation (POST /api/platform/invitations).


@router.get("/api/alternating-care/entra-users")
def search_platform_accounts(user_id: CurrentUser, q: str | None = None):
    text = (q or "").strip()
    if len(text) < 2:
        return {"users": []}
    users = social.list_platform_users(user_id, text)[:8]
    return {
        "users": [
            {
                "id": user["id"],
                "displayName": (user["displayName"] or "").strip()
                or social.name_from_email(user["email"])
                or user["email"],
                "email": user["email"],
            }
            for user in users
        ]
    }
