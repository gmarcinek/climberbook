"""Platform (lobby social) routes: profile, friends, notifications and the wall."""

from typing import Annotated, Any

from fastapi import APIRouter, Body, Response

from app.auth import CurrentUser
from app.errors import CareError
from app.repositories import platform_social as social

router = APIRouter()

JsonBody = Annotated[Any, Body()]

PLATFORM_APPS = [
    {"id": "alternating-care", "label": "Alternating Care", "href": "/alternating-care"}
]


@router.get("/api/platform/me")
def get_me(user_id: CurrentUser):
    user = social.get_platform_user_by_id(user_id)
    if not user:
        raise CareError("Nie znaleziono profilu użytkownika.", 404)
    return {"user": {**user, "apps": PLATFORM_APPS}}


@router.get("/api/platform/friends")
def list_friends(user_id: CurrentUser):
    return {
        "relationships": social.list_platform_relationships(user_id),
        "notifications": social.list_platform_notifications(user_id),
    }


@router.post("/api/platform/friends", status_code=201)
def send_friend_request(user_id: CurrentUser, payload: JsonBody = None):
    return {"relationship": social.send_friend_request(user_id, payload)}


@router.post("/api/platform/invitations", status_code=201)
def invite_by_email(user_id: CurrentUser, payload: JsonBody = None):
    return social.invite_by_email(user_id, payload)


@router.get("/api/platform/friends/notifications")
def list_notifications(user_id: CurrentUser):
    return {"notifications": social.list_platform_notifications(user_id)}


@router.get("/api/platform/friends/users")
def search_users(user_id: CurrentUser, q: str = ""):
    return {"users": social.list_platform_users(user_id, q)}


@router.patch("/api/platform/friends/{relationship_id}")
def update_relationship(relationship_id: str, user_id: CurrentUser, payload: JsonBody = None):
    relationship = social.update_platform_relationship(user_id, relationship_id, payload)
    if not relationship:
        return Response(status_code=204)
    return {"relationship": relationship}


@router.get("/api/platform/wall")
def list_wall(user_id: CurrentUser):
    return {"posts": social.list_wall_posts(user_id)}


@router.post("/api/platform/wall", status_code=201)
def create_post(user_id: CurrentUser, payload: JsonBody = None):
    return {"post": social.create_wall_post(user_id, payload)}


@router.delete("/api/platform/wall/{post_id}")
def delete_post(post_id: str, user_id: CurrentUser):
    social.delete_wall_post(user_id, post_id)
    return Response(status_code=204)


@router.get("/api/platform/wall/{post_id}/comments")
def list_comments(post_id: str, user_id: CurrentUser):
    return {"comments": social.list_wall_comments(post_id)}


@router.post("/api/platform/wall/{post_id}/comments", status_code=201)
def create_comment(post_id: str, user_id: CurrentUser, payload: JsonBody = None):
    return {"comment": social.create_wall_comment(user_id, post_id, payload)}


@router.delete("/api/platform/wall/{post_id}/comments/{comment_id}")
def delete_comment(post_id: str, comment_id: str, user_id: CurrentUser):
    social.delete_wall_comment(user_id, post_id, comment_id)
    return Response(status_code=204)


@router.post("/api/platform/wall/{post_id}/likes")
def like_post(post_id: str, user_id: CurrentUser):
    return social.set_wall_post_like(user_id, post_id, True)


@router.delete("/api/platform/wall/{post_id}/likes")
def unlike_post(post_id: str, user_id: CurrentUser):
    return social.set_wall_post_like(user_id, post_id, False)
