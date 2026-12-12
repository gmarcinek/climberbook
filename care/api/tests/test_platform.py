import os
import uuid

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.repositories.platform_social import name_from_email

needs_parity_db = pytest.mark.skipif(
    not os.environ.get("PARITY_DB", "").startswith("care_parity"),
    reason="needs PARITY_DB pointing at a care_parity* copy",
)


def test_name_from_email():
    assert name_from_email("grzegorz.marcinek+tag@example.com") == "Grzegorz Marcinek"
    assert name_from_email("ANNA_maria-2kowalska9@x.pl") == "Anna Maria Kowalska"
    assert name_from_email("") == ""


@pytest.fixture
def two_users():
    """The signed-in parity user plus a temporary second care.users row (removed afterwards)."""
    from app.db import query, query_one

    owner = query_one("select id::text as id from care.users order by created_at, id limit 1")
    assert owner, "parity database has no care.users"
    friend_id = str(uuid.uuid4())
    query(
        "insert into care.users (id, email, display_name) values (%s, %s, %s)",
        [friend_id, f"parity-friend-{friend_id[:8]}@example.com", "Parity Friend"],
    )
    try:
        yield owner["id"], friend_id
    finally:
        query("delete from care.users where id = %s", [friend_id])
        query(
            "delete from care.platform_wall_posts where author_id = %s and body = %s",
            [owner["id"], "two-users post"],
        )


@needs_parity_db
def test_friend_request_flow(two_users):
    owner_id, friend_id = two_users
    owner = {"X-Care-User-Id": owner_id}
    friend = {"X-Care-User-Id": friend_id}
    base = "/api/platform/friends"

    with TestClient(app) as client:
        found = client.get(f"{base}/users", params={"q": "parity-friend-"}, headers=owner).json()
        assert [user["id"] for user in found["users"]] == [friend_id]

        invite = client.post(base, json={"recipientId": friend_id}, headers=owner)
        assert invite.status_code == 201
        relationship = invite.json()["relationship"]
        assert relationship["status"] == "pending"
        assert relationship["requester"]["id"] == owner_id
        assert relationship["recipient"] == {"id": friend_id, "displayName": "Parity Friend"}
        rel_id = relationship["id"]

        duplicate = client.post(base, json={"recipientId": owner_id}, headers=friend)
        assert duplicate.status_code == 409
        assert duplicate.json() == {"error": "Relacja z tym użytkownikiem już istnieje."}

        notifications = client.get(f"{base}/notifications", headers=friend).json()["notifications"]
        assert notifications[0]["kind"] == "friend-request"
        assert notifications[0]["relationshipId"] == rel_id
        assert notifications[0]["actor"]["id"] == owner_id

        wrong_side = client.patch(f"{base}/{rel_id}", json={"action": "accept"}, headers=owner)
        assert wrong_side.status_code == 403
        accepted = client.patch(f"{base}/{rel_id}", json={"action": "accept"}, headers=friend)
        assert accepted.status_code == 200
        assert accepted.json()["relationship"]["status"] == "accepted"

        shared = client.patch(
            f"{base}/{rel_id}",
            json={"action": "set-alternating-access", "enabled": True},
            headers=owner,
        ).json()["relationship"]
        assert shared["alternatingVisibleToRecipient"] is True
        assert shared["alternatingVisibleToRequester"] is False

        limited = client.patch(
            f"{base}/{rel_id}",
            json={
                "action": "set-app-access",
                "app": "alternating-care",
                "enabled": True,
                "level": "notifications",
            },
            headers=friend,
        ).json()["relationship"]
        assert limited["alternatingVisibleToRequester"] is False

        listed = client.get(base, headers=owner).json()
        grants = listed["relationships"][0]["accessGrants"]
        assert [(g["owner"]["id"], g["grantee"]["id"], g["level"]) for g in grants] == sorted(
            [(owner_id, friend_id, "read"), (friend_id, owner_id, "notifications")]
        )
        kinds = [n["kind"] for n in listed["notifications"][:2]]
        assert kinds == ["access-changed", "request-accepted"]
        assert listed["notifications"][0]["accessLevel"] == "notifications"

        removed = client.patch(f"{base}/{rel_id}", json={"action": "remove"}, headers=friend)
        assert removed.status_code == 204
        assert client.get(base, headers=owner).json()["relationships"] == []

        rel_id = client.post(base, json={"recipientId": friend_id}, headers=owner).json()[
            "relationship"
        ]["id"]
        not_recipient = client.patch(f"{base}/{rel_id}", json={"action": "reject"}, headers=owner)
        assert not_recipient.status_code == 403
        rejected = client.patch(f"{base}/{rel_id}", json={"action": "reject"}, headers=friend)
        assert rejected.status_code == 204
        latest = client.get(f"{base}/notifications", headers=owner).json()["notifications"][0]
        assert latest["kind"] == "request-rejected"
        assert latest["relationshipId"] is None


@needs_parity_db
def test_wall_permissions_between_users(two_users):
    owner_id, friend_id = two_users
    owner = {"X-Care-User-Id": owner_id}
    friend = {"X-Care-User-Id": friend_id}

    with TestClient(app) as client:
        post = client.post("/api/platform/wall", json={"body": "two-users post"}, headers=owner)
        post_id = post.json()["post"]["id"]
        liked = client.post(f"/api/platform/wall/{post_id}/likes", headers=friend).json()
        assert liked == {"liked": True, "likesCount": 1}
        comment = client.post(
            f"/api/platform/wall/{post_id}/comments", json={"body": "hej"}, headers=friend
        ).json()["comment"]

        foreign_comment = client.delete(
            f"/api/platform/wall/{post_id}/comments/{comment['id']}", headers=owner
        )
        assert foreign_comment.status_code == 404
        foreign_post = client.delete(f"/api/platform/wall/{post_id}", headers=friend)
        assert foreign_post.status_code == 404
        assert foreign_post.json() == {"error": "Nie znaleziono własnego wpisu do usunięcia."}

        mine = next(
            p
            for p in client.get("/api/platform/wall", headers=owner).json()["posts"]
            if p["id"] == post_id
        )
        assert mine["likesCount"] == 1 and mine["likedByMe"] is False
        assert [c["author"]["id"] for c in mine["comments"]] == [friend_id]

        assert client.delete(f"/api/platform/wall/{post_id}", headers=owner).status_code == 204


@needs_parity_db
def test_invite_by_email_opens_the_app_and_sends_a_friend_request():
    from app.auth import resolve_entra_user
    from app.db import query, query_one

    owner = query_one(
        "select id::text as id, email from care.users order by created_at, id limit 1"
    )
    headers = {"X-Care-User-Id": owner["id"]}
    email = f"Invitee-{uuid.uuid4().hex[:8]}@Example.com"
    try:
        with TestClient(app) as client:
            invited = client.post(
                "/api/platform/invitations", json={"email": f" {email} "}, headers=headers
            )
            assert invited.status_code == 201
            body = invited.json()
            assert body["status"] == "invited"
            assert body["hasSignedIn"] is False
            assert body["user"]["email"] == email.lower()
            assert body["relationship"]["status"] == "pending"
            user_id = body["user"]["id"]
            row = query_one(
                "select invited_by::text as by, invited_at from care.users where id = %s", [user_id]
            )
            assert row["by"] == owner["id"] and row["invited_at"] is not None

            again = client.post(
                "/api/platform/invitations", json={"email": email}, headers=headers
            ).json()
            assert again["status"] == "existing" and again["user"]["id"] == user_id
            assert again["relationship"] is None

            found = client.get(
                "/api/alternating-care/entra-users", params={"q": "invitee-"}, headers=headers
            ).json()["users"]
            assert [user["id"] for user in found] == [user_id]

            for bad in ({"email": "nope"}, {"email": owner["email"]}, {}):
                assert (
                    client.post("/api/platform/invitations", json=bad, headers=headers).status_code
                    == 400
                )

        # The first Entra sign-in with the invited e-mail claims the account.
        assert resolve_entra_user("oid-" + user_id, email.upper(), "Invitee") == user_id
        assert resolve_entra_user("someone-else", "stranger@example.com", "X") is None
    finally:
        query(
            "delete from care.platform_friendship_notifications where recipient_id in "
            "(select id from care.users where lower(email) = %s)",
            [email.lower()],
        )
        query(
            "delete from care.platform_friendships where recipient_id in "
            "(select id from care.users where lower(email) = %s)",
            [email.lower()],
        )
        query("delete from care.users where lower(email) = %s", [email.lower()])
