import { randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { queryPostgres, withPostgresTransaction } from "@/lib/server/postgres";

export class CareExpenseError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export type CareExpense = {
  id: string;
  /** Event group the expense belongs to; without its own date it takes the event's date. */
  groupId: string | null;
  /** Photo (e.g. receipt) the expense was entered from; the main proof. */
  photoId: string | null;
  /** Every proof photo, the main one first. */
  photoIds: string[];
  date: string | null;
  /** Minutes since midnight; only together with a date. */
  time: number | null;
  amount: number;
  currency: string;
  name: string;
  description: string;
  /** Caregiver subject id of whoever paid; null when not set. */
  payer: string | null;
  /** Ward ids or caregiver subject ids the expense was made for; empty = own. */
  wardIds: string[];
  /** Regular expense or alimony payment (confirmed when it has a photo). */
  kind: CareExpenseKind;
  /** Flat category key; '' = none. */
  category: string;
  /** Month (YYYY-MM) an alimony or recurring payment is for. */
  periodMonth: string | null;
  /** Subject id of whoever received the money (alimony). */
  recipient: string | null;
  alimonyBasis: AlimonyBasis | null;
  /** Recurring series that generated this entry. */
  seriesId: string | null;
  /** When the recipient confirmed the money arrived (no document needed). */
  confirmedAt: string | null;
  /** Effective day: own date, otherwise the first day of the linked event. */
  day: string | null;
  createdAt: number;
  updatedAt: number;
};

export type CareExpenseKind = "expense" | "alimony";
export type AlimonyBasis = "court" | "voluntary";

type ExpenseInput = Omit<
  CareExpense,
  "id" | "createdAt" | "updatedAt" | "seriesId" | "day" | "confirmedAt" | "photoIds"
> & {
  /** Undefined keeps the stored confirmation (older clients do not send it). */
  confirmedAt?: string | null;
  /** Proofs after the main one; undefined keeps the stored ones. */
  extraPhotoIds?: string[];
};

type CareExpenseRow = {
  id: string;
  group_id: string | null;
  photo_id: string | null;
  extra_photo_ids: unknown;
  spent_date: string | null;
  spent_time: number | null;
  amount: string;
  currency: string;
  name: string;
  description: string;
  payer: string | null;
  ward_ids: unknown;
  kind: string;
  category: string;
  period_month: string | null;
  recipient: string | null;
  alimony_basis: string | null;
  series_id: string | null;
  confirmed_at: Date | null;
  day?: string | null;
  created_at: Date;
  updated_at: Date;
};

const EXPENSE_COLUMNS =
  "id, group_id, photo_id, extra_photo_ids, spent_date, spent_time, amount, currency, name, description, payer, ward_ids, kind, category, period_month, recipient, alimony_basis, series_id, confirmed_at, created_at, updated_at";

// Effective day of a listed expense; RETURNING clauses fall back to spent_date.
const DAY_COLUMN = `coalesce(spent_date, (
  select min(ranges.start_date) from care.care_event_ranges ranges
  where ranges.owner_user_id = care_expenses.owner_user_id
    and ranges.group_id = care_expenses.group_id
)) as day`;

const MAX_EXPENSES_PER_SYNC = 100;

export const EXPENSE_CATEGORIES = [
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
] as const;

const toMonth = (value: string | null) => (value ? value.slice(0, 7) : null);

const MAX_EXPENSE_PHOTOS = 20;

const toStringList = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];

const toExpense = (row: CareExpenseRow): CareExpense => ({
  id: row.id,
  groupId: row.group_id,
  photoId: row.photo_id,
  photoIds: row.photo_id
    ? [row.photo_id, ...toStringList(row.extra_photo_ids).filter((id) => id !== row.photo_id)]
    : [],
  date: row.spent_date,
  time: row.spent_time,
  amount: Number(row.amount),
  currency: row.currency,
  name: row.name,
  description: row.description,
  payer: row.payer,
  wardIds: Array.isArray(row.ward_ids)
    ? row.ward_ids.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [],
  kind: row.kind === "alimony" ? "alimony" : "expense",
  category: row.category ?? "",
  periodMonth: toMonth(row.period_month),
  recipient: row.recipient,
  alimonyBasis:
    row.alimony_basis === "court" || row.alimony_basis === "voluntary"
      ? row.alimony_basis
      : null,
  seriesId: row.series_id,
  confirmedAt: row.confirmed_at ? row.confirmed_at.toISOString() : null,
  day: row.day ?? row.spent_date,
  createdAt: row.created_at.getTime(),
  updatedAt: row.updated_at.getTime(),
});

const isMonth = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

function normalizeCategory(value: unknown) {
  if (value === undefined || value === null || value === "") return "";
  if (
    typeof value !== "string" ||
    !(EXPENSE_CATEGORIES as readonly string[]).includes(value)
  ) {
    throw new CareExpenseError("Nieprawidłowa kategoria wydatku.");
  }
  return value;
}

function normalizeAlimonyBasis(value: unknown): AlimonyBasis | null {
  if (value === undefined || value === null || value === "") return null;
  if (value !== "court" && value !== "voluntary") {
    throw new CareExpenseError("Nieprawidłowa podstawa alimentów.");
  }
  return value;
}

const isUuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function isIsoDate(value: unknown): value is string {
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

const optionalText = (value: unknown, max: number, error: string) => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new CareExpenseError(error);
  return value.trim().slice(0, max);
};

const optionalId = (value: unknown, max: number, error: string) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > max) {
    throw new CareExpenseError(error);
  }
  return value.trim() || null;
};

export function normalizeExpense(input: unknown): ExpenseInput {
  if (!input || typeof input !== "object") {
    throw new CareExpenseError("Brakuje danych wydatku.");
  }
  const value = input as Record<string, unknown>;

  const amount = value.amount;
  if (
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount >= 1_000_000_000
  ) {
    throw new CareExpenseError("Nieprawidłowa kwota wydatku.");
  }

  const currency =
    value.currency === undefined || value.currency === null || value.currency === ""
      ? "PLN"
      : value.currency;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    throw new CareExpenseError("Nieprawidłowa waluta wydatku.");
  }

  const date = value.date === undefined || value.date === null || value.date === "" ? null : value.date;
  if (date !== null && !isIsoDate(date)) {
    throw new CareExpenseError("Nieprawidłowa data wydatku.");
  }

  const time = value.time === undefined || value.time === null ? null : value.time;
  if (
    time !== null &&
    (typeof time !== "number" || !Number.isInteger(time) || time < 0 || time >= 1440)
  ) {
    throw new CareExpenseError("Nieprawidłowa godzina wydatku.");
  }
  if (time !== null && date === null) {
    throw new CareExpenseError("Godzina wydatku wymaga daty.");
  }

  const groupId = optionalId(value.groupId, 200, "Nieprawidłowe wydarzenie wydatku.");
  if (date === null && groupId === null) {
    throw new CareExpenseError("Wydatek musi mieć datę albo wydarzenie.");
  }

  const singlePhotoId = optionalId(value.photoId, 36, "Nieprawidłowe zdjęcie wydatku.");
  if (singlePhotoId !== null && !isUuid(singlePhotoId)) {
    throw new CareExpenseError("Nieprawidłowe zdjęcie wydatku.");
  }
  // `photoIds` lists every proof; a separately sent `photoId` (e.g. a newly
  // attached confirmation) goes first.
  let photoId = singlePhotoId;
  let extraPhotoIds: string[] | undefined;
  if (value.photoIds !== undefined && value.photoIds !== null) {
    if (
      !Array.isArray(value.photoIds) ||
      value.photoIds.length > MAX_EXPENSE_PHOTOS ||
      !value.photoIds.every(isUuid)
    ) {
      throw new CareExpenseError("Nieprawidłowe zdjęcia wydatku.");
    }
    const all = [
      ...new Set([...(singlePhotoId ? [singlePhotoId] : []), ...(value.photoIds as string[])]),
    ].slice(0, MAX_EXPENSE_PHOTOS);
    photoId = all[0] ?? null;
    extraPhotoIds = all.slice(1);
  }

  const rawWardIds = value.wardIds === undefined || value.wardIds === null ? [] : value.wardIds;
  const wardIds = normalizeWardIds(rawWardIds);

  const kind = value.kind === undefined || value.kind === null ? "expense" : value.kind;
  if (kind !== "expense" && kind !== "alimony") {
    throw new CareExpenseError("Nieprawidłowy rodzaj wydatku.");
  }

  const periodMonth =
    value.periodMonth === undefined || value.periodMonth === null || value.periodMonth === ""
      ? null
      : value.periodMonth;
  if (periodMonth !== null && !isMonth(periodMonth)) {
    throw new CareExpenseError("Nieprawidłowy miesiąc wydatku.");
  }

  return {
    groupId,
    photoId,
    extraPhotoIds,
    date,
    time,
    amount: Math.round(amount * 100) / 100,
    currency,
    name: optionalText(value.name, 200, "Nieprawidłowa nazwa wydatku."),
    description: optionalText(value.description, 2000, "Nieprawidłowy opis wydatku."),
    payer: optionalId(value.payer, 250, "Nieprawidłowy płatnik wydatku."),
    wardIds,
    kind,
    category: normalizeCategory(value.category),
    periodMonth,
    recipient: optionalId(value.recipient, 250, "Nieprawidłowy odbiorca wydatku."),
    alimonyBasis: kind === "alimony" ? normalizeAlimonyBasis(value.alimonyBasis) : null,
    confirmedAt: normalizeConfirmedAt(value.confirmedAt),
  };
}

function normalizeConfirmedAt(value: unknown) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new CareExpenseError("Nieprawidłowa data potwierdzenia.");
  }
  return new Date(value).toISOString();
}

/** Entries can be confirmed at the earliest one month before their day. */
export const confirmableFrom = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  const from = new Date(Date.UTC(year, month - 2, date));
  // Clamp e.g. 31 March → 28/29 February.
  if (from.getUTCMonth() !== (month + 10) % 12) from.setUTCDate(0);
  return from.toISOString().slice(0, 10);
};

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Short code (first 8 characters of the id) that unlocks a confirmed past alimony entry. */
export const expenseUnlockCode = (id: string) => id.slice(0, 8).toLowerCase();

function assertConfirmable(expense: ExpenseInput) {
  const confirms = Boolean(expense.photoId) || Boolean(expense.confirmedAt);
  if (confirms && expense.date && todayIso() < confirmableFrom(expense.date)) {
    throw new CareExpenseError(
      "Wpis można potwierdzić najwcześniej miesiąc przed terminem.",
    );
  }
}

const isLockedRow = (row: CareExpenseRow) =>
  row.kind === "alimony" &&
  Boolean(row.photo_id || row.confirmed_at) &&
  Boolean(row.spent_date) &&
  (row.spent_date as string) <= todayIso();

async function assertUnlocked(
  client: PoolClient | null,
  ownerUserId: string,
  id: string,
  code: unknown,
) {
  const result = await run<CareExpenseRow>(
    client,
    `select ${EXPENSE_COLUMNS} from care.care_expenses where owner_user_id = $1 and id = $2`,
    [ownerUserId, id],
  );
  const row = result.rows[0];
  if (
    row &&
    isLockedRow(row) &&
    (typeof code !== "string" || code.trim().toLowerCase() !== expenseUnlockCode(id))
  ) {
    throw new CareExpenseError(
      "Potwierdzone alimenty są zablokowane. Podaj kod wpisu, aby je zmienić.",
      403,
    );
  }
}

function normalizeWardIds(rawWardIds: unknown) {
  if (!Array.isArray(rawWardIds) || rawWardIds.length > 20) {
    throw new CareExpenseError("Nieprawidłowi odbiorcy wydatku.");
  }
  return [
    ...new Set(
      rawWardIds.map((item) => {
        // Ward uuid or a caregiver subject id (self:<id>, caregiver:<id>, other:<id>).
        if (typeof item !== "string" || !item.trim() || item.length > 250) {
          throw new CareExpenseError("Nieprawidłowi odbiorcy wydatku.");
        }
        return item.trim();
      }),
    ),
  ];
}

const run = <T extends QueryResultRow>(
  client: PoolClient | null,
  text: string,
  values: unknown[],
) => (client ? client.query<T>(text, values) : queryPostgres<T>(text, values));

async function assertOwnPhoto(
  client: PoolClient | null,
  ownerUserId: string,
  photoId: string | null,
  extraPhotoIds: string[] = [],
) {
  const ids = [...new Set([...(photoId ? [photoId] : []), ...extraPhotoIds])];
  if (!ids.length) return;
  const result = await run(
    client,
    "select 1 from care.care_photos where owner_user_id = $1 and id = any($2::uuid[])",
    [ownerUserId, ids],
  );
  if (result.rowCount !== ids.length) {
    throw new CareExpenseError("Nie znaleziono zdjęcia wydatku.");
  }
}

async function insertExpense(
  client: PoolClient | null,
  ownerUserId: string,
  expense: ExpenseInput,
) {
  const extraPhotoIds = expense.photoId ? expense.extraPhotoIds ?? [] : [];
  await assertOwnPhoto(client, ownerUserId, expense.photoId, extraPhotoIds);
  const result = await run<CareExpenseRow>(
    client,
    `
      insert into care.care_expenses (
        id, owner_user_id, group_id, photo_id, spent_date, spent_time,
        amount, currency, name, description, payer, ward_ids, kind,
        category, period_month, recipient, alimony_basis, confirmed_at,
        extra_photo_ids
      )
      values (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13,
        $14, ($15::text || '-01')::date, $16, $17, $18::timestamptz,
        $19::jsonb
      )
      returning ${EXPENSE_COLUMNS}
    `,
    [
      randomUUID(),
      ownerUserId,
      expense.groupId,
      expense.photoId,
      expense.date,
      expense.time,
      expense.amount,
      expense.currency,
      expense.name,
      expense.description,
      expense.payer,
      JSON.stringify(expense.wardIds),
      expense.kind,
      expense.category,
      expense.periodMonth,
      expense.recipient,
      expense.alimonyBasis,
      expense.confirmedAt ?? null,
      JSON.stringify(extraPhotoIds),
    ],
  );
  return toExpense(result.rows[0]);
}

async function updateExpense(
  client: PoolClient | null,
  ownerUserId: string,
  id: string,
  expense: ExpenseInput,
) {
  await assertOwnPhoto(client, ownerUserId, expense.photoId, expense.extraPhotoIds);
  const result = await run<CareExpenseRow>(
    client,
    `
      update care.care_expenses set
        group_id = $3, photo_id = $4, spent_date = $5, spent_time = $6,
        amount = $7, currency = $8, name = $9, description = $10, payer = $11,
        ward_ids = $12::jsonb,
        kind = $13,
        category = $14,
        period_month = ($15::text || '-01')::date,
        recipient = $16,
        alimony_basis = $17,
        confirmed_at = case when $18::boolean then $19::timestamptz else confirmed_at end,
        extra_photo_ids = case
          when $4::uuid is null then '[]'::jsonb
          when $20::boolean then $21::jsonb
          else extra_photo_ids - $4::text
        end,
        updated_at = now()
      where owner_user_id = $1 and id = $2
      returning ${EXPENSE_COLUMNS}
    `,
    [
      ownerUserId,
      id,
      expense.groupId,
      expense.photoId,
      expense.date,
      expense.time,
      expense.amount,
      expense.currency,
      expense.name,
      expense.description,
      expense.payer,
      JSON.stringify(expense.wardIds),
      expense.kind,
      expense.category,
      expense.periodMonth,
      expense.recipient,
      expense.alimonyBasis,
      expense.confirmedAt !== undefined,
      expense.confirmedAt ?? null,
      expense.extraPhotoIds !== undefined,
      JSON.stringify(expense.extraPhotoIds ?? []),
    ],
  );
  return result.rows[0] ? toExpense(result.rows[0]) : null;
}

export async function listCareExpenses(
  ownerUserId: string,
  filters: {
    groupId?: string | null;
    photoId?: string | null;
    start?: string | null;
    end?: string | null;
  } = {},
) {
  // The full list also materializes recurring entries that came due since.
  if (!filters.groupId && !filters.photoId) await generateSeriesExpenses(null, ownerUserId);
  const result = await queryPostgres<CareExpenseRow>(
    `
      select ${EXPENSE_COLUMNS}, ${DAY_COLUMN}
      from care.care_expenses
      where owner_user_id = $1
        and ($2::text is null or group_id = $2)
        and ($3::uuid is null or photo_id = $3 or extra_photo_ids ? $3::text)
        and ($4::date is null or spent_date >= $4::date)
        and ($5::date is null or spent_date <= $5::date)
      order by spent_date desc nulls last, spent_time desc nulls last, created_at desc
    `,
    [
      ownerUserId,
      filters.groupId || null,
      isUuid(filters.photoId) ? filters.photoId : null,
      isIsoDate(filters.start) ? filters.start : null,
      isIsoDate(filters.end) ? filters.end : null,
    ],
  );
  return result.rows.map(toExpense);
}

export async function createCareExpense(ownerUserId: string, input: unknown) {
  const expense = normalizeExpense(input);
  assertConfirmable(expense);
  return insertExpense(null, ownerUserId, expense);
}

export async function updateCareExpense(ownerUserId: string, id: string, input: unknown) {
  if (!isUuid(id)) throw new CareExpenseError("Nieprawidłowy wydatek.");
  const unlockCode =
    input && typeof input === "object" ? (input as Record<string, unknown>).unlockCode : undefined;
  await assertUnlocked(null, ownerUserId, id, unlockCode);
  const normalized = normalizeExpense(input);
  assertConfirmable(normalized);
  const expense = await updateExpense(null, ownerUserId, id, normalized);
  if (!expense) throw new CareExpenseError("Nie znaleziono wydatku.", 404);
  return expense;
}

export async function deleteCareExpense(ownerUserId: string, id: string, unlockCode?: string | null) {
  if (!isUuid(id)) throw new CareExpenseError("Nieprawidłowy wydatek.");
  await assertUnlocked(null, ownerUserId, id, unlockCode);
  await withPostgresTransaction(async (client) => {
    const removed = await client.query<{ series_id: string | null; period_month: string | null }>(
      "delete from care.care_expenses where owner_user_id = $1 and id = $2 returning series_id, period_month",
      [ownerUserId, id],
    );
    const row = removed.rows[0];
    // A recurring entry deleted by hand must not be generated again.
    if (row?.series_id && row.period_month) {
      await client.query(
        `
          update care.care_expense_series
          set skipped_months = skipped_months || to_jsonb($3::text)
          where owner_user_id = $1 and id = $2
            and not skipped_months ? $3
        `,
        [ownerUserId, row.series_id, row.period_month.slice(0, 7)],
      );
    }
  });
}

/**
 * Replaces the expense list of one event group or one photo: listed expenses
 * with a known id are updated, the rest are inserted and missing ones deleted.
 * The scope's own link (groupId / photoId) is forced on every item.
 */
export async function syncCareExpenses(ownerUserId: string, input: unknown) {
  const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const scope =
    typeof value.photoId === "string" && value.photoId
      ? ({ kind: "photo", id: value.photoId } as const)
      : typeof value.groupId === "string" && value.groupId.trim()
        ? ({ kind: "group", id: value.groupId.trim() } as const)
        : null;
  if (!scope || (scope.kind === "photo" && !isUuid(scope.id))) {
    throw new CareExpenseError("Brakuje wydarzenia lub zdjęcia dla wydatków.");
  }
  if (!Array.isArray(value.expenses)) {
    throw new CareExpenseError("Brakuje listy wydatków.");
  }
  if (value.expenses.length > MAX_EXPENSES_PER_SYNC) {
    throw new CareExpenseError("Za dużo wydatków w jednym zapisie.");
  }
  const items = value.expenses.map((item) => {
    const candidate = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    // An expense that already lists this photo among its proofs keeps their order.
    const listsPhoto =
      scope.kind === "photo" &&
      Array.isArray(candidate.photoIds) &&
      candidate.photoIds.includes(scope.id);
    return {
      id: isUuid(candidate.id) ? candidate.id : null,
      hasKind: candidate.kind !== undefined && candidate.kind !== null,
      expense: normalizeExpense({
        ...candidate,
        ...(scope.kind === "group"
          ? { groupId: scope.id }
          : listsPhoto
            ? {}
            : { photoId: scope.id }),
      }),
    };
  });

  return withPostgresTransaction(async (client) => {
    const scopeFilter =
      scope.kind === "photo"
        ? "(photo_id = $2::uuid or extra_photo_ids ? $2::text)"
        : "group_id = $2";
    const existing = await client.query<CareExpenseRow>(
      `
        select ${EXPENSE_COLUMNS} from care.care_expenses
        where owner_user_id = $1 and ${scopeFilter}
        for update
      `,
      [ownerUserId, scope.id],
    );
    const existingById = new Map(existing.rows.map((row) => [row.id, row]));
    const kept = new Set<string>();
    const saved: CareExpense[] = [];

    for (const item of items) {
      const current = item.id ? existingById.get(item.id) : undefined;
      if (current) {
        kept.add(current.id);
        // An event form does not know about photos; keep the receipt link.
        const withPhoto =
          scope.kind === "group" && !item.expense.photoId
            ? { ...item.expense, photoId: current.photo_id }
            : item.expense;
        // Older clients do not send the kind; keep the stored one.
        const expense = item.hasKind
          ? withPhoto
          : { ...withPhoto, kind: toExpense(current).kind };
        const updated = await updateExpense(client, ownerUserId, current.id, expense);
        if (updated) saved.push(updated);
      } else {
        saved.push(await insertExpense(client, ownerUserId, item.expense));
      }
    }

    const removed = existing.rows.filter((row) => !kept.has(row.id)).map((row) => row.id);
    if (removed.length) {
      await client.query(
        "delete from care.care_expenses where owner_user_id = $1 and id = any($2::uuid[])",
        [ownerUserId, removed],
      );
    }
    return saved;
  });
}

/** Deletes the expenses of an event group once none of its days are left. */
export async function deleteExpensesOfRemovedGroup(
  client: PoolClient,
  ownerUserId: string,
  groupId: string,
) {
  await client.query(
    `
      delete from care.care_expenses
      where owner_user_id = $1 and group_id = $2
        and not exists (
          select 1 from care.care_event_ranges
          where owner_user_id = $1 and group_id = $2
        )
    `,
    [ownerUserId, groupId],
  );
}

export type CareExpenseSeries = {
  id: string;
  kind: CareExpenseKind;
  name: string;
  description: string;
  category: string;
  amount: number;
  currency: string;
  payer: string | null;
  recipient: string | null;
  wardIds: string[];
  alimonyBasis: AlimonyBasis | null;
  /** 1–31; shorter months use their last day. */
  dayOfMonth: number;
  /** YYYY-MM of the first and of the last entry (null = open-ended). */
  startMonth: string;
  endMonth: string | null;
  /** Months whose generated entry was deleted by hand. */
  skippedMonths: string[];
  createdAt: number;
  updatedAt: number;
};

type SeriesInput = Omit<CareExpenseSeries, "id" | "skippedMonths" | "createdAt" | "updatedAt">;

type CareSeriesRow = {
  id: string;
  kind: string;
  name: string;
  description: string;
  category: string;
  amount: string;
  currency: string;
  payer: string | null;
  recipient: string | null;
  ward_ids: unknown;
  alimony_basis: string | null;
  day_of_month: number;
  start_month: string;
  end_month: string | null;
  skipped_months: unknown;
  created_at: Date;
  updated_at: Date;
};

const SERIES_COLUMNS =
  "id, kind, name, description, category, amount, currency, payer, recipient, ward_ids, alimony_basis, day_of_month, start_month, end_month, skipped_months, created_at, updated_at";

/** Open-ended series are planned this many months ahead. */
const SERIES_HORIZON_MONTHS = 12;
const MAX_SERIES_MONTHS = 600;

const stringList = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];

const toSeries = (row: CareSeriesRow): CareExpenseSeries => ({
  id: row.id,
  kind: row.kind === "alimony" ? "alimony" : "expense",
  name: row.name,
  description: row.description,
  category: row.category,
  amount: Number(row.amount),
  currency: row.currency,
  payer: row.payer,
  recipient: row.recipient,
  wardIds: stringList(row.ward_ids),
  alimonyBasis:
    row.alimony_basis === "court" || row.alimony_basis === "voluntary"
      ? row.alimony_basis
      : null,
  dayOfMonth: row.day_of_month,
  startMonth: row.start_month.slice(0, 7),
  endMonth: toMonth(row.end_month),
  skippedMonths: stringList(row.skipped_months),
  createdAt: row.created_at.getTime(),
  updatedAt: row.updated_at.getTime(),
});

const monthNumber = (month: string) => {
  const [year, value] = month.split("-").map(Number);
  return year * 12 + value - 1;
};

const monthOf = (index: number) =>
  `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;

/** Date of a series entry: its day of the month, clamped to the month's length. */
export const seriesEntryDate = (month: string, dayOfMonth: number) => {
  const [year, value] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, value, 0)).getUTCDate();
  return `${month}-${String(Math.min(dayOfMonth, lastDay)).padStart(2, "0")}`;
};

/** Months a series covers up to the planning horizon, without skipped ones. */
export const seriesMonths = (
  series: Pick<CareExpenseSeries, "startMonth" | "endMonth" | "skippedMonths">,
  currentMonth: string,
) => {
  const first = monthNumber(series.startMonth);
  const horizon = monthNumber(currentMonth) + SERIES_HORIZON_MONTHS;
  const last = Math.min(
    series.endMonth ? monthNumber(series.endMonth) : horizon,
    first + MAX_SERIES_MONTHS - 1,
  );
  const months: string[] = [];
  for (let index = first; index <= last; index += 1) {
    const month = monthOf(index);
    if (!series.skippedMonths.includes(month)) months.push(month);
  }
  return months;
};

export function normalizeSeries(input: unknown): SeriesInput {
  if (!input || typeof input !== "object") {
    throw new CareExpenseError("Brakuje danych płatności cyklicznej.");
  }
  const value = input as Record<string, unknown>;
  const startMonth = value.startMonth;
  if (!isMonth(startMonth)) {
    throw new CareExpenseError("Nieprawidłowy miesiąc początku płatności cyklicznej.");
  }
  const endMonth =
    value.endMonth === undefined || value.endMonth === null || value.endMonth === ""
      ? null
      : value.endMonth;
  if (endMonth !== null && (!isMonth(endMonth) || endMonth < startMonth)) {
    throw new CareExpenseError("Nieprawidłowy miesiąc końca płatności cyklicznej.");
  }
  if (endMonth !== null && monthNumber(endMonth) - monthNumber(startMonth) >= MAX_SERIES_MONTHS) {
    throw new CareExpenseError("Płatność cykliczna jest zbyt długa.");
  }
  const dayOfMonth = value.dayOfMonth;
  if (
    typeof dayOfMonth !== "number" ||
    !Number.isInteger(dayOfMonth) ||
    dayOfMonth < 1 ||
    dayOfMonth > 31
  ) {
    throw new CareExpenseError("Nieprawidłowy dzień płatności cyklicznej.");
  }
  // The shared rules of a single entry (amount, currency, people, kind…).
  const entry = normalizeExpense({
    ...value,
    date: seriesEntryDate(startMonth, dayOfMonth),
    time: null,
    groupId: null,
    photoId: null,
    periodMonth: null,
  });
  return {
    kind: entry.kind,
    name: entry.name,
    description: entry.description,
    category: entry.category,
    amount: entry.amount,
    currency: entry.currency,
    payer: entry.payer,
    recipient: entry.recipient,
    wardIds: entry.wardIds,
    alimonyBasis: entry.alimonyBasis,
    dayOfMonth,
    startMonth,
    endMonth,
  };
}

/**
 * Inserts the missing monthly entries of the owner's series (or of one
 * series). Existing, skipped and already generated months are left alone.
 */
async function generateSeriesExpenses(
  client: PoolClient | null,
  ownerUserId: string,
  seriesId?: string,
) {
  const seriesRows = await run<CareSeriesRow>(
    client,
    `
      select ${SERIES_COLUMNS} from care.care_expense_series
      where owner_user_id = $1 and ($2::uuid is null or id = $2::uuid)
    `,
    [ownerUserId, seriesId ?? null],
  );
  if (!seriesRows.rowCount) return;
  const allSeries = seriesRows.rows.map(toSeries);
  const existing = await run<{ series_id: string; period_month: string }>(
    client,
    `
      select series_id, period_month from care.care_expenses
      where owner_user_id = $1 and series_id = any($2::uuid[])
    `,
    [ownerUserId, allSeries.map((series) => series.id)],
  );
  const known = new Set(
    existing.rows.map((row) => `${row.series_id}:${row.period_month.slice(0, 7)}`),
  );
  const currentMonth = new Date().toISOString().slice(0, 7);

  for (const series of allSeries) {
    const missing = seriesMonths(series, currentMonth).filter(
      (month) => !known.has(`${series.id}:${month}`),
    );
    if (!missing.length) continue;
    await run(
      client,
      `
        insert into care.care_expenses (
          id, owner_user_id, group_id, photo_id, spent_date, spent_time,
          amount, currency, name, description, payer, ward_ids, kind,
          category, period_month, recipient, alimony_basis, series_id
        )
        select
          gen_random_uuid(), $1::uuid, null::text, null::uuid, entry.spent_date, null::smallint,
          $3::numeric, $4::text, $5::text, $6::text, $7::text, $8::jsonb, $9::text,
          $10::text, entry.period_month, $11::text, $12::text, $2::uuid
        from unnest($13::date[], $14::date[]) as entry(spent_date, period_month)
        on conflict (series_id, period_month) where series_id is not null do nothing
      `,
      [
        ownerUserId,
        series.id,
        series.amount,
        series.currency,
        series.name,
        series.description,
        series.payer,
        JSON.stringify(series.wardIds),
        series.kind,
        series.category,
        series.recipient,
        series.alimonyBasis,
        missing.map((month) => seriesEntryDate(month, series.dayOfMonth)),
        missing.map((month) => `${month}-01`),
      ],
    );
  }
}

export async function listCareExpenseSeries(ownerUserId: string) {
  const result = await queryPostgres<CareSeriesRow>(
    `
      select ${SERIES_COLUMNS} from care.care_expense_series
      where owner_user_id = $1
      order by created_at
    `,
    [ownerUserId],
  );
  return result.rows.map(toSeries);
}

const seriesValues = (series: SeriesInput) => [
  series.kind,
  series.name,
  series.description,
  series.category,
  series.amount,
  series.currency,
  series.payer,
  series.recipient,
  JSON.stringify(series.wardIds),
  series.alimonyBasis,
  series.dayOfMonth,
  `${series.startMonth}-01`,
  series.endMonth ? `${series.endMonth}-01` : null,
];

export async function createCareExpenseSeries(ownerUserId: string, input: unknown) {
  const series = normalizeSeries(input);
  return withPostgresTransaction(async (client) => {
    const result = await client.query<CareSeriesRow>(
      `
        insert into care.care_expense_series (
          id, owner_user_id, kind, name, description, category, amount, currency,
          payer, recipient, ward_ids, alimony_basis, day_of_month, start_month, end_month
        )
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15)
        returning ${SERIES_COLUMNS}
      `,
      [randomUUID(), ownerUserId, ...seriesValues(series)],
    );
    const saved = toSeries(result.rows[0]);
    await generateSeriesExpenses(client, ownerUserId, saved.id);
    return saved;
  });
}

/**
 * Removes the series' future entries that are not confirmed yet; past and
 * confirmed entries stay as they are and can still be corrected by hand.
 */
async function removeOpenFutureEntries(client: PoolClient, ownerUserId: string, id: string) {
  await client.query(
    `
      delete from care.care_expenses
      where owner_user_id = $1 and series_id = $2
        and photo_id is null and confirmed_at is null and spent_date > current_date
    `,
    [ownerUserId, id],
  );
}

export async function updateCareExpenseSeries(ownerUserId: string, id: string, input: unknown) {
  if (!isUuid(id)) throw new CareExpenseError("Nieprawidłowa płatność cykliczna.");
  const series = normalizeSeries(input);
  return withPostgresTransaction(async (client) => {
    const result = await client.query<CareSeriesRow>(
      `
        update care.care_expense_series set
          kind = $3, name = $4, description = $5, category = $6, amount = $7,
          currency = $8, payer = $9, recipient = $10, ward_ids = $11::jsonb,
          alimony_basis = $12, day_of_month = $13, start_month = $14,
          end_month = $15, updated_at = now()
        where owner_user_id = $1 and id = $2
        returning ${SERIES_COLUMNS}
      `,
      [ownerUserId, id, ...seriesValues(series)],
    );
    if (!result.rows[0]) throw new CareExpenseError("Nie znaleziono płatności cyklicznej.", 404);
    await removeOpenFutureEntries(client, ownerUserId, id);
    await generateSeriesExpenses(client, ownerUserId, id);
    return toSeries(result.rows[0]);
  });
}

export async function deleteCareExpenseSeries(ownerUserId: string, id: string) {
  if (!isUuid(id)) throw new CareExpenseError("Nieprawidłowa płatność cykliczna.");
  await withPostgresTransaction(async (client) => {
    await removeOpenFutureEntries(client, ownerUserId, id);
    // Remaining entries keep their data; their series link is cleared.
    await client.query("delete from care.care_expense_series where owner_user_id = $1 and id = $2", [
      ownerUserId,
      id,
    ]);
  });
}

export function careExpenseErrorResponse(error: unknown) {
  if (error instanceof CareExpenseError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  console.error("Care expenses API failed", error);
  return Response.json({ error: "Nie udało się przetworzyć wydatków." }, { status: 500 });
}
