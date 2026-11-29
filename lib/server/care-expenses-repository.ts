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
  /** Photo (e.g. receipt) the expense was entered from. */
  photoId: string | null;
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
  createdAt: number;
  updatedAt: number;
};

type ExpenseInput = Omit<CareExpense, "id" | "createdAt" | "updatedAt">;

type CareExpenseRow = {
  id: string;
  group_id: string | null;
  photo_id: string | null;
  spent_date: string | null;
  spent_time: number | null;
  amount: string;
  currency: string;
  name: string;
  description: string;
  payer: string | null;
  ward_ids: unknown;
  created_at: Date;
  updated_at: Date;
};

const EXPENSE_COLUMNS =
  "id, group_id, photo_id, spent_date, spent_time, amount, currency, name, description, payer, ward_ids, created_at, updated_at";

const MAX_EXPENSES_PER_SYNC = 100;

const toExpense = (row: CareExpenseRow): CareExpense => ({
  id: row.id,
  groupId: row.group_id,
  photoId: row.photo_id,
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
  createdAt: row.created_at.getTime(),
  updatedAt: row.updated_at.getTime(),
});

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

  const photoId = optionalId(value.photoId, 36, "Nieprawidłowe zdjęcie wydatku.");
  if (photoId !== null && !isUuid(photoId)) {
    throw new CareExpenseError("Nieprawidłowe zdjęcie wydatku.");
  }

  const rawWardIds = value.wardIds === undefined || value.wardIds === null ? [] : value.wardIds;
  if (!Array.isArray(rawWardIds) || rawWardIds.length > 20) {
    throw new CareExpenseError("Nieprawidłowi odbiorcy wydatku.");
  }
  const wardIds = [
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

  return {
    groupId,
    photoId,
    date,
    time,
    amount: Math.round(amount * 100) / 100,
    currency,
    name: optionalText(value.name, 200, "Nieprawidłowa nazwa wydatku."),
    description: optionalText(value.description, 2000, "Nieprawidłowy opis wydatku."),
    payer: optionalId(value.payer, 250, "Nieprawidłowy płatnik wydatku."),
    wardIds,
  };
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
) {
  if (photoId === null) return;
  const result = await run(
    client,
    "select 1 from care_photos where owner_user_id = $1 and id = $2",
    [ownerUserId, photoId],
  );
  if (!result.rowCount) throw new CareExpenseError("Nie znaleziono zdjęcia wydatku.");
}

async function insertExpense(
  client: PoolClient | null,
  ownerUserId: string,
  expense: ExpenseInput,
) {
  await assertOwnPhoto(client, ownerUserId, expense.photoId);
  const result = await run<CareExpenseRow>(
    client,
    `
      insert into care_expenses (
        id, owner_user_id, group_id, photo_id, spent_date, spent_time,
        amount, currency, name, description, payer, ward_ids
      )
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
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
  await assertOwnPhoto(client, ownerUserId, expense.photoId);
  const result = await run<CareExpenseRow>(
    client,
    `
      update care_expenses set
        group_id = $3, photo_id = $4, spent_date = $5, spent_time = $6,
        amount = $7, currency = $8, name = $9, description = $10, payer = $11,
        ward_ids = $12::jsonb,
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
  const result = await queryPostgres<CareExpenseRow>(
    `
      select ${EXPENSE_COLUMNS}
      from care_expenses
      where owner_user_id = $1
        and ($2::text is null or group_id = $2)
        and ($3::uuid is null or photo_id = $3)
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
  return insertExpense(null, ownerUserId, normalizeExpense(input));
}

export async function updateCareExpense(ownerUserId: string, id: string, input: unknown) {
  if (!isUuid(id)) throw new CareExpenseError("Nieprawidłowy wydatek.");
  const expense = await updateExpense(null, ownerUserId, id, normalizeExpense(input));
  if (!expense) throw new CareExpenseError("Nie znaleziono wydatku.", 404);
  return expense;
}

export async function deleteCareExpense(ownerUserId: string, id: string) {
  if (!isUuid(id)) throw new CareExpenseError("Nieprawidłowy wydatek.");
  await queryPostgres("delete from care_expenses where owner_user_id = $1 and id = $2", [
    ownerUserId,
    id,
  ]);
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
    return {
      id: isUuid(candidate.id) ? candidate.id : null,
      expense: normalizeExpense({
        ...candidate,
        ...(scope.kind === "photo" ? { photoId: scope.id } : { groupId: scope.id }),
      }),
    };
  });

  return withPostgresTransaction(async (client) => {
    const scopeColumn = scope.kind === "photo" ? "photo_id" : "group_id";
    const existing = await client.query<CareExpenseRow>(
      `
        select ${EXPENSE_COLUMNS} from care_expenses
        where owner_user_id = $1 and ${scopeColumn} = $2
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
        const expense =
          scope.kind === "group" && !item.expense.photoId
            ? { ...item.expense, photoId: current.photo_id }
            : item.expense;
        const updated = await updateExpense(client, ownerUserId, current.id, expense);
        if (updated) saved.push(updated);
      } else {
        saved.push(await insertExpense(client, ownerUserId, item.expense));
      }
    }

    const removed = existing.rows.filter((row) => !kept.has(row.id)).map((row) => row.id);
    if (removed.length) {
      await client.query(
        "delete from care_expenses where owner_user_id = $1 and id = any($2::uuid[])",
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
      delete from care_expenses
      where owner_user_id = $1 and group_id = $2
        and not exists (
          select 1 from care_event_ranges
          where owner_user_id = $1 and group_id = $2
        )
    `,
    [ownerUserId, groupId],
  );
}

export function careExpenseErrorResponse(error: unknown) {
  if (error instanceof CareExpenseError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  console.error("Care expenses API failed", error);
  return Response.json({ error: "Nie udało się przetworzyć wydatków." }, { status: 500 });
}
