"""Port of lib/server/platform-social-repository.ts and lib/server/platform-user.ts."""

import re
import uuid
from typing import Any

from psycopg import Connection

from app.db import query, query_one, transaction
from app.errors import CareError
from app.serialize import iso_timestamp

_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", re.I)
_ACCESS_LEVELS = ("none", "notifications", "read")
_ACTIONS = ("accept", "reject", "remove", "set-alternating-access", "set-app-access")
_RELATIONSHIP_COLUMNS = """id, status, requester_id, recipient_id,
  alternating_visible_to_requester, alternating_visible_to_recipient, created_at"""


class PlatformSocialError(CareError):
    pass


def _js_length(value: str) -> int:
    """String.length in JavaScript counts UTF-16 code units."""
    return len(value.encode("utf-16-le")) // 2


def _require_non_empty_string(value: Any, field: str, maximum_length: int) -> str:
    if not isinstance(value, str):
        raise PlatformSocialError(f"{field} jest wymagane.", 400)
    normalized = value.strip()
    if not normalized or _js_length(normalized) > maximum_length:
        raise PlatformSocialError(f"{field} musi mieć od 1 do {maximum_length} znaków.", 400)
    return normalized


def _require_id(value: Any, field: str = "id") -> str:
    id_ = _require_non_empty_string(value, field, 36)
    if not _UUID.fullmatch(id_):
        raise PlatformSocialError(f"Nieprawidłowe {field}.", 400)
    return id_


def _as_input(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise PlatformSocialError("Wymagany jest obiekt JSON.", 400)
    return value


def _str(value: Any) -> str | None:
    return None if value is None else str(value)


def _map_relationship(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "status": row["status"],
        "requester": {"id": str(row["requester_id"]), "displayName": row["requester_display_name"]},
        "recipient": {"id": str(row["recipient_id"]), "displayName": row["recipient_display_name"]},
        "alternatingVisibleToRequester": row["alternating_visible_to_requester"],
        "alternatingVisibleToRecipient": row["alternating_visible_to_recipient"],
        "createdAt": iso_timestamp(row["created_at"]),
    }


def _map_comment(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "author": {"id": str(row["author_id"]), "displayName": row["author_display_name"]},
        "body": row["body"],
        "createdAt": iso_timestamp(row["created_at"]),
    }


def _insert_notification(
    conn: Connection,
    *,
    relationship_id: str | None,
    actor_id: str,
    recipient_id: str,
    kind: str,
    app: str | None = None,
    access_level: str | None = None,
) -> None:
    conn.execute(
        """
        insert into care.platform_friendship_notifications (
          id, relationship_id, actor_id, recipient_id, kind, app_key, access_level
        )
        values (%s, %s, %s, %s, %s, %s, %s)
        """,
        [str(uuid.uuid4()), relationship_id, actor_id, recipient_id, kind, app, access_level],
    )


# --- platform user (lib/server/platform-user.ts) ---------------------------------------------


def name_from_email(email: str | None) -> str:
    """ "grzegorz.marcinek+tag@example.com" -> "Grzegorz Marcinek"."""
    local_part = (email or "").split("@")[0].split("+")[0]
    parts = [re.sub(r"\d+", "", part) for part in re.split(r"[._-]+", local_part)]
    return " ".join(part[:1].upper() + part[1:].lower() for part in parts if part)


def get_platform_user_by_id(actor_id: str) -> dict[str, Any] | None:
    # The Next.js version first mirrors public.app_users into care.users (ensureCareUser); FastAPI
    # owns care.users directly, so it only reads it.
    row = query_one(
        "select id, email, display_name, access_role from care.users where id = %s",
        [actor_id],
    )
    if not row:
        return None
    return {
        "id": str(row["id"]),
        "email": row["email"],
        "name": (row["display_name"] or "").strip() or name_from_email(row["email"]),
        "role": row["access_role"],
    }


# --- friends -------------------------------------------------------------------------------


def list_platform_users(actor_id: str, search: str) -> list[dict[str, Any]]:
    text = search.strip()[:100]
    if not text:
        return []
    pattern = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = query(
        """
        select id, email, display_name
        from care.users
        where id <> %s
          and (display_name ilike %s or email ilike %s)
        order by display_name, email
        limit 50
        """,
        [actor_id, f"%{pattern}%", f"%{pattern}%"],
    )
    return [
        {"id": str(row["id"]), "displayName": row["display_name"], "email": row["email"]}
        for row in rows
    ]


def _map_grants(grants: Any) -> list[dict[str, Any]]:
    result = []
    for grant in grants if isinstance(grants, list) else []:
        if (
            not isinstance(grant, dict)
            or grant.get("app") != "alternating-care"
            or str(grant.get("level")) not in _ACCESS_LEVELS
        ):
            continue
        result.append(
            {
                "app": grant["app"],
                "level": grant["level"],
                "owner": {"id": grant.get("ownerId"), "displayName": grant.get("ownerDisplayName")},
                "grantee": {
                    "id": grant.get("granteeId"),
                    "displayName": grant.get("granteeDisplayName"),
                },
            }
        )
    return result


def list_platform_relationships(actor_id: str) -> list[dict[str, Any]]:
    rows = query(
        """
        select f.id, f.status, f.requester_id,
          requester.display_name as requester_display_name,
          f.recipient_id, recipient.display_name as recipient_display_name,
          f.alternating_visible_to_requester,
          f.alternating_visible_to_recipient, f.created_at,
          coalesce((
            select jsonb_agg(jsonb_build_object(
              'app', grant_row.app_key,
              'level', grant_row.access_level,
              'ownerId', grant_row.owner_user_id,
              'ownerDisplayName', owner.display_name,
              'granteeId', grant_row.grantee_user_id,
              'granteeDisplayName', grantee.display_name
            ) order by grant_row.app_key, grant_row.owner_user_id)
            from care.platform_friendship_access_grants grant_row
            join care.users owner on owner.id = grant_row.owner_user_id
            join care.users grantee on grantee.id = grant_row.grantee_user_id
            where grant_row.relationship_id = f.id
          ), '[]'::jsonb) as access_grants
        from care.platform_friendships f
        join care.users requester on requester.id = f.requester_id
        join care.users recipient on recipient.id = f.recipient_id
        where f.requester_id = %(actor)s or f.recipient_id = %(actor)s
        order by f.created_at desc
        """,
        {"actor": actor_id},
    )
    return [
        {**_map_relationship(row), "accessGrants": _map_grants(row["access_grants"])}
        for row in rows
    ]


def list_platform_notifications(actor_id: str) -> list[dict[str, Any]]:
    rows = query(
        """
        select n.id, n.relationship_id, n.actor_id,
          actor.display_name as actor_display_name, n.kind,
          n.app_key, n.access_level, n.created_at
        from care.platform_friendship_notifications n
        join care.users actor on actor.id = n.actor_id
        where n.recipient_id = %s
        order by n.created_at desc, n.id desc
        limit 100
        """,
        [actor_id],
    )
    return [
        {
            "id": str(row["id"]),
            "relationshipId": _str(row["relationship_id"]),
            "actor": {"id": str(row["actor_id"]), "displayName": row["actor_display_name"]},
            "kind": row["kind"],
            "app": row["app_key"],
            "accessLevel": row["access_level"],
            "createdAt": iso_timestamp(row["created_at"]),
        }
        for row in rows
    ]


def send_friend_request(actor_id: str, payload: Any) -> dict[str, Any]:
    recipient_id = _require_id(_as_input(payload).get("recipientId"), "recipientId")
    return _send_friend_request(actor_id, recipient_id)


_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


def invite_by_email(actor_id: str, payload: Any) -> dict[str, Any]:
    """Opens the app to an e-mail address and sends that account a friend request.

    Entra sign-up is open (e-mail code or Google), but only e-mails in care.users may use the
    app; the first sign-in with this e-mail links the Entra account (see resolve_entra_user).
    """
    email = _require_non_empty_string(_as_input(payload).get("email"), "email", 254).lower()
    if not _EMAIL.fullmatch(email):
        raise PlatformSocialError("Nieprawidłowy adres e-mail.", 400)

    with transaction() as conn:
        row = conn.execute(
            "select id, email, display_name, entra_oid from care.users where lower(email) = %s",
            [email],
        ).fetchone()
        created = row is None
        if created:
            row = conn.execute(
                """
                insert into care.users (id, email, display_name, invited_by, invited_at)
                values (%s, %s, %s, %s, now())
                returning id, email, display_name, entra_oid
                """,
                [str(uuid.uuid4()), email, name_from_email(email), actor_id],
            ).fetchone()
    user_id = str(row["id"])
    if user_id == actor_id:
        raise PlatformSocialError("Nie można zaprosić własnego konta.", 400)

    relationship = None
    try:
        relationship = _send_friend_request(actor_id, user_id)
    except PlatformSocialError as error:
        if error.status != 409:
            raise

    return {
        "status": "invited" if created else "existing",
        "hasSignedIn": row["entra_oid"] is not None,
        "user": {"id": user_id, "displayName": row["display_name"], "email": row["email"]},
        "relationship": relationship,
    }


def _send_friend_request(actor_id: str, recipient_id: str) -> dict[str, Any]:
    if recipient_id == actor_id:
        raise PlatformSocialError("Nie można zaprosić własnego konta.", 400)
    if not query_one("select id from care.users where id = %s", [recipient_id]):
        raise PlatformSocialError("Nie znaleziono odbiorcy zaproszenia.", 404)

    with transaction() as conn:
        row = conn.execute(
            f"""
            with inserted as (
              insert into care.platform_friendships (id, requester_id, recipient_id, status)
              select %(id)s, %(actor)s, %(recipient)s, 'pending'
              where not exists (
                select 1 from care.platform_friendships existing
                where least(existing.requester_id, existing.recipient_id)
                    = least(%(actor)s::uuid, %(recipient)s::uuid)
                  and greatest(existing.requester_id, existing.recipient_id)
                    = greatest(%(actor)s::uuid, %(recipient)s::uuid)
              )
              returning {_RELATIONSHIP_COLUMNS}
            )
            select inserted.*, requester.display_name as requester_display_name,
              recipient.display_name as recipient_display_name
            from inserted
            join care.users requester on requester.id = inserted.requester_id
            join care.users recipient on recipient.id = inserted.recipient_id
            """,
            {"id": str(uuid.uuid4()), "actor": actor_id, "recipient": recipient_id},
        ).fetchone()
        if not row:
            raise PlatformSocialError("Relacja z tym użytkownikiem już istnieje.", 409)
        _insert_notification(
            conn,
            relationship_id=str(row["id"]),
            actor_id=actor_id,
            recipient_id=recipient_id,
            kind="friend-request",
        )
        return _map_relationship(row)


def _set_app_access(
    actor_id: str, relationship_id: str, app: str, enabled: bool, level: str | None
) -> dict[str, Any]:
    access_level = level if level is not None else ("read" if enabled else "none")
    with transaction() as conn:
        relationship = conn.execute(
            """
            select requester_id, recipient_id
            from care.platform_friendships
            where id = %(id)s and status = 'accepted'
              and (requester_id = %(actor)s or recipient_id = %(actor)s)
            for update
            """,
            {"id": relationship_id, "actor": actor_id},
        ).fetchone()
        if not relationship:
            raise PlatformSocialError(
                "Nie znaleziono zaakceptowanej relacji, którą możesz zmienić.", 404
            )
        grantee_id = str(
            relationship["recipient_id"]
            if str(relationship["requester_id"]) == actor_id
            else relationship["requester_id"]
        )
        conn.execute(
            """
            insert into care.platform_friendship_access_grants (
              relationship_id, owner_user_id, grantee_user_id, app_key, access_level
            )
            values (%s, %s, %s, %s, %s)
            on conflict (relationship_id, owner_user_id, app_key)
            do update set grantee_user_id = excluded.grantee_user_id,
              access_level = excluded.access_level, updated_at = now()
            """,
            [relationship_id, actor_id, grantee_id, app, access_level],
        )
        row = conn.execute(
            f"""
            with updated as (
              update care.platform_friendships
              set alternating_visible_to_requester =
                    case when %(app)s = 'alternating-care' and recipient_id = %(actor)s
                      then %(visible)s::boolean else alternating_visible_to_requester end,
                  alternating_visible_to_recipient =
                    case when %(app)s = 'alternating-care' and requester_id = %(actor)s
                      then %(visible)s::boolean else alternating_visible_to_recipient end,
                  updated_at = now()
              where id = %(id)s
              returning {_RELATIONSHIP_COLUMNS}
            )
            select updated.*, requester.display_name as requester_display_name,
              recipient.display_name as recipient_display_name
            from updated
            join care.users requester on requester.id = updated.requester_id
            join care.users recipient on recipient.id = updated.recipient_id
            """,
            {
                "id": relationship_id,
                "actor": actor_id,
                "visible": access_level == "read",
                "app": app,
            },
        ).fetchone()
        _insert_notification(
            conn,
            relationship_id=relationship_id,
            actor_id=actor_id,
            recipient_id=grantee_id,
            kind="access-changed",
            app=app,
            access_level=access_level,
        )
        return _map_relationship(row)


def update_platform_relationship(
    actor_id: str, relationship_id_input: str, payload: Any
) -> dict[str, Any] | None:
    relationship_id = _require_id(relationship_id_input)
    body = _as_input(payload)
    action = body.get("action")
    if not isinstance(action, str) or action not in _ACTIONS:
        raise PlatformSocialError("Nieprawidłowa akcja relacji.", 400)

    if action in ("set-alternating-access", "set-app-access"):
        enabled = body.get("enabled")
        if not isinstance(enabled, bool):
            raise PlatformSocialError("enabled musi być wartością logiczną.", 400)
        app = "alternating-care" if action == "set-alternating-access" else body.get("app")
        if app != "alternating-care":
            raise PlatformSocialError("Nieprawidłowa aplikacja.", 400)
        # undefined in JSON means "missing"; an explicit null is invalid like in the TS code.
        level = body["level"] if "level" in body else None
        if "level" in body and (not isinstance(level, str) or level not in _ACCESS_LEVELS):
            raise PlatformSocialError("Nieprawidłowy poziom dostępu.", 400)
        return _set_app_access(actor_id, relationship_id, app, enabled, level)

    if action == "accept":
        with transaction() as conn:
            row = conn.execute(
                f"""
                with updated as (
                  update care.platform_friendships
                  set status = 'accepted', updated_at = now()
                  where id = %s and recipient_id = %s and status = 'pending'
                  returning {_RELATIONSHIP_COLUMNS}
                )
                select updated.*, requester.display_name as requester_display_name,
                  recipient.display_name as recipient_display_name
                from updated
                join care.users requester on requester.id = updated.requester_id
                join care.users recipient on recipient.id = updated.recipient_id
                """,
                [relationship_id, actor_id],
            ).fetchone()
            if not row:
                raise PlatformSocialError(
                    "Tylko odbiorca może zaakceptować oczekujące zaproszenie.", 403
                )
            _insert_notification(
                conn,
                relationship_id=relationship_id,
                actor_id=actor_id,
                recipient_id=str(row["requester_id"]),
                kind="request-accepted",
            )
            return _map_relationship(row)

    with transaction() as conn:
        relationship = conn.execute(
            """
            select requester_id, recipient_id, status
            from care.platform_friendships
            where id = %s
            for update
            """,
            [relationship_id],
        ).fetchone()
        if action == "reject":
            authorized = bool(
                relationship
                and str(relationship["recipient_id"]) == actor_id
                and relationship["status"] == "pending"
            )
        else:
            authorized = bool(
                relationship
                and actor_id
                in (str(relationship["requester_id"]), str(relationship["recipient_id"]))
            )
        if not relationship or not authorized:
            if action == "reject":
                raise PlatformSocialError(
                    "Tylko odbiorca może odrzucić oczekujące zaproszenie.", 403
                )
            raise PlatformSocialError("Nie znaleziono relacji, którą możesz usunąć.", 404)
        if action == "reject":
            _insert_notification(
                conn,
                relationship_id=None,
                actor_id=actor_id,
                recipient_id=str(relationship["requester_id"]),
                kind="request-rejected",
            )
        conn.execute("delete from care.platform_friendships where id = %s", [relationship_id])
    return None


# --- wall ----------------------------------------------------------------------------------


def list_wall_posts(actor_id: str) -> list[dict[str, Any]]:
    posts = query(
        """
        select p.id, p.author_id, author.display_name as author_display_name,
          p.body, p.created_at,
          count(likes.user_id)::int as likes_count,
          coalesce(bool_or(likes.user_id = %s), false) as liked_by_me
        from care.platform_wall_posts p
        join care.users author on author.id = p.author_id
        left join care.platform_wall_post_likes likes on likes.post_id = p.id
        group by p.id, author.display_name
        order by p.created_at desc, p.id desc
        limit 100
        """,
        [actor_id],
    )
    if not posts:
        return []

    comments = query(
        """
        select c.id, c.post_id, c.author_id,
          author.display_name as author_display_name, c.body, c.created_at
        from care.platform_wall_comments c
        join care.users author on author.id = c.author_id
        where c.post_id = any(%s::uuid[])
        order by c.post_id, c.created_at, c.id
        """,
        [[row["id"] for row in posts]],
    )
    comments_by_post: dict[str, list[dict[str, Any]]] = {}
    for row in comments:
        comments_by_post.setdefault(str(row["post_id"]), []).append(_map_comment(row))

    return [
        {
            "id": str(row["id"]),
            "author": {"id": str(row["author_id"]), "displayName": row["author_display_name"]},
            "body": row["body"],
            "createdAt": iso_timestamp(row["created_at"]),
            "comments": comments_by_post.get(str(row["id"]), []),
            "likesCount": int(row["likes_count"]),
            "likedByMe": row["liked_by_me"],
        }
        for row in posts
    ]


def create_wall_post(actor_id: str, payload: Any) -> dict[str, Any]:
    body = _require_non_empty_string(_as_input(payload).get("body"), "body", 5000)
    row = query_one(
        """
        with inserted as (
          insert into care.platform_wall_posts (id, author_id, body)
          values (%s, %s, %s)
          returning id, author_id, body, created_at
        )
        select inserted.*, author.display_name as author_display_name
        from inserted
        join care.users author on author.id = inserted.author_id
        """,
        [str(uuid.uuid4()), actor_id, body],
    )
    assert row is not None
    return {
        "id": str(row["id"]),
        "author": {"id": str(row["author_id"]), "displayName": row["author_display_name"]},
        "body": row["body"],
        "createdAt": iso_timestamp(row["created_at"]),
        "comments": [],
        "likesCount": 0,
        "likedByMe": False,
    }


def delete_wall_post(actor_id: str, post_id_input: str) -> None:
    post_id = _require_id(post_id_input, "postId")
    if not query_one(
        "delete from care.platform_wall_posts where id = %s and author_id = %s returning id",
        [post_id, actor_id],
    ):
        raise PlatformSocialError("Nie znaleziono własnego wpisu do usunięcia.", 404)


def list_wall_comments(post_id_input: str) -> list[dict[str, Any]]:
    post_id = _require_id(post_id_input, "postId")
    rows = query(
        """
        select c.id, c.post_id, c.author_id,
          author.display_name as author_display_name, c.body, c.created_at
        from care.platform_wall_comments c
        join care.users author on author.id = c.author_id
        where c.post_id = %s
        order by c.created_at, c.id
        """,
        [post_id],
    )
    return [_map_comment(row) for row in rows]


def create_wall_comment(actor_id: str, post_id_input: str, payload: Any) -> dict[str, Any]:
    post_id = _require_id(post_id_input, "postId")
    body = _require_non_empty_string(_as_input(payload).get("body"), "body", 2000)
    row = query_one(
        """
        with inserted as (
          insert into care.platform_wall_comments (id, post_id, author_id, body)
          select %s, p.id, %s, %s
          from care.platform_wall_posts p
          where p.id = %s
          returning id, post_id, author_id, body, created_at
        )
        select inserted.*, author.display_name as author_display_name
        from inserted
        join care.users author on author.id = inserted.author_id
        """,
        [str(uuid.uuid4()), actor_id, body, post_id],
    )
    if not row:
        raise PlatformSocialError("Nie znaleziono wpisu.", 404)
    return _map_comment(row)


def delete_wall_comment(actor_id: str, post_id_input: str, comment_id_input: str) -> None:
    post_id = _require_id(post_id_input, "postId")
    comment_id = _require_id(comment_id_input, "commentId")
    if not query_one(
        """
        delete from care.platform_wall_comments
        where id = %s and post_id = %s and author_id = %s
        returning id
        """,
        [comment_id, post_id, actor_id],
    ):
        raise PlatformSocialError("Nie znaleziono własnego komentarza do usunięcia.", 404)


def set_wall_post_like(actor_id: str, post_id_input: str, liked: bool) -> dict[str, Any]:
    post_id = _require_id(post_id_input, "postId")
    if not query_one("select id from care.platform_wall_posts where id = %s", [post_id]):
        raise PlatformSocialError("Nie znaleziono wpisu.", 404)
    if liked:
        query(
            """
            insert into care.platform_wall_post_likes (post_id, user_id)
            values (%s, %s)
            on conflict (post_id, user_id) do nothing
            """,
            [post_id, actor_id],
        )
    else:
        query(
            "delete from care.platform_wall_post_likes where post_id = %s and user_id = %s",
            [post_id, actor_id],
        )
    count = query_one(
        "select count(*)::int as likes_count from care.platform_wall_post_likes where post_id = %s",
        [post_id],
    )
    return {"liked": liked, "likesCount": int(count["likes_count"]) if count else 0}
