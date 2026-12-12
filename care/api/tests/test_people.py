import os

import httpx
import pytest
from fastapi.testclient import TestClient

from app.auth import current_user_id
from app.main import app
from app.routers import people

USER_ID = "0f66eff1-a07f-4b35-a33d-061be1c17aca"


@pytest.fixture
def client():
    app.dependency_overrides[current_user_id] = lambda: USER_ID
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.pop(current_user_id, None)


def _mock_graph(monkeypatch, handler):
    async def token() -> str:
        return "graph-token"

    monkeypatch.setattr(people, "_graph_token", token)
    monkeypatch.setattr(
        people, "_graph_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )


def test_entra_users_maps_graph_response(client, monkeypatch):
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "value": [
                    {"id": "1", "displayName": " Anna ", "mail": "anna@x.pl"},
                    {"id": "2", "displayName": "", "mail": None, "userPrincipalName": "b@x.pl"},
                    {"id": "3", "displayName": None, "mail": None, "userPrincipalName": None},
                ]
            },
        )

    _mock_graph(monkeypatch, handler)
    response = client.get("/api/alternating-care/entra-users", params={"q": ' an"n\\a '})

    assert response.status_code == 200
    assert response.json() == {
        "users": [
            {"id": "1", "displayName": "Anna", "email": "anna@x.pl"},
            {"id": "2", "displayName": "b@x.pl", "email": "b@x.pl"},
            {"id": "3", "displayName": "Użytkownik Entra", "email": None},
        ]
    }
    request = seen[0]
    assert request.headers["authorization"] == "Bearer graph-token"
    assert request.headers["consistencylevel"] == "eventual"
    assert request.url.params["$search"] == (
        '"displayName:an\\"n\\\\a" OR "mail:an\\"n\\\\a" OR "userPrincipalName:an\\"n\\\\a"'
    )
    assert request.url.params["$top"] == "8"


def test_entra_users_short_query_skips_graph(client, monkeypatch):
    _mock_graph(monkeypatch, lambda request: pytest.fail("Graph must not be called"))
    assert client.get("/api/alternating-care/entra-users?q=a").json() == {"users": []}


@pytest.mark.parametrize(("graph_status", "status"), [(403, 503), (500, 502)])
def test_entra_users_graph_errors(client, monkeypatch, graph_status, status):
    _mock_graph(monkeypatch, lambda request: httpx.Response(graph_status, text="denied"))
    response = client.get("/api/alternating-care/entra-users?q=anna")
    assert response.status_code == status
    assert response.json() == {
        "error": "Wyszukiwanie kont Entra nie jest dostępne. "
        "Sprawdź uprawnienie Microsoft Graph User.Read.All."
    }


def test_entra_users_without_credentials(client, monkeypatch):
    async def failing_token() -> str:
        raise RuntimeError("no credential")

    monkeypatch.setattr(people, "_graph_token", failing_token)
    response = client.get("/api/alternating-care/entra-users?q=anna")
    assert response.status_code == 503
    assert response.json() == {
        "error": "Połączenie z Microsoft Entra nie jest skonfigurowane dla tej aplikacji."
    }


@pytest.mark.skipif(
    not os.environ.get("PARITY_DB", "").startswith("care_parity"),
    reason="needs PARITY_DB pointing at a care_parity* copy",
)
def test_avatars_get_reflects_puts():
    # GET is fastapiOnly in the parity sequence: the Next.js route needs a NextAuth request scope.
    from app.db import query_one

    user = query_one("select id::text as id from care.users order by created_at, id limit 1")
    assert user
    headers = {"X-Care-User-Id": user["id"]}
    url = "/api/alternating-care/avatars"
    mine = "data:image/jpeg;base64,dGVzdA=="
    with TestClient(app) as test_client:
        test_client.put(url, json={"role": "mine", "avatarData": mine}, headers=headers)
        test_client.put(
            url,
            json={"role": "other", "subjectId": "pytest", "avatarData": mine},
            headers=headers,
        )
        body = test_client.get(url, headers=headers).json()
        assert body["own"] == mine
        assert body["avatars"][f"self:{user['id']}"] == mine
        assert body["avatars"]["other:pytest"] == mine

        test_client.put(url, json={"role": "mine", "avatarData": None}, headers=headers)
        test_client.put(
            url, json={"role": "other", "subjectId": "pytest", "avatarData": None}, headers=headers
        )
        body = test_client.get(url, headers=headers).json()
        assert body["own"] is None
        assert "other:pytest" not in body["avatars"]
