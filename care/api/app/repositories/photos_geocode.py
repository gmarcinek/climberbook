"""Reverse geocoding via OpenStreetMap Nominatim (port of lib/server/reverse-geocode.ts).

Their usage policy allows at most 1 request/second with an identifying User-Agent, so calls are
serialized and cached.
"""

import threading
import time
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import httpx

NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse"
USER_AGENT = "climberbook-personal-platform/1.0 (care photos)"
MIN_INTERVAL_SECONDS = 1.1
TIMEOUT_SECONDS = 5.0

_PLACE_KEYS = (
    "city",
    "town",
    "village",
    "hamlet",
    "municipality",
    "suburb",
    "county",
    "state",
)


@dataclass(frozen=True)
class GeoPlace:
    place: str
    country: str
    country_code: str


_cache: dict[str, GeoPlace] = {}
_lock = threading.Lock()
_last_request_at = 0.0
# Tests swap this for an httpx.MockTransport.
transport: httpx.BaseTransport | None = None


def _js_number(value: float) -> str:
    """JavaScript Number#toString for coordinates (no exponent between 1e-7 and 1e21)."""
    value = float(value)
    if value.is_integer() and abs(value) < 1e21:
        return str(int(value))
    text = repr(value)
    if "e" in text and 1e-7 <= abs(value) < 1e21:
        text = format(Decimal(text), "f")
    return text


def _cache_key(latitude: float, longitude: float) -> str:
    return f"{latitude:.3f},{longitude:.3f}"


def _text(address: dict[str, Any], key: str) -> str | None:
    value = address.get(key)
    return None if value is None else str(value)


def _place_from_address(address: dict[str, Any]) -> str:
    for key in _PLACE_KEYS:
        value = _text(address, key)
        if value is not None:
            return value
    return ""


def _request(latitude: float, longitude: float) -> GeoPlace:
    global _last_request_at
    wait = _last_request_at + MIN_INTERVAL_SECONDS - time.monotonic()
    if wait > 0:
        time.sleep(wait)
    _last_request_at = time.monotonic()
    url = (
        f"{NOMINATIM_URL}?format=jsonv2&zoom=14&addressdetails=1&accept-language=pl"
        f"&lat={_js_number(latitude)}&lon={_js_number(longitude)}"
    )
    with httpx.Client(timeout=TIMEOUT_SECONDS, transport=transport) as client:
        response = client.get(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    if not response.is_success:
        raise RuntimeError(f"Nominatim {response.status_code}")
    body = response.json()
    address = body.get("address") if isinstance(body, dict) else None
    if not address:
        return GeoPlace("", "", "")
    return GeoPlace(
        place=_place_from_address(address)[:160],
        country=(_text(address, "country") or "")[:80],
        country_code=(_text(address, "country_code") or "").upper()[:2],
    )


def reverse_geocode(latitude: float, longitude: float) -> GeoPlace | None:
    """None when the lookup failed (try again later); empty strings when nothing is there."""
    key = _cache_key(latitude, longitude)
    with _lock:
        if key in _cache:
            return _cache[key]
        try:
            place = _request(latitude, longitude)
        except Exception:
            # Failures are not cached, so a later call retries.
            return None
        _cache[key] = place
        return place
