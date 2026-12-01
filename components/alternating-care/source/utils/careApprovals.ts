'use client';

import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { CARE_PHOTOS_QUERY_KEY, listCarePhotos } from './carePhotos';
import { CARE_EXPENSES_QUERY_KEY, CareExpense, expenseStatus, listCareExpenses } from './careExpenses';

export type ExpenseIssue = 'alimonyUnconfirmed' | 'proofMissing' | 'missingPayer';

/** Planned payments due within this many days are listed as upcoming. */
export const UPCOMING_DAYS = 7;

/** What still has to be checked on an expense; empty when it is complete. */
export const expenseIssues = (
  expense: CareExpense,
  today = dayjs().format('YYYY-MM-DD'),
): ExpenseIssue[] => {
  const issues: ExpenseIssue[] = [];
  // Alimony and recurring payments count as paid only with a confirmation
  // photo (e.g. bank transfer); before their day they are just planned.
  if (expenseStatus(expense, today) === 'unconfirmed') {
    issues.push(expense.kind === 'alimony' ? 'alimonyUnconfirmed' : 'proofMissing');
  }
  if (!expense.payer && expenseStatus(expense, today) !== 'planned') issues.push('missingPayer');
  return issues;
};

export const PENDING_PHOTOS_QUERY_KEY = [...CARE_PHOTOS_QUERY_KEY, 'pending'];

/** Items waiting in the "Do zatwierdzenia" module. */
export function useApprovals() {
  const photosQuery = useQuery({
    queryKey: PENDING_PHOTOS_QUERY_KEY,
    queryFn: () => listCarePhotos({ status: 'pending' }),
  });
  const expensesQuery = useQuery({
    queryKey: [...CARE_EXPENSES_QUERY_KEY, 'all'],
    queryFn: () => listCareExpenses(),
  });
  const today = dayjs().format('YYYY-MM-DD');
  const upcomingEnd = dayjs().add(UPCOMING_DAYS, 'day').format('YYYY-MM-DD');
  const photos = photosQuery.data ?? [];
  const all = expensesQuery.data ?? [];
  const expenses = all
    .filter((expense) => expenseIssues(expense, today).length > 0)
    .sort((left, right) => (left.day ?? '').localeCompare(right.day ?? ''));
  // Reminders: planned payments coming up soon (not counted as to-do yet).
  const upcoming = all
    .filter(
      (expense) =>
        expenseStatus(expense, today) === 'planned' &&
        (expense.day ?? expense.date ?? '') <= upcomingEnd,
    )
    .sort((left, right) => (left.day ?? '').localeCompare(right.day ?? ''));
  return {
    photos,
    expenses,
    upcoming,
    count: photos.length + expenses.length,
    isLoading: photosQuery.isLoading || expensesQuery.isLoading,
  };
}
