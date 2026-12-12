"""Care plan (rotating caregivers) and wards. Port of app/api/alternating-care/{plan,wards}."""

import re
import uuid
from datetime import datetime
from typing import Any

from app.db import query, transaction
from app.repositories.ranges import apply_care_assignments, split_shared_care_to_wards
from app.repositories.ranges_js import (
    DATE_PATTERN,
    MISSING,
    civil_from_days,
    get,
    is_integer,
    js_dumps,
    js_len,
    js_loads,
    js_parse_day,
    js_trim,
    js_truthy,
)


class PlanValidationError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class WardNotFoundError(Exception):
    pass


# --- caregiver colours (components/alternating-care/source/utils/caregiverColors.ts) ---

CAREGIVER_BACKGROUNDS = ["#9b8d9b", "#8b6f9f", "#b06f65", "#6f8b78", "#8c7a55", "#5f8796"]
OTHER_PARENT_BACKGROUND = "#eadfcc"
OTHER_CAREGIVER_BACKGROUNDS = CAREGIVER_BACKGROUNDS[1:]
_CARE_PREFIX = re.compile(r"^CARE:")
_WARD_SUFFIX = re.compile(r"~[^\n\r\u2028\u2029]*\Z")


def caregiver_background(subject_id: str) -> str:
    subject = _WARD_SUFFIX.sub("", _CARE_PREFIX.sub("", subject_id, count=1), count=1)
    if subject.startswith("other:"):
        return OTHER_PARENT_BACKGROUND
    total = 0
    for char in subject:
        code = ord(char)
        # charCodeAt(0) of an astral code point is its high surrogate.
        total += 0xD800 + ((code - 0x10000) >> 10) if code > 0xFFFF else code
    return OTHER_CAREGIVER_BACKGROUNDS[total % len(OTHER_CAREGIVER_BACKGROUNDS)]


# --- plan ---


def get_plan(owner_user_id: str) -> dict[str, Any] | None:
    rows = query(
        """
        select start_date, end_date, phases::text as phases
        from care.care_plans
        where owner_user_id = %s
        order by updated_at desc
        limit 1
        """,
        [owner_user_id],
    )
    if not rows:
        return None
    plan = rows[0]
    return {
        "startDate": plan["start_date"].isoformat(),
        "endDate": plan["end_date"].isoformat(),
        "phases": js_loads(plan["phases"]),
    }


def _is_plan_date(value: Any) -> bool:
    return isinstance(value, str) and DATE_PATTERN.fullmatch(value) is not None


def save_plan(owner_user_id: str, body: Any) -> None:
    """Raises PlanValidationError (400) or CareEventValidationError from the assignments."""
    start_date = get(body, "startDate")
    end_date = get(body, "endDate")
    raw_phases = get(body, "phases")
    if (
        not js_truthy(start_date)
        or not js_truthy(end_date)
        or not _is_plan_date(start_date)
        or not _is_plan_date(end_date)
        or end_date <= start_date
        or not isinstance(raw_phases, list)
        or not raw_phases
    ):
        raise PlanValidationError("Nieprawidłowy plan opieki.")

    phases = []
    for phase in raw_phases:
        caregiver_id = get(phase, "caregiverId")
        phase_days = get(phase, "days")
        if (
            isinstance(caregiver_id, str)
            and js_len(caregiver_id) <= 256
            and is_integer(phase_days)
            and 1 <= phase_days <= 31
        ):
            phases.append(phase)
    if len(phases) != len(raw_phases):
        raise PlanValidationError("Każdy etap musi mieć opiekuna i 1–31 dni.")

    start_day = js_parse_day(start_date)
    end_day = js_parse_day(end_date)
    # NaN (invalid dates) passes the range check like in JavaScript; the insert then fails.
    days = None if start_day is None or end_day is None else end_day - start_day + 1
    if days is not None and (days < 1 or days > 3660):
        raise PlanValidationError("Zakres planu może mieć od 1 dnia do 10 lat.")

    cycle_days = sum(phase["days"] for phase in phases)
    if cycle_days < 1:
        raise PlanValidationError("Cykl jest pusty.")
    raw_ward_ids = get(body, "wardIds")
    ward_ids: list[str] = []
    if isinstance(raw_ward_ids, list):
        ward_ids = list(
            dict.fromkeys(
                value for value in raw_ward_ids if isinstance(value, str) and js_len(js_trim(value))
            )
        )
    scopes: list[str | None] = [*ward_ids] if ward_ids else [None]

    assignments = []
    for offset in range(days or 0):
        current = civil_from_days(start_day + offset)
        cycle_offset = offset % cycle_days
        chosen = phases[0]
        for item in phases:
            if cycle_offset < item["days"]:
                chosen = item
                break
            cycle_offset -= item["days"]
        caregiver_id = chosen["caregiverId"]
        style = {"color": "#ffffff"}
        if not caregiver_id.startswith("self:"):
            style = {"background": caregiver_background(caregiver_id), "color": "#ffffff"}
        for ward_id in scopes:
            assignments.append(
                {"date": current, "subjectId": caregiver_id, "wardId": ward_id, "style": style}
            )

    with transaction() as conn:
        conn.execute(
            """
            insert into care.care_plans(owner_user_id, start_date, end_date, phases)
            values (%s, %s, %s, %s::jsonb)
            on conflict (owner_user_id)
            do update set
              start_date = excluded.start_date,
              end_date = excluded.end_date,
              phases = excluded.phases,
              updated_at = now()
            """,
            [owner_user_id, start_date, end_date, js_dumps(phases)],
        )
        apply_care_assignments(conn, owner_user_id, assignments)


# --- wards (components/alternating-care/source/utils/careWards.ts) ---

WARD_KINDS = ("child", "animal", "property", "senior", "patient", "movable")
WARD_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
COLOR_PATTERN = re.compile(r"#[0-9a-f]{6}", re.I)
WARD_COLUMNS = (
    "id, name, kind, note, to_char(birth_date, 'YYYY-MM-DD') as birth_date, "
    "lesson_plan::text as lesson_plan"
)
# Care ranges that apply to the ward of the outer `care.care_wards` row: its own
# (`CARE:<subject>~<ward>`) and shared ones.
WARD_CARE_FILTER = """
  r.owner_user_id = care_wards.owner_user_id
  and (
    r.group_id = 'ALTERNATING'
    or r.group_id like 'CARE:%%~' || care_wards.id::text
    or (r.group_id like 'CARE:%%' and position('~' in r.group_id) = 0)
  )
"""


def _is_date(value: Any) -> bool:
    return isinstance(value, str) and DATE_PATTERN.fullmatch(value) is not None


def normalize_birth_date(value: Any) -> str | None:
    if _is_date(value) and value <= datetime.now().strftime("%Y-%m-%d"):
        return value
    return None


def normalize_lesson_plan(value: Any) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    raw_lessons = value.get("lessons")
    if not isinstance(raw_lessons, list) or len(raw_lessons) > 200:
        return None
    lessons = []
    for item in raw_lessons:
        if not isinstance(item, dict):
            return None
        subject = js_trim(item["subject"]) if isinstance(item.get("subject"), str) else ""
        room = js_trim(item["room"]) if isinstance(item.get("room"), str) else ""
        raw_color = item.get("color")
        color = (
            raw_color.lower()
            if isinstance(raw_color, str) and COLOR_PATTERN.fullmatch(raw_color)
            else None
        )
        if raw_color is not None and not color:
            return None
        weekday, start, end = item.get("weekday"), item.get("start"), item.get("end")
        lesson_id = item.get("id")
        if (
            not isinstance(lesson_id, str)
            or js_len(lesson_id) > 64
            or not subject
            or js_len(subject) > 80
            or js_len(room) > 40
            or not is_integer(weekday)
            or weekday < 1
            or weekday > 7
            or not is_integer(start)
            or not is_integer(end)
            or start < 0
            or end > 1440
            or start >= end
        ):
            return None
        lesson: dict[str, Any] = {
            "id": lesson_id,
            "weekday": weekday,
            "start": start,
            "end": end,
            "subject": subject,
        }
        if room:
            lesson["room"] = room
        if color:
            lesson["color"] = color
        lessons.append(lesson)
    valid_from = value.get("validFrom") if _is_date(value.get("validFrom")) else None
    valid_to = value.get("validTo") if _is_date(value.get("validTo")) else None
    if valid_from and valid_to and valid_from > valid_to:
        return None
    return {"validFrom": valid_from, "validTo": valid_to, "lessons": lessons}


def _to_ward(row: dict[str, Any]) -> dict[str, Any]:
    ward = {
        "id": str(row["id"]),
        "name": row["name"],
        "kind": row["kind"],
        "note": row["note"],
        "birthDate": row["birth_date"],
        "lessonPlan": normalize_lesson_plan(js_loads(row["lesson_plan"])) or {"lessons": []},
    }
    if "care_start" in row:
        ward["careStart"] = row["care_start"]
        ward["careEnd"] = row["care_end"]
    return ward


def list_wards(owner_user_id: str) -> list[dict[str, Any]]:
    rows = query(
        f"""
        select {WARD_COLUMNS},
          (
            select to_char(min(r.start_date), 'YYYY-MM-DD')
            from care.care_event_ranges r
            where {WARD_CARE_FILTER}
          ) as care_start,
          (
            select to_char(max(r.end_date) - 1, 'YYYY-MM-DD')
            from care.care_event_ranges r
            where {WARD_CARE_FILTER}
          ) as care_end
        from care.care_wards
        where owner_user_id = %s
        order by created_at, name
        """,
        [owner_user_id],
    )
    return [_to_ward(row) for row in rows]


def _optional_trim(value: Any, key: str) -> str | None:
    """`value?.trim()`: undefined/null stay empty, non-strings throw like in JavaScript."""
    if value is MISSING or value is None:
        return None
    if not isinstance(value, str):
        raise TypeError(f"body.{key}.trim is not a function")
    return js_trim(value)


def save_ward(owner_user_id: str, body: Any) -> dict[str, Any]:
    """Raises PlanValidationError (400) or WardNotFoundError (404)."""
    name = _optional_trim(get(body, "name"), "name") or ""
    note = _optional_trim(get(body, "note"), "note") or None
    kind = get(body, "kind")
    if not name or js_len(name) > 120 or kind not in WARD_KINDS:
        raise PlanValidationError("Podaj nazwę i rodzaj podopiecznego.")
    if note and js_len(note) > 500:
        raise PlanValidationError("Opis jest za długi.")
    ward_id_value = get(body, "id")
    if js_truthy(ward_id_value) and not (
        isinstance(ward_id_value, str) and WARD_UUID.fullmatch(ward_id_value)
    ):
        raise PlanValidationError("Nieprawidłowy identyfikator podopiecznego.")

    fields = body if isinstance(body, dict) else {}
    has_birth_date = "birthDate" in fields
    birth_date = normalize_birth_date(fields.get("birthDate")) if has_birth_date else None
    if has_birth_date and js_truthy(fields.get("birthDate")) and not birth_date:
        raise PlanValidationError("Nieprawidłowa data urodzenia.")
    has_lesson_plan = "lessonPlan" in fields
    lesson_plan = normalize_lesson_plan(fields.get("lessonPlan")) if has_lesson_plan else None
    if has_lesson_plan and not lesson_plan:
        raise PlanValidationError("Nieprawidłowy plan lekcji.")

    ward_id = ward_id_value if js_truthy(ward_id_value) else str(uuid.uuid4())
    with transaction() as conn:
        existing = conn.execute(
            "select id from care.care_wards where owner_user_id = %s", [owner_user_id]
        ).fetchall()
        existing_ids = [str(row["id"]) for row in existing]
        # A new ward starts with empty care instead of inheriting shared care.
        if ward_id not in existing_ids:
            split_shared_care_to_wards(conn, owner_user_id, existing_ids)
        saved = conn.execute(
            f"""
                insert into care.care_wards
                  (id, owner_user_id, name, kind, note, birth_date, lesson_plan)
                values (%(id)s, %(owner)s, %(name)s, %(kind)s, %(note)s, %(birth)s::date,
                  coalesce(%(plan)s::jsonb, '{{}}'::jsonb))
                on conflict (id)
                do update set
                  name = excluded.name,
                  kind = excluded.kind,
                  note = excluded.note,
                  birth_date = case when %(has_birth)s::boolean
                    then excluded.birth_date else care_wards.birth_date end,
                  lesson_plan = case when %(has_plan)s::boolean
                    then excluded.lesson_plan else care_wards.lesson_plan end,
                  updated_at = now()
                where care_wards.owner_user_id = excluded.owner_user_id
                returning {WARD_COLUMNS}
                """,
            {
                "id": ward_id,
                "owner": owner_user_id,
                "name": name,
                "kind": kind,
                "note": note,
                "birth": birth_date,
                "plan": js_dumps(lesson_plan) if lesson_plan else None,
                "has_birth": has_birth_date,
                "has_plan": has_lesson_plan,
            },
        ).fetchall()
        # Unknown or foreign id: roll back, including the care split.
        if not saved:
            raise WardNotFoundError()
        return _to_ward(saved[0])


def delete_ward(owner_user_id: str, ward_id: str) -> None:
    query(
        "delete from care.care_wards where owner_user_id = %s and id = %s",
        [owner_user_id, ward_id],
    )
    # Care planned only for this ward goes with it.
    query(
        "delete from care.care_event_ranges"
        " where owner_user_id = %s and group_id like 'CARE:%%~' || %s",
        [owner_user_id, ward_id],
    )
    query(
        "delete from care.care_user_avatars where owner_user_id = %s and subject_id = %s",
        [owner_user_id, f"other:ward:{ward_id}"],
    )
