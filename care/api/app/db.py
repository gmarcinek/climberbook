from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.config import get_settings

ENTRA_SCOPE = "https://ossrdbms-aad.database.windows.net/.default"

_pool: ConnectionPool | None = None
_credential = None


def _entra_password() -> str:
    global _credential
    from azure.identity import DefaultAzureCredential

    _credential = _credential or DefaultAzureCredential()
    return _credential.get_token(ENTRA_SCOPE).token


class _EntraConnection(Connection):
    @classmethod
    def connect(cls, conninfo: str = "", **kwargs: Any):  # type: ignore[override]
        kwargs["password"] = _entra_password()
        return super().connect(conninfo, **kwargs)


def get_pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        settings = get_settings()
        kwargs: dict[str, Any] = {
            "host": settings.postgres_host,
            "port": settings.postgres_port,
            "dbname": settings.postgres_db,
            "user": settings.postgres_user,
            "sslmode": settings.postgres_sslmode,
            "row_factory": dict_row,
        }
        connection_class: type[Connection] = Connection
        if settings.postgres_auth_mode == "entra":
            connection_class = _EntraConnection
        elif settings.postgres_password:
            kwargs["password"] = settings.postgres_password
        _pool = ConnectionPool(
            kwargs=kwargs,
            connection_class=connection_class,
            min_size=1,
            max_size=settings.postgres_pool_max,
            open=True,
        )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def query(sql: str, params: Sequence[Any] | dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Runs one statement in its own transaction and returns the rows (empty for DML)."""
    with get_pool().connection() as conn:
        cursor = conn.execute(sql, params)
        return cursor.fetchall() if cursor.description else []


def query_one(
    sql: str, params: Sequence[Any] | dict[str, Any] | None = None
) -> dict[str, Any] | None:
    rows = query(sql, params)
    return rows[0] if rows else None


@contextmanager
def transaction() -> Iterator[Connection]:
    """Yields a connection inside a transaction that commits on success and rolls back on error."""
    with get_pool().connection() as conn, conn.transaction():
        yield conn
