import os

import pytest
from fastapi.testclient import TestClient

from app.auth import current_user_id
from app.main import app

USER_ID = "0f66eff1-a07f-4b35-a33d-061be1c17aca"


@pytest.fixture
def client():
    app.dependency_overrides[current_user_id] = lambda: USER_ID
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.pop(current_user_id, None)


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
