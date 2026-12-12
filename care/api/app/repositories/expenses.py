"""Care expenses and recurring expense series (port of lib/server/care-expenses-repository.ts)."""

import calendar
import json
import math
import re
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from psycopg import Connection

from app.db import query, transaction
from app.errors import CareError
from app.repositories.expenses_js import (
    epoch_ms,
    is_integer,
    is_number,
    js_length,
    js_slice,
    js_trim,
    parse_js_date,
)
from app.serialize import iso_date, iso_timestamp, number


class CareExpenseError(CareError):
    pass


GENERIC_ERROR = "Nie udało się przetworzyć wydatków."

# Marks a key missing from the request body (JavaScript `undefined`, unlike `null`).
MISSING: Any = object()

EXPENSE_COLUMNS = (
    "id, group_id, photo_id, extra_photo_ids, spent_date, spent_time, amount, currency, name, "
    "description, payer, ward_ids, kind, category, period_month, recipient, alimony_basis, "
    "series_id, confirmed_at, created_at, updated_at"
)

# Effective day of a listed expense; RETURNING clauses fall back to spent_date.
DAY_COLUMN = """coalesce(spent_date, (
  select min(ranges.start_date) from care.care_event_ranges ranges
  where ranges.owner_user_id = care_expenses.owner_user_id
    and ranges.group_id = care_expenses.group_id
)) as day"""

MAX_EXPENSES_PER_SYNC = 100
MAX_EXPENSE_PHOTOS = 20

EXPENSE_CATEGORIES = (
    "rent",
    "loan",
    "insurance",
    "internet",
    "canteen",
    "tutoring",
    "groceries",
    "outings",
    "clothes",
    "entertainment",
    "activities",
    "health",
    "education",
    "other",
)

_MONTH = re.compile(r"[0-9]{4}-(0[1-9]|1[0-2])")
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_CURRENCY = re.compile(r"[A-Z]{3}")


def _str(value: Any) -> str | None:
    return None if value is None else str(value)


def _month(value: date | str | None) -> str | None:
    text = iso_date(value)
    return text[:7] if text else None


def _string_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, str) and item]


def _get(value: dict[str, Any], key: str) -> Any:
    return value.get(key, MISSING)


def _absent(value: Any, *, empty: bool = False) -> bool:
    """value === undefined || value === null (|| value === "" when empty)."""
    return value is MISSING or value is None or (empty and value == "")


def _as_object(value: Any) -> dict[str, Any] | None:
    """`!input || typeof input !== "object"` rejects; arrays are objects without our keys."""
    if isinstance(value, dict):
        return value
    if isinstance(value, list):
        return {}
    return None


def _utc_year(year: int) -> int:
    # Date.UTC maps years 0–99 to 1900–1999.
    return year + 1900 if 0 <= year <= 99 else year


def _last_day(year: int, month: int) -> int:
    return calendar.monthrange(_utc_year(year), month)[1]


def to_expense(row: dict[str, Any]) -> dict[str, Any]:
    photo_id = _str(row["photo_id"])
    spent_date = iso_date(row["spent_date"])
    day = row.get("day")
    return {
        "id": str(row["id"]),
        "groupId": row["group_id"],
        "photoId": photo_id,
        "photoIds": (
            [photo_id, *[i for i in _string_list(row["extra_photo_ids"]) if i != photo_id]]
            if photo_id
            else []
        ),
        "date": spent_date,
        "time": row["spent_time"],
        "amount": number(row["amount"]),
        "currency": row["currency"],
        "name": row["name"],
        "description": row["description"],
        "payer": row["payer"],
        "wardIds": _string_list(row["ward_ids"]),
        "kind": "alimony" if row["kind"] == "alimony" else "expense",
        "category": row["category"] if row["category"] is not None else "",
        "periodMonth": _month(row["period_month"]),
        "recipient": row["recipient"],
        "alimonyBasis": (
            row["alimony_basis"] if row["alimony_basis"] in ("court", "voluntary") else None
        ),
        "seriesId": _str(row["series_id"]),
        "confirmedAt": iso_timestamp(row["confirmed_at"]) if row["confirmed_at"] else None,
        "day": iso_date(day) if day is not None else spent_date,
        "createdAt": epoch_ms(row["created_at"]),
        "updatedAt": epoch_ms(row["updated_at"]),
    }


def is_month(value: Any) -> bool:
    return isinstance(value, str) and _MONTH.fullmatch(value) is not None


def is_uuid(value: Any) -> bool:
    return isinstance(value, str) and _UUID.fullmatch(value) is not None


def is_iso_date(value: Any) -> bool:
    if not isinstance(value, str) or not _DATE.fullmatch(value):
        return False
    year, month, day = (int(part) for part in value.split("-"))
    if _utc_year(year) != year:
        return False
    return 1 <= month <= 12 and 1 <= day <= _last_day(year, month)


def _normalize_category(value: Any) -> str:
    if _absent(value, empty=True):
        return ""
    if not isinstance(value, str) or value not in EXPENSE_CATEGORIES:
        raise CareExpenseError("Nieprawidłowa kategoria wydatku.")
    return value


def _normalize_alimony_basis(value: Any) -> str | None:
    if _absent(value, empty=True):
        return None
    if value not in ("court", "voluntary") or not isinstance(value, str):
        raise CareExpenseError("Nieprawidłowa podstawa alimentów.")
    return value


def _optional_text(value: Any, max_length: int, error: str) -> str:
    if _absent(value):
        return ""
    if not isinstance(value, str):
        raise CareExpenseError(error)
    return js_slice(js_trim(value), max_length)


def _optional_id(value: Any, max_length: int, error: str) -> str | None:
    if _absent(value, empty=True):
        return None
    if not isinstance(value, str) or js_length(value) > max_length:
        raise CareExpenseError(error)
    return js_trim(value) or None


def _normalize_ward_ids(raw: Any) -> list[str]:
    if not isinstance(raw, list) or len(raw) > 20:
        raise CareExpenseError("Nieprawidłowi odbiorcy wydatku.")
    ward_ids: list[str] = []
    for item in raw:
        # Ward uuid or a caregiver subject id (self:<id>, caregiver:<id>, other:<id>).
        if not isinstance(item, str) or not js_trim(item) or js_length(item) > 250:
            raise CareExpenseError("Nieprawidłowi odbiorcy wydatku.")
        ward_ids.append(js_trim(item))
    return list(dict.fromkeys(ward_ids))


def _normalize_confirmed_at(value: Any) -> Any:
    if value is MISSING:
        return MISSING
    if value is None or value == "":
        return None
    parsed = parse_js_date(value) if isinstance(value, str) else None
    if parsed is None:
        raise CareExpenseError("Nieprawidłowa data potwierdzenia.")
    return iso_timestamp(parsed)


def _round_amount(amount: float) -> int | float:
    rounded = math.floor(float(amount) * 100 + 0.5) / 100
    return int(rounded) if rounded.is_integer() else rounded


def normalize_expense(raw: Any) -> dict[str, Any]:
    value = _as_object(raw)
    if value is None:
        raise CareExpenseError("Brakuje danych wydatku.")

    amount = _get(value, "amount")
    if not is_number(amount) or not math.isfinite(amount) or amount < 0 or amount >= 1_000_000_000:
        raise CareExpenseError("Nieprawidłowa kwota wydatku.")

    currency = _get(value, "currency")
    if _absent(currency, empty=True):
        currency = "PLN"
    if not isinstance(currency, str) or not _CURRENCY.fullmatch(currency):
        raise CareExpenseError("Nieprawidłowa waluta wydatku.")

    spent_date = _get(value, "date")
    if _absent(spent_date, empty=True):
        spent_date = None
    if spent_date is not None and not is_iso_date(spent_date):
        raise CareExpenseError("Nieprawidłowa data wydatku.")

    time = _get(value, "time")
    if _absent(time):
        time = None
    if time is not None and (not is_integer(time) or time < 0 or time >= 1440):
        raise CareExpenseError("Nieprawidłowa godzina wydatku.")
    if time is not None and spent_date is None:
        raise CareExpenseError("Godzina wydatku wymaga daty.")

    group_id = _optional_id(_get(value, "groupId"), 200, "Nieprawidłowe wydarzenie wydatku.")
    if spent_date is None and group_id is None:
        raise CareExpenseError("Wydatek musi mieć datę albo wydarzenie.")

    single_photo_id = _optional_id(_get(value, "photoId"), 36, "Nieprawidłowe zdjęcie wydatku.")
    if single_photo_id is not None and not is_uuid(single_photo_id):
        raise CareExpenseError("Nieprawidłowe zdjęcie wydatku.")
    # `photoIds` lists every proof; a separately sent `photoId` (e.g. a newly attached
    # confirmation) goes first.
    photo_id = single_photo_id
    extra_photo_ids: Any = MISSING
    photo_ids = _get(value, "photoIds")
    if not _absent(photo_ids):
        if (
            not isinstance(photo_ids, list)
            or len(photo_ids) > MAX_EXPENSE_PHOTOS
            or not all(is_uuid(item) for item in photo_ids)
        ):
            raise CareExpenseError("Nieprawidłowe zdjęcia wydatku.")
        combined = [*([single_photo_id] if single_photo_id else []), *photo_ids]
        every = list(dict.fromkeys(combined))[:MAX_EXPENSE_PHOTOS]
        photo_id = every[0] if every else None
        extra_photo_ids = every[1:]

    raw_ward_ids = _get(value, "wardIds")
    ward_ids = _normalize_ward_ids([] if _absent(raw_ward_ids) else raw_ward_ids)

    kind = _get(value, "kind")
    if _absent(kind):
        kind = "expense"
    if not isinstance(kind, str) or kind not in ("expense", "alimony"):
        raise CareExpenseError("Nieprawidłowy rodzaj wydatku.")

    period_month = _get(value, "periodMonth")
    if _absent(period_month, empty=True):
        period_month = None
    if period_month is not None and not is_month(period_month):
        raise CareExpenseError("Nieprawidłowy miesiąc wydatku.")

    name = _optional_text(_get(value, "name"), 200, "Nieprawidłowa nazwa wydatku.")
    description = _optional_text(_get(value, "description"), 2000, "Nieprawidłowy opis wydatku.")
    payer = _optional_id(_get(value, "payer"), 250, "Nieprawidłowy płatnik wydatku.")
    category = _normalize_category(_get(value, "category"))
    recipient = _optional_id(_get(value, "recipient"), 250, "Nieprawidłowy odbiorca wydatku.")
    alimony_basis = (
        _normalize_alimony_basis(_get(value, "alimonyBasis")) if kind == "alimony" else None
    )
    return {
        "groupId": group_id,
        "photoId": photo_id,
        "extraPhotoIds": extra_photo_ids,
        "date": spent_date,
        "time": int(time) if time is not None else None,
        "amount": _round_amount(amount),
        "currency": currency,
        "name": name,
        "description": description,
        "payer": payer,
        "wardIds": ward_ids,
        "kind": kind,
        "category": category,
        "periodMonth": period_month,
        "recipient": recipient,
        "alimonyBasis": alimony_basis,
        "confirmedAt": _normalize_confirmed_at(_get(value, "confirmedAt")),
    }


def confirmable_from(day: str) -> str:
    """Entries can be confirmed at the earliest one month before their day."""
    year, month, day_of_month = (int(part) for part in day.split("-"))
    year, month = (year - 1, 12) if month == 1 else (year, month - 1)
    # Clamp e.g. 31 March → 28/29 February.
    return f"{year:04d}-{month:02d}-{min(day_of_month, _last_day(year, month)):02d}"


def _today_iso() -> str:
    return datetime.now(UTC).date().isoformat()


def expense_unlock_code(expense_id: str) -> str:
    """Short code (first 8 characters of the id) that unlocks a confirmed past alimony entry."""
    return expense_id[:8].lower()


def _assert_confirmable(expense: dict[str, Any]) -> None:
    confirmed_at = expense["confirmedAt"]
    confirms = bool(expense["photoId"]) or (confirmed_at is not MISSING and bool(confirmed_at))
    if confirms and expense["date"] and _today_iso() < confirmable_from(expense["date"]):
        raise CareExpenseError("Wpis można potwierdzić najwcześniej miesiąc przed terminem.")


def _is_locked_row(row: dict[str, Any]) -> bool:
    spent_date = iso_date(row["spent_date"])
    return (
        row["kind"] == "alimony"
        and bool(row["photo_id"] or row["confirmed_at"])
        and bool(spent_date)
        and spent_date <= _today_iso()
    )


def _run(conn: Connection | None, sql: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    if conn is None:
        return query(sql, params)
    cursor = conn.execute(sql, params)
    return cursor.fetchall() if cursor.description else []


def _assert_unlocked(owner_user_id: str, expense_id: str, code: Any) -> None:
    rows = query(
        f"select {EXPENSE_COLUMNS} from care.care_expenses "
        "where owner_user_id = %(owner)s and id = %(id)s",
        {"owner": owner_user_id, "id": expense_id},
    )
    if (
        rows
        and _is_locked_row(rows[0])
        and (not isinstance(code, str) or js_trim(code).lower() != expense_unlock_code(expense_id))
    ):
        raise CareExpenseError(
            "Potwierdzone alimenty są zablokowane. Podaj kod wpisu, aby je zmienić.", 403
        )


def _assert_own_photo(
    conn: Connection | None, owner_user_id: str, photo_id: str | None, extra: list[str]
) -> None:
    ids = list(dict.fromkeys([*([photo_id] if photo_id else []), *extra]))
    if not ids:
        return
    rows = _run(
        conn,
        "select 1 from care.care_photos "
        "where owner_user_id = %(owner)s and id = any(%(ids)s::uuid[])",
        {"owner": owner_user_id, "ids": ids},
    )
    if len(rows) != len(ids):
        raise CareExpenseError("Nie znaleziono zdjęcia wydatku.")


def _amount_param(amount: int | float) -> Decimal:
    # node-postgres sends String(number); repr matches it for these amounts.
    return Decimal(repr(amount))


def _expense_params(expense: dict[str, Any]) -> dict[str, Any]:
    confirmed_at = expense["confirmedAt"]
    return {
        "group_id": expense["groupId"],
        "photo_id": expense["photoId"],
        "spent_date": expense["date"],
        "spent_time": expense["time"],
        "amount": _amount_param(expense["amount"]),
        "currency": expense["currency"],
        "name": expense["name"],
        "description": expense["description"],
        "payer": expense["payer"],
        "ward_ids": json.dumps(expense["wardIds"]),
        "kind": expense["kind"],
        "category": expense["category"],
        "period_month": expense["periodMonth"],
        "recipient": expense["recipient"],
        "alimony_basis": expense["alimonyBasis"],
        "confirmed_at": None if confirmed_at is MISSING else confirmed_at,
    }


def _insert_expense(
    conn: Connection | None, owner_user_id: str, expense: dict[str, Any]
) -> dict[str, Any]:
    extra = expense["extraPhotoIds"]
    extra_photo_ids = (extra if extra is not MISSING else []) if expense["photoId"] else []
    _assert_own_photo(conn, owner_user_id, expense["photoId"], extra_photo_ids)
    rows = _run(
        conn,
        f"""
        insert into care.care_expenses (
          id, owner_user_id, group_id, photo_id, spent_date, spent_time,
          amount, currency, name, description, payer, ward_ids, kind,
          category, period_month, recipient, alimony_basis, confirmed_at,
          extra_photo_ids
        )
        values (
          %(id)s, %(owner)s, %(group_id)s, %(photo_id)s, %(spent_date)s, %(spent_time)s,
          %(amount)s, %(currency)s, %(name)s, %(description)s, %(payer)s, %(ward_ids)s::jsonb,
          %(kind)s, %(category)s, (%(period_month)s::text || '-01')::date, %(recipient)s,
          %(alimony_basis)s, %(confirmed_at)s::timestamptz, %(extra_photo_ids)s::jsonb
        )
        returning {EXPENSE_COLUMNS}
        """,
        {
            "id": str(uuid.uuid4()),
            "owner": owner_user_id,
            **_expense_params(expense),
            "extra_photo_ids": json.dumps(extra_photo_ids),
        },
    )
    return to_expense(rows[0])


def _update_expense(
    conn: Connection | None, owner_user_id: str, expense_id: str, expense: dict[str, Any]
) -> dict[str, Any] | None:
    extra = expense["extraPhotoIds"]
    _assert_own_photo(
        conn, owner_user_id, expense["photoId"], extra if extra is not MISSING else []
    )
    rows = _run(
        conn,
        f"""
        update care.care_expenses set
          group_id = %(group_id)s, photo_id = %(photo_id)s, spent_date = %(spent_date)s,
          spent_time = %(spent_time)s, amount = %(amount)s, currency = %(currency)s,
          name = %(name)s, description = %(description)s, payer = %(payer)s,
          ward_ids = %(ward_ids)s::jsonb,
          kind = %(kind)s,
          category = %(category)s,
          period_month = (%(period_month)s::text || '-01')::date,
          recipient = %(recipient)s,
          alimony_basis = %(alimony_basis)s,
          confirmed_at = case when %(set_confirmed)s::boolean
            then %(confirmed_at)s::timestamptz else confirmed_at end,
          extra_photo_ids = case
            when %(photo_id)s::uuid is null then '[]'::jsonb
            when %(set_extra)s::boolean then %(extra_photo_ids)s::jsonb
            else extra_photo_ids - %(photo_id)s::text
          end,
          updated_at = now()
        where owner_user_id = %(owner)s and id = %(id)s
        returning {EXPENSE_COLUMNS}
        """,
        {
            "owner": owner_user_id,
            "id": expense_id,
            **_expense_params(expense),
            "set_confirmed": expense["confirmedAt"] is not MISSING,
            "set_extra": extra is not MISSING,
            "extra_photo_ids": json.dumps(extra if extra is not MISSING else []),
        },
    )
    return to_expense(rows[0]) if rows else None


def list_care_expenses(
    owner_user_id: str,
    group_id: str | None = None,
    photo_id: str | None = None,
    start: str | None = None,
    end: str | None = None,
) -> list[dict[str, Any]]:
    # The full list also materializes recurring entries that came due since.
    if not group_id and not photo_id:
        _generate_series_expenses(None, owner_user_id)
    rows = query(
        f"""
        select {EXPENSE_COLUMNS}, {DAY_COLUMN}
        from care.care_expenses
        where owner_user_id = %(owner)s
          and (%(group)s::text is null or group_id = %(group)s)
          and (%(photo)s::uuid is null or photo_id = %(photo)s or extra_photo_ids ? %(photo)s::text)
          and (%(start)s::date is null or spent_date >= %(start)s::date)
          and (%(end)s::date is null or spent_date <= %(end)s::date)
        order by spent_date desc nulls last, spent_time desc nulls last, created_at desc
        """,
        {
            "owner": owner_user_id,
            "group": group_id or None,
            "photo": photo_id if is_uuid(photo_id) else None,
            "start": start if is_iso_date(start) else None,
            "end": end if is_iso_date(end) else None,
        },
    )
    return [to_expense(row) for row in rows]


def create_care_expense(owner_user_id: str, raw: Any) -> dict[str, Any]:
    expense = normalize_expense(raw)
    _assert_confirmable(expense)
    return _insert_expense(None, owner_user_id, expense)


def update_care_expense(owner_user_id: str, expense_id: str, raw: Any) -> dict[str, Any]:
    if not is_uuid(expense_id):
        raise CareExpenseError("Nieprawidłowy wydatek.")
    unlock_code = raw.get("unlockCode", MISSING) if isinstance(raw, dict) else MISSING
    _assert_unlocked(owner_user_id, expense_id, unlock_code)
    normalized = normalize_expense(raw)
    _assert_confirmable(normalized)
    expense = _update_expense(None, owner_user_id, expense_id, normalized)
    if expense is None:
        raise CareExpenseError("Nie znaleziono wydatku.", 404)
    return expense


def delete_care_expense(owner_user_id: str, expense_id: str, unlock_code: str | None) -> None:
    if not is_uuid(expense_id):
        raise CareExpenseError("Nieprawidłowy wydatek.")
    _assert_unlocked(owner_user_id, expense_id, unlock_code)
    with transaction() as conn:
        row = conn.execute(
            "delete from care.care_expenses where owner_user_id = %(owner)s and id = %(id)s "
            "returning series_id, period_month",
            {"owner": owner_user_id, "id": expense_id},
        ).fetchone()
        # A recurring entry deleted by hand must not be generated again.
        if row and row["series_id"] and row["period_month"]:
            conn.execute(
                """
                update care.care_expense_series
                set skipped_months = skipped_months || to_jsonb(%(month)s::text)
                where owner_user_id = %(owner)s and id = %(series)s
                  and not skipped_months ? %(month)s
                """,
                {
                    "owner": owner_user_id,
                    "series": str(row["series_id"]),
                    "month": _month(row["period_month"]),
                },
            )


def sync_care_expenses(owner_user_id: str, raw: Any) -> list[dict[str, Any]]:
    """Replaces the expense list of one event group or one photo.

    Listed expenses with a known id are updated, the rest are inserted and missing ones deleted.
    The scope's own link (groupId / photoId) is forced on every item.
    """
    value = raw if isinstance(raw, dict) else {}
    photo_scope = value.get("photoId")
    group_scope = value.get("groupId")
    if isinstance(photo_scope, str) and photo_scope:
        scope_kind, scope_id = "photo", photo_scope
    elif isinstance(group_scope, str) and js_trim(group_scope):
        scope_kind, scope_id = "group", js_trim(group_scope)
    else:
        scope_kind, scope_id = None, ""
    if scope_kind is None or (scope_kind == "photo" and not is_uuid(scope_id)):
        raise CareExpenseError("Brakuje wydarzenia lub zdjęcia dla wydatków.")
    expenses = value.get("expenses")
    if not isinstance(expenses, list):
        raise CareExpenseError("Brakuje listy wydatków.")
    if len(expenses) > MAX_EXPENSES_PER_SYNC:
        raise CareExpenseError("Za dużo wydatków w jednym zapisie.")

    items = []
    for item in expenses:
        candidate = item if isinstance(item, dict) else {}
        # An expense that already lists this photo among its proofs keeps their order.
        photo_ids = candidate.get("photoIds")
        lists_photo = (
            scope_kind == "photo"
            and isinstance(photo_ids, list)
            and any(isinstance(entry, str) and entry == scope_id for entry in photo_ids)
        )
        if scope_kind == "group":
            forced = {"groupId": scope_id}
        else:
            forced = {} if lists_photo else {"photoId": scope_id}
        candidate_id = candidate.get("id")
        items.append(
            {
                "id": candidate_id if is_uuid(candidate_id) else None,
                "hasKind": candidate.get("kind") is not None,
                "expense": normalize_expense({**candidate, **forced}),
            }
        )

    with transaction() as conn:
        scope_filter = (
            "(photo_id = %(scope)s::uuid or extra_photo_ids ? %(scope)s::text)"
            if scope_kind == "photo"
            else "group_id = %(scope)s"
        )
        existing = conn.execute(
            f"""
            select {EXPENSE_COLUMNS} from care.care_expenses
            where owner_user_id = %(owner)s and {scope_filter}
            for update
            """,
            {"owner": owner_user_id, "scope": scope_id},
        ).fetchall()
        existing_by_id = {str(row["id"]): row for row in existing}
        kept: set[str] = set()
        saved: list[dict[str, Any]] = []

        for item in items:
            current = existing_by_id.get(item["id"]) if item["id"] else None
            if current is not None:
                current_id = str(current["id"])
                kept.add(current_id)
                expense = item["expense"]
                # An event form does not know about photos; keep the receipt link.
                if scope_kind == "group" and not expense["photoId"]:
                    expense = {**expense, "photoId": _str(current["photo_id"])}
                # Older clients do not send the kind; keep the stored one.
                if not item["hasKind"]:
                    expense = {**expense, "kind": to_expense(current)["kind"]}
                updated = _update_expense(conn, owner_user_id, current_id, expense)
                if updated:
                    saved.append(updated)
            else:
                saved.append(_insert_expense(conn, owner_user_id, item["expense"]))

        removed = [str(row["id"]) for row in existing if str(row["id"]) not in kept]
        if removed:
            conn.execute(
                "delete from care.care_expenses "
                "where owner_user_id = %(owner)s and id = any(%(ids)s::uuid[])",
                {"owner": owner_user_id, "ids": removed},
            )
        return saved


SERIES_COLUMNS = (
    "id, kind, name, description, category, amount, currency, payer, recipient, ward_ids, "
    "alimony_basis, day_of_month, start_month, end_month, skipped_months, created_at, updated_at"
)

# Open-ended series are planned this many months ahead.
SERIES_HORIZON_MONTHS = 12
MAX_SERIES_MONTHS = 600


def to_series(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "kind": "alimony" if row["kind"] == "alimony" else "expense",
        "name": row["name"],
        "description": row["description"],
        "category": row["category"],
        "amount": number(row["amount"]),
        "currency": row["currency"],
        "payer": row["payer"],
        "recipient": row["recipient"],
        "wardIds": _string_list(row["ward_ids"]),
        "alimonyBasis": (
            row["alimony_basis"] if row["alimony_basis"] in ("court", "voluntary") else None
        ),
        "dayOfMonth": row["day_of_month"],
        "startMonth": _month(row["start_month"]),
        "endMonth": _month(row["end_month"]),
        "skippedMonths": _string_list(row["skipped_months"]),
        "createdAt": epoch_ms(row["created_at"]),
        "updatedAt": epoch_ms(row["updated_at"]),
    }


def _month_number(month: str) -> int:
    year, value = (int(part) for part in month.split("-"))
    return year * 12 + value - 1


def _month_of(index: int) -> str:
    return f"{index // 12}-{index % 12 + 1:02d}"


def series_entry_date(month: str, day_of_month: int) -> str:
    """Date of a series entry: its day of the month, clamped to the month's length."""
    year, value = (int(part) for part in month.split("-"))
    return f"{month}-{min(day_of_month, _last_day(year, value)):02d}"


def series_months(series: dict[str, Any], current_month: str) -> list[str]:
    """Months a series covers up to the planning horizon, without skipped ones."""
    first = _month_number(series["startMonth"])
    horizon = _month_number(current_month) + SERIES_HORIZON_MONTHS
    last = min(
        _month_number(series["endMonth"]) if series["endMonth"] else horizon,
        first + MAX_SERIES_MONTHS - 1,
    )
    skipped = series["skippedMonths"]
    return [
        month
        for month in (_month_of(index) for index in range(first, last + 1))
        if month not in skipped
    ]


def normalize_series(raw: Any) -> dict[str, Any]:
    value = _as_object(raw)
    if value is None:
        raise CareExpenseError("Brakuje danych płatności cyklicznej.")
    start_month = _get(value, "startMonth")
    if not is_month(start_month):
        raise CareExpenseError("Nieprawidłowy miesiąc początku płatności cyklicznej.")
    end_month = _get(value, "endMonth")
    if _absent(end_month, empty=True):
        end_month = None
    if end_month is not None and (not is_month(end_month) or end_month < start_month):
        raise CareExpenseError("Nieprawidłowy miesiąc końca płatności cyklicznej.")
    if (
        end_month is not None
        and _month_number(end_month) - _month_number(start_month) >= MAX_SERIES_MONTHS
    ):
        raise CareExpenseError("Płatność cykliczna jest zbyt długa.")
    day_of_month = _get(value, "dayOfMonth")
    if not is_integer(day_of_month) or day_of_month < 1 or day_of_month > 31:
        raise CareExpenseError("Nieprawidłowy dzień płatności cyklicznej.")
    day_of_month = int(day_of_month)
    # The shared rules of a single entry (amount, currency, people, kind…).
    entry = normalize_expense(
        {
            **value,
            "date": series_entry_date(start_month, day_of_month),
            "time": None,
            "groupId": None,
            "photoId": None,
            "periodMonth": None,
        }
    )
    return {
        "kind": entry["kind"],
        "name": entry["name"],
        "description": entry["description"],
        "category": entry["category"],
        "amount": entry["amount"],
        "currency": entry["currency"],
        "payer": entry["payer"],
        "recipient": entry["recipient"],
        "wardIds": entry["wardIds"],
        "alimonyBasis": entry["alimonyBasis"],
        "dayOfMonth": day_of_month,
        "startMonth": start_month,
        "endMonth": end_month,
    }


def _generate_series_expenses(
    conn: Connection | None, owner_user_id: str, series_id: str | None = None
) -> None:
    """Inserts the missing monthly entries of the owner's series (or of one series).

    Existing, skipped and already generated months are left alone.
    """
    series_rows = _run(
        conn,
        f"""
        select {SERIES_COLUMNS} from care.care_expense_series
        where owner_user_id = %(owner)s and (%(series)s::uuid is null or id = %(series)s::uuid)
        """,
        {"owner": owner_user_id, "series": series_id},
    )
    if not series_rows:
        return
    all_series = [to_series(row) for row in series_rows]
    existing = _run(
        conn,
        """
        select series_id, period_month from care.care_expenses
        where owner_user_id = %(owner)s and series_id = any(%(ids)s::uuid[])
        """,
        {"owner": owner_user_id, "ids": [series["id"] for series in all_series]},
    )
    known = {f"{row['series_id']}:{_month(row['period_month'])}" for row in existing}
    current_month = datetime.now(UTC).strftime("%Y-%m")

    for series in all_series:
        missing = [
            month
            for month in series_months(series, current_month)
            if f"{series['id']}:{month}" not in known
        ]
        if not missing:
            continue
        _run(
            conn,
            """
            insert into care.care_expenses (
              id, owner_user_id, group_id, photo_id, spent_date, spent_time,
              amount, currency, name, description, payer, ward_ids, kind,
              category, period_month, recipient, alimony_basis, series_id
            )
            select
              gen_random_uuid(), %(owner)s::uuid, null::text, null::uuid, entry.spent_date,
              null::smallint, %(amount)s::numeric, %(currency)s::text, %(name)s::text,
              %(description)s::text, %(payer)s::text, %(ward_ids)s::jsonb, %(kind)s::text,
              %(category)s::text, entry.period_month, %(recipient)s::text,
              %(alimony_basis)s::text, %(series)s::uuid
            from unnest(%(dates)s::date[], %(months)s::date[]) as entry(spent_date, period_month)
            on conflict (series_id, period_month) where series_id is not null do nothing
            """,
            {
                "owner": owner_user_id,
                "series": series["id"],
                "amount": _amount_param(series["amount"]),
                "currency": series["currency"],
                "name": series["name"],
                "description": series["description"],
                "payer": series["payer"],
                "ward_ids": json.dumps(series["wardIds"]),
                "kind": series["kind"],
                "category": series["category"],
                "recipient": series["recipient"],
                "alimony_basis": series["alimonyBasis"],
                "dates": [series_entry_date(month, series["dayOfMonth"]) for month in missing],
                "months": [f"{month}-01" for month in missing],
            },
        )


def list_care_expense_series(owner_user_id: str) -> list[dict[str, Any]]:
    rows = query(
        f"""
        select {SERIES_COLUMNS} from care.care_expense_series
        where owner_user_id = %(owner)s
        order by created_at
        """,
        {"owner": owner_user_id},
    )
    return [to_series(row) for row in rows]


def _series_params(series: dict[str, Any]) -> dict[str, Any]:
    return {
        "kind": series["kind"],
        "name": series["name"],
        "description": series["description"],
        "category": series["category"],
        "amount": _amount_param(series["amount"]),
        "currency": series["currency"],
        "payer": series["payer"],
        "recipient": series["recipient"],
        "ward_ids": json.dumps(series["wardIds"]),
        "alimony_basis": series["alimonyBasis"],
        "day_of_month": series["dayOfMonth"],
        "start_month": f"{series['startMonth']}-01",
        "end_month": f"{series['endMonth']}-01" if series["endMonth"] else None,
    }


def create_care_expense_series(owner_user_id: str, raw: Any) -> dict[str, Any]:
    series = normalize_series(raw)
    with transaction() as conn:
        row = conn.execute(
            f"""
            insert into care.care_expense_series (
              id, owner_user_id, kind, name, description, category, amount, currency,
              payer, recipient, ward_ids, alimony_basis, day_of_month, start_month, end_month
            )
            values (
              %(id)s, %(owner)s, %(kind)s, %(name)s, %(description)s, %(category)s, %(amount)s,
              %(currency)s, %(payer)s, %(recipient)s, %(ward_ids)s::jsonb, %(alimony_basis)s,
              %(day_of_month)s, %(start_month)s, %(end_month)s
            )
            returning {SERIES_COLUMNS}
            """,
            {"id": str(uuid.uuid4()), "owner": owner_user_id, **_series_params(series)},
        ).fetchone()
        saved = to_series(row)
        _generate_series_expenses(conn, owner_user_id, saved["id"])
        return saved


def _remove_open_future_entries(conn: Connection, owner_user_id: str, series_id: str) -> None:
    """Removes the series' future entries that are not confirmed yet.

    Past and confirmed entries stay as they are and can still be corrected by hand.
    """
    conn.execute(
        """
        delete from care.care_expenses
        where owner_user_id = %(owner)s and series_id = %(series)s
          and photo_id is null and confirmed_at is null and spent_date > current_date
        """,
        {"owner": owner_user_id, "series": series_id},
    )


def update_care_expense_series(owner_user_id: str, series_id: str, raw: Any) -> dict[str, Any]:
    if not is_uuid(series_id):
        raise CareExpenseError("Nieprawidłowa płatność cykliczna.")
    series = normalize_series(raw)
    with transaction() as conn:
        row = conn.execute(
            f"""
            update care.care_expense_series set
              kind = %(kind)s, name = %(name)s, description = %(description)s,
              category = %(category)s, amount = %(amount)s, currency = %(currency)s,
              payer = %(payer)s, recipient = %(recipient)s, ward_ids = %(ward_ids)s::jsonb,
              alimony_basis = %(alimony_basis)s, day_of_month = %(day_of_month)s,
              start_month = %(start_month)s, end_month = %(end_month)s, updated_at = now()
            where owner_user_id = %(owner)s and id = %(id)s
            returning {SERIES_COLUMNS}
            """,
            {"owner": owner_user_id, "id": series_id, **_series_params(series)},
        ).fetchone()
        if row is None:
            raise CareExpenseError("Nie znaleziono płatności cyklicznej.", 404)
        _remove_open_future_entries(conn, owner_user_id, series_id)
        _generate_series_expenses(conn, owner_user_id, series_id)
        return to_series(row)


def delete_care_expense_series(owner_user_id: str, series_id: str) -> None:
    if not is_uuid(series_id):
        raise CareExpenseError("Nieprawidłowa płatność cykliczna.")
    with transaction() as conn:
        _remove_open_future_entries(conn, owner_user_id, series_id)
        # Remaining entries keep their data; their series link is cleared.
        conn.execute(
            "delete from care.care_expense_series where owner_user_id = %(owner)s and id = %(id)s",
            {"owner": owner_user_id, "id": series_id},
        )
