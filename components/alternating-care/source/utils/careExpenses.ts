'use client';

import { useAppContext } from '@app/AppContext';
import { useMemo } from 'react';
import { useCaregivers } from './useCaregiverColors';
import { otherParentSubjectId, useOtherParent } from './useOtherParent';

export type CareExpense = {
  id: string;
  /** Event group; without its own date the expense takes the event's date. */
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
  /** Caregiver subject id of whoever paid. */
  payer: string | null;
  /** Ward ids or caregiver subject ids the expense was made for; empty = own. */
  wardIds: string[];
  createdAt: number;
  updatedAt: number;
};

export type CareExpenseInput = Omit<CareExpense, 'id' | 'createdAt' | 'updatedAt'>;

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
  photoId: string | null;
  wardIds: string[];
};

export const CARE_EXPENSES_QUERY_KEY = ['careExpenses'];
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

export async function updateCareExpense(id: string, expense: CareExpenseInput) {
  const { expense: saved } = await expenseRequest<{ expense: CareExpense }>(
    `/api/care/expenses/${id}`,
    jsonInit('PUT', expense),
  );
  return saved;
}

export async function deleteCareExpense(id: string) {
  const response = await fetch(`/api/care/expenses/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('Nie udało się usunąć wydatku.');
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
  photoId: null,
  wardIds: [],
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
  photoId: expense.photoId,
  wardIds: expense.wardIds ?? [],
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
    photoId: draft.photoId,
    date,
    time: draft.dateMode === 'datetime' && date ? timeToMinutes(draft.time) : null,
    amount: parseAmount(draft.amount) ?? 0,
    currency: draft.currency || DEFAULT_CURRENCY,
    name: draft.name.trim(),
    description: draft.description.trim(),
    payer: draft.payer,
    wardIds: draft.wardIds,
  };
};

export const expensePayloads = (
  drafts: ExpenseDraft[],
  context: { groupId: string | null; fallbackDate: string },
) => drafts.filter((draft) => !isBlankDraft(draft)).map((draft) => fromExpenseDraft(draft, context));

export type PayerOption = { value: string; label: string };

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
