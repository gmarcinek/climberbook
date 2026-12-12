"""Small helpers reproducing JavaScript semantics the former Next.js code relied on."""

import json
import math
import re
from datetime import UTC, date, datetime, timedelta
from typing import Any

# JavaScript String.prototype.trim() whitespace (WhiteSpace + LineTerminator).
JS_WHITESPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009"
    "\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)
DATE_PATTERN = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


class Missing:
    """Stands for JavaScript `undefined` (an absent property)."""

    def __repr__(self) -> str:
        return "undefined"


MISSING: Any = Missing()


def _js_float(text: str) -> int | float:
    value = float(text)
    return int(value) if value.is_integer() else value


def _reject_constant(name: str) -> Any:
    raise ValueError(f"Unexpected token {name} in JSON")


def js_loads(text: str) -> Any:
    """JSON.parse: integral numbers become ints (JS has one number type), NaN/Infinity invalid."""
    return json.loads(text, parse_float=_js_float, parse_constant=_reject_constant)


def parse_request_json(raw: bytes) -> Any:
    """Like `await request.json()`: lenient UTF-8 decoding (BOM dropped), then JSON.parse."""
    text = raw.decode("utf-8", errors="replace")
    if text.startswith("\ufeff"):
        text = text[1:]
    return js_loads(text)


def js_dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def js_trim(value: str) -> str:
    return value.strip(JS_WHITESPACE)


def js_len(value: str) -> int:
    """String length in UTF-16 code units."""
    return len(value.encode("utf-16-le", "surrogatepass")) // 2


def js_slice(value: str, end: int) -> str:
    if js_len(value) <= end:
        return value
    return value.encode("utf-16-le", "surrogatepass")[: end * 2].decode(
        "utf-16-le", "surrogatepass"
    )


def js_truthy(value: Any) -> bool:
    if value is MISSING or value is None or value is False:
        return False
    if isinstance(value, int | float) and not isinstance(value, bool):
        return value != 0
    if isinstance(value, str):
        return value != ""
    return True


def is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def is_integer(value: Any) -> bool:
    """Number.isInteger (integral floats are already ints after js_loads)."""
    return is_number(value) and (isinstance(value, int) or value.is_integer())


def is_object(value: Any) -> bool:
    """`value && typeof value === "object"` (arrays included)."""
    return isinstance(value, dict | list)


def props(value: Any) -> dict[str, Any]:
    """Own JSON properties of a value; arrays and primitives expose none of the ones we read."""
    return value if isinstance(value, dict) else {}


def get(value: Any, key: str) -> Any:
    """`value.key` on a parsed JSON value; raises TypeError on null like JavaScript."""
    if value is None:
        raise TypeError(f"Cannot read properties of null (reading '{key}')")
    return value.get(key, MISSING) if isinstance(value, dict) else MISSING


def iso_date(value: Any) -> bool:
    """Strict YYYY-MM-DD calendar date (years below 100 are rejected like Date.UTC does)."""
    if not isinstance(value, str) or not DATE_PATTERN.fullmatch(value):
        return False
    year, month, day = (int(part) for part in value.split("-"))
    if year < 100:
        return False
    try:
        date(year, month, day)
    except ValueError:
        return False
    return True


def add_days(value: str, amount: int) -> str:
    return (date.fromisoformat(value) + timedelta(days=amount)).isoformat()


def days_from_civil(year: int, month: int, day: int) -> int:
    """Days since 1970-01-01 of a proleptic Gregorian date (day may overflow the month)."""
    year -= month <= 2
    era = (year if year >= 0 else year - 399) // 400
    yoe = year - era * 400
    doy = (153 * (month + (-3 if month > 2 else 9)) + 2) // 5
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    return era * 146097 + doe - 719468 + day - 1


def civil_from_days(days: int) -> str:
    days += 719468
    era = (days if days >= 0 else days - 146096) // 146097
    doe = days - era * 146097
    yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
    year = yoe + era * 400
    doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    mp = (5 * doy + 2) // 153
    day = doy - (153 * mp + 2) // 5 + 1
    month = mp + (3 if mp < 10 else -9)
    year += month <= 2
    return f"{year:04d}-{month:02d}-{day:02d}"


def js_parse_day(value: str) -> int | None:
    """Days since epoch of Date.parse(`${value}T00:00:00Z`) for YYYY-MM-DD input, None for NaN."""
    if not DATE_PATTERN.fullmatch(value):
        return None
    year, month, day = (int(part) for part in value.split("-"))
    if not 1 <= month <= 12 or not 1 <= day <= 31:
        return None
    return days_from_civil(year, month, day)


def epoch_ms(value: datetime) -> int:
    """Date.getTime() of a timestamptz parsed by node-postgres (fraction truncated to ms)."""
    whole = value.replace(microsecond=0).astimezone(UTC)
    millis = math.trunc(1000 * float(f"0.{value.microsecond:06d}")) if value.microsecond else 0
    return int(whole.timestamp()) * 1000 + millis
