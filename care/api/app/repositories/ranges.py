"""Care event ranges: one row per run of days, projected to per-day calendar events.

Port of lib/server/care-event-range-repository.ts.
"""

import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from psycopg import Connection
from psycopg.types.json import Jsonb

from app.db import query, transaction
from app.repositories.expense_cleanup import delete_expenses_of_removed_group
from app.repositories.ranges_js import (
    MISSING,
    add_days,
    epoch_ms,
    is_integer,
    is_number,
    is_object,
    iso_date,
    js_dumps,
    js_len,
    js_loads,
    js_slice,
    js_trim,
    props,
)


class CareEventValidationError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


RANGE_COLUMNS = """
    id, group_id, start_date, end_date, event_type, issuer, name,
    description, style::text as style, created_at, updated_at
"""
RANGE_UUID = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", re.I
)
CARE_PREFIX = "CARE:"
WARD_SEPARATOR = "~"
JS_WHITESPACE_CHARS = set(
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009"
    "\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)

INSERT_RANGE = """
    insert into care.care_event_ranges (
      id, owner_user_id, group_id, start_date, end_date, event_type,
      issuer, name, description, style
    )
    values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
"""
INSERT_RANGE_KEEPING_CREATED = """
    insert into care.care_event_ranges (
      id, owner_user_id, group_id, start_date, end_date, event_type,
      issuer, name, description, style, created_at
    )
    values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
"""


# --- care group ids (components/alternating-care/source/utils/careGroups.ts) ---


def care_group_id(subject_id: str, ward_id: str | None = None) -> str:
    if ward_id:
        return f"{CARE_PREFIX}{subject_id}{WARD_SEPARATOR}{ward_id}"
    return f"{CARE_PREFIX}{subject_id}"


def parse_care_group(group_id: str) -> dict[str, Any] | None:
    if not group_id.startswith(CARE_PREFIX):
        return None
    body = group_id[len(CARE_PREFIX) :]
    separator = body.find(WARD_SEPARATOR)
    if separator < 0:
        return {"subjectId": body, "wardId": None}
    return {"subjectId": body[:separator], "wardId": body[separator + 1 :] or None}


def care_subject_of(group_id: str, self_subject_id: str) -> str:
    if group_id == "ALTERNATING":
        return self_subject_id
    group = parse_care_group(group_id)
    return group["subjectId"] if group else self_subject_id


def _matches_care_group_pattern(value: str) -> bool:
    """/^CARE:\\S{1,250}$/ (JavaScript whitespace, length in UTF-16 units)."""
    if not value.startswith(CARE_PREFIX):
        return False
    rest = value[len(CARE_PREFIX) :]
    return 1 <= js_len(rest) <= 250 and not any(char in JS_WHITESPACE_CHARS for char in rest)


# --- rows and projection ---


def _row(raw: dict[str, Any]) -> dict[str, Any]:
    """DB row as node-postgres returned it: dates as YYYY-MM-DD strings, jsonb parsed."""
    return {
        **raw,
        "id": str(raw["id"]),
        "start_date": raw["start_date"].isoformat(),
        "end_date": raw["end_date"].isoformat(),
        "style": js_loads(raw["style"]),
    }


def _style_or_undefined(style: Any) -> Any:
    return MISSING if style is None else style


def _js_minus(left: Any, right: Any) -> Any:
    left = 0 if left is None else left
    right = 0 if right is None else right
    if not is_number(left) or not is_number(right):
        return None
    return left - right


def project_row(row: dict[str, Any]) -> list[dict[str, Any]]:
    style = row["style"]
    fields = style if isinstance(style, dict) else {}
    start_time = fields.get("startTime", MISSING)
    end_time = fields.get("endTime", MISSING)
    duration: Any = MISSING
    if start_time is not MISSING and end_time is not MISSING:
        span = _js_minus(end_time, start_time)
        if span is not None:
            start_day = datetime.fromisoformat(row["start_date"])
            end_day = datetime.fromisoformat(row["end_date"])
            millis = (end_day - start_day) // timedelta(milliseconds=1)
            extra = (millis - 86_400_000) / 60_000
            duration = span + (int(extra) if extra.is_integer() else extra)
            if isinstance(duration, float) and duration.is_integer():
                duration = int(duration)
        else:
            duration = None
    completed = fields.get("completed")
    events = []
    current = row["start_date"]
    while current < row["end_date"]:
        event: dict[str, Any] = {
            "id": f"{row['id']}:{current}",
            "groupId": row["group_id"],
            "date": current,
            "type": row["event_type"],
            "issuer": "remote",
            "name": row["name"],
            "description": row["description"],
            "style": _style_or_undefined(style),
            "startTime": start_time,
            "endTime": end_time,
            "duration": duration,
            "completed": False if completed is None else completed,
            "creationTime": epoch_ms(row["created_at"]),
            "unsynced": False,
            "lastEditTime": epoch_ms(row["updated_at"]),
        }
        events.append({key: value for key, value in event.items() if value is not MISSING})
        current = add_days(current, 1)
    return events


def style_key(style: Any) -> str:
    """Order-independent style comparison key (jsonb reorders object keys)."""
    if not style:
        return "null"
    if not isinstance(style, dict):
        return js_dumps(style)
    entries = sorted(
        (
            [key, value]
            for key, value in style.items()
            if value is not None and value is not MISSING
        ),
        key=lambda entry: entry[0],
    )
    return js_dumps(entries) if entries else "null"


def rows_for_events(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    unique: dict[str, dict[str, Any]] = {}
    for event in events:
        unique[f"{event['groupId']}\0{event['date']}"] = event
    ordered = sorted(
        unique.values(), key=lambda event: (event["groupId"], event["type"], event["date"])
    )
    ranges: list[dict[str, Any]] = []
    for event in ordered:
        previous = ranges[-1] if ranges else None
        if (
            previous
            and previous["groupId"] == event["groupId"]
            and previous["type"] == event["type"]
            and previous["issuer"] == event["issuer"]
            and previous["name"] == event["name"]
            and previous["description"] == event["description"]
            and style_key(previous.get("style")) == style_key(event.get("style"))
            and previous["endDate"] == event["date"]
        ):
            previous["endDate"] = add_days(event["date"], 1)
        else:
            ranges.append({**event, "endDate": add_days(event["date"], 1)})
    return ranges


def _jsonb(style: Any) -> Jsonb:
    return Jsonb({} if style is None or style is MISSING else style)


def _insert(conn: Connection, owner_user_id: str, group_id: str, rng: dict[str, Any]) -> None:
    conn.execute(
        INSERT_RANGE,
        [
            str(uuid.uuid4()),
            owner_user_id,
            group_id,
            rng["date"],
            rng["endDate"],
            rng["type"],
            rng["issuer"],
            rng.get("name") if rng.get("name") is not None else "",
            rng.get("description") if rng.get("description") is not None else "",
            _jsonb(rng.get("style")),
        ],
    )


def _insert_part(conn: Connection, owner_user_id: str, row: dict[str, Any], start: str, end: str):
    conn.execute(
        INSERT_RANGE_KEEPING_CREATED,
        [
            str(uuid.uuid4()),
            owner_user_id,
            row["group_id"],
            start,
            end,
            row["event_type"],
            row["issuer"],
            row["name"],
            row["description"],
            _jsonb(row["style"]),
            row["created_at"],
        ],
    )


def _list_range_rows(
    conn: Connection | None,
    owner_user_id: str,
    group_id: str | None = None,
    event_type: str | None = None,
    range_start: str | None = None,
    range_end: str | None = None,
) -> list[dict[str, Any]]:
    sql = f"""
        select {RANGE_COLUMNS}
        from care.care_event_ranges
        where owner_user_id = %(owner)s
          and (%(group)s::text is null or group_id = %(group)s::text)
          and (%(type)s::text is null or event_type = %(type)s::text)
          and (%(end)s::date is null or start_date <= %(end)s::date)
          and (%(start)s::date is null or end_date >= %(start)s::date)
        order by start_date, group_id, created_at
    """
    params = {
        "owner": owner_user_id,
        "group": group_id,
        "type": event_type,
        "end": range_end,
        "start": range_start,
    }
    rows = conn.execute(sql, params).fetchall() if conn is not None else query(sql, params)
    return [_row(row) for row in rows]


def list_care_events(
    owner_user_id: str,
    group_id: str | None = None,
    event_type: str | None = None,
    range_start: str | None = None,
    range_end: str | None = None,
) -> list[dict[str, Any]]:
    rows = _list_range_rows(None, owner_user_id, group_id, event_type, range_start, range_end)
    return [event for row in rows for event in project_row(row)]


# --- create from projection ---


def _valid_time(value: Any) -> bool:
    return value is MISSING or (is_integer(value) and 0 <= value < 1440)


def normalize_events(payload: Any) -> list[dict[str, Any]]:
    if not is_object(payload):
        raise CareEventValidationError("Brakuje danych wydarzeń.")
    candidates = props(payload).get("events")
    if not isinstance(candidates, list) or not candidates:
        raise CareEventValidationError("Lista wydarzeń jest pusta.")

    group_dates: dict[str, set[str]] = {}
    for candidate in candidates:
        fields = props(candidate)
        group_id, day = fields.get("groupId"), fields.get("date")
        if not isinstance(group_id, str) or not isinstance(day, str):
            continue
        group_dates.setdefault(js_trim(group_id), set()).add(day)

    events = []
    for candidate in candidates:
        if not is_object(candidate):
            raise CareEventValidationError("Nieprawidłowe wydarzenie.")
        event = props(candidate)
        if not iso_date(event.get("date")):
            raise CareEventValidationError("Nieprawidłowa data wydarzenia.")
        group_id = event.get("groupId")
        if not isinstance(group_id, str) or not js_trim(group_id):
            raise CareEventValidationError("Brakuje identyfikatora grupy.")
        event_type = event.get("type")
        if not isinstance(event_type, str) or not js_trim(event_type):
            raise CareEventValidationError("Brakuje rodzaju wydarzenia.")

        style_value = props(event.get("style")) if is_object(event.get("style")) else None
        start_time = event.get("startTime", MISSING)
        end_time = event.get("endTime", MISSING)
        if (
            not _valid_time(start_time)
            or not _valid_time(end_time)
            # Point events have a start time without an end; never the reverse.
            or (start_time is MISSING and end_time is not MISSING)
            or (
                is_number(start_time)
                and is_number(end_time)
                and end_time <= start_time
                and len(group_dates.get(js_trim(group_id), {""})) < 2
            )
        ):
            raise CareEventValidationError("Nieprawidłowy zakres godzin wydarzenia.")

        style = None
        if (
            style_value is not None
            and isinstance(style_value.get("background"), str)
            and isinstance(style_value.get("color"), str)
        ):
            style = {"background": style_value["background"], "color": style_value["color"]}
            if is_number(start_time):
                style["startTime"] = start_time
            if is_number(end_time):
                style["endTime"] = end_time
            if isinstance(style_value.get("completed"), bool):
                style["completed"] = style_value["completed"]

        issuer = event.get("issuer")
        name = event.get("name")
        description = event.get("description")
        events.append(
            {
                "date": event["date"],
                "groupId": js_trim(group_id),
                "type": js_trim(event_type),
                "issuer": js_trim(issuer)
                if isinstance(issuer, str) and js_trim(issuer)
                else "Admin",
                "name": js_trim(name) if isinstance(name, str) else "",
                "description": js_slice(js_trim(description), 4000)
                if isinstance(description, str)
                else "",
                "style": style,
            }
        )
    return events


def create_care_events_from_projection(owner_user_id: str, payload: Any) -> list[dict[str, Any]]:
    ranges = rows_for_events(normalize_events(payload))
    with transaction() as conn:
        for group_id in dict.fromkeys(rng["groupId"] for rng in ranges):
            conn.execute(
                "delete from care.care_event_ranges where owner_user_id = %s and group_id = %s",
                [owner_user_id, group_id],
            )
        for rng in ranges:
            _insert(conn, owner_user_id, rng["groupId"], rng)
    return list_care_events(owner_user_id)


# --- toggle ---


def toggle_care_event_dates(owner_user_id: str, payload: Any) -> list[dict[str, Any]]:
    if not is_object(payload):
        raise CareEventValidationError("Brakuje danych zakresu.")
    candidate = props(payload)
    group_id = candidate.get("groupId")
    dates = candidate.get("dates")
    if not isinstance(group_id, str) or not js_trim(group_id) or not isinstance(dates, list):
        raise CareEventValidationError("Brakuje grupy lub dat.")
    group_id = js_trim(group_id)
    selected = [value for value in dates if iso_date(value)]
    if len(selected) != len(dates):
        raise CareEventValidationError("Nieprawidłowa data.")

    with transaction() as conn:
        rows = _list_range_rows(conn, owner_user_id, group_id)
        projected = [event for row in rows for event in project_row(row)]
        current = dict.fromkeys(event["date"] for event in projected)
        template = (
            projected[0]
            if projected
            else {
                "groupId": group_id,
                "type": group_id,
                "issuer": "Admin",
                "name": "ALTERNATING" if group_id == "ALTERNATING" else "",
                "description": "",
                "style": None,
            }
        )
        for day in selected:
            if day in current:
                del current[day]
            else:
                current[day] = None

        conn.execute(
            "delete from care.care_event_ranges where owner_user_id = %s and group_id = %s",
            [owner_user_id, group_id],
        )
        replacement = rows_for_events(
            [{**template, "date": day, "groupId": group_id} for day in sorted(current)]
        )
        for rng in replacement:
            issuer = "Admin" if rng["issuer"] == "remote" else rng["issuer"]
            _insert(conn, owner_user_id, group_id, {**rng, "issuer": issuer})
        delete_expenses_of_removed_group(conn, owner_user_id, group_id)

    return list_care_events(owner_user_id, group_id)


# --- delete one projected day ---


def delete_projected_care_event(owner_user_id: str, event_id: str, day: str) -> None:
    range_id = event_id.split(":")[0]
    if not RANGE_UUID.fullmatch(range_id) or not iso_date(day):
        raise CareEventValidationError("Nieprawidłowy identyfikator wpisu.")

    with transaction() as conn:
        found = conn.execute(
            f"""
            select {RANGE_COLUMNS}
            from care.care_event_ranges
            where owner_user_id = %(owner)s and id = %(id)s
              and start_date <= %(date)s::date and end_date > %(date)s::date
            for update
            """,
            {"owner": owner_user_id, "id": range_id, "date": day},
        ).fetchall()
        if not found:
            raise CareEventValidationError("Nie znaleziono wydarzenia.")
        row = _row(found[0])
        conn.execute("delete from care.care_event_ranges where id = %s", [range_id])
        if row["start_date"] < day:
            _insert_part(conn, owner_user_id, row, row["start_date"], day)
        next_day = add_days(day, 1)
        if next_day < row["end_date"]:
            _insert_part(conn, owner_user_id, row, next_day, row["end_date"])
        delete_expenses_of_removed_group(conn, owner_user_id, row["group_id"])


# --- care assignments ---


def _same_care(left: dict[str, Any], right: dict[str, Any]) -> bool:
    return (
        care_subject_of(left["groupId"], "") == care_subject_of(right["groupId"], "")
        and left["type"] == right["type"]
        and style_key(left.get("style")) == style_key(right.get("style"))
    )


def _rows_overlapping(conn: Connection, owner_user_id: str, start: str, end_exclusive: str):
    rows = conn.execute(
        f"""
        select {RANGE_COLUMNS}
        from care.care_event_ranges
        where owner_user_id = %(owner)s
          and (group_id = 'ALTERNATING' or group_id like 'CARE:%%')
          and start_date < %(end)s::date
          and end_date > %(start)s::date
        for update
        """,
        {"owner": owner_user_id, "start": start, "end": end_exclusive},
    ).fetchall()
    return [_row(row) for row in rows]


def _non_empty_style(style: Any) -> Any:
    """`style && Object.keys(style).length ? style : undefined`."""
    if isinstance(style, dict | list | str) and len(style) > 0:
        return style
    return None


def apply_care_assignments(
    conn: Connection, owner_user_id: str, assignments: list[dict[str, Any]]
) -> None:
    """Applies care assignments (shared or per ward) and rewrites the affected care ranges.

    Every (date, ward) ends with exactly one caregiver, per-ward days with the same caregiver for
    every ward collapse into shared care and touching ranges of the same caregiver merge.
    """
    if not assignments:
        return
    ward_rows = conn.execute(
        "select id from care.care_wards where owner_user_id = %s", [owner_user_id]
    ).fetchall()
    ward_ids = [str(row["id"]) for row in ward_rows]
    self_subject = f"self:{owner_user_id}"
    for assignment in assignments:
        if assignment["wardId"] and assignment["wardId"] not in ward_ids:
            raise CareEventValidationError("Nieznany podopieczny.")

    dates = sorted(assignment["date"] for assignment in assignments)
    # Includes the neighbouring days so touching ranges can merge.
    window_start = add_days(dates[0], -1)
    window_end = add_days(dates[-1], 2)
    nearby = _rows_overlapping(conn, owner_user_id, window_start, window_end)
    # Every date of this region is fully loaded, so it can be normalised.
    complete_start = min([window_start, *(row["start_date"] for row in nearby)])
    complete_end = max([window_end, *(row["end_date"] for row in nearby)])
    rows = _rows_overlapping(conn, owner_user_id, complete_start, complete_end)

    days: dict[str, dict[str, Any]] = {}

    def day_of(value: str) -> dict[str, Any]:
        if value not in days:
            days[value] = {"shared": None, "wards": {}}
        return days[value]

    for row in rows:
        entry = {
            "groupId": row["group_id"],
            "type": row["event_type"],
            "issuer": row["issuer"],
            "name": row["name"],
            "description": row["description"],
            # Stored as `{}` when absent; normalise so equal care compares equal.
            "style": _non_empty_style(row["style"]),
        }
        group = None if row["group_id"] == "ALTERNATING" else parse_care_group(row["group_id"])
        ward_id = group["wardId"] if group else None
        current = row["start_date"]
        while current < row["end_date"]:
            day = day_of(current)
            if ward_id:
                day["wards"][ward_id] = entry
            else:
                day["shared"] = entry
            current = add_days(current, 1)

    for assignment in assignments:
        entry = {
            "groupId": care_group_id(assignment["subjectId"], assignment["wardId"]),
            "type": "ALTERNATING",
            "issuer": assignment["subjectId"],
            "name": assignment["subjectId"],
            "description": "",
            "style": assignment.get("style"),
        }
        day = day_of(assignment["date"])
        if not assignment["wardId"]:
            day["shared"] = entry
            day["wards"].clear()
            continue
        if day["shared"]:
            shared_subject = care_subject_of(day["shared"]["groupId"], self_subject)
            for ward_id in ward_ids:
                if ward_id not in day["wards"]:
                    day["wards"][ward_id] = {
                        **day["shared"],
                        "groupId": care_group_id(shared_subject, ward_id),
                    }
            day["shared"] = None
        day["wards"][assignment["wardId"]] = entry

    for value, day in days.items():
        if value < complete_start or value >= complete_end:
            continue
        if day["shared"] or not ward_ids:
            continue
        entries = [day["wards"].get(ward_id) for ward_id in ward_ids]
        first = entries[0]
        if not first or any(not entry or not _same_care(entry, first) for entry in entries):
            continue
        day["shared"] = {
            **first,
            "groupId": care_group_id(care_subject_of(first["groupId"], self_subject)),
        }
        day["wards"].clear()

    for row in rows:
        conn.execute("delete from care.care_event_ranges where id = %s", [row["id"]])
    events = []
    for value, day in days.items():
        if day["shared"]:
            events.append({**day["shared"], "date": value})
        for entry in day["wards"].values():
            events.append({**entry, "date": value})
    for rng in rows_for_events(events):
        _insert(conn, owner_user_id, rng["groupId"], rng)


def split_shared_care_to_wards(conn: Connection, owner_user_id: str, ward_ids: list[str]) -> None:
    """Copies shared care ranges to every existing ward and removes them (before adding a ward)."""
    if not ward_ids:
        return
    shared_filter = """
        owner_user_id = %(owner)s
        and (group_id = 'ALTERNATING'
          or (group_id like 'CARE:%%' and position('~' in group_id) = 0))
    """
    conn.execute(
        f"""
        insert into care.care_event_ranges (
          id, owner_user_id, group_id, start_date, end_date, event_type,
          issuer, name, description, style
        )
        select
          gen_random_uuid(), owner_user_id,
          (case when group_id = 'ALTERNATING' then 'CARE:self:' || owner_user_id
            else group_id end) || '~' || ward.id,
          start_date, end_date, event_type, issuer, name, description, style
        from care.care_event_ranges
        cross join unnest(%(wards)s::text[]) as ward(id)
        where {shared_filter}
        """,
        {"owner": owner_user_id, "wards": ward_ids},
    )
    conn.execute(
        f"delete from care.care_event_ranges where {shared_filter}", {"owner": owner_user_id}
    )


def assign_care_dates(owner_user_id: str, payload: Any) -> list[dict[str, Any]]:
    if not is_object(payload):
        raise CareEventValidationError("Brakuje danych przypisania.")
    items = props(payload).get("assignments")
    if not isinstance(items, list) or not items:
        raise CareEventValidationError("Lista dni jest pusta.")
    if len(items) > 3660 * 10:
        raise CareEventValidationError("Za dużo dni w jednym zapisie.")

    by_key: dict[str, dict[str, Any]] = {}
    for item in items:
        entry = props(item)
        if not iso_date(entry.get("date")):
            raise CareEventValidationError("Nieprawidłowa data.")
        group_id = entry.get("groupId")
        group = (
            parse_care_group(group_id)
            if isinstance(group_id, str) and _matches_care_group_pattern(group_id)
            else None
        )
        if not group or not group["subjectId"]:
            raise CareEventValidationError("Nieprawidłowy opiekun.")
        style_value = props(entry.get("style"))
        style = None
        if isinstance(style_value.get("background"), str) and isinstance(
            style_value.get("color"), str
        ):
            style = {"background": style_value["background"], "color": style_value["color"]}
        by_key[f"{entry['date']}\0{group['wardId'] or ''}"] = {
            "date": entry["date"],
            "subjectId": group["subjectId"],
            "wardId": group["wardId"],
            "style": style,
        }
    # A shared assignment on a date overrides per-ward ones sent for it.
    assignments = sorted(by_key.values(), key=lambda item: (item["date"], bool(item["wardId"])))

    with transaction() as conn:
        apply_care_assignments(conn, owner_user_id, assignments)

    dates = [item["date"] for item in assignments]
    return list_care_events(owner_user_id, None, "ALTERNATING", dates[0], dates[-1])


# --- clear future care ---


def _warsaw_today() -> str:
    now = datetime.now(UTC)
    try:
        from zoneinfo import ZoneInfo

        return now.astimezone(ZoneInfo("Europe/Warsaw")).date().isoformat()
    except Exception:
        # No tz database: EU rule, CEST from the last Sunday of March to the last one of October.
        def last_sunday(month: int) -> datetime:
            day = datetime(now.year, month + 1, 1, 1, tzinfo=UTC) - timedelta(days=1)
            return day - timedelta(days=(day.weekday() + 1) % 7)

        summer = last_sunday(3) <= now < last_sunday(10)
        return (now + timedelta(hours=2 if summer else 1)).date().isoformat()


def _cut_care_ranges(conn: Connection, owner_user_id: str, start: str, end_exclusive: str) -> int:
    overlaps = _rows_overlapping(conn, owner_user_id, start, end_exclusive)
    for row in overlaps:
        conn.execute("delete from care.care_event_ranges where id = %s", [row["id"]])
        if row["start_date"] < start:
            _insert_part(conn, owner_user_id, row, row["start_date"], start)
        if row["end_date"] > end_exclusive:
            _insert_part(conn, owner_user_id, row, end_exclusive, row["end_date"])
    return len(overlaps)


def clear_care_range(owner_user_id: str, payload: Any) -> dict[str, int]:
    candidate = props(payload)
    start, end = candidate.get("start"), candidate.get("end")
    if not iso_date(start) or not iso_date(end):
        raise CareEventValidationError("Nieprawidłowy zakres dat.")
    if end < start:
        raise CareEventValidationError("Data końca jest przed datą startu.")
    if start <= _warsaw_today():
        raise CareEventValidationError("Można usuwać tylko przyszłą opiekę.")
    with transaction() as conn:
        removed = _cut_care_ranges(conn, owner_user_id, start, add_days(end, 1))
    return {"removed": removed}


def timeline_start(owner_user_id: str) -> str | None:
    rows = query(
        """
        select to_char(least(
          (select min(start_date) from care.care_event_ranges where owner_user_id = %(owner)s),
          (select min(taken_date) from care.care_photos
            where owner_user_id = %(owner)s and status = 'confirmed')
        ), 'YYYY-MM-DD') as earliest
        """,
        {"owner": owner_user_id},
    )
    return rows[0]["earliest"] if rows else None
