import type { CalendarEvent } from "@/components/alternating-care/source/api/db/types";
import {
  careGroupId,
  careSubjectOf,
  parseCareGroup,
} from "@/components/alternating-care/source/utils/careGroups";
import { randomUUID } from "node:crypto";
import { deleteExpensesOfRemovedGroup } from "@/lib/server/care-expenses-repository";
import { queryPostgres, withPostgresTransaction } from "@/lib/server/postgres";
import type { PoolClient } from "pg";

type CareRangeRow = {
  id: string;
  group_id: string;
  start_date: string;
  end_date: string;
  event_type: CalendarEvent["type"];
  issuer: string;
  name: string;
  description: string;
  style: CalendarEvent["style"] | null;
  created_at: Date;
  updated_at: Date;
};

type StoredEvent = Pick<
  CalendarEvent,
  "groupId" | "type" | "issuer" | "name" | "description" | "style"
> & { date: string };

export class CareEventValidationError extends Error {}

function isoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function addDays(value: string, amount: number) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return date.toISOString().slice(0, 10);
}

function normalizeEvents(input: unknown) {
  if (!input || typeof input !== "object") {
    throw new CareEventValidationError("Brakuje danych wydarzeń.");
  }
  const value = input as Record<string, unknown>;
  if (!Array.isArray(value.events) || value.events.length === 0) {
    throw new CareEventValidationError("Lista wydarzeń jest pusta.");
  }

  const groupDates = new Map<string, Set<string>>();
  for (const candidate of value.events) {
    if (!candidate || typeof candidate !== "object") continue;
    const { groupId, date } = candidate as Record<string, unknown>;
    if (typeof groupId !== "string" || typeof date !== "string") continue;
    const dates = groupDates.get(groupId.trim()) ?? new Set<string>();
    dates.add(date);
    groupDates.set(groupId.trim(), dates);
  }

  return value.events.map((candidate): StoredEvent => {
    if (!candidate || typeof candidate !== "object") {
      throw new CareEventValidationError("Nieprawidłowe wydarzenie.");
    }
    const event = candidate as Record<string, unknown>;
    if (!isoDate(event.date)) {
      throw new CareEventValidationError("Nieprawidłowa data wydarzenia.");
    }
    if (typeof event.groupId !== "string" || !event.groupId.trim()) {
      throw new CareEventValidationError("Brakuje identyfikatora grupy.");
    }
    if (typeof event.type !== "string" || !event.type.trim()) {
      throw new CareEventValidationError("Brakuje rodzaju wydarzenia.");
    }

    const styleValue =
      event.style && typeof event.style === "object"
        ? (event.style as Record<string, unknown>)
        : null;
    const startTime = event.startTime;
    const endTime = event.endTime;
    if (
      (startTime !== undefined &&
        (typeof startTime !== "number" ||
          !Number.isInteger(startTime) ||
          startTime < 0 ||
          startTime >= 1440)) ||
      (endTime !== undefined &&
        (typeof endTime !== "number" ||
          !Number.isInteger(endTime) ||
          endTime < 0 ||
          endTime >= 1440)) ||
      // Point events have a start time without an end; never the reverse.
      (startTime === undefined && endTime !== undefined) ||
      (typeof startTime === "number" &&
        typeof endTime === "number" &&
        endTime <= startTime &&
        (groupDates.get(event.groupId.trim())?.size ?? 1) < 2)
    ) {
      throw new CareEventValidationError(
        "Nieprawidłowy zakres godzin wydarzenia.",
      );
    }
    const style =
      typeof styleValue?.background === "string" &&
      typeof styleValue.color === "string"
        ? {
            background: styleValue.background,
            color: styleValue.color,
            startTime: typeof startTime === "number" ? startTime : undefined,
            endTime: typeof endTime === "number" ? endTime : undefined,
            completed:
              typeof styleValue.completed === "boolean"
                ? styleValue.completed
                : undefined,
          }
        : undefined;

    return {
      date: event.date,
      groupId: event.groupId.trim(),
      type: event.type.trim() as CalendarEvent["type"],
      issuer:
        typeof event.issuer === "string" && event.issuer.trim()
          ? event.issuer.trim()
          : "Admin",
      name: typeof event.name === "string" ? event.name.trim() : "",
      description:
        typeof event.description === "string"
          ? event.description.trim().slice(0, 4000)
          : "",
      style,
    };
  });
}

function projectRow(row: CareRangeRow): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (
    let date = row.start_date;
    date < row.end_date;
    date = addDays(date, 1)
  ) {
    events.push({
      id: `${row.id}:${date}`,
      groupId: row.group_id,
      date,
      type: row.event_type,
      issuer: "remote",
      name: row.name,
      description: row.description,
      style: row.style ?? undefined,
      startTime: row.style?.startTime,
      endTime: row.style?.endTime,
      duration:
        row.style?.startTime === undefined || row.style?.endTime === undefined
          ? undefined
          : row.style.endTime -
            row.style.startTime +
            (Date.parse(row.end_date) - Date.parse(row.start_date) -
              86_400_000) /
              60_000,
      completed: row.style?.completed ?? false,
      creationTime: row.created_at.getTime(),
      unsynced: false,
      lastEditTime: row.updated_at.getTime(),
    });
  }
  return events;
}

// Order-independent style comparison key (jsonb reorders object keys).
function styleKey(style: CalendarEvent["style"] | null | undefined) {
  if (!style) return "null";
  const entries = Object.entries(style)
    .filter(([, value]) => value !== undefined && value !== null)
    .sort(([left], [right]) => left.localeCompare(right));
  return entries.length ? JSON.stringify(entries) : "null";
}

function rowsForEvents(events: StoredEvent[]) {
  const uniqueEvents = new Map<string, StoredEvent>();
  for (const event of events) {
    uniqueEvents.set(`${event.groupId}\0${event.date}`, event);
  }
  const sorted = [...uniqueEvents.values()].sort((left, right) => {
    return (
      left.groupId.localeCompare(right.groupId) ||
      left.type.localeCompare(right.type) ||
      left.date.localeCompare(right.date)
    );
  });
  const ranges: Array<StoredEvent & { endDate: string }> = [];

  for (const event of sorted) {
    const previous = ranges[ranges.length - 1];
    if (
      previous &&
      previous.groupId === event.groupId &&
      previous.type === event.type &&
      previous.issuer === event.issuer &&
      previous.name === event.name &&
      previous.description === event.description &&
      styleKey(previous.style) === styleKey(event.style) &&
      previous.endDate === event.date
    ) {
      previous.endDate = addDays(event.date, 1);
    } else {
      ranges.push({ ...event, endDate: addDays(event.date, 1) });
    }
  }

  return ranges;
}

async function listRangeRows(
  client: PoolClient | null,
  ownerUserId: string,
  groupId?: string,
  eventType?: string,
  rangeStart?: string,
  rangeEnd?: string,
) {
  const query = `
    select id, group_id, start_date, end_date, event_type, issuer, name,
      description, style, created_at, updated_at
    from care.care_event_ranges
    where owner_user_id = $1
      and ($2::text is null or group_id = $2)
      and ($3::text is null or event_type = $3)
      and ($4::date is null or start_date <= $4::date)
      and ($5::date is null or end_date >= $5::date)
    order by start_date, group_id, created_at
  `;
  const params = [
    ownerUserId,
    groupId ?? null,
    eventType ?? null,
    rangeEnd ?? null,
    rangeStart ?? null,
  ];
  const result = client
    ? await client.query<CareRangeRow>(query, params)
    : await queryPostgres<CareRangeRow>(query, params);
  return result.rows;
}

export async function listCareEvents(
  ownerUserId: string,
  groupId?: string,
  eventType?: string,
  rangeStart?: string,
  rangeEnd?: string,
) {
  const rows = await listRangeRows(
    null,
    ownerUserId,
    groupId,
    eventType,
    rangeStart,
    rangeEnd,
  );
  return rows.flatMap(projectRow);
}

export async function createCareEventsFromProjection(
  ownerUserId: string,
  input: unknown,
) {
  const events = normalizeEvents(input);
  const ranges = rowsForEvents(events);

  await withPostgresTransaction(async (client) => {
    const groupIds = [...new Set(ranges.map((range) => range.groupId))];
    for (const groupId of groupIds) {
      await client.query(
        "delete from care.care_event_ranges where owner_user_id = $1 and group_id = $2",
        [ownerUserId, groupId],
      );
    }

    for (const range of ranges) {
      await client.query(
        `
          insert into care.care_event_ranges (
            id, owner_user_id, group_id, start_date, end_date, event_type,
            issuer, name, description, style
          )
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `,
        [
          randomUUID(),
          ownerUserId,
          range.groupId,
          range.date,
          range.endDate,
          range.type,
          range.issuer,
          range.name,
          range.description,
          range.style ?? {},
        ],
      );
    }
  });

  return listCareEvents(ownerUserId);
}

export async function toggleCareEventDates(
  ownerUserId: string,
  input: unknown,
) {
  if (!input || typeof input !== "object") {
    throw new CareEventValidationError("Brakuje danych zakresu.");
  }
  const candidate = input as Record<string, unknown>;
  if (
    typeof candidate.groupId !== "string" ||
    !candidate.groupId.trim() ||
    !Array.isArray(candidate.dates)
  ) {
    throw new CareEventValidationError("Brakuje grupy lub dat.");
  }
  const groupId = candidate.groupId.trim();
  const selectedDates = candidate.dates.filter(isoDate);
  if (selectedDates.length !== candidate.dates.length) {
    throw new CareEventValidationError("Nieprawidłowa data.");
  }

  await withPostgresTransaction(async (client) => {
    const rows = await listRangeRows(client, ownerUserId, groupId);
    const projected = rows.flatMap(projectRow);
    const currentDates = new Set(projected.map((event) => event.date));
    const template = projected[0] ?? {
      groupId,
      date: selectedDates[0],
      type: groupId as CalendarEvent["type"],
      issuer: "Admin",
      name: groupId === "ALTERNATING" ? "ALTERNATING" : "",
      description: "",
      style: undefined,
    };

    for (const date of selectedDates) {
      if (currentDates.has(date)) currentDates.delete(date);
      else currentDates.add(date);
    }

    await client.query(
      "delete from care.care_event_ranges where owner_user_id = $1 and group_id = $2",
      [ownerUserId, groupId],
    );

    const replacement = rowsForEvents(
      [...currentDates].sort().map((date) => ({
        ...template,
        date,
        groupId,
      })),
    );
    for (const range of replacement) {
      await client.query(
        `
          insert into care.care_event_ranges (
            id, owner_user_id, group_id, start_date, end_date, event_type,
            issuer, name, description, style
          )
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `,
        [
          randomUUID(),
          ownerUserId,
          groupId,
          range.date,
          range.endDate,
          range.type,
          range.issuer === "remote" ? "Admin" : range.issuer,
          range.name ?? "",
          range.description ?? "",
          range.style ?? {},
        ],
      );
    }
    await deleteExpensesOfRemovedGroup(client, ownerUserId, groupId);
  });

  return listCareEvents(ownerUserId, groupId);
}

export async function deleteProjectedCareEvent(
  ownerUserId: string,
  id: string,
  date: string,
) {
  const [rangeId] = id.split(":");
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      rangeId,
    ) ||
    !isoDate(date)
  ) {
    throw new CareEventValidationError("Nieprawidłowy identyfikator wpisu.");
  }

  await withPostgresTransaction(async (client) => {
    const result = await client.query<CareRangeRow>(
      `
        select id, group_id, start_date, end_date, event_type, issuer, name,
          description, style, created_at, updated_at
        from care.care_event_ranges
        where owner_user_id = $1 and id = $2
          and start_date <= $3::date and end_date > $3::date
        for update
      `,
      [ownerUserId, rangeId, date],
    );
    const row = result.rows[0];
    if (!row) {
      throw new CareEventValidationError("Nie znaleziono wydarzenia.");
    }

    await client.query("delete from care.care_event_ranges where id = $1", [rangeId]);
    if (row.start_date < date) {
      await client.query(
        `
          insert into care.care_event_ranges (
            id, owner_user_id, group_id, start_date, end_date, event_type,
            issuer, name, description, style, created_at
          )
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        `,
        [
          randomUUID(),
          ownerUserId,
          row.group_id,
          row.start_date,
          date,
          row.event_type,
          row.issuer,
          row.name,
          row.description,
          row.style ?? {},
          row.created_at,
        ],
      );
    }
    const nextDate = addDays(date, 1);
    if (nextDate < row.end_date) {
      await client.query(
        `
          insert into care.care_event_ranges (
            id, owner_user_id, group_id, start_date, end_date, event_type,
            issuer, name, description, style, created_at
          )
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        `,
        [
          randomUUID(),
          ownerUserId,
          row.group_id,
          nextDate,
          row.end_date,
          row.event_type,
          row.issuer,
          row.name,
          row.description,
          row.style ?? {},
          row.created_at,
        ],
      );
    }
    await deleteExpensesOfRemovedGroup(client, ownerUserId, row.group_id);
  });
}

const CARE_GROUP_PATTERN = /^CARE:\S{1,250}$/;

export type CareAssignment = {
  date: string;
  subjectId: string;
  wardId: string | null;
  style?: CalendarEvent["style"];
};

type CareEntry = Omit<StoredEvent, "date">;
type CareDay = { shared: CareEntry | null; wards: Map<string, CareEntry> };

const sameCare = (left: CareEntry, right: CareEntry) =>
  careSubjectOf(left.groupId, "") === careSubjectOf(right.groupId, "") &&
  left.type === right.type &&
  styleKey(left.style) === styleKey(right.style);

async function rowsOverlapping(
  client: PoolClient,
  ownerUserId: string,
  start: string,
  endExclusive: string,
) {
  const result = await client.query<CareRangeRow>(
    `
      select id, group_id, start_date, end_date, event_type, issuer, name,
        description, style, created_at, updated_at
      from care.care_event_ranges
      where owner_user_id = $1
        and (group_id = 'ALTERNATING' or group_id like 'CARE:%')
        and start_date < $3::date
        and end_date > $2::date
      for update
    `,
    [ownerUserId, start, endExclusive],
  );
  return result.rows;
}

// Applies care assignments (shared or per ward) and rewrites the affected
// care ranges so that:
// - every (date, ward) has exactly one caregiver: assigning a single ward on
//   a shared day splits that day into per-ward care for the other wards,
// - per-ward days where every ward has the same caregiver collapse back into
//   shared care,
// - touching ranges of the same caregiver and scope merge into one range
//   (e.g. 1–5 and 6–10 December become a single 1–10 range).
export async function applyCareAssignments(
  client: PoolClient,
  ownerUserId: string,
  assignments: CareAssignment[],
) {
  if (!assignments.length) return;
  const wardResult = await client.query<{ id: string }>(
    "select id from care.care_wards where owner_user_id = $1",
    [ownerUserId],
  );
  const wardIds = wardResult.rows.map((row) => row.id);
  const selfSubject = `self:${ownerUserId}`;
  for (const assignment of assignments) {
    if (assignment.wardId && !wardIds.includes(assignment.wardId)) {
      throw new CareEventValidationError("Nieznany podopieczny.");
    }
  }

  const dates = assignments.map((item) => item.date).sort();
  // Includes the neighbouring days so touching ranges can merge.
  const windowStart = addDays(dates[0], -1);
  const windowEnd = addDays(dates[dates.length - 1], 2);
  const nearby = await rowsOverlapping(client, ownerUserId, windowStart, windowEnd);
  // Every date of this region is fully loaded, so it can be normalised.
  const completeStart = nearby.reduce(
    (min, row) => (row.start_date < min ? row.start_date : min),
    windowStart,
  );
  const completeEnd = nearby.reduce(
    (max, row) => (row.end_date > max ? row.end_date : max),
    windowEnd,
  );
  const rows = await rowsOverlapping(client, ownerUserId, completeStart, completeEnd);

  const days = new Map<string, CareDay>();
  const dayOf = (date: string) => {
    const existing = days.get(date);
    if (existing) return existing;
    const created: CareDay = { shared: null, wards: new Map() };
    days.set(date, created);
    return created;
  };
  for (const row of rows) {
    const entry: CareEntry = {
      groupId: row.group_id,
      type: row.event_type,
      issuer: row.issuer,
      name: row.name,
      description: row.description,
      // Stored as `{}` when absent; normalise so equal care compares equal.
      style:
        row.style && Object.keys(row.style).length ? row.style : undefined,
    };
    const wardId =
      row.group_id === "ALTERNATING" ? null : parseCareGroup(row.group_id)?.wardId;
    for (let date = row.start_date; date < row.end_date; date = addDays(date, 1)) {
      const day = dayOf(date);
      if (wardId) day.wards.set(wardId, entry);
      else day.shared = entry;
    }
  }

  for (const assignment of assignments) {
    const entry: CareEntry = {
      groupId: careGroupId(assignment.subjectId, assignment.wardId),
      type: "ALTERNATING" as CalendarEvent["type"],
      issuer: assignment.subjectId,
      name: assignment.subjectId,
      description: "",
      style: assignment.style,
    };
    const day = dayOf(assignment.date);
    if (!assignment.wardId) {
      day.shared = entry;
      day.wards.clear();
      continue;
    }
    if (day.shared) {
      const sharedSubject = careSubjectOf(day.shared.groupId, selfSubject);
      for (const wardId of wardIds) {
        if (!day.wards.has(wardId)) {
          day.wards.set(wardId, {
            ...day.shared,
            groupId: careGroupId(sharedSubject, wardId),
          });
        }
      }
      day.shared = null;
    }
    day.wards.set(assignment.wardId, entry);
  }

  for (const [date, day] of days) {
    if (date < completeStart || date >= completeEnd) continue;
    if (day.shared || !wardIds.length) continue;
    const entries = wardIds.map((wardId) => day.wards.get(wardId));
    const first = entries[0];
    if (!first || entries.some((entry) => !entry || !sameCare(entry, first))) {
      continue;
    }
    day.shared = {
      ...first,
      groupId: careGroupId(careSubjectOf(first.groupId, selfSubject)),
    };
    day.wards.clear();
  }

  for (const row of rows) {
    await client.query("delete from care.care_event_ranges where id = $1", [row.id]);
  }
  const events: StoredEvent[] = [];
  for (const [date, day] of days) {
    if (day.shared) events.push({ ...day.shared, date });
    for (const entry of day.wards.values()) events.push({ ...entry, date });
  }
  for (const range of rowsForEvents(events)) {
    await client.query(
      `
        insert into care.care_event_ranges (
          id, owner_user_id, group_id, start_date, end_date, event_type,
          issuer, name, description, style
        )
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `,
      [
        randomUUID(),
        ownerUserId,
        range.groupId,
        range.date,
        range.endDate,
        range.type,
        range.issuer,
        range.name ?? "",
        range.description ?? "",
        range.style ?? {},
      ],
    );
  }
}

// Shared care applies to every ward, including ones added later. Before a new
// ward is created, shared ranges are copied to each existing ward and removed,
// so the new ward starts without any care.
export async function splitSharedCareToWards(
  client: PoolClient,
  ownerUserId: string,
  wardIds: string[],
) {
  if (!wardIds.length) return;
  const sharedFilter = `
    owner_user_id = $1
    and (group_id = 'ALTERNATING'
      or (group_id like 'CARE:%' and position('~' in group_id) = 0))
  `;
  await client.query(
    `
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
      cross join unnest($2::text[]) as ward(id)
      where ${sharedFilter}
    `,
    [ownerUserId, wardIds],
  );
  await client.query(`delete from care.care_event_ranges where ${sharedFilter}`, [
    ownerUserId,
  ]);
}

// Sets one caregiver per date (shared or for a single ward). See
// applyCareAssignments for how overlapping care is resolved.
export async function assignCareDates(ownerUserId: string, input: unknown) {
  if (!input || typeof input !== "object") {
    throw new CareEventValidationError("Brakuje danych przypisania.");
  }
  const candidate = input as Record<string, unknown>;
  if (!Array.isArray(candidate.assignments) || !candidate.assignments.length) {
    throw new CareEventValidationError("Lista dni jest pusta.");
  }
  if (candidate.assignments.length > 3660 * 10) {
    throw new CareEventValidationError("Za dużo dni w jednym zapisie.");
  }

  const byKey = new Map<string, CareAssignment>();
  for (const item of candidate.assignments) {
    const entry =
      item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    if (!isoDate(entry.date)) {
      throw new CareEventValidationError("Nieprawidłowa data.");
    }
    const group =
      typeof entry.groupId === "string" && CARE_GROUP_PATTERN.test(entry.groupId)
        ? parseCareGroup(entry.groupId)
        : null;
    if (!group?.subjectId) {
      throw new CareEventValidationError("Nieprawidłowy opiekun.");
    }
    const styleValue =
      entry.style && typeof entry.style === "object"
        ? (entry.style as Record<string, unknown>)
        : null;
    byKey.set(`${entry.date}\0${group.wardId ?? ""}`, {
      date: entry.date,
      subjectId: group.subjectId,
      wardId: group.wardId,
      style:
        typeof styleValue?.background === "string" &&
        typeof styleValue.color === "string"
          ? { background: styleValue.background, color: styleValue.color }
          : undefined,
    });
  }
  // A shared assignment on a date overrides per-ward ones sent for it.
  const assignments = [...byKey.values()].sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      Number(Boolean(left.wardId)) - Number(Boolean(right.wardId)),
  );

  await withPostgresTransaction((client) =>
    applyCareAssignments(client, ownerUserId, assignments),
  );

  const dates = assignments.map((item) => item.date);
  return listCareEvents(ownerUserId, undefined, "ALTERNATING", dates[0], dates[dates.length - 1]);
}

// Removes care (self and caregivers) on [start, endExclusive), keeping the
// parts of overlapping ranges that fall outside it.
async function cutCareRanges(
  client: PoolClient,
  ownerUserId: string,
  start: string,
  endExclusive: string,
) {
  const overlaps = await client.query<CareRangeRow>(
    `
      select id, group_id, start_date, end_date, event_type, issuer, name,
        description, style, created_at, updated_at
      from care.care_event_ranges
      where owner_user_id = $1
        and (group_id = 'ALTERNATING' or group_id like 'CARE:%')
        and start_date < $3::date
        and end_date > $2::date
      for update
    `,
    [ownerUserId, start, endExclusive],
  );
  for (const row of overlaps.rows) {
    await client.query("delete from care.care_event_ranges where id = $1", [row.id]);
    const remainders = [
      row.start_date < start ? { start: row.start_date, end: start } : null,
      row.end_date > endExclusive
        ? { start: endExclusive, end: row.end_date }
        : null,
    ];
    for (const remainder of remainders) {
      if (!remainder) continue;
      await client.query(
        `
          insert into care.care_event_ranges (
            id, owner_user_id, group_id, start_date, end_date, event_type,
            issuer, name, description, style, created_at
          )
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        `,
        [
          randomUUID(),
          ownerUserId,
          row.group_id,
          remainder.start,
          remainder.end,
          row.event_type,
          row.issuer,
          row.name,
          row.description,
          row.style ?? {},
          row.created_at,
        ],
      );
    }
  }
  return overlaps.rowCount ?? 0;
}

export async function clearCareRange(ownerUserId: string, input: unknown) {
  const candidate =
    input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  if (!isoDate(candidate.start) || !isoDate(candidate.end)) {
    throw new CareEventValidationError("Nieprawidłowy zakres dat.");
  }
  if (candidate.end < candidate.start) {
    throw new CareEventValidationError("Data końca jest przed datą startu.");
  }
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
  }).format(new Date());
  if (candidate.start <= today) {
    throw new CareEventValidationError("Można usuwać tylko przyszłą opiekę.");
  }
  const start = candidate.start;
  const endExclusive = addDays(candidate.end, 1);
  const removed = await withPostgresTransaction((client) =>
    cutCareRanges(client, ownerUserId, start, endExclusive),
  );
  return { removed };
}
