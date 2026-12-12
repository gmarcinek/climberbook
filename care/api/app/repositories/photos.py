"""Care photos (port of lib/server/care-photos-repository.ts).

Photo bytes live in care.care_photos.image_data (bytea). JSON shapes match the former Next.js API:
createdAt/takenAt are epoch milliseconds, takenDate is YYYY-MM-DD.
"""

import json
import logging
import math
import re
import threading
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from psycopg.types.json import Jsonb

from app.db import query, query_one, transaction
from app.errors import CareError
from app.repositories.photos_geocode import reverse_geocode
from app.repositories.photos_image import to_stored_jpeg

logger = logging.getLogger(__name__)

# CalendarEventType values except OFFSET, ALTERNATING and TODO.
_EVENT_TYPES = (
    "EVENT",
    "TRIP",
    "BIRTHDAY",
    "MEDICAL",
    "SCHOOL",
    "CAMP",
    "CULINARY",
    "COFFEE",
    "CINEMA",
    "SPORT",
    "SHOPPING",
    "HOLIDAY",
    "VACATION",
    "ERRANDS",
    "TUTORING",
    "WORK",
    "PHONE",
    "PARTY",
    "CULTURE",
    "OUTING",
    "EXTRACURRICULAR",
    "EXPENSE",
)
PHOTO_CATEGORIES = frozenset(
    (
        "WITH_WARD",
        "WARD",
        "CARE",
        "RECEIPT",
        "INVOICE",
        "BILL",
        "PAYMENT_PROOF",
        "PARTY",
        "EXTRA_CLASSES",
        "OUTING",
        "CULTURE",
        *_EVENT_TYPES,
    )
)

PHOTO_TERMS_VERSION = "2026-11-26b"
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_FILES_PER_UPLOAD = 40
GENERIC_ERROR = "Nie udało się przetworzyć zdjęć."

PHOTO_COLUMNS = (
    "id, group_id, taken_date, description, status, width, height, byte_size, created_at, "
    "taken_at, latitude, longitude, altitude, camera, exif, category, place, country, country_code"
)

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_EXIF_KEY = re.compile(r"^[A-Za-z0-9]{1,40}$")
_OTHER_CATEGORY = re.compile(r"^OTHER:[^,]{1,40}$")
# Subset of the ISO formats accepted by V8's Date.parse (clients send Date#toISOString()).
_JS_ISO = re.compile(
    r"^([+-]\d{6}|\d{4})(?:-(\d{2})(?:-(\d{2}))?)?"
    r"(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(Z|[+-]\d{2}:\d{2})?$"
)
# JavaScript String#trim whitespace (Python's str.strip differs for e.g. U+FEFF and U+001C).
_JS_WHITESPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006"
    "\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


# --- JavaScript semantics helpers -------------------------------------------------------------


def _js_trim(value: str) -> str:
    return value.strip(_JS_WHITESPACE)


def _js_slice(value: str, length: int) -> str:
    """String#slice(0, length): counts UTF-16 code units, like the TS code did."""
    if len(value) <= length // 2:
        return value
    units = value.encode("utf-16-le", "surrogatepass")
    if len(units) <= 2 * length:
        return value
    # A cut surrogate pair becomes U+FFFD, as node-postgres encodes lone surrogates.
    sliced = units[: 2 * length].decode("utf-16-le", "surrogatepass")
    return re.sub("[\ud800-\udfff]", "\ufffd", sliced)


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _js_number(value: int | float) -> int | float:
    """Integral numbers serialise without a fraction, as JSON.stringify does."""
    if isinstance(value, float) and value.is_integer() and abs(value) < 2**53:
        return int(value)
    if isinstance(value, int) and abs(value) >= 2**53:
        return float(value)
    return value


def _js_string(value: Any) -> str:
    """String(value) for JSON values."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return value
    if _is_number(value):
        number = _js_number(value)
        return str(number) if isinstance(number, int) else repr(number)
    if isinstance(value, list):
        return ",".join("" if item is None else _js_string(item) for item in value)
    return "[object Object]"


def _js_entries(value: dict[str, Any]) -> list[tuple[str, Any]]:
    """Object.entries order: array-index keys ascending first, then insertion order."""
    indexes = [(k, v) for k, v in value.items() if re.fullmatch(r"0|[1-9]\d*", k)]
    indexes = [(k, v) for k, v in indexes if int(k) < 2**32 - 1]
    index_keys = {k for k, _ in indexes}
    rest = [(k, v) for k, v in value.items() if k not in index_keys]
    return sorted(indexes, key=lambda item: int(item[0])) + rest


def _js_date_parse(value: str) -> int | None:
    """Date.parse for ISO strings: epoch ms or None (NaN); date-times without offset are local."""
    match = _JS_ISO.match(value)
    if not match:
        return None
    year_text, month, day, hour, minute, second, fraction, offset = match.groups()
    if year_text == "-000000":
        return None
    year = int(year_text)
    month_n, day_n = int(month or 1), int(day or 1)
    hour_n, minute_n, second_n = int(hour or 0), int(minute or 0), int(second or 0)
    if not (1 <= month_n <= 12 and 1 <= day_n <= 31):
        return None
    if hour_n > 24 or minute_n > 59 or second_n > 59:
        return None
    if hour_n == 24 and (minute_n or second_n or (fraction and int(fraction))):
        return None
    if not 1 <= year <= 9999:
        # Out of Python's datetime range; such dates are rejected by the callers anyway.
        return -1 if year < 1 else 10**16
    millis = int(fraction[:3].ljust(3, "0")) if fraction else 0
    local = datetime(year, month_n, 1) + timedelta(
        days=day_n - 1, hours=hour_n, minutes=minute_n, seconds=second_n, milliseconds=millis
    )
    if hour is None:
        aware = local.replace(tzinfo=UTC)
    elif offset is None:
        aware = local.astimezone()
    elif offset == "Z":
        aware = local.replace(tzinfo=UTC)
    else:
        sign = -1 if offset[0] == "-" else 1
        delta = timedelta(hours=int(offset[1:3]), minutes=int(offset[4:6]))
        aware = local.replace(tzinfo=UTC) - sign * delta
    return (aware - _EPOCH) // timedelta(milliseconds=1)


def _epoch_ms(value: datetime) -> int:
    """Date#getTime() of a node-postgres timestamptz (fraction parsed as 1000 * parseFloat)."""
    utc = value.astimezone(UTC)
    seconds = (utc.replace(microsecond=0) - _EPOCH) // timedelta(seconds=1)
    return seconds * 1000 + math.trunc(1000 * float(f"0.{utc.microsecond:06d}"))


def _now_ms() -> int:
    return (datetime.now(UTC) - _EPOCH) // timedelta(milliseconds=1)


def is_iso_date(value: Any) -> bool:
    """YYYY-MM-DD accepted by Date.parse (V8 allows day 31 in any month, Postgres may not)."""
    if not isinstance(value, str) or not _ISO_DATE.match(value):
        return False
    month, day = int(value[5:7]), int(value[8:10])
    return 1 <= month <= 12 and 1 <= day <= 31


def is_uuid(value: str) -> bool:
    return bool(_UUID.match(value))


# --- normalisation -----------------------------------------------------------------------------


def _finite_in(value: Any, low: float, high: float) -> int | float | None:
    if _is_number(value) and math.isfinite(value) and low <= value <= high:
        return _js_number(value)
    return None


def _reject_constant(_name: str) -> None:
    raise ValueError("not JSON")


def normalize_metadata(value: Any) -> dict[str, Any]:
    """EXIF is read in the browser (before resizing drops it) and sent as JSON per file."""
    data: dict[str, Any] = {}
    if isinstance(value, str):
        try:
            parsed = json.loads(value, parse_constant=_reject_constant)
        except (ValueError, RecursionError):
            parsed = None
        if isinstance(parsed, dict):
            data = parsed
    taken_at = _js_date_parse(data["takenAt"]) if isinstance(data.get("takenAt"), str) else None
    exif: dict[str, str | int | float] = {}
    raw_exif = data.get("exif")
    if isinstance(raw_exif, dict):
        for key, item in _js_entries(raw_exif)[:30]:
            if not _EXIF_KEY.match(key):
                continue
            if _is_number(item) and math.isfinite(item):
                exif[key] = _js_number(item)
            if isinstance(item, str):
                exif[key] = _js_slice(item, 120)
    camera = data.get("camera")
    return {
        "takenAt": taken_at
        if taken_at is not None and 0 < taken_at < _now_ms() + 86_400_000
        else None,
        "latitude": _finite_in(data.get("latitude"), -90, 90),
        "longitude": _finite_in(data.get("longitude"), -180, 180),
        "altitude": _finite_in(data.get("altitude"), -1000, 100_000),
        "camera": _js_slice(_js_trim(camera), 120) if isinstance(camera, str) else "",
        "exif": exif,
    }


def normalize_group_id(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str) or len(value.encode("utf-16-le", "surrogatepass")) > 400:
        raise CareError("Nieprawidłowe wydarzenie zdjęcia.")
    return _js_trim(value) or None


def normalize_description(value: Any) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise CareError("Nieprawidłowy opis zdjęcia.")
    return _js_slice(_js_trim(value), 2000)


# --- serialisation -----------------------------------------------------------------------------


def _optional_number(value: Any) -> int | float | None:
    return None if value is None else _js_number(value)


def to_photo(row: dict[str, Any]) -> dict[str, Any]:
    taken_date = row["taken_date"]
    return {
        "id": str(row["id"]),
        "groupId": row["group_id"],
        "takenDate": taken_date.isoformat() if isinstance(taken_date, date) else taken_date,
        "description": row["description"],
        "status": row["status"],
        "width": row["width"],
        "height": row["height"],
        "byteSize": row["byte_size"],
        "createdAt": _epoch_ms(row["created_at"]),
        "takenAt": _epoch_ms(row["taken_at"]) if row["taken_at"] is not None else None,
        "latitude": _optional_number(row["latitude"]),
        "longitude": _optional_number(row["longitude"]),
        "altitude": _optional_number(row["altitude"]),
        "camera": row["camera"],
        "exif": row["exif"] or {},
        "category": row["category"],
        "place": row["place"] or "",
        "country": row["country"] or "",
        "countryCode": row["country_code"] or "",
    }


# --- places ------------------------------------------------------------------------------------


def resolve_place(
    owner_user_id: str, photo_id: str, latitude: float, longitude: float
) -> dict[str, Any] | None:
    geo = reverse_geocode(latitude, longitude)
    if geo is None:
        return None
    row = query_one(
        f"""
        update care.care_photos set place = %s, country = %s, country_code = %s
        where owner_user_id = %s and id = %s
        returning {PHOTO_COLUMNS}
        """,
        [geo.place, geo.country, geo.country_code, owner_user_id, photo_id],
    )
    return to_photo(row) if row else None


_backfilling_owners: set[str] = set()
_backfill_lock = threading.Lock()


def backfill_places(owner_user_id: str) -> None:
    """Older photos were saved before places were resolved; fill them in (best effort)."""
    with _backfill_lock:
        if owner_user_id in _backfilling_owners:
            return
        _backfilling_owners.add(owner_user_id)
    try:
        missing = query(
            """
            select id, latitude, longitude from care.care_photos
            where owner_user_id = %s and place is null
              and latitude is not null and longitude is not null
            order by created_at desc
            limit 50
            """,
            [owner_user_id],
        )
        for row in missing:
            resolve_place(owner_user_id, str(row["id"]), row["latitude"], row["longitude"])
    except Exception:
        pass
    finally:
        with _backfill_lock:
            _backfilling_owners.discard(owner_user_id)


# --- consent -----------------------------------------------------------------------------------


def has_photo_consent(owner_user_id: str) -> bool:
    row = query_one(
        "select terms_version from care.care_photo_consents where owner_user_id = %s",
        [owner_user_id],
    )
    return bool(row) and row["terms_version"] == PHOTO_TERMS_VERSION


def accept_photo_terms(owner_user_id: str, terms_version: Any) -> None:
    if terms_version != PHOTO_TERMS_VERSION:
        raise CareError("Zaakceptuj aktualną wersję regulaminu.")
    query(
        """
        insert into care.care_photo_consents (owner_user_id, terms_version, accepted_at)
        values (%s, %s, now())
        on conflict (owner_user_id)
        do update set terms_version = excluded.terms_version, accepted_at = now()
        """,
        [owner_user_id, PHOTO_TERMS_VERSION],
    )


# --- photos ------------------------------------------------------------------------------------


def upload_care_photos(
    owner_user_id: str,
    files: list[bytes],
    *,
    group_id: Any = None,
    description: Any = None,
    taken_dates: list[Any] | None = None,
    metadata: list[Any] | None = None,
    proof: bool = False,
) -> list[dict[str, Any]]:
    if not has_photo_consent(owner_user_id):
        raise CareError("Najpierw zaakceptuj regulamin zdjęć.", 403)
    if not files:
        raise CareError("Nie wybrano zdjęć.")
    if len(files) > MAX_FILES_PER_UPLOAD:
        raise CareError(f"Możesz dodać najwyżej {MAX_FILES_PER_UPLOAD} zdjęć naraz.")
    group = normalize_group_id(group_id)
    text = normalize_description(description)
    today = datetime.now(UTC).date().isoformat()
    taken_dates = taken_dates or []
    metadata = metadata or []

    saved: list[dict[str, Any]] = []
    for index, data in enumerate(files):
        if len(data) > MAX_UPLOAD_BYTES:
            raise CareError("Zdjęcie jest większe niż 25 MB.")
        image, width, height = to_stored_jpeg(data)
        taken_date = taken_dates[index] if index < len(taken_dates) else None
        meta = normalize_metadata(metadata[index] if index < len(metadata) else None)
        taken_at = meta["takenAt"]
        row = query_one(
            f"""
            insert into care.care_photos (
              id, owner_user_id, group_id, taken_date, description, status,
              width, height, byte_size, image_data,
              taken_at, latitude, longitude, altitude, camera, exif, category
            )
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            returning {PHOTO_COLUMNS}
            """,
            [
                str(uuid.uuid4()),
                owner_user_id,
                group,
                taken_date if is_iso_date(taken_date) else today,
                text,
                "confirmed" if proof else "pending",
                width,
                height,
                len(image),
                image,
                None if taken_at is None else _EPOCH + timedelta(milliseconds=taken_at),
                meta["latitude"],
                meta["longitude"],
                meta["altitude"],
                meta["camera"],
                Jsonb(meta["exif"]),
                "PAYMENT_PROOF" if proof else "",
            ],
        )
        assert row is not None
        photo = to_photo(row)
        with_place = None
        if photo["latitude"] is not None and photo["longitude"] is not None:
            try:
                with_place = resolve_place(
                    owner_user_id, photo["id"], photo["latitude"], photo["longitude"]
                )
            except Exception:
                with_place = None
        saved.append(with_place or photo)
    return saved


def list_care_photos(
    owner_user_id: str,
    *,
    status: str | None = None,
    group_id: str | None = None,
    start: str | None = None,
    end: str | None = None,
) -> list[dict[str, Any]]:
    rows = query(
        f"""
        select {PHOTO_COLUMNS}
        from care.care_photos
        where owner_user_id = %(owner)s
          and (%(status)s::text is null or status = %(status)s)
          and (%(group)s::text is null or group_id = %(group)s)
          and (%(start)s::date is null or taken_date >= %(start)s::date)
          and (%(end)s::date is null or taken_date <= %(end)s::date)
        order by taken_date desc, created_at desc
        """,
        {
            "owner": owner_user_id,
            "status": status if status in ("pending", "confirmed") else None,
            "group": group_id or None,
            "start": start if is_iso_date(start) else None,
            "end": end if is_iso_date(end) else None,
        },
    )
    return [to_photo(row) for row in rows]


def get_care_photo_image(owner_user_id: str, photo_id: str) -> bytes | None:
    if not is_uuid(photo_id):
        return None
    row = query_one(
        "select image_data from care.care_photos where owner_user_id = %s and id = %s",
        [owner_user_id, photo_id],
    )
    return bytes(row["image_data"]) if row else None


def update_care_photos(owner_user_id: str, ids: list[str], changes: Any) -> list[dict[str, Any]]:
    valid_ids = [item for item in ids if is_uuid(item)]
    if not valid_ids:
        raise CareError("Brak zdjęć do zmiany.")
    if isinstance(changes, list):
        changes = {}
    if not isinstance(changes, dict):
        # `"status" in input` throws a TypeError for primitives in the TS version.
        raise TypeError("photo changes must be an object")
    changes = dict(changes)
    if "status" in changes and changes["status"] not in ("pending", "confirmed"):
        raise CareError("Nieprawidłowy status zdjęcia.")
    if "category" in changes:
        raw = changes["category"]
        categories = [
            part.strip(_JS_WHITESPACE)
            for part in ("" if raw is None else _js_string(raw)).split(",")
        ]
        categories = [category for category in categories if category]
        if len(categories) > 12 or any(
            category not in PHOTO_CATEGORIES and not _OTHER_CATEGORY.match(category)
            for category in categories
        ):
            raise CareError("Nieprawidłowy typ zdjęcia.")
        changes["category"] = ",".join(dict.fromkeys(categories))
    if "takenDate" in changes and not is_iso_date(changes["takenDate"]):
        raise CareError("Nieprawidłowa data zdjęcia.")
    has_description = "description" in changes
    description = normalize_description(changes["description"]) if has_description else ""
    has_group = "groupId" in changes
    group = normalize_group_id(changes["groupId"]) if has_group else None
    has_taken_date = "takenDate" in changes
    status = changes.get("status")
    rows = query(
        f"""
        update care.care_photos set
          description = case when %(has_description)s::boolean then %(description)s
            else description end,
          group_id = case when %(has_group)s::boolean then %(group)s else group_id end,
          taken_date = case when %(has_taken_date)s::boolean then %(taken_date)s::date
            else taken_date end,
          status = coalesce(%(status)s, status),
          category = case when %(has_category)s::boolean then %(category)s else category end,
          updated_at = now()
        where owner_user_id = %(owner)s and id = any(%(ids)s::uuid[])
        returning {PHOTO_COLUMNS}
        """,
        {
            "owner": owner_user_id,
            "ids": valid_ids,
            "has_description": has_description,
            "description": description,
            "has_group": has_group,
            "group": group,
            "has_taken_date": has_taken_date,
            "taken_date": changes["takenDate"] if has_taken_date else None,
            "status": status if isinstance(status, str) else None,
            "has_category": "category" in changes,
            "category": changes["category"] if "category" in changes else "",
        },
    )
    return [to_photo(row) for row in rows]


def delete_care_photo(owner_user_id: str, photo_id: str) -> None:
    if not is_uuid(photo_id):
        raise CareError("Nieprawidłowe zdjęcie.")
    with transaction() as conn:
        # Expenses keep their other proofs: the next one becomes the main proof.
        conn.execute(
            """
            update care.care_expenses set
              photo_id = case
                when photo_id = %(id)s::uuid then (extra_photo_ids ->> 0)::uuid
                else photo_id
              end,
              extra_photo_ids = case
                when photo_id = %(id)s::uuid then extra_photo_ids - 0
                else extra_photo_ids - %(id)s::text
              end
            where owner_user_id = %(owner)s
              and (photo_id = %(id)s::uuid or extra_photo_ids ? %(id)s::text)
            """,
            {"owner": owner_user_id, "id": photo_id},
        )
        conn.execute(
            "delete from care.care_photos where owner_user_id = %s and id = %s",
            [owner_user_id, photo_id],
        )
