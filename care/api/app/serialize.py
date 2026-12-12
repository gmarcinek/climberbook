"""JSON shapes shared with the former Next.js API, so the frontend sees identical payloads."""

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any


def iso_timestamp(value: datetime | None) -> str | None:
    """Same format as JavaScript Date.toISOString(): UTC with milliseconds and a Z suffix."""
    if value is None:
        return None
    utc = value.astimezone(UTC)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


def iso_date(value: date | str | None) -> str | None:
    if value is None:
        return None
    return value if isinstance(value, str) else value.isoformat()


def number(value: Decimal | int | float | None) -> float | int | None:
    """numeric columns: node-postgres returns strings that the TS code converts with Number()."""
    if value is None:
        return None
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    return value


def to_json(value: Any) -> Any:
    if isinstance(value, datetime):
        return iso_timestamp(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return number(value)
    if isinstance(value, dict):
        return {key: to_json(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [to_json(item) for item in value]
    return value
