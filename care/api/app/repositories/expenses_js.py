"""JavaScript semantics the expense validation relies on (string length, trim, Date.parse)."""

import re
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any

_JS_WHITESPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
    "\u2028\u2029\u202f\u205f\u3000\ufeff"
)
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
_ISO = re.compile(
    r"(?P<year>[0-9]{4}|[+-][0-9]{6})(?:-(?P<month>[0-9]{2})(?:-(?P<day>[0-9]{2}))?)?"
    r"(?:[T ](?P<hour>[0-9]{2}):(?P<minute>[0-9]{2})"
    r"(?::(?P<second>[0-9]{2})(?:\.(?P<fraction>[0-9]+))?)?"
    r"(?P<zone>Z|[+-][0-9]{2}:[0-9]{2})?)?"
)


def is_number(value: Any) -> bool:
    """typeof value === "number" (JSON booleans are not numbers)."""
    return isinstance(value, int | float) and not isinstance(value, bool)


def is_integer(value: Any) -> bool:
    """Number.isInteger: 5 and 5.0 both count."""
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return True
    return isinstance(value, float) and value.is_integer()


def js_trim(value: str) -> str:
    return value.strip(_JS_WHITESPACE)


def js_length(value: str) -> int:
    """String.prototype.length counts UTF-16 code units."""
    return len(value.encode("utf-16-le")) // 2


def js_slice(value: str, end: int) -> str:
    """value.slice(0, end) in UTF-16 code units; a split surrogate pair becomes U+FFFD like Node."""
    if len(value) <= end // 2 or js_length(value) <= end:
        return value
    units = value.encode("utf-16-le")[: end * 2]
    return units.decode("utf-16-le", errors="replace")


def epoch_ms(value: datetime) -> int:
    """Date.getTime(): milliseconds since the epoch, sub-millisecond part dropped."""
    return (value - _EPOCH) // timedelta(milliseconds=1)


def parse_js_date(value: str) -> datetime | None:
    """Date.parse for the ISO formats (and RFC 2822 dates); None where JavaScript gives NaN."""
    match = _ISO.fullmatch(value)
    if match:
        return _from_iso(match)
    try:
        parsed = parsedate_to_datetime(value)
    except (TypeError, ValueError, IndexError):
        return None
    return parsed if parsed.tzinfo else parsed.astimezone()


def _from_iso(match: re.Match[str]) -> datetime | None:
    parts = match.groupdict()
    year = int(parts["year"])
    if parts["year"] == "-000000":
        return None
    month = int(parts["month"] or 1)
    day = int(parts["day"] or 1)
    hour = int(parts["hour"] or 0)
    minute = int(parts["minute"] or 0)
    second = int(parts["second"] or 0)
    micro = int((parts["fraction"] or "0")[:3].ljust(3, "0")) * 1000
    extra = timedelta()
    if hour == 24 and minute == 0 and second == 0 and micro == 0:
        hour, extra = 0, timedelta(days=1)
    try:
        moment = datetime(year, month, day, hour, minute, second, micro)
    except ValueError:
        return None
    zone = parts["zone"]
    if parts["hour"] is None or zone == "Z":
        # Date-only forms are UTC, date-time forms without an offset are local time.
        return moment.replace(tzinfo=UTC) + extra
    if zone is None:
        return moment.astimezone() + extra
    sign = 1 if zone[0] == "+" else -1
    hours, minutes = int(zone[1:3]), int(zone[4:6])
    if hours > 23 or minutes > 59:
        return None
    offset = timedelta(hours=hours, minutes=minutes) * sign
    return moment.replace(tzinfo=UTC) - offset + extra
