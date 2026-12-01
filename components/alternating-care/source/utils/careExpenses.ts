'use client';

import { useAppContext } from '@app/AppContext';
import { useMemo } from 'react';
import { useCaregivers } from './useCaregiverColors';
import { otherParentSubjectId, useOtherParent } from './useOtherParent';

export type CareExpense = {
  id: string;
  /** Event group; without its own date the expense takes the event's date. */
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
  /** Caregiver subject id of whoever paid. */
  payer: string | null;
  /** Ward ids or caregiver subject ids the expense was made for; empty = own. */
  wardIds: string[];
  /** Regular expense or alimony payment (confirmed when it has a photo). */
  kind: CareExpenseKind;
  /** Flat category key (see EXPENSE_CATEGORIES); '' = none. */
  category: string;
  /** Month (YYYY-MM) an alimony or recurring payment is for. */
  periodMonth: string | null;
  /** Subject id of whoever received the money (alimony). */
  recipient: string | null;
  alimonyBasis: AlimonyBasis | null;
  /** Recurring series that generated this entry (read-only). */
  seriesId?: string | null;
  /** When the recipient confirmed the money arrived (no document needed). */
  confirmedAt?: string | null;
  /** Effective day: own date, otherwise the first day of its event (read-only). */
  day?: string | null;
  createdAt: number;
  updatedAt: number;
};

export type CareExpenseKind = 'expense' | 'alimony';
export type AlimonyBasis = 'court' | 'voluntary';

export type CareExpenseInput = Omit<
  CareExpense,
  'id' | 'createdAt' | 'updatedAt' | 'seriesId' | 'day' | 'photoIds'
> & {
  /** Every proof, the main one first; omitted keeps the stored extra proofs. */
  photoIds?: string[];
};

/** Monthly recurring payment that generates one expense per month. */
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
  dayOfMonth: number;
  startMonth: string;
  endMonth: string | null;
  skippedMonths: string[];
  createdAt: number;
  updatedAt: number;
};

export type CareExpenseSeriesInput = Omit<
  CareExpenseSeries,
  'id' | 'skippedMonths' | 'createdAt' | 'updatedAt'
>;

/** Flat categories: recurring household costs first, then everyday spending. */
export const EXPENSE_CATEGORIES: Array<{
  value: string;
  group: 'fixed' | 'variable';
  pl: string;
  en: string;
}> = [
  { value: 'rent', group: 'fixed', pl: 'Czynsz', en: 'Rent' },
  { value: 'loan', group: 'fixed', pl: 'Kredyt', en: 'Loan' },
  { value: 'insurance', group: 'fixed', pl: 'Ubezpieczenie', en: 'Insurance' },
  { value: 'internet', group: 'fixed', pl: 'Internet i telefon', en: 'Internet & phone' },
  { value: 'canteen', group: 'fixed', pl: 'Stołówka', en: 'Canteen' },
  { value: 'tutoring', group: 'fixed', pl: 'Korepetycje', en: 'Tutoring' },
  { value: 'groceries', group: 'variable', pl: 'Zakupy', en: 'Groceries' },
  { value: 'outings', group: 'variable', pl: 'Wyjścia', en: 'Outings' },
  { value: 'clothes', group: 'variable', pl: 'Ubrania', en: 'Clothes' },
  { value: 'entertainment', group: 'variable', pl: 'Rozrywka', en: 'Entertainment' },
  { value: 'activities', group: 'variable', pl: 'Zajęcia', en: 'Activities' },
  { value: 'health', group: 'variable', pl: 'Zdrowie', en: 'Health' },
  { value: 'education', group: 'variable', pl: 'Edukacja', en: 'Education' },
  { value: 'other', group: 'variable', pl: 'Inne', en: 'Other' },
];

export const categoryLabel = (value: string, language: string) => {
  const category = EXPENSE_CATEGORIES.find((item) => item.value === value);
  return category ? category[language === 'en' ? 'en' : 'pl'] : '';
};

/**
 * Proof state of an entry: confirmed with a photo; recurring entries and
 * alimony without one are planned until their day and unconfirmed after it.
 * One-off expenses without a photo need no proof (null).
 */
export type ExpenseStatus = 'confirmed' | 'planned' | 'unconfirmed' | null;

export const expenseStatus = (
  expense: Pick<CareExpense, 'photoId' | 'kind' | 'seriesId' | 'date' | 'day' | 'confirmedAt'>,
  today: string,
): ExpenseStatus => {
  if (expense.photoId || expense.confirmedAt) {
    return expense.seriesId || expense.kind === 'alimony' ? 'confirmed' : null;
  }
  if (!expense.seriesId && expense.kind !== 'alimony') return null;
  const day = expense.day ?? expense.date;
  // The due day itself still counts as planned; it is flagged from the next day.
  return day && day >= today ? 'planned' : 'unconfirmed';
};

export const ALIMONY_COLOR = '#6a4c93';
const STATUS_COLORS = { planned: '#78909c', unconfirmed: '#c62828', confirmed: '#2e7d32' };

/**
 * Colour of an entry on the calendar and the timeline: confirmed alimony is
 * purple, other confirmed entries green, planned grey, overdue red; null
 * means the caller's default expense colour.
 */
export const expenseColor = (
  expense: Pick<CareExpense, 'photoId' | 'kind' | 'seriesId' | 'date' | 'day' | 'confirmedAt'>,
  today: string,
): string | null => {
  const status = expenseStatus(expense, today);
  if (status === 'planned' || status === 'unconfirmed') return STATUS_COLORS[status];
  if (expense.kind === 'alimony') return ALIMONY_COLOR;
  return status === 'confirmed' ? STATUS_COLORS.confirmed : null;
};

/** When the expense happened: on the linked event, on a day, or at an hour. */
export type ExpenseDateMode = 'event' | 'date' | 'datetime';

/** Editable form state of one expense; `id` is set for stored expenses. */
export type ExpenseDraft = {
  key: string;
  id?: string;
  name: string;
  amount: string;
  currency: string;
  payer: string | null;
  dateMode: ExpenseDateMode;
  date: string;
  time: string;
  description: string;
  groupId: string | null;
  /** Proof photos, the main one first. */
  photoIds: string[];
  wardIds: string[];
  kind: CareExpenseKind;
  category: string;
  /** YYYY-MM or ''. */
  periodMonth: string;
  recipient: string | null;
  alimonyBasis: AlimonyBasis | null;
  seriesId: string | null;
  confirmedAt: string | null;
};

export const CARE_EXPENSES_QUERY_KEY = ['careExpenses'];
export const CARE_EXPENSE_SERIES_QUERY_KEY = [...CARE_EXPENSES_QUERY_KEY, 'series'];
export const DEFAULT_CURRENCY = 'PLN';
export const EXPENSE_CURRENCIES = ['PLN', 'EUR', 'USD', 'GBP', 'CHF', 'CZK', 'NOK', 'SEK', 'DKK', 'HUF'];

async function expenseRequest<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, { ...init, cache: 'no-store' });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? 'Nie udało się przetworzyć wydatków.');
  }
  return payload;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export async function listCareExpenses(params: {
  groupId?: string;
  photoId?: string;
  start?: string;
  end?: string;
} = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value) search.set(key, value);
  });
  const { expenses } = await expenseRequest<{ expenses: CareExpense[] }>(
    `/api/care/expenses?${search.toString()}`,
  );
  return expenses;
}

export async function createCareExpense(expense: CareExpenseInput) {
  const { expense: saved } = await expenseRequest<{ expense: CareExpense }>(
    '/api/care/expenses',
    jsonInit('POST', expense),
  );
  return saved;
}

export async function updateCareExpense(
  id: string,
  expense: CareExpenseInput,
  unlockCode?: string,
) {
  const { expense: saved } = await expenseRequest<{ expense: CareExpense }>(
    `/api/care/expenses/${id}`,
    jsonInit('PUT', unlockCode ? { ...expense, unlockCode } : expense),
  );
  return saved;
}

export async function deleteCareExpense(id: string, unlockCode?: string) {
  const query = unlockCode ? `?code=${encodeURIComponent(unlockCode)}` : '';
  const response = await fetch(`/api/care/expenses/${id}${query}`, { method: 'DELETE' });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error ?? 'Nie udało się usunąć wydatku.');
  }
}

/** Entries can be confirmed at the earliest one month before their day. */
export const confirmableFrom = (day: string) => {
  const [year, month, date] = day.split('-').map(Number);
  const from = new Date(Date.UTC(year, month - 2, date));
  // Clamp e.g. 31 March → 28/29 February.
  if (from.getUTCMonth() !== (month + 10) % 12) from.setUTCDate(0);
  return from.toISOString().slice(0, 10);
};

/** Confirmed alimony from the past is locked; editing needs its short code. */
export const isLockedExpense = (
  expense: Pick<CareExpense, 'kind' | 'photoId' | 'confirmedAt' | 'date' | 'day'>,
  today: string,
) => {
  const day = expense.day ?? expense.date;
  return (
    expense.kind === 'alimony' &&
    Boolean(expense.photoId || expense.confirmedAt) &&
    Boolean(day) &&
    (day as string) <= today
  );
};

export const expenseUnlockCode = (id: string) => id.slice(0, 8).toLowerCase();

export async function listCareExpenseSeries() {
  const { series } = await expenseRequest<{ series: CareExpenseSeries[] }>(
    '/api/care/expense-series',
  );
  return series;
}

export async function createCareExpenseSeries(series: CareExpenseSeriesInput) {
  const { series: saved } = await expenseRequest<{ series: CareExpenseSeries }>(
    '/api/care/expense-series',
    jsonInit('POST', series),
  );
  return saved;
}

export async function updateCareExpenseSeries(id: string, series: CareExpenseSeriesInput) {
  const { series: saved } = await expenseRequest<{ series: CareExpenseSeries }>(
    `/api/care/expense-series/${id}`,
    jsonInit('PUT', series),
  );
  return saved;
}

export async function deleteCareExpenseSeries(id: string) {
  const response = await fetch(`/api/care/expense-series/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('Nie udało się usunąć płatności cyklicznej.');
}

/** Replaces all expenses of one event group or one photo. */
export async function syncCareExpenses(
  scope: { groupId: string } | { photoId: string },
  expenses: Array<CareExpenseInput & { id?: string }>,
) {
  const { expenses: saved } = await expenseRequest<{ expenses: CareExpense[] }>(
    '/api/care/expenses/sync',
    jsonInit('PUT', { ...scope, expenses }),
  );
  return saved;
}

// Accepts "12,50" as well as "12.50"; empty or invalid input means no amount.
export const parseAmount = (value: string) => {
  const amount = Number(value.replace(/\s/g, '').replace(',', '.'));
  return value.trim() && Number.isFinite(amount) && amount >= 0
    ? Math.round(amount * 100) / 100
    : undefined;
};

export const minutesToTime = (minutes: number | null | undefined) =>
  minutes === null || minutes === undefined
    ? ''
    : `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const timeToMinutes = (value: string) => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

export const formatAmount = (amount: number, currency: string, language: string) =>
  new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'pl-PL', {
    style: 'currency',
    currency,
  }).format(amount);

/**
 * Money direction for the signed-in user: received (alimony paid to them) is
 * incoming, their expenses and payments are outgoing, others' money is neither.
 */
export const moneyDirection = (
  expense: Pick<CareExpense, 'kind' | 'payer' | 'recipient'>,
  selfId: string | null,
): 'in' | 'out' | null => {
  if (selfId && expense.recipient === selfId) return 'in';
  if (expense.kind === 'expense' || (selfId && expense.payer === selfId)) return 'out';
  return null;
};

/** "+1 000,00 zł" / "−120,00 zł"; unsigned when the money is not the user's. */
/** Whether at least one proof photo is attached. */
export const hasProof = (expense: Pick<CareExpense, 'photoId' | 'photoIds'>) =>
  Boolean(expense.photoId) || (expense.photoIds?.length ?? 0) > 0;

export const formatSignedAmount = (
  expense: Pick<CareExpense, 'kind' | 'payer' | 'recipient' | 'amount' | 'currency'>,
  selfId: string | null,
  language: string,
) => {
  const direction = moneyDirection(expense, selfId);
  const sign = direction === 'in' ? '+' : direction === 'out' ? '−' : '';
  return `${sign}${formatAmount(expense.amount, expense.currency, language)}`;
};

/** Sum per currency, e.g. "120,00 zł + 15,00 €". */
export const formatTotals = (expenses: Pick<CareExpense, 'amount' | 'currency'>[], language: string) => {
  const totals = new Map<string, number>();
  expenses.forEach((expense) =>
    totals.set(expense.currency, (totals.get(expense.currency) ?? 0) + expense.amount),
  );
  return [...totals.entries()]
    .map(([currency, amount]) => formatAmount(amount, currency, language))
    .join(' + ');
};

const newKey = () => Math.random().toString(36).slice(2);

export const emptyExpenseDraft = (
  defaults: Partial<ExpenseDraft> & { date: string },
): ExpenseDraft => ({
  key: newKey(),
  name: '',
  amount: '',
  currency: DEFAULT_CURRENCY,
  payer: null,
  dateMode: defaults.groupId ? 'event' : 'date',
  time: '',
  description: '',
  groupId: null,
  photoIds: [],
  wardIds: [],
  kind: 'expense',
  category: '',
  periodMonth: '',
  recipient: null,
  alimonyBasis: null,
  seriesId: null,
  confirmedAt: null,
  ...defaults,
});

export const toExpenseDraft = (expense: CareExpense, fallbackDate: string): ExpenseDraft => ({
  key: expense.id,
  id: expense.id,
  name: expense.name,
  amount: String(expense.amount).replace('.', ','),
  currency: expense.currency,
  payer: expense.payer,
  dateMode: !expense.date ? 'event' : expense.time !== null ? 'datetime' : 'date',
  date: expense.date ?? fallbackDate,
  time: minutesToTime(expense.time),
  description: expense.description,
  groupId: expense.groupId,
  photoIds: expense.photoIds ?? (expense.photoId ? [expense.photoId] : []),
  wardIds: expense.wardIds ?? [],
  kind: expense.kind ?? 'expense',
  category: expense.category ?? '',
  periodMonth: expense.periodMonth ?? '',
  recipient: expense.recipient ?? null,
  alimonyBasis: expense.alimonyBasis ?? null,
  seriesId: expense.seriesId ?? null,
  confirmedAt: expense.confirmedAt ?? null,
});

/** A row the user added but left empty is ignored instead of failing the save. */
export const isBlankDraft = (draft: ExpenseDraft) => !draft.name.trim() && !draft.amount.trim();

/** Error message for the first invalid row, or null when every row can be saved. */
export const validateExpenseDrafts = (drafts: ExpenseDraft[], isEnglish: boolean) => {
  for (const draft of drafts.filter((item) => !isBlankDraft(item))) {
    if (parseAmount(draft.amount) === undefined) {
      return isEnglish
        ? `Enter a valid amount for "${draft.name || 'expense'}".`
        : `Podaj poprawną kwotę wydatku „${draft.name || 'wydatek'}”.`;
    }
    if (draft.dateMode !== 'event' && !draft.date) {
      return isEnglish ? 'Pick the date of the expense.' : 'Wybierz datę wydatku.';
    }
    if (draft.dateMode === 'datetime' && timeToMinutes(draft.time) === null) {
      return isEnglish ? 'Pick the time of the expense.' : 'Wybierz godzinę wydatku.';
    }
    if (draft.kind === 'alimony' && !draft.wardIds.some((id) => !id.includes(':'))) {
      return isEnglish
        ? 'Choose the child the alimony is for.'
        : 'Wybierz dziecko, na które są alimenty.';
    }
  }
  return null;
};

/**
 * Payload of a valid, non-blank draft. Without an event the "event" mode falls
 * back to `fallbackDate`, so the expense always has a date or an event.
 */
export const fromExpenseDraft = (
  draft: ExpenseDraft,
  context: { groupId: string | null; fallbackDate: string },
): CareExpenseInput & { id?: string } => {
  const useEventDate = draft.dateMode === 'event' && Boolean(context.groupId);
  const date = useEventDate ? null : draft.date || context.fallbackDate;
  return {
    id: draft.id,
    groupId: context.groupId,
    photoId: draft.photoIds[0] ?? null,
    photoIds: draft.photoIds,
    date,
    time: draft.dateMode === 'datetime' && date ? timeToMinutes(draft.time) : null,
    amount: parseAmount(draft.amount) ?? 0,
    currency: draft.currency || DEFAULT_CURRENCY,
    name: draft.name.trim(),
    description: draft.description.trim(),
    payer: draft.payer,
    wardIds: draft.wardIds,
    kind: draft.kind ?? 'expense',
    category: draft.kind === 'alimony' ? '' : draft.category,
    periodMonth: draft.periodMonth || null,
    recipient: draft.recipient,
    alimonyBasis: draft.kind === 'alimony' ? draft.alimonyBasis : null,
    confirmedAt: draft.confirmedAt ?? null,
  };
};

export const expensePayloads = (
  drafts: ExpenseDraft[],
  context: { groupId: string | null; fallbackDate: string },
) => drafts.filter((draft) => !isBlankDraft(draft)).map((draft) => fromExpenseDraft(draft, context));

export type PayerOption = { value: string; label: string };

/**
 * Payer / recipient outside the system (another person, maintenance fund…):
 * stored as `text:<name>` next to caregiver subject ids.
 */
export const TEXT_PARTY_PREFIX = 'text:';

export const isTextParty = (value: string | null | undefined): value is string =>
  Boolean(value?.startsWith(TEXT_PARTY_PREFIX));

export const textPartyName = (value: string) => value.slice(TEXT_PARTY_PREFIX.length);

/** Date of a series entry in a month: its day, clamped to the month's length. */
export const seriesEntryDate = (month: string, dayOfMonth: number) => {
  const [year, value] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, value, 0)).getUTCDate();
  return `${month}-${String(Math.min(dayOfMonth, lastDay)).padStart(2, '0')}`;
};

const monthIndex = (month: string) => {
  const [year, value] = month.split('-').map(Number);
  return year * 12 + value - 1;
};

/** Number of monthly entries of a bounded series; null when open-ended. */
export const seriesCount = (series: Pick<CareExpenseSeries, 'startMonth' | 'endMonth'>) =>
  series.endMonth ? monthIndex(series.endMonth) - monthIndex(series.startMonth) + 1 : null;

/** Last month of a series starting with `startMonth` and having `count` entries. */
export const seriesEndMonth = (startMonth: string, count: number) => {
  const index = monthIndex(startMonth) + count - 1;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
};

/**
 * Cancelling a plan from today on: it keeps the entries whose day has come
 * (null = nothing due yet, the whole plan can go). Never extends a plan.
 */
export const seriesEndFromToday = (
  series: Pick<CareExpenseSeries, 'startMonth' | 'endMonth' | 'dayOfMonth'>,
  today: string,
): string | null => {
  const month = today.slice(0, 7);
  const lastDue = today >= seriesEntryDate(month, series.dayOfMonth) ? month : seriesEndMonth(month, 0);
  if (lastDue < series.startMonth) return null;
  return series.endMonth && series.endMonth < lastDue ? series.endMonth : lastDue;
};

/** A plan is over once its last month has passed. */
export const isSeriesActive = (series: Pick<CareExpenseSeries, 'endMonth'>, today: string) =>
  !series.endMonth || series.endMonth >= today.slice(0, 7);

/** The form of a series: its first entry (date = first payment day). */
export const seriesToDraft = (series: CareExpenseSeries): ExpenseDraft => ({
  key: series.id,
  name: series.name,
  amount: String(series.amount).replace('.', ','),
  currency: series.currency,
  payer: series.payer,
  dateMode: 'date',
  date: seriesEntryDate(series.startMonth, series.dayOfMonth),
  time: '',
  description: series.description,
  groupId: null,
  photoIds: [],
  wardIds: series.wardIds,
  kind: series.kind,
  category: series.category,
  periodMonth: series.startMonth,
  recipient: series.recipient,
  alimonyBasis: series.alimonyBasis,
  seriesId: series.id,
  confirmedAt: null,
});

/** Series payload: monthly on the draft's day from its month, `count` times (null = no end). */
export const draftToSeries = (
  draft: ExpenseDraft,
  count: number | null,
): CareExpenseSeriesInput => {
  const startMonth = draft.date.slice(0, 7);
  return {
    kind: draft.kind,
    name: draft.name.trim(),
    description: draft.description.trim(),
    category: draft.kind === 'alimony' ? '' : draft.category,
    amount: parseAmount(draft.amount) ?? 0,
    currency: draft.currency || DEFAULT_CURRENCY,
    payer: draft.payer,
    recipient: draft.recipient,
    wardIds: draft.wardIds,
    alimonyBasis: draft.kind === 'alimony' ? draft.alimonyBasis : null,
    dayOfMonth: Number(draft.date.slice(8, 10)),
    startMonth,
    endMonth: count ? seriesEndMonth(startMonth, count) : null,
  };
};

/** Amount per currency, e.g. { PLN: 120, EUR: 15 }. */
export type CurrencyTotals = Record<string, number>;

const addTo = (totals: CurrencyTotals, currency: string, amount: number) => {
  totals[currency] = Math.round(((totals[currency] ?? 0) + amount) * 100) / 100;
};

/** "120,00 zł + 15,00 €" for a totals record; empty string when there is nothing. */
export const formatCurrencyTotals = (totals: CurrencyTotals, language: string) =>
  Object.entries(totals)
    .filter(([, amount]) => amount !== 0)
    .map(([currency, amount]) => formatAmount(amount, currency, language))
    .join(' + ');

/** Lower case without Polish/other diacritics, so "zl" finds "zł" and "zolw" "żółw". */
export const normalizeSearch = (text: string) =>
  text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Every word of the query has to appear somewhere in the text. */
export const matchesSearch = (text: string, query: string) => {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = normalizeSearch(text);
  return words.every((word) => haystack.includes(word));
};

/** Day of an expense: its own date, otherwise the date of its event. */
export const expenseDay = (
  expense: Pick<CareExpense, 'date' | 'groupId' | 'day'>,
  eventDates: Map<string, string>,
) =>
  expense.date ??
  expense.day ??
  (expense.groupId ? eventDates.get(expense.groupId) ?? null : null);

export type BalanceRow = {
  /** Ward id; '' = whole family (total), GENERAL_BALANCE_ROW = not tied to a ward. */
  id: string;
  expenses: CurrencyTotals;
  alimonyPaid: CurrencyTotals;
  alimonyReceived: CurrencyTotals;
  /** Received minus expenses and alimony paid (from the rounded columns). */
  balance: CurrencyTotals;
};

export const GENERAL_BALANCE_ROW = 'general';

/**
 * Money in and out between `from` and `to` (inclusive days), in total and per
 * ward. Amounts for several wards are split equally; entries not for a ward
 * (own costs, rent…) land in the general row. Only money that concerns
 * `selfId` counts (see moneyDirection).
 */
export const balanceByWard = (
  expenses: CareExpense[],
  options: {
    selfId: string | null;
    wardIds: string[];
    from: string;
    to: string;
    eventDates?: Map<string, string>;
  },
): BalanceRow[] => {
  const empty = (id: string): BalanceRow => ({
    id,
    expenses: {},
    alimonyPaid: {},
    alimonyReceived: {},
    balance: {},
  });
  const total = empty('');
  const rows = new Map(options.wardIds.map((id) => [id, empty(id)]));
  const general = empty(GENERAL_BALANCE_ROW);
  const known = new Set(options.wardIds);

  expenses.forEach((expense) => {
    const day = expenseDay(expense, options.eventDates ?? new Map());
    if (!day || day < options.from || day > options.to) return;
    const direction = moneyDirection(expense, options.selfId);
    if (!direction) return;
    const field: keyof Omit<BalanceRow, 'id' | 'balance'> =
      direction === 'in' ? 'alimonyReceived' : expense.kind === 'alimony' ? 'alimonyPaid' : 'expenses';
    // An equal share for everyone it was for; non-ward shares (e.g. own) are general.
    const targets = expense.wardIds.length ? expense.wardIds : [GENERAL_BALANCE_ROW];
    const share = expense.amount / targets.length;
    addTo(total[field], expense.currency, expense.amount);
    targets.forEach((id) => {
      const row = known.has(id) ? rows.get(id)! : general;
      addTo(row[field], expense.currency, share);
    });
  });

  const result = [total, ...rows.values(), general];
  result.forEach((row) => {
    const currencies = new Set([
      ...Object.keys(row.expenses),
      ...Object.keys(row.alimonyPaid),
      ...Object.keys(row.alimonyReceived),
    ]);
    currencies.forEach((currency) => {
      row.balance[currency] =
        Math.round(
          ((row.alimonyReceived[currency] ?? 0) -
            (row.expenses[currency] ?? 0) -
            (row.alimonyPaid[currency] ?? 0)) *
            100,
        ) / 100;
    });
  });
  return result;
};

/** "2026-11" shifted by `delta` months. */
export const shiftMonth = (month: string, delta: number) => {
  const [year, monthNumber] = month.split('-').map(Number);
  const index = year * 12 + (monthNumber - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
};

export type TrendPoint = {
  month: string;
  /** Regular expenses (out). */
  expenses: number;
  alimonyPaid: number;
  alimonyReceived: number;
  /** Expenses + alimony paid. */
  outlay: number;
  /** Average outlay of the last 3 months (fewer at the start of the data). */
  rolling3: number;
  /** Average outlay of the last 12 months (fewer at the start of the data). */
  rolling12: number;
};

/**
 * Month by month money in one currency, `months` months up to `endMonth`,
 * declared entries included (planned ones too), with rolling averages of the
 * outlay. Months before the first entry don't pull the averages down.
 */
export const monthlyTrend = (
  expenses: CareExpense[],
  options: {
    selfId: string | null;
    endMonth: string;
    months: number;
    currency: string;
    eventDates?: Map<string, string>;
  },
): TrendPoint[] => {
  const span = options.months + 11;
  const firstMonth = shiftMonth(options.endMonth, -(span - 1));
  const sums = new Map<string, { expenses: number; alimonyPaid: number; alimonyReceived: number }>();
  let dataStart: string | null = null;
  expenses.forEach((expense) => {
    if (expense.currency !== options.currency) return;
    const day = expenseDay(expense, options.eventDates ?? new Map());
    if (!day) return;
    const month = day.slice(0, 7);
    if (!dataStart || month < dataStart) dataStart = month;
    if (month < firstMonth || month > options.endMonth) return;
    const direction = moneyDirection(expense, options.selfId);
    if (!direction) return;
    const sum = sums.get(month) ?? { expenses: 0, alimonyPaid: 0, alimonyReceived: 0 };
    if (direction === 'in') sum.alimonyReceived += expense.amount;
    else if (expense.kind === 'alimony') sum.alimonyPaid += expense.amount;
    else sum.expenses += expense.amount;
    sums.set(month, sum);
  });
  const round = (value: number) => Math.round(value * 100) / 100;
  const all = Array.from({ length: span }, (_, index) => {
    const month = shiftMonth(firstMonth, index);
    const sum = sums.get(month) ?? { expenses: 0, alimonyPaid: 0, alimonyReceived: 0 };
    return { month, ...sum, outlay: sum.expenses + sum.alimonyPaid };
  });
  const average = (index: number, length: number) => {
    const window = all
      .slice(Math.max(0, index - length + 1), index + 1)
      .filter((point) => dataStart !== null && point.month >= dataStart);
    return window.length
      ? round(window.reduce((total, point) => total + point.outlay, 0) / window.length)
      : 0;
  };
  return all.slice(-options.months).map((point, offset) => {
    const index = span - options.months + offset;
    return {
      month: point.month,
      expenses: round(point.expenses),
      alimonyPaid: round(point.alimonyPaid),
      alimonyReceived: round(point.alimonyReceived),
      outlay: round(point.outlay),
      rolling3: average(index, 3),
      rolling12: average(index, 12),
    };
  });
};

/**
 * Regular expenses between `from` and `to` in one currency, summed by
 * category, payer or beneficiary (shared costs split equally; '' = none).
 */
export const expenseBreakdown = (
  expenses: CareExpense[],
  options: {
    by: 'category' | 'payer' | 'beneficiary';
    from: string;
    to: string;
    currency: string;
    eventDates?: Map<string, string>;
  },
): Array<{ key: string; amount: number }> => {
  const totals = new Map<string, number>();
  const add = (key: string, amount: number) => totals.set(key, (totals.get(key) ?? 0) + amount);
  expenses.forEach((expense) => {
    if (expense.kind !== 'expense' || expense.currency !== options.currency) return;
    const day = expenseDay(expense, options.eventDates ?? new Map());
    if (!day || day < options.from || day > options.to) return;
    if (options.by === 'category') add(expense.category || 'other', expense.amount);
    else if (options.by === 'payer') add(expense.payer ?? '', expense.amount);
    else if (!expense.wardIds.length) add('', expense.amount);
    else expense.wardIds.forEach((id) => add(id, expense.amount / expense.wardIds.length));
  });
  return [...totals.entries()]
    .map(([key, amount]) => ({ key, amount: Math.round(amount * 100) / 100 }))
    .filter((row) => row.amount > 0)
    .sort((left, right) => right.amount - left.amount);
};

export type ExpenseMonth = {
  month: string;
  /** Regular expenses (alimony separately), per currency. */
  totals: CurrencyTotals;
  /** Alimony paid by others than `selfId` … */
  alimonyPaid: CurrencyTotals;
  /** … and alimony received by `selfId` (opposite money directions). */
  alimonyReceived: CurrencyTotals;
  /** Regular expenses per day of the month (whole month, also when it is the current one). */
  dailyAverage: CurrencyTotals;
  /** Days, newest first, each with its entries newest first. */
  days: Array<{ day: string; entries: CareExpense[] }>;
};

/**
 * Bank-statement view: months (newest first) with their totals and entries
 * grouped by day. Entries without a known day are skipped.
 */
export function groupExpensesByMonth(
  expenses: CareExpense[],
  selfId: string | null = null,
): ExpenseMonth[] {
  const months = new Map<string, ExpenseMonth>();
  const byDay = new Map<string, CareExpense[]>();
  for (const expense of expenses) {
    const day = expense.date ?? expense.day;
    if (!day) continue;
    byDay.set(day, [...(byDay.get(day) ?? []), expense]);
  }
  [...byDay.keys()]
    .sort((left, right) => right.localeCompare(left))
    .forEach((day) => {
      const month = day.slice(0, 7);
      const entry =
        months.get(month) ??
        { month, totals: {}, alimonyPaid: {}, alimonyReceived: {}, dailyAverage: {}, days: [] };
      months.set(month, entry);
      const entries = [...(byDay.get(day) ?? [])].sort(
        (left, right) => (right.time ?? -1) - (left.time ?? -1),
      );
      entries.forEach((expense) =>
        addTo(
          expense.kind !== 'alimony'
            ? entry.totals
            : selfId && expense.recipient === selfId
              ? entry.alimonyReceived
              : entry.alimonyPaid,
          expense.currency,
          expense.amount,
        ),
      );
      entry.days.push({ day, entries });
    });
  months.forEach((entry) => {
    const [year, month] = entry.month.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    Object.entries(entry.totals).forEach(([currency, amount]) => {
      entry.dailyAverage[currency] = Math.round((amount / daysInMonth) * 100) / 100;
    });
  });
  return [...months.values()];
}

export type ExpenseSummary = {
  month: string;
  /** Regular expenses of the month (alimony is counted separately). */
  monthTotals: CurrencyTotals;
  /** Monthly average of regular expenses over the window ending with `month`. */
  averageTotals: CurrencyTotals;
  averageMonths: number;
  /** Per beneficiary (ward / caregiver id, '' = own); shared ones are split equally. */
  byBeneficiary: Record<string, CurrencyTotals>;
  /** Per payer subject id ('' = not set). */
  byPayer: Record<string, CurrencyTotals>;
  alimony: { confirmed: CurrencyTotals; declared: CurrencyTotals };
  /** All entries of the month (expenses and alimony), newest first. */
  entries: Array<CareExpense & { day: string }>;
};

/**
 * Money summary of one month (YYYY-MM): totals, the average of the preceding
 * `windowMonths` (counted from the first month with data), who it was for, who
 * paid, and alimony split into confirmed (with a photo) and declared only.
 */
export function summarizeExpenses(
  expenses: CareExpense[],
  eventDates: Map<string, string>,
  month: string,
  windowMonths = 12,
): ExpenseSummary {
  const summary: ExpenseSummary = {
    month,
    monthTotals: {},
    averageTotals: {},
    averageMonths: 0,
    byBeneficiary: {},
    byPayer: {},
    alimony: { confirmed: {}, declared: {} },
    entries: [],
  };
  const [year, monthNumber] = month.split('-').map(Number);
  const monthIndex = (day: string) => {
    const [dayYear, dayMonth] = day.split('-').map(Number);
    return (year - dayYear) * 12 + (monthNumber - dayMonth);
  };
  const windowTotals: CurrencyTotals = {};
  let oldestMonth = -1;

  for (const expense of expenses) {
    const day = expenseDay(expense, eventDates);
    if (!day) continue;
    const offset = monthIndex(day);
    if (offset < 0) continue;
    const isAlimony = expense.kind === 'alimony';
    if (!isAlimony && offset < windowMonths) {
      addTo(windowTotals, expense.currency, expense.amount);
      oldestMonth = Math.max(oldestMonth, offset);
    }
    if (offset !== 0) continue;

    summary.entries.push({ ...expense, day });
    if (isAlimony) {
      addTo(
        expense.photoId || expense.confirmedAt
          ? summary.alimony.confirmed
          : summary.alimony.declared,
        expense.currency,
        expense.amount,
      );
      continue;
    }
    addTo(summary.monthTotals, expense.currency, expense.amount);
    const payer = expense.payer ?? '';
    summary.byPayer[payer] ??= {};
    addTo(summary.byPayer[payer], expense.currency, expense.amount);
    const beneficiaries = expense.wardIds.length ? expense.wardIds : [''];
    for (const beneficiary of beneficiaries) {
      summary.byBeneficiary[beneficiary] ??= {};
      addTo(
        summary.byBeneficiary[beneficiary],
        expense.currency,
        expense.amount / beneficiaries.length,
      );
    }
  }

  summary.averageMonths = oldestMonth + 1;
  Object.entries(windowTotals).forEach(([currency, amount]) => {
    summary.averageTotals[currency] =
      Math.round((amount / summary.averageMonths) * 100) / 100;
  });
  summary.entries.sort(
    (left, right) =>
      right.day.localeCompare(left.day) || (right.time ?? -1) - (left.time ?? -1),
  );
  return summary;
}

/** Me, saved caregivers and the other parent, as "who paid" choices. */
export function usePayerOptions(): PayerOption[] {
  const { user, language } = useAppContext();
  const caregivers = useCaregivers();
  const { profile } = useOtherParent();
  return useMemo(() => {
    const self = `self:${user.id}`;
    const options: PayerOption[] = [
      { value: self, label: user.name || (language === 'en' ? 'Me' : 'Ja') },
    ];
    const add = (value: string, label: string) => {
      if (label && !options.some((option) => option.value === value)) {
        options.push({ value, label });
      }
    };
    caregivers.forEach((caregiver) => add(caregiver.subjectId, caregiver.name || caregiver.role));
    if (profile.name) add(otherParentSubjectId(profile), profile.name);
    return options;
  }, [caregivers, language, profile, user.id, user.name]);
}
