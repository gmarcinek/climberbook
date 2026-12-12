from fastapi.testclient import TestClient

from app.main import app


def test_health():
    with TestClient(app) as client:
        response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_care_routes_require_a_user():
    with TestClient(app) as client:
        response = client.get("/api/care/updates")
    assert response.status_code == 401
    assert response.json() == {"error": "Wymagany jest nagłówek X-Care-User-Id z UUID."}


def test_login_refuses_external_return_urls():
    from app.auth import _safe_return_to

    assert _safe_return_to("/alternating-care?x=1") == "/alternating-care?x=1"
    assert _safe_return_to("//evil.example") == "/"
    assert _safe_return_to("https://evil.example") == "/"
