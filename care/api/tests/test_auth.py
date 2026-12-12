"""Entra account mapping (needs a care_parity* database: PARITY_DB)."""

import os
import uuid

import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("PARITY_DB"), reason="PARITY_DB not set")


@pytest.fixture(autouse=True)
def cleanup():
    yield
    from app.db import query

    query("delete from care.users where email like 'entra-test-%%'")


@pytest.fixture
def user():
    from app.db import query

    user_id = str(uuid.uuid4())
    email = f"entra-test-{user_id[:8]}@example.com"
    query(
        "insert into care.users (id, email, display_name) values (%s, %s, 'Entra Test')",
        [user_id, email],
    )
    return {"id": user_id, "email": email}


def test_first_login_links_by_email_then_only_oid_counts(user):
    from app.auth import resolve_entra_user

    oid = str(uuid.uuid4())
    assert resolve_entra_user(oid, user["email"].upper(), "x") == user["id"]
    # Same oid with a changed e-mail still maps to the account.
    assert resolve_entra_user(oid, "changed@example.com", "x") == user["id"]
    # Another Entra account with the same e-mail cannot take it over once linked.
    assert resolve_entra_user(str(uuid.uuid4()), user["email"], "x") is None


def test_unknown_accounts_are_refused_unless_signup_is_open(monkeypatch):
    from app import auth
    from app.config import get_settings

    oid = str(uuid.uuid4())
    email = f"entra-test-{oid[:8]}@example.com"
    assert auth.resolve_entra_user(oid, email, "New") is None

    monkeypatch.setattr(get_settings(), "care_allow_signup", True)
    created = auth.resolve_entra_user(oid, email, "New")
    assert created is not None
    assert auth.resolve_entra_user(oid, None, None) == created
